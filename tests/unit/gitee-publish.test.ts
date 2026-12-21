import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import childProcess from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  parseCliArgs,
  parseGiteeRepo,
  publishGiteeRelease,
  redactToken,
  runCli,
} from '../../scripts/gitee-publish.mjs';

function makeSecretToken() {
  return ['mock', 'gitee', 'token+part', 'v1'].join('/');
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('gitee-publish', () => {
  let tempDir = '';

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'margin-gitee-test-'));
  });

  afterEach(async () => {
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true });
      tempDir = '';
    }
  });

  describe('credential skip behavior', () => {
    it.each([
      { label: 'missing GITEE_TOKEN', env: { GITEE_REPO: 'owner/bilibili-margin' } },
      { label: 'whitespace-only GITEE_TOKEN', env: { GITEE_TOKEN: '  \t\r\n ', GITEE_REPO: 'owner/bilibili-margin' } },
      { label: 'missing GITEE_REPO', env: { GITEE_TOKEN: makeSecretToken() } },
      { label: 'whitespace-only GITEE_REPO', env: { GITEE_TOKEN: makeSecretToken(), GITEE_REPO: ' \r\n ' } },
      { label: 'only GITEE_OWNER without GITEE_REPO', env: { GITEE_TOKEN: makeSecretToken(), GITEE_OWNER: 'owner' } },
    ])('skips gracefully without calling fetch when $label', async ({ env }) => {
      const fetchMock = vi.fn();
      const logger = { log: vi.fn(), error: vi.fn() };

      const result = await publishGiteeRelease({
        tag: 'v0.70.44',
        env,
        fetchImpl: fetchMock,
        logger,
      });

      expect(result).toEqual({ skipped: true, reason: 'missing-credentials' });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(logger.log).toHaveBeenCalledWith(expect.stringContaining('skipping'));
    });

    it('returns exit code 0 from runCli when credentials are omitted', async () => {
      const fetchMock = vi.fn();
      const logger = { log: vi.fn(), error: vi.fn() };

      const exitCode = await runCli([], { env: {}, fetchImpl: fetchMock, logger });

      expect(exitCode).toBe(0);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(logger.error).not.toHaveBeenCalled();
    });
  });

  describe('repository parsing and validation', () => {
    it('accepts owner/repo, whitespace-padded values, Gitee URLs, .git suffix, and GITEE_OWNER + GITEE_REPO', () => {
      expect(parseGiteeRepo({ GITEE_REPO: 'jiuyang5354/bilibili-margin' })).toEqual({
        owner: 'jiuyang5354',
        repo: 'bilibili-margin',
      });
      expect(parseGiteeRepo({ GITEE_REPO: '  jiuyang5354/bilibili-margin \r\n' })).toEqual({
        owner: 'jiuyang5354',
        repo: 'bilibili-margin',
      });
      expect(parseGiteeRepo({ GITEE_OWNER: ' \tjiuyang5354 ', GITEE_REPO: ' bilibili-margin\n' })).toEqual({
        owner: 'jiuyang5354',
        repo: 'bilibili-margin',
      });
      expect(parseGiteeRepo({ GITEE_OWNER: 'jiuyang5354', GITEE_REPO: 'jiuyang5354/bilibili-margin' })).toEqual({
        owner: 'jiuyang5354',
        repo: 'bilibili-margin',
      });
      expect(parseGiteeRepo({ GITEE_REPO: 'https://gitee.com/jiuyang5354/bilibili-margin' })).toEqual({
        owner: 'jiuyang5354',
        repo: 'bilibili-margin',
      });
      expect(parseGiteeRepo({ GITEE_REPO: 'https://gitee.com/jiuyang5354/bilibili-margin/' })).toEqual({
        owner: 'jiuyang5354',
        repo: 'bilibili-margin',
      });
      expect(parseGiteeRepo({ GITEE_REPO: 'https://gitee.com/jiuyang5354/bilibili-margin.git' })).toEqual({
        owner: 'jiuyang5354',
        repo: 'bilibili-margin',
      });
      expect(parseGiteeRepo({ GITEE_REPO: 'git@gitee.com:jiuyang5354/bilibili-margin.git' })).toEqual({
        owner: 'jiuyang5354',
        repo: 'bilibili-margin',
      });
      expect(parseGiteeRepo({ GITEE_REPO: 'jiuyang5354/bilibili-margin.git' })).toEqual({
        owner: 'jiuyang5354',
        repo: 'bilibili-margin',
      });
      expect(parseGiteeRepo({ GITEE_REPO: 'jiuyang5354/bilibili-margin/' })).toEqual({
        owner: 'jiuyang5354',
        repo: 'bilibili-margin',
      });
      expect(parseGiteeRepo({})).toBeNull();
    });

    it.each([
      { GITEE_REPO: 'bilibili-margin' },
      { GITEE_REPO: 'a/b/c' },
      { GITEE_REPO: 'https://github.com/jiuyang5354/bilibili-margin' },
      { GITEE_REPO: 'https://gitee.com/jiuyang5354/bilibili-margin/extra' },
      { GITEE_REPO: '../repo' },
      { GITEE_REPO: 'owner/..' },
      { GITEE_REPO: 'owner/' },
      { GITEE_REPO: '/repo' },
      { GITEE_REPO: 'owner/.git' },
      { GITEE_OWNER: 'alice', GITEE_REPO: 'bob/bilibili-margin' },
    ])('rejects invalid repository config %j', (env) => {
      expect(() => parseGiteeRepo(env)).toThrow();
    });
  });

  describe('CLI argument parsing', () => {
    it('parses flags, equals syntax, repeated --file, comma-separated --files, and env defaults', () => {
      const parsed = parseCliArgs([
        '--tag=v0.70.44',
        '--name',
        'v0.7.44',
        '--notes-file',
        'release-notes.md',
        '--files',
        'margin.zip, margin-firefox.zip',
        '--file=margin.zip',
        '--file',
        'extra.zip',
        '--target=dev',
        '--prerelease',
      ]);

      expect(parsed).toEqual({
        tag: 'v0.70.44',
        name: 'v0.7.44',
        notesFile: 'release-notes.md',
        notes: undefined,
        files: ['margin.zip', 'margin-firefox.zip', 'extra.zip'],
        target: 'dev',
        prerelease: true,
      });

      const fromEnv = parseCliArgs([], {
        GITHUB_REF_NAME: 'v0.70.44',
        GITEE_RELEASE_NAME: 'v0.7.44',
        GITEE_NOTES_FILE: 'notes.md',
        GITEE_TARGET_COMMITISH: 'main',
      });
      expect(fromEnv).toMatchObject({
        tag: 'v0.70.44',
        name: 'v0.7.44',
        notesFile: 'notes.md',
        target: 'main',
      });
    });

    it('rejects unknown flags and missing flag values', () => {
      expect(() => parseCliArgs(['--unknown', '1'])).toThrow(/Unknown option/);
      expect(() => parseCliArgs(['--tag'])).toThrow(/Missing value/);
    });
  });

  describe('creating and updating releases', () => {
    it.each([
      { status: 0, receipt: '503 408', expected: /attachment upload .*HTTP 503: \*\*\*$/ },
      { status: 28, receipt: '000 120', expected: /curl 28.*120 bytes/ },
    ])('keeps upload credentials on stdin and reports $receipt without retrying', async ({ status, receipt, expected }) => {
      const zip = join(tempDir, 'margin.zip');
      const bytes = Buffer.from([0x50, 0x4b, 0, 0xff, 0x0a]);
      await writeFile(zip, bytes);
      const token = makeSecretToken();
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(jsonResponse({ id: 7, name: 'test', body: 'test' }))
        .mockResolvedValueOnce(jsonResponse([]));
      vi.stubGlobal('fetch', fetchMock);
      const post = vi.spyOn(childProcess, 'spawnSync').mockReturnValue({
        status, stdout: token + '\n' + receipt, stderr: token,
      });
      try {
        await expect(publishGiteeRelease({
          env: { GITEE_TOKEN: token, GITEE_REPO: 'owner/repo' },
          tag: 'test', name: 'test', notes: 'test', files: [zip],
        })).rejects.toThrow(expected);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(post).toHaveBeenCalledOnce();
        const [command, args, options] = post.mock.calls[0];
        expect(command).toBe('curl');
        expect(args.at(-1)).toBe('https://gitee.com/api/v5/repos/owner/repo/releases/7/attach_files');
        expect(args.join(' ')).not.toContain(token);
        expect(args).toContain('@-');
        expect(args).not.toContain('--location');
        // The cross-region runner sent 12,779,520 bytes in 600 seconds. Allow a full ZIP on a slower route.
        expect(Number(args[args.indexOf('--max-time') + 1]) * 10_000).toBeGreaterThan(16_403_467);
        expect(Number(args[args.indexOf('--speed-time') + 1])).toBeGreaterThan(0);
        const headers = [args[args.indexOf('--header') + 1].split(': ')];
        const form = await new Response(options.input, { headers }).formData();
        expect(form.get('access_token')).toBe(token);
        const file = form.get('file') as File;
        expect(file.name).toBe('margin.zip');
        expect(file.type).toBe('application/zip');
        expect(Buffer.from(await file.arrayBuffer())).toEqual(bytes);
      } finally {
        post.mockRestore();
        vi.unstubAllGlobals();
      }
    });

    it.each([0, 28])('uses bounded unauthenticated HTTPS for public ZIP redirects (curl %i)', async status => {
      const zip = join(tempDir, 'margin.zip');
      const bytes = Buffer.from([0x50, 0x4b, 0, 0xff]);
      await writeFile(zip, bytes);
      const token = makeSecretToken();
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(jsonResponse({ id: 7, name: 'test', body: 'test' }))
        .mockResolvedValueOnce(jsonResponse([{ id: 5, name: 'margin.zip', size: bytes.length }]));
      vi.stubGlobal('fetch', fetchMock);
      const get = vi.spyOn(childProcess, 'spawnSync').mockReturnValue({ status, stdout: bytes });
      try {
        const result = publishGiteeRelease({
          env: { GITEE_TOKEN: token, GITEE_REPO: 'owner/repo' },
          tag: 'test', name: 'test', notes: 'test', files: [zip], logger: { log: vi.fn() },
        });
        if (status) await expect(result).rejects.toThrow(/download.*curl 28/);
        else await expect(result).resolves.toMatchObject({ uploadedFiles: [] });
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(get).toHaveBeenCalledTimes(1);
        const [cmd, args, options] = get.mock.calls[0];
        expect(cmd).toBe('curl');
        expect(args).toEqual(expect.arrayContaining(['--location', '--max-redirs', '--proto', '=https']));
        expect(args.at(-1)).toBe('https://gitee.com/owner/repo/releases/download/test/margin.zip');
        expect(args.join(' ')).not.toContain(token);
        expect(args).not.toContain('--header');
        expect(options.input).toBeUndefined();
      } finally {
        get.mockRestore();
        vi.unstubAllGlobals();
      }
    });

    it('creates a new Release on 404 and uploads both ZIP attachments without token in URLs', async () => {
      const token = makeSecretToken();
      const notesPath = join(tempDir, 'release-notes.md');
      const chromeZip = join(tempDir, 'margin.zip');
      const firefoxZip = join(tempDir, 'margin-firefox.zip');
      await writeFile(notesPath, '## v0.7.44\n\n- Mirror support', 'utf8');
      await writeFile(chromeZip, 'chrome-zip-bytes', 'utf8');
      await writeFile(firefoxZip, 'firefox-zip-bytes', 'utf8');

      const requests = [];
      const fetchMock = vi.fn(async (url, init = {}) => {
        const headers = init.headers ?? {};
        requests.push({ url: String(url), method: init.method ?? 'GET', headers, body: init.body });

        if (String(url).endsWith('/releases/tags/v0.70.44') && init.method === 'GET') {
          return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
        }
        if (String(url).endsWith('/releases') && init.method === 'POST') {
          return jsonResponse({ id: 901, tag_name: 'v0.70.44' }, 201);
        }
        if (String(url).endsWith('/releases/901/attach_files') && init.method === 'GET') {
          return jsonResponse([]);
        }
        if (String(url).endsWith('/releases/901/attach_files') && init.method === 'POST') {
          return jsonResponse({ id: 500 + requests.length }, 201);
        }
        throw new Error(`Unexpected request: ${init.method} ${url}`);
      });

      const result = await publishGiteeRelease({
        tag: 'v0.70.44',
        name: 'v0.7.44',
        notesFile: notesPath,
        files: [chromeZip, firefoxZip],
        target: 'main',
        env: { GITEE_TOKEN: token, GITEE_REPO: 'jiuyang5354/bilibili-margin' },
        fetchImpl: fetchMock,
        logger: { log: vi.fn(), error: vi.fn() },
      });

      expect(result).toEqual({
        skipped: false,
        owner: 'jiuyang5354',
        repo: 'bilibili-margin',
        tag: 'v0.70.44',
        releaseId: 901,
        created: true,
        uploadedFiles: ['margin.zip', 'margin-firefox.zip'],
      });

      expect(requests).toHaveLength(5);
      for (const req of requests) {
        expect(req.url).not.toContain(token);
        expect(req.url).not.toContain(encodeURIComponent(token));
        expect(req.headers.Authorization).toBe(`Bearer ${token}`);
      }

      const createPayload = JSON.parse(requests[1].body);
      expect(createPayload).toMatchObject({
        tag_name: 'v0.70.44',
        name: 'v0.7.44',
        body: '## v0.7.44\n\n- Mirror support',
        target_commitish: 'main',
        prerelease: false,
      });

      const uploads = requests.slice(3);
      expect(uploads.map((req) => (req.body.get('file') as File).name)).toEqual([
        'margin.zip',
        'margin-firefox.zip',
      ]);
      for (const upload of uploads) {
        expect(upload.body).toBeInstanceOf(FormData);
        expect(upload.headers['Content-Type']).toBeUndefined();
      }
    });

    it.each([
      ['same', 200, true],
      ['diff', 200, false],
      ['same', 403, false],
    ])('checks existing ZIP bytes without credentials before backfilling (%s, %i)', async (body, status, matches) => {
      const chrome = join(tempDir, 'margin.zip');
      const firefox = join(tempDir, 'margin-firefox.zip');
      await writeFile(chrome, 'same');
      await writeFile(firefox, 'missing');
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(jsonResponse({ id: 42, name: 'test', body: 'test' }))
        .mockResolvedValueOnce(jsonResponse([{ id: 10, name: 'margin.zip', size: 4 }]))
        .mockResolvedValueOnce(new Response(body, { status }))
        .mockResolvedValueOnce(jsonResponse({ id: 11 }, 201));
      const result = publishGiteeRelease({
        env: { GITEE_TOKEN: makeSecretToken(), GITEE_REPO: 'owner/repo' },
        tag: 'test', name: 'test', notes: 'test', files: [chrome, firefox],
        fetchImpl: fetchMock, logger: { log: vi.fn() },
      });
      if (matches) {
        await expect(result).resolves.toMatchObject({ uploadedFiles: ['margin-firefox.zip'] });
        const upload = fetchMock.mock.calls[3][1];
        expect(upload.method).toBe('POST');
        expect(upload.body.get('file').name).toBe('margin-firefox.zip');
      } else {
        await expect(result).rejects.toThrow(/verify.*margin\.zip/);
      }
      const [url, init] = fetchMock.mock.calls[2];
      expect(url).toBe('https://gitee.com/owner/repo/releases/download/test/margin.zip');
      expect(init.headers).toBeUndefined();
      expect(fetchMock).toHaveBeenCalledTimes(matches ? 4 : 3);
    });

    it('reuses an existing Release, patches changed notes, and replaces duplicate attachments only', async () => {
      const token = makeSecretToken();
      const chromeZip = join(tempDir, 'margin.zip');
      const firefoxZip = join(tempDir, 'margin-firefox.zip');
      await writeFile(chromeZip, 'new-chrome-zip', 'utf8');
      await writeFile(firefoxZip, 'new-firefox-zip', 'utf8');

      const calls = [];
      const fetchMock = vi.fn(async (url, init = {}) => {
        calls.push({ url: String(url), method: init.method ?? 'GET', body: init.body });
        if (String(url).endsWith('/releases/tags/v0.70.44') && init.method === 'GET') {
          return jsonResponse({ id: 42, name: 'old-title', body: 'old-notes', prerelease: false });
        }
        if (String(url).endsWith('/releases/42') && init.method === 'PATCH') {
          return jsonResponse({ id: 42, name: 'v0.7.44', body: 'Updated notes' });
        }
        if (String(url).endsWith('/releases/42/attach_files') && init.method === 'GET') {
          return jsonResponse([
            { id: 1001, name: 'margin.zip' },
            { id: 1002, name: 'keep.txt' },
          ]);
        }
        if (String(url).endsWith('/releases/42/attach_files/1001') && init.method === 'DELETE') {
          return new Response(null, { status: 204 });
        }
        if (String(url).endsWith('/releases/42/attach_files') && init.method === 'POST') {
          return jsonResponse({ id: 2000 + calls.length }, 201);
        }
        throw new Error(`Unexpected request: ${init.method} ${url}`);
      });

      const result = await publishGiteeRelease({
        tag: 'v0.70.44',
        name: 'v0.7.44',
        notes: 'Updated notes',
        files: [chromeZip, firefoxZip],
        env: { GITEE_TOKEN: token, GITEE_REPO: 'jiuyang5354/bilibili-margin' },
        fetchImpl: fetchMock,
        logger: { log: vi.fn(), error: vi.fn() },
      });

      expect(result).toEqual({
        skipped: false,
        owner: 'jiuyang5354',
        repo: 'bilibili-margin',
        tag: 'v0.70.44',
        releaseId: 42,
        created: false,
        uploadedFiles: ['margin.zip', 'margin-firefox.zip'],
      });

      expect(calls.map((c) => `${c.method} ${c.url.replace('https://gitee.com/api/v5/repos/jiuyang5354/bilibili-margin', '')}`)).toEqual([
        'GET /releases/tags/v0.70.44',
        'PATCH /releases/42',
        'GET /releases/42/attach_files',
        'DELETE /releases/42/attach_files/1001',
        'POST /releases/42/attach_files',
        'POST /releases/42/attach_files',
      ]);
    });

    it('skips PATCH when existing Release metadata already matches', async () => {
      const token = makeSecretToken();
      const methods = [];
      const fetchMock = vi.fn(async (url, init = {}) => {
        methods.push(`${init.method ?? 'GET'} ${url}`);
        if (String(url).endsWith('/releases/tags/v0.70.44')) {
          return jsonResponse({ id: 42, name: 'v0.7.44', body: 'Same notes' });
        }
        throw new Error(`Unexpected call: ${url}`);
      });

      const result = await publishGiteeRelease({
        tag: 'v0.70.44',
        name: 'v0.7.44',
        notes: 'Same notes',
        files: [],
        env: { GITEE_TOKEN: token, GITEE_REPO: 'jiuyang5354/bilibili-margin' },
        fetchImpl: fetchMock,
        logger: { log: vi.fn(), error: vi.fn() },
      });

      expect(result.created).toBe(false);
      expect(methods).toHaveLength(1);
    });
  });

  describe('token redaction on errors', () => {
    it('redacts raw, URL-encoded, and basic-auth token forms directly', () => {
      const token = makeSecretToken();
      const encoded = encodeURIComponent(token);
      const basic = Buffer.from(`oauth2:${token}`, 'utf8').toString('base64');
      const scrubbed = redactToken(`raw=${token} url=${encoded} auth=${basic}`, token);

      expect(scrubbed).toBe('raw=*** url=*** auth=***');
      expect(scrubbed).not.toContain(token);
      expect(scrubbed).not.toContain(encoded);
      expect(scrubbed).not.toContain(basic);
    });

    it('redacts GITEE_TOKEN from HTTP error responses and rejected fetch errors in runCli', async () => {
      const token = makeSecretToken();
      const encoded = encodeURIComponent(token);
      const basic = Buffer.from(`oauth2:${token}`, 'utf8').toString('base64');

      const httpErrorFetch = vi.fn(async () =>
        new Response(JSON.stringify({ message: `Unauthorized token=${token} enc=${encoded}` }), {
          status: 401,
        }),
      );
      const logger1 = { log: vi.fn(), error: vi.fn() };
      const code1 = await runCli(['--tag', 'v0.70.44'], {
        env: { GITEE_TOKEN: token, GITEE_REPO: 'owner/repo' },
        fetchImpl: httpErrorFetch,
        logger: logger1,
      });

      expect(code1).toBe(1);
      expect(logger1.error).toHaveBeenCalledTimes(1);
      const logged1 = String(logger1.error.mock.calls[0][0]);
      expect(logged1).toContain('401');
      expect(logged1).toContain('***');
      expect(logged1).not.toContain(token);
      expect(logged1).not.toContain(encoded);

      const networkErrorFetch = vi.fn(async () => {
        throw new Error(`connect failed for Authorization: Basic ${basic} token=${token}`);
      });
      const logger2 = { log: vi.fn(), error: vi.fn() };
      const code2 = await runCli(['--tag', 'v0.70.44'], {
        env: { GITEE_TOKEN: token, GITEE_REPO: 'owner/repo' },
        fetchImpl: networkErrorFetch,
        logger: logger2,
      });

      expect(code2).toBe(1);
      const logged2 = String(logger2.error.mock.calls[0][0]);
      expect(logged2).toContain('***');
      expect(logged2).not.toContain(token);
      expect(logged2).not.toContain(basic);
    });
  });
});
