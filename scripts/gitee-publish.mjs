// 同步 GitHub Release 发行版及附件至 Gitee Releases（Gitee OpenAPI v5）。
// 需环境变量 GITEE_TOKEN 与 GITEE_REPO（owner/repo，或同时提供 GITEE_OWNER）。
// 凭据不完整时跳过并返回退出码 0，避免阻断主仓库发布流程。
import { readFile } from 'node:fs/promises';
import childProcess from 'node:child_process';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';

const GITEE_API_BASE = 'https://gitee.com/api/v5/repos';
const REPO_SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function isValidSegment(segment) {
  return Boolean(
    segment &&
      segment !== '.' &&
      segment !== '..' &&
      !segment.includes('..') &&
      REPO_SEGMENT_RE.test(segment),
  );
}

/**
 * Scrubs raw, URL-encoded, and Basic-auth-encoded token forms from logs and errors.
 */
export function redactToken(input, token) {
  const text = String(input ?? '');
  const secret = typeof token === 'string' ? token.trim() : '';
  if (!secret) return text;

  const variants = new Set([
    secret,
    encodeURIComponent(secret),
    Buffer.from(`oauth2:${secret}`, 'utf8').toString('base64'),
  ]);
  const ordered = [...variants].filter(Boolean).sort((a, b) => b.length - a.length);
  let output = text;
  for (const variant of ordered) {
    output = output.replaceAll(variant, '***');
  }
  return output;
}

/**
 * Resolves `{ owner, repo }` from GITEE_REPO (and optional GITEE_OWNER), or returns null if unset.
 */
export function parseGiteeRepo(env = process.env) {
  let rawRepo = String(env.GITEE_REPO ?? '').trim();
  const rawOwner = String(env.GITEE_OWNER ?? '').trim();
  if (!rawRepo) return null;

  const giteeUrlMatch = rawRepo.match(
    /^(?:https?:\/\/(?:www\.)?gitee\.com\/|(?:www\.)?gitee\.com\/|git@gitee\.com:)(.+)$/i,
  );
  if (giteeUrlMatch) {
    rawRepo = giteeUrlMatch[1].replace(/\/+$/, '');
  } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(rawRepo) || rawRepo.includes('@') || rawRepo.includes(':')) {
    throw new Error('Invalid GITEE_REPO format: expected "owner/repo" or a https://gitee.com/owner/repo URL.');
  } else if (rawRepo.includes('/') && !rawRepo.startsWith('/')) {
    const withoutTrailingSlash = rawRepo.replace(/\/+$/, '');
    if (withoutTrailingSlash.includes('/')) rawRepo = withoutTrailingSlash;
  }

  if (rawRepo.includes('/')) {
    const parts = rawRepo.split('/');
    if (parts.length !== 2) {
      throw new Error('Invalid GITEE_REPO format: expected "owner/repo".');
    }
    const [owner, rawRepoName] = parts;
    const repo = rawRepoName.replace(/\.git$/i, '');
    if (!isValidSegment(owner) || !isValidSegment(repo)) {
      throw new Error('Invalid GITEE_REPO format: expected "owner/repo".');
    }
    if (rawOwner && rawOwner !== owner) {
      throw new Error('Conflicting GITEE_OWNER and GITEE_REPO values; expected matching owner/repo.');
    }
    return { owner, repo };
  }

  if (!rawOwner) {
    throw new Error('Invalid GITEE_REPO format: expected "owner/repo" (or set GITEE_OWNER with GITEE_REPO).');
  }
  const repo = rawRepo.replace(/\.git$/i, '');
  if (!isValidSegment(rawOwner) || !isValidSegment(repo)) {
    throw new Error('Invalid GITEE_OWNER or GITEE_REPO format: expected valid owner and repo names.');
  }
  return { owner: rawOwner, repo };
}

function appendFileEntries(targetList, seen, rawValue) {
  for (const piece of String(rawValue ?? '').split(',')) {
    const trimmed = piece.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    targetList.push(trimmed);
  }
}

/**
 * Parses CLI flags and environment defaults for Gitee release publication.
 */
export function parseCliArgs(argv = [], env = process.env) {
  const defaultTag =
    String(env.GITEE_RELEASE_TAG ?? '').trim() ||
    (String(env.GITHUB_REF_NAME ?? '').trim().startsWith('v')
      ? String(env.GITHUB_REF_NAME).trim()
      : '');

  const parsed = {
    tag: defaultTag,
    name: String(env.GITEE_RELEASE_NAME ?? '').trim(),
    notesFile: String(env.GITEE_NOTES_FILE ?? '').trim(),
    notes: undefined,
    files: [],
    target: String(env.GITEE_TARGET_COMMITISH ?? '').trim() || 'main',
    prerelease: false,
  };
  const seenFiles = new Set();

  for (let i = 0; i < argv.length; i++) {
    const arg = String(argv[i]);
    if (!arg.startsWith('--')) {
      throw new Error(`Unexpected positional argument: ${arg}`);
    }

    const eqIndex = arg.indexOf('=');
    const flag = eqIndex === -1 ? arg : arg.slice(0, eqIndex);
    const hasInlineValue = eqIndex !== -1;

    if (flag === '--prerelease') {
      if (!hasInlineValue) {
        parsed.prerelease = true;
      } else {
        const inline = arg.slice(eqIndex + 1).trim().toLowerCase();
        if (inline === 'true' || inline === '1') parsed.prerelease = true;
        else if (inline === 'false' || inline === '0') parsed.prerelease = false;
        else throw new Error(`Invalid boolean value for --prerelease: ${inline}`);
      }
      continue;
    }

    let value;
    if (hasInlineValue) {
      value = arg.slice(eqIndex + 1);
    } else {
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for option ${flag}`);
      }
      value = String(argv[++i]);
    }

    switch (flag) {
      case '--tag':
        parsed.tag = value.trim();
        break;
      case '--name':
        parsed.name = value.trim();
        break;
      case '--notes-file':
        parsed.notesFile = value.trim();
        break;
      case '--notes':
        parsed.notes = value;
        break;
      case '--files':
        appendFileEntries(parsed.files, seenFiles, value);
        break;
      case '--file': {
        const trimmed = value.trim();
        if (!trimmed) throw new Error('Missing path for --file');
        if (!seenFiles.has(trimmed)) {
          seenFiles.add(trimmed);
          parsed.files.push(trimmed);
        }
        break;
      }
      case '--target':
        parsed.target = value.trim();
        break;
      default:
        throw new Error(`Unknown option: ${flag}`);
    }
  }

  return parsed;
}

// 仅发行附件走 runner 的 curl。公开下载可跳转到 CDN，带令牌的 POST 禁止重定向或重放。
async function fetchGitee(url, init) {
  if (init.publicZipSize) {
    const { status, stdout, error } = childProcess.spawnSync('curl', [
      '--disable', '--silent', '--fail', '--proto', '=https', '--location', '--max-redirs', '4',
      '--connect-timeout', '45', '--max-time', '900', '--max-filesize', String(init.publicZipSize), url,
    ], { maxBuffer: init.publicZipSize, windowsHide: true });
    if (error) throw error;
    if (status !== 0) throw new Error(`Public Gitee download failed (curl ${status})`);
    return new Response(stdout);
  }
  if (!(init.body instanceof FormData)) return fetch(url, init);
  const form = new Response(init.body);
  const { status, stdout, error } = childProcess.spawnSync('curl', [
    '--disable', '--silent', '--proto', '=https', '--connect-timeout', '20', '--max-time', '3600',
    '--speed-limit', '2048', '--speed-time', '120',
    '--header', 'Content-Type: ' + form.headers.get('content-type'),
    '--data-binary', '@-', '--write-out', '\\n%{http_code} %{size_upload}', url,
  ], {
    input: Buffer.from(await form.arrayBuffer()), encoding: 'utf8', windowsHide: true,
  });
  if (error) throw error;
  const split = stdout.lastIndexOf('\n');
  const [code, sent] = stdout.slice(split + 1).split(' ').map(Number);
  if (status !== 0 || split < 0 || !code) throw new Error(`curl ${status}, sent ${sent || 0} bytes`);
  return new Response(stdout.slice(0, split) || null, { status: code });
}

/**
 * Publishes or updates a Gitee Release and replaces matching attachments idempotently.
 */
export async function publishGiteeRelease({
  tag,
  name,
  notes,
  notesFile,
  files = [],
  target = 'main',
  prerelease = false,
  env = process.env,
  fetchImpl = fetchGitee,
  logger = console,
} = {}) {
  const token = String(env.GITEE_TOKEN ?? '').trim();
  const rawRepo = String(env.GITEE_REPO ?? '').trim();
  if (!token || !rawRepo) {
    logger.log('Gitee credentials (GITEE_TOKEN / GITEE_REPO) are incomplete; skipping Gitee release sync.');
    return { skipped: true, reason: 'missing-credentials' };
  }

  const parsedRepo = parseGiteeRepo(env);
  if (!parsedRepo) {
    logger.log('Gitee credentials (GITEE_TOKEN / GITEE_REPO) are incomplete; skipping Gitee release sync.');
    return { skipped: true, reason: 'missing-credentials' };
  }
  const { owner, repo } = parsedRepo;

  const releaseTag = String(tag ?? '').trim();
  if (!releaseTag) {
    throw new Error('Missing required --tag <tag> for Gitee release publication.');
  }

  if (typeof fetchImpl !== 'function') {
    throw new Error('Fetch implementation is unavailable.');
  }

  const releaseName = String(name ?? '').trim() || releaseTag;
  const targetCommitish = String(target ?? '').trim() || 'main';

  let rawNotes = '';
  if (notes !== undefined && notes !== null) {
    rawNotes = String(notes);
  } else if (notesFile) {
    rawNotes = await readFile(notesFile, 'utf8');
  }
  const releaseBody = rawNotes.trim() || `Release ${releaseName}`;

  const uniqueFiles = [];
  const seenPaths = new Set();
  for (const entry of files) {
    const filePath = String(entry ?? '').trim();
    if (!filePath || seenPaths.has(filePath)) continue;
    seenPaths.add(filePath);
    uniqueFiles.push(filePath);
  }

  const preparedFiles = [];
  for (const filePath of uniqueFiles) {
    const buffer = await readFile(filePath);
    preparedFiles.push({ filePath, fileName: basename(filePath), buffer });
  }

  async function giteeRequest(url, init = {}, stepLabel = 'request') {
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...init.headers,
    };
    try {
      return await fetchImpl(url, { ...init, headers });
    } catch (error) {
      const safeMessage = redactToken(error?.message || String(error), token);
      throw new Error(`Gitee API request failed during ${stepLabel}: ${safeMessage}`);
    }
  }

  async function throwHttpError(stepLabel, response) {
    let detail = '';
    try {
      const text = await response.text();
      const scrubbed = redactToken(text.trim(), token);
      detail = scrubbed.length > 500 ? `${scrubbed.slice(0, 500)}...` : scrubbed;
    } catch {
      detail = '';
    }
    const suffix = detail ? `: ${detail}` : '';
    throw new Error(`Gitee API ${stepLabel} returned HTTP ${response.status}${suffix}`);
  }

  const apiBase = `${GITEE_API_BASE}/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const lookupUrl = `${apiBase}/releases/tags/${encodeURIComponent(releaseTag)}`;
  const lookupRes = await giteeRequest(lookupUrl, { method: 'GET' }, 'release lookup');

  let releaseId;
  let createdNew = false;

  if (lookupRes.status === 404) {
    releaseId = null;
  } else if (lookupRes.ok) {
    const existing = await lookupRes.json().catch(() => null);
    if (existing && existing.id != null) {
      releaseId = existing.id;
      const needsUpdate = existing.name !== releaseName || existing.body !== releaseBody;
      if (needsUpdate) {
        const patchUrl = `${apiBase}/releases/${encodeURIComponent(releaseId)}`;
        const patchRes = await giteeRequest(
          patchUrl,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json;charset=UTF-8' },
            body: JSON.stringify({
              access_token: token,
              tag_name: releaseTag,
              name: releaseName,
              body: releaseBody,
              prerelease: Boolean(prerelease ?? existing.prerelease ?? false),
              target_commitish: targetCommitish,
            }),
          },
          'release update',
        );
        if (!patchRes.ok) await throwHttpError('release update', patchRes);
      }
    } else {
      releaseId = null;
    }
  } else {
    await throwHttpError('release lookup', lookupRes);
  }

  if (releaseId == null) {
    const createRes = await giteeRequest(
      `${apiBase}/releases`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        body: JSON.stringify({
          access_token: token,
          tag_name: releaseTag,
          name: releaseName,
          body: releaseBody,
          prerelease: Boolean(prerelease),
          target_commitish: targetCommitish,
        }),
      },
      'release creation',
    );
    if (!createRes.ok) await throwHttpError('release creation', createRes);
    const created = await createRes.json().catch(() => null);
    if (!created || created.id == null) {
      throw new Error('Gitee API release creation succeeded without a release id.');
    }
    releaseId = created.id;
    createdNew = true;
  }

  const uploadedFiles = [];
  if (preparedFiles.length > 0) {
    const attachUrl = `${apiBase}/releases/${encodeURIComponent(releaseId)}/attach_files`;
    const listRes = await giteeRequest(attachUrl, { method: 'GET' }, 'attachment listing');
    if (!listRes.ok) await throwHttpError('attachment listing', listRes);
    const rawAssets = await listRes.json().catch(() => []);
    const existingAssets = Array.isArray(rawAssets) ? rawAssets : [];

    for (const { fileName, buffer } of preparedFiles) {
      const duplicates = existingAssets.filter((asset) => asset?.name === fileName && asset?.id != null);
      // 补传时从公开地址核对同名同大小的文件。下载可能跳转到 CDN，不能携带 API 令牌。
      if (duplicates.length === 1 && duplicates[0].size === buffer.length) {
        const url = `https://gitee.com/${owner}/${repo}/releases/download/${encodeURIComponent(releaseTag)}/${encodeURIComponent(fileName)}`;
        const remote = await fetchImpl(url, { method: 'GET', publicZipSize: buffer.length });
        if (remote.status !== 200 || !buffer.equals(Buffer.from(await remote.arrayBuffer()))) {
          throw new Error(`Could not verify existing Gitee attachment (${fileName}), leaving it untouched.`);
        }
        logger.log(`Verified existing Gitee attachment (${fileName}), skipping upload.`);
        continue;
      }
      for (const asset of duplicates) {
        const deleteUrl = `${attachUrl}/${encodeURIComponent(asset.id)}`;
        const deleteRes = await giteeRequest(
          deleteUrl,
          { method: 'DELETE' },
          `attachment removal (${fileName})`,
        );
        if (!deleteRes.ok && deleteRes.status !== 404) {
          await throwHttpError(`attachment removal (${fileName})`, deleteRes);
        }
      }

      const form = new FormData();
      form.append('access_token', token);
      form.append('file', new Blob([buffer], { type: 'application/zip' }), fileName);
      const uploadRes = await giteeRequest(
        attachUrl,
        { method: 'POST', body: form },
        `attachment upload (${fileName})`,
      );
      if (!uploadRes.ok) await throwHttpError(`attachment upload (${fileName})`, uploadRes);
      uploadedFiles.push(fileName);
      logger.log(`Uploaded ${buffer.length} bytes to Gitee (${fileName})`);
    }
  }

  logger.log(
    `Gitee release ${releaseTag} (${createdNew ? 'created' : 'updated'} id=${releaseId}) synced to ${owner}/${repo}; uploaded ${uploadedFiles.length} attachment(s).`,
  );

  return {
    skipped: false,
    owner,
    repo,
    tag: releaseTag,
    releaseId,
    created: createdNew,
    uploadedFiles,
  };
}

/**
 * CLI entrypoint returning a process exit code without leaking credentials.
 */
export async function runCli(argv = process.argv.slice(2), deps = {}) {
  const env = deps.env ?? process.env;
  const logger = deps.logger ?? console;
  const fetchImpl = deps.fetchImpl ?? fetchGitee;

  try {
    const cliOptions = parseCliArgs(argv, env);
    await publishGiteeRelease({ ...cliOptions, env, fetchImpl, logger });
    return 0;
  } catch (error) {
    const safeMessage = redactToken(error?.message || String(error), String(env.GITEE_TOKEN ?? '').trim());
    logger.error(`Gitee release publish failed: ${safeMessage}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runCli();
}
