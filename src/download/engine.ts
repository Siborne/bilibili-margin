import { StreamTarget } from 'mediabunny';
import { getPlayFormats, resolveMedia } from './bili';
import {
  chooseAudio,
  chooseQuality,
  defaultAudio,
  formatBytes,
  outputFilename,
  type MediaFormats,
  type MediaStream,
} from './format';
import { remuxToTarget } from './remux';
import { taskDirectory, type DownloadTask } from './storage';

const CHUNK_SIZE = 8 * 1024 * 1024;
const MAX_FAILURES = 6;
const STALL_TIMEOUT = 8_000;
const SLOW_WINDOW = 8_000;
const SLOW_WINDOW_BYTES = 64 * 1024;
const PROBE_BYTES = 256 * 1024;
const PROBE_TIMEOUT = 3_000;

export class MediaPermissionError extends Error {
  readonly origins: string[];

  constructor(origins: string[]) {
    super('需要授权访问新的媒体节点后才能继续下载');
    this.name = 'MediaPermissionError';
    this.origins = origins;
  }
}

export function originsFromUrls(urls: readonly string[]): string[] {
  const origins = new Set<string>();
  for (const value of urls) {
    try {
      const url = new URL(value);
      if (url.protocol === 'https:' && !url.username && !url.password) origins.add(`https://${url.hostname}/*`);
    } catch {
      // 忽略无效地址，由传输阶段按原逻辑报错。
    }
  }
  return [...origins];
}

export function mediaOriginsFromFormats(formats: MediaFormats): string[] {
  const urls = [
    ...formats.qualities.flatMap((quality) => quality.stream.urls),
    ...formats.audios.flatMap((stream) => stream.urls),
    ...formats.progressive.flatMap((stream) => stream.urls),
  ];
  return originsFromUrls(urls);
}

async function requireMediaPermission(origins: string[]): Promise<void> {
  if (!origins.length) return;
  let granted = false;
  try {
    granted = await chrome.permissions.contains({ origins });
  } catch {
    granted = false;
  }
  if (!granted) throw new MediaPermissionError(origins);
}

export interface DownloadProgress {
  status: 'downloading' | 'muxing' | 'saving';
  phase: string;
  progress: number;
  downloaded: number;
  total: number;
}

export interface BuiltArtifact {
  file: Blob;
  filename: string;
}

type Progress = (value: DownloadProgress) => void;

function abortError(): DOMException {
  return new DOMException('任务已暂停', 'AbortError');
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(abortError());
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(abortError());
    }, { once: true });
  });
}

async function probeUrl(url: string, signal: AbortSignal): Promise<number | null> {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT);
  const started = performance.now();
  try {
    const response = await fetch(url, {
      credentials: 'include',
      cache: 'no-store',
      redirect: 'follow',
      headers: { Range: `bytes=0-${PROBE_BYTES - 1}` },
      signal: controller.signal,
    });
    const type = (response.headers.get('Content-Type') || '').toLowerCase();
    if (![200, 206].includes(response.status) || type.startsWith('text/') || type.includes('json') || type.includes('xml')) {
      await response.body?.cancel().catch(() => {});
      return null;
    }
    if (!response.body) return null;
    const reader = response.body.getReader();
    let bytes = 0;
    while (bytes < PROBE_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
    }
    await reader.cancel().catch(() => {});
    return bytes > 0 ? performance.now() - started : null;
  } catch {
    if (signal.aborted) throw abortError();
    return null;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
    controller.abort();
  }
}

async function rankStreamUrls(urls: string[], signal: AbortSignal): Promise<string[]> {
  const timings = await Promise.all(urls.map((url) => probeUrl(url, signal)));
  return urls
    .map((url, index) => ({ url, elapsed: timings[index] ?? Number.POSITIVE_INFINITY }))
    .sort((a, b) => a.elapsed - b.elapsed)
    .map((item) => item.url);
}

function streamFromFormats(formats: MediaFormats, task: DownloadTask, kind: 'video' | 'audio'): MediaStream {
  if (kind === 'audio') {
    const stream = chooseAudio(formats.audios, task.audioCodecs);
    if (!stream) throw new Error('这个视频没有可下载的音频轨');
    return stream;
  }
  const quality = chooseQuality(formats.qualities, task.qualityId);
  if (!quality) throw new Error('所选清晰度已不可用，请返回播放页重新选择');
  return quality.stream;
}

function progressTotal(task: DownloadTask, formats: MediaFormats): number {
  if (task.mode === 'direct') return formats.progressive[0]?.size ?? 0;
  let total = 0;
  if (task.mode !== 'audio') total += streamFromFormats(formats, task, 'video').size;
  if (task.mode !== 'video') total += defaultAudio(formats.audios)?.size ?? 0;
  return total;
}

function parseContentRange(value: string | null): { start: number; end: number; total: number } | null {
  if (!value) return null;
  const range = /bytes\s+(\d+)-(\d+)\/(\d+|\*)/i.exec(value);
  if (range) return { start: Number(range[1]), end: Number(range[2]), total: range[3] === '*' ? 0 : Number(range[3]) };
  const total = /bytes\s+\*\/(\d+)/i.exec(value);
  return total ? { start: 0, end: 0, total: Number(total[1]) } : null;
}

async function writeResponse(
  response: Response,
  handle: FileSystemFileHandle,
  start: number,
  signal: AbortSignal,
  onWritten?: (position: number) => void,
): Promise<number> {
  if (!response.body) throw new Error('服务器没有返回媒体数据');
  const reader = response.body.getReader();
  const writable = await handle.createWritable({ keepExistingData: start > 0 });
  let position = start;
  let failure: unknown = null;
  let probe: Uint8Array<ArrayBuffer> | null = start === 0 ? new Uint8Array() : null;
  let speedWindowStarted = performance.now();
  let speedWindowBytes = 0;

  const readChunk = (): Promise<ReadableStreamReadResult<Uint8Array<ArrayBuffer>>> => new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error: unknown, value?: ReadableStreamReadResult<Uint8Array<ArrayBuffer>>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      if (error) reject(error);
      else resolve(value!);
    };
    const onAbort = () => finish(abortError());
    const timer = setTimeout(() => finish(new DOMException('媒体服务器传输超时', 'TimeoutError')), STALL_TIMEOUT);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) {
      onAbort();
      return;
    }
    reader.read().then(
      (value) => finish(null, value),
      (error) => finish(error),
    );
  });

  try {
    while (true) {
      if (signal.aborted) throw abortError();
      const { done, value } = await readChunk();
      if (done) break;
      if (!value.byteLength) continue;
      speedWindowBytes += value.byteLength;
      const elapsed = performance.now() - speedWindowStarted;
      if (elapsed >= SLOW_WINDOW) {
        if (speedWindowBytes < SLOW_WINDOW_BYTES) throw new DOMException('媒体服务器持续低速', 'TimeoutError');
        speedWindowStarted = performance.now();
        speedWindowBytes = 0;
      }
      let data = value;
      if (probe) {
        const joined = new Uint8Array(probe.byteLength + value.byteLength);
        joined.set(probe);
        joined.set(value, probe.byteLength);
        if (joined.byteLength < 8) {
          probe = joined;
          continue;
        }
        const box = String.fromCharCode(...joined.subarray(4, 8));
        if (!['ftyp', 'styp', 'moov', 'moof', 'free', 'skip', 'wide'].includes(box)) {
          throw new Error('媒体服务器返回的内容不是有效的 MP4 分段');
        }
        probe = null;
        data = joined;
      }
      await writable.write({ type: 'write', position, data });
      position += data.byteLength;
      onWritten?.(position);
    }
  } catch (error) {
    failure = error;
    await reader.cancel().catch(() => {});
  }
  try {
    await writable.close();
  } catch (error) {
    if (!failure) failure = error;
  }
  if (failure) throw failure;
  return position;
}

interface TransferContext {
  task: DownloadTask;
  signal: AbortSignal;
  onProgress: Progress;
  startProgress: number;
  endProgress: number;
  baseDownloaded: number;
  estimatedTotal: number;
}

async function transferStream(
  context: TransferContext,
  name: string,
  initial: MediaStream,
  refresh: () => Promise<MediaStream>,
): Promise<File> {
  const { task, signal, onProgress } = context;
  const directory = await taskDirectory(task.id);
  const handle = await directory.getFileHandle(name, { create: true });
  let stream = initial;
  let offset = (await handle.getFile()).size;
  let total = 0;
  await requireMediaPermission(originsFromUrls(stream.urls));
  let urls = await rankStreamUrls(stream.urls, signal);
  let failures = 0;
  let failureFloor = offset;
  let lastReport = 0;
  let candidate = 0;

  const recordProgress = (position: number) => {
    if (position - failureFloor >= 1024 * 1024) {
      failures = 0;
      failureFloor = position;
    }
  };

  const report = (force = false) => {
    const now = Date.now();
    if (!force && now - lastReport < 180) return;
    lastReport = now;
    const fraction = total > 0 ? Math.min(1, offset / total) : 0;
    onProgress({
      status: 'downloading',
      phase: `正在下载${name.startsWith('audio') ? '音频' : '视频'} · ${formatBytes(offset)}${total ? ` / ${formatBytes(total)}` : ''}`,
      progress: context.startProgress + (context.endProgress - context.startProgress) * fraction,
      downloaded: context.baseDownloaded + offset,
      total: total > 0 ? context.baseDownloaded + total : context.estimatedTotal,
    });
  };

  if (offset > 0 && total > 0 && offset >= total) return handle.getFile();
  if (offset > 0) report(true);

  while (total === 0 || offset < total) {
    if (signal.aborted) throw abortError();
    const end = total > 0 ? Math.min(total - 1, offset + CHUNK_SIZE - 1) : offset + CHUNK_SIZE - 1;
    let response: Response | null = null;
    while (!response) {
      if (signal.aborted) throw abortError();
      if (failures >= MAX_FAILURES) throw new Error('媒体服务器连续连接失败，请检查网络后重试');
      if (candidate >= urls.length) {
        stream = await refresh();
        await requireMediaPermission(originsFromUrls(stream.urls));
        urls = await rankStreamUrls(stream.urls, signal);
        candidate = 0;
        await wait(Math.min(4000, 300 * 2 ** Math.min(failures, 4)), signal);
      }
      const url = urls[candidate++];
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 60_000);
      const onAbort = () => controller.abort();
      signal.addEventListener('abort', onAbort, { once: true });
      try {
        const current = await fetch(url, {
          credentials: 'include',
          cache: 'no-store',
          redirect: 'follow',
          headers: { Range: `bytes=${offset}-${end}` },
          signal: controller.signal,
        });
        if (current.status === 206 || (current.status === 200 && offset === 0)) {
          candidate--;
          response = current;
          break;
        }
        if (current.status === 416) {
          const range = parseContentRange(current.headers.get('Content-Range'));
          if (range?.total && offset >= range.total) {
            total = range.total;
            report(true);
            return handle.getFile();
          }
        }
        await current.body?.cancel().catch(() => {});
        if (current.status === 200 && offset > 0) {
          if (candidate >= urls.length) {
            offset = 0;
            failures = 0;
            failureFloor = 0;
            candidate = 0;
          }
          continue;
        }
        if ([401, 403, 404, 410, 412, 429].includes(current.status) || current.status >= 500) {
          failures++;
          continue;
        }
        throw new Error(`媒体服务器返回 HTTP ${current.status}`);
      } catch (error) {
        if (signal.aborted) throw abortError();
        if (error instanceof Error && error.message.startsWith('媒体服务器返回')) throw error;
        failures++;
        if (timedOut) await wait(250, signal);
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
      }
    }

    const range = parseContentRange(response.headers.get('Content-Range'));
    const headerLength = Number(response.headers.get('Content-Length'));
    if (response.status === 206 && range) {
      if (range.start !== offset) {
        await response.body?.cancel().catch(() => {});
        throw new Error('媒体服务器返回了不匹配的分段范围');
      }
      if (range.total) total = range.total;
      else if (!total && headerLength > 0) total = offset + headerLength;
    } else if (response.status === 200) {
      if (headerLength > 0) total = headerLength;
      else total = 0;
    }
    const before = offset;
    try {
      const next = await writeResponse(response, handle, offset, signal, (position) => {
        offset = position;
        recordProgress(position);
        report();
      });
      offset = next;
      report(true);
    } catch (error) {
      const persisted = (await handle.getFile()).size;
      offset = Math.max(before, persisted);
      recordProgress(offset);
      if (signal.aborted) throw abortError();
      if (error instanceof DOMException && (error.name === 'QuotaExceededError' || error.name === 'NotAllowedError')) throw error;
      failures++;
      candidate = (candidate + 1) % urls.length;
      continue;
    }
  }
  return handle.getFile();
}

function outputName(task: DownloadTask): string {
  return outputFilename({
    title: task.title,
    page: task.page,
    partTitle: task.partTitle,
    multipleParts: task.multipleParts,
    extension: task.mode === 'audio' ? 'm4a' : 'mp4',
  });
}

export async function buildDownload(
  task: DownloadTask,
  signal: AbortSignal,
  onProgress: Progress,
): Promise<BuiltArtifact> {
  signal.throwIfAborted();
  onProgress({ status: 'downloading', phase: '正在解析最新播放地址', progress: 1, downloaded: 0, total: 0 });
  const resolved = await resolveMedia(task.bvid, task.cid, signal);
  const formats = resolved.formats;
  await requireMediaPermission(mediaOriginsFromFormats(formats));
  const filename = outputName(task);

  if (task.mode === 'direct') {
    const progressive = formats.progressive[0];
    if (!progressive || formats.progressive.length !== 1 || progressive.mimeType === 'video/x-flv') {
      throw new Error('这个视频只提供旧版 FLV 或多段流，当前版本无法无损封装，请切换清晰度后重试');
    }
    const file = await transferStream({
      task,
      signal,
      onProgress,
      startProgress: 2,
      endProgress: 92,
      baseDownloaded: 0,
      estimatedTotal: progressive.size,
    }, 'video.mp4', progressive, async () => {
      const fresh = await getPlayFormats(task.bvid, task.cid, signal);
      const next = fresh.progressive[0];
      if (!next || next.mimeType === 'video/x-flv') throw new Error('下载地址已过期，且没有可用的 MP4 地址');
      return next;
    });
    return { file, filename };
  }

  const estimatedTotal = progressTotal(task, formats);
  let baseDownloaded = 0;
  let videoFile: File | undefined;
  let audioFile: File | undefined;
  const partCount = task.mode === 'merged' ? 2 : 1;
  const downloadEnd = 82;

  if (task.mode !== 'audio') {
    const initial = streamFromFormats(formats, task, 'video');
    const end = partCount === 2 ? 43 : downloadEnd;
    videoFile = await transferStream({
      task,
      signal,
      onProgress,
      startProgress: 2,
      endProgress: end,
      baseDownloaded,
      estimatedTotal,
    }, 'video.m4s', initial, async () => streamFromFormats(await getPlayFormats(task.bvid, task.cid, signal), task, 'video'));
    baseDownloaded = videoFile.size;
  }

  if (task.mode !== 'video') {
    const initial = streamFromFormats(formats, task, 'audio');
    audioFile = await transferStream({
      task,
      signal,
      onProgress,
      startProgress: task.mode === 'merged' ? 43 : 2,
      endProgress: downloadEnd,
      baseDownloaded,
      estimatedTotal,
    }, 'audio.m4s', initial, async () => streamFromFormats(await getPlayFormats(task.bvid, task.cid, signal), task, 'audio'));
  }

  signal.throwIfAborted();
  onProgress({
    status: 'muxing',
    phase: task.mode === 'merged' ? '正在无损合并音视频轨' : task.mode === 'audio' ? '正在无损整理音频文件' : '正在无损整理视频文件',
    progress: 84,
    downloaded: (videoFile?.size ?? 0) + (audioFile?.size ?? 0),
    total: (videoFile?.size ?? 0) + (audioFile?.size ?? 0),
  });
  const directory = await taskDirectory(task.id);
  const outputHandle = await directory.getFileHandle(filename, { create: true });
  const writable = await outputHandle.createWritable();
  const target = new StreamTarget(new WritableStream({
    async write(chunk) {
      await writable.write({ type: 'write', position: chunk.position, data: chunk.data });
    },
    async close() {
      await writable.close();
    },
    async abort(reason) {
      await writable.abort(reason).catch(() => {});
    },
  }), { chunked: true, chunkSize: 8 * 1024 * 1024 });
  await remuxToTarget({ video: videoFile, audio: audioFile }, target, (fraction) => {
    onProgress({
      status: 'muxing',
      phase: '正在无损合并音视频轨',
      progress: 84 + 14 * fraction,
      downloaded: (videoFile?.size ?? 0) + (audioFile?.size ?? 0),
      total: (videoFile?.size ?? 0) + (audioFile?.size ?? 0),
    });
  }, signal);
  return { file: await outputHandle.getFile(), filename };
}

