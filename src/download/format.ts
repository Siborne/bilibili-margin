export interface RawStream {
  id?: number;
  baseUrl?: string;
  base_url?: string;
  backupUrl?: string[];
  backup_url?: string[];
  bandwidth?: number;
  mimeType?: string;
  mime_type?: string;
  codecs?: string;
  codecid?: number;
  width?: number;
  height?: number;
  frameRate?: string | number;
  frame_rate?: string;
}

export interface RawPlayInfo {
  quality?: number;
  timelength?: number;
  accept_quality?: number[];
  accept_description?: string[];
  support_formats?: { quality?: number; new_description?: string; display_desc?: string; description?: string }[];
  dash?: {
    duration?: number;
    video?: RawStream[];
    audio?: RawStream[];
    dolby?: { audio?: RawStream[] | null };
    flac?: { audio?: RawStream | null };
  };
  durl?: {
    url?: string;
    backup_url?: string[] | null;
    length?: number;
    size?: number;
    format?: string;
  }[];
}

export interface MediaStream {
  id: number;
  urls: string[];
  mimeType: string;
  codecs: string;
  bandwidth: number;
  width: number;
  height: number;
  frameRate: number;
  codecid: number;
  size: number;
}

export interface QualityOption {
  id: number;
  label: string;
  height: number;
  frameRate: number;
  codecs: string;
  codecLabel: string;
  bandwidth: number;
  stream: MediaStream;
}

export interface MediaFormats {
  duration: number;
  qualities: QualityOption[];
  audios: MediaStream[];
  progressive: MediaStream[];
}

const formatNames: Record<number, string> = {
  127: '8K', 126: '杜比视界', 125: 'HDR', 120: '4K', 116: '1080P 高码率', 112: '1080P+',
  80: '1080P', 74: '720P 高帧率', 64: '720P', 32: '480P', 16: '360P', 6: '240P',
};

export function httpsUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value, 'https://www.bilibili.com/');
    if (url.protocol === 'http:') url.protocol = 'https:';
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

function uniqueUrls(values: unknown[]): string[] {
  const out: string[] = [];
  for (const value of values) {
    const url = httpsUrl(value);
    if (url && !out.includes(url)) out.push(url);
  }
  return out;
}

function numeric(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function normalizeStream(raw: RawStream): MediaStream | null {
  const urls = uniqueUrls([
    raw.baseUrl,
    raw.base_url,
    ...(raw.backupUrl ?? []),
    ...(raw.backup_url ?? []),
  ]);
  if (!urls.length) return null;
  const frameRate = typeof raw.frameRate === 'number'
    ? raw.frameRate
    : Number.parseFloat(String(raw.frameRate ?? raw.frame_rate ?? '').split('/')[0]);
  return {
    id: numeric(raw.id),
    urls,
    mimeType: String(raw.mimeType ?? raw.mime_type ?? ''),
    codecs: String(raw.codecs ?? ''),
    bandwidth: numeric(raw.bandwidth),
    width: numeric(raw.width),
    height: numeric(raw.height),
    frameRate: Number.isFinite(frameRate) ? frameRate : 0,
    codecid: numeric(raw.codecid),
    size: 0,
  };
}

function codecKind(codecs: string): string {
  const value = codecs.toLowerCase();
  if (value.includes('avc1')) return 'avc';
  if (value.includes('hev1') || value.includes('hvc1')) return 'hevc';
  if (value.includes('av01')) return 'av1';
  if (value.includes('vp09')) return 'vp9';
  if (value.includes('mp4a')) return 'aac';
  if (value.includes('ec-3')) return 'eac3';
  if (value.includes('ac-3')) return 'ac3';
  if (value.includes('flac')) return 'flac';
  if (value.includes('opus')) return 'opus';
  return value.split('.')[0] || '未知编码';
}

export function codecLabel(codecs: string): string {
  const kind = codecKind(codecs);
  return ({ avc: 'AVC', hevc: 'HEVC', av1: 'AV1', vp9: 'VP9', aac: 'AAC', eac3: 'E-AC-3', ac3: 'AC-3', flac: 'FLAC', opus: 'Opus' } as Record<string, string>)[kind] ?? kind.toUpperCase();
}

function withSize(stream: MediaStream, duration: number): MediaStream {
  return { ...stream, size: stream.bandwidth && duration ? Math.round(stream.bandwidth * duration / 8) : 0 };
}

function preferredVideo(streams: MediaStream[]): MediaStream[] {
  const rank = (stream: MediaStream): number => {
    const kind = codecKind(stream.codecs);
    return kind === 'avc' ? 0 : kind === 'hevc' ? 1 : kind === 'av1' ? 2 : kind === 'vp9' ? 3 : 4;
  };
  return [...streams].sort((a, b) => rank(a) - rank(b) || b.bandwidth - a.bandwidth);
}

export function selectFormats(info: RawPlayInfo): MediaFormats {
  const duration = Math.max(0, numeric(info.dash?.duration)) || Math.max(0, numeric(info.timelength) / 1000);
  const labels = new Map<number, string>();
  (info.support_formats ?? []).forEach((format, index) => {
    if (!format.quality) return;
    const label = format.new_description || format.display_desc || format.description || formatNames[format.quality]
      || info.accept_description?.[info.accept_quality?.indexOf(format.quality) ?? -1];
    if (label) labels.set(format.quality, label);
  });

  const grouped = new Map<number, MediaStream[]>();
  for (const raw of info.dash?.video ?? []) {
    const stream = normalizeStream(raw);
    if (!stream?.id) continue;
    const list = grouped.get(stream.id) ?? [];
    list.push(withSize(stream, duration));
    grouped.set(stream.id, list);
  }

  const qualities = [...grouped.entries()].map(([id, streams]): QualityOption => {
    const stream = preferredVideo(streams)[0];
    return {
      id,
      label: labels.get(id) || formatNames[id] || `${stream.height || '未知'}P`,
      height: stream.height,
      frameRate: stream.frameRate,
      codecs: stream.codecs,
      codecLabel: codecLabel(stream.codecs),
      bandwidth: stream.bandwidth,
      stream,
    };
  }).sort((a, b) => b.height - a.height || b.frameRate - a.frameRate || b.bandwidth - a.bandwidth);

  const rawAudios = [
    ...(info.dash?.audio ?? []),
    ...(info.dash?.dolby?.audio ?? []),
    ...(info.dash?.flac?.audio ? [info.dash.flac.audio] : []),
  ];
  const audios = rawAudios
    .map(normalizeStream)
    .filter((stream): stream is MediaStream => !!stream)
    .map((stream) => withSize(stream, duration))
    .sort((a, b) => {
      const rank = (stream: MediaStream): number => codecKind(stream.codecs) === 'aac' ? 0 : codecKind(stream.codecs) === 'flac' ? 1 : 2;
      return rank(a) - rank(b) || b.bandwidth - a.bandwidth;
    });

  const progressive = (info.durl ?? []).map((part, index): MediaStream | null => {
    const urls = uniqueUrls([part.url, ...(part.backup_url ?? [])]);
    if (!urls.length) return null;
    return {
      id: index,
      urls,
      mimeType: part.format === 'flv' ? 'video/x-flv' : 'video/mp4',
      codecs: '',
      bandwidth: 0,
      width: 0,
      height: 0,
      frameRate: 0,
      codecid: 0,
      size: numeric(part.size),
    };
  }).filter((stream): stream is MediaStream => !!stream);

  return { duration, qualities, audios, progressive };
}

export function defaultQualityId(qualities: QualityOption[]): number {
  if (!qualities.length) return 0;
  const compatible = qualities.filter((q) => q.height > 0 && q.height <= 1080);
  const avc = compatible.find((q) => codecKind(q.codecs) === 'avc');
  return (avc ?? compatible[0] ?? qualities[0]).id;
}

export function defaultAudio(audios: MediaStream[]): MediaStream | null {
  return audios.find((stream) => codecKind(stream.codecs) === 'aac') ?? audios[0] ?? null;
}

export function chooseQuality(qualities: QualityOption[], id: number): QualityOption | null {
  return qualities.find((quality) => quality.id === id) ?? qualities.find((quality) => quality.height === qualities.find((q) => q.id === id)?.height) ?? null;
}

export function chooseAudio(audios: MediaStream[], preferredCodecs?: string): MediaStream | null {
  if (preferredCodecs) {
    const exact = audios.find((stream) => stream.codecs === preferredCodecs);
    if (exact) return exact;
    const kind = codecKind(preferredCodecs);
    const sameKind = audios.find((stream) => codecKind(stream.codecs) === kind);
    if (sameKind) return sameKind;
  }
  return defaultAudio(audios);
}

export function safeFilename(value: string, extension: string, fallback = 'bilibili-video'): string {
  let name = value
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) name = `_${name}`;
  const encoder = new TextEncoder();
  let bytes = 0;
  let bounded = '';
  for (const char of [...(name || fallback)]) {
    const length = encoder.encode(char).length;
    if (bytes + length > 180) break;
    bounded += char;
    bytes += length;
  }
  name = bounded.trim().replace(/[. ]+$/g, '');
  return `${name || fallback}.${extension.replace(/^\./, '')}`;
}

export function outputFilename(options: {
  title: string;
  page: number;
  partTitle: string;
  multipleParts: boolean;
  extension: string;
}): string {
  const part = options.multipleParts
    ? ` - P${options.page}${options.partTitle ? ` ${options.partTitle}` : ''}`
    : '';
  return safeFilename(`${options.title}${part}`, options.extension);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '大小未知';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** index;
  return `${value >= 100 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '--:--';
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

export function downloadErrorMessage(error: unknown): string {
  if (error instanceof DOMException && (error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED')) {
    return '本地临时存储空间不足，请清理磁盘或移除未完成任务后重试';
  }
  return error instanceof Error ? error.message : String(error);
}
