import { md5 } from '../shared/md5';
import { selectFormats, type MediaFormats, type RawPlayInfo } from './format';

const API = 'https://api.bilibili.com';
const MIXIN = [46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52];

interface ApiResponse<T> {
  code: number;
  message?: string;
  data?: T;
  result?: string;
}

export interface VideoInfo {
  bvid: string;
  aid: number;
  cid: number;
  title: string;
  owner: string;
  cover: string;
  duration: number;
  pages: { cid: number; page: number; title: string; duration: number }[];
}

export interface ResolvedMedia {
  info: VideoInfo;
  cid: number;
  formats: MediaFormats;
}

let mixinPromise: Promise<string> | null = null;

async function apiJson<T>(url: string, signal?: AbortSignal): Promise<ApiResponse<T>> {
  const response = await fetch(url, { credentials: 'include', signal, cache: 'no-store' });
  if (!response.ok) throw new Error(`B 站接口请求失败（HTTP ${response.status}）`);
  return response.json() as Promise<ApiResponse<T>>;
}

async function mixinKey(signal?: AbortSignal): Promise<string> {
  if (!mixinPromise) {
    mixinPromise = apiJson<{ wbi_img?: { img_url?: string; sub_url?: string } }>(`${API}/x/web-interface/nav`, signal)
      .then((body) => {
        const image = body.data?.wbi_img?.img_url;
        const sub = body.data?.wbi_img?.sub_url;
        if (!image || !sub) throw new Error('B 站签名信息暂时不可用，请稍后重试');
        const name = (value: string) => value.slice(value.lastIndexOf('/') + 1).split('.')[0];
        const raw = name(image) + name(sub);
        return MIXIN.map((index) => raw[index]).join('').slice(0, 32);
      })
      .catch((error) => {
        mixinPromise = null;
        throw error;
      });
  }
  return mixinPromise;
}

async function wbi<T>(path: string, params: Record<string, string | number>, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; attempt < 2; attempt++) {
    signal?.throwIfAborted();
    const key = await mixinKey(signal);
    signal?.throwIfAborted();
    const values: Record<string, string> = {
      ...Object.fromEntries(Object.entries(params).map(([name, value]) => [name, String(value)])),
      wts: String(Math.round(Date.now() / 1000)),
    };
    const query = Object.keys(values).sort()
      .map((name) => `${encodeURIComponent(name)}=${encodeURIComponent(values[name].replace(/[!'()*]/g, ''))}`)
      .join('&');
    const body = await apiJson<T>(`${API}${path}?${query}&w_rid=${md5(query + key)}`, signal);
    if (body.code === -403 && attempt === 0) {
      mixinPromise = null;
      continue;
    }
    if (body.code !== 0 || !body.data) throw new Error(body.message || `B 站播放接口返回错误（${body.code}）`);
    return body.data;
  }
  throw new Error('B 站请求签名校验失败，请重试');
}

export function bvidFromInput(value: string): string | null {
  const text = value.trim();
  const direct = /^BV[0-9A-Za-z]{10}$/.exec(text);
  if (direct) return direct[0];
  const match = /(?:^|[/=])(BV[0-9A-Za-z]{10})(?:[/?#&]|$)/i.exec(text);
  return match ? match[1].replace(/^bv/i, 'BV') : null;
}

export function pageFromInput(value: string): number | undefined {
  const match = /[?&]p=(\d+)/i.exec(value);
  const page = match ? Number(match[1]) : NaN;
  return Number.isInteger(page) && page > 0 ? page : undefined;
}

export async function getVideoInfo(value: string, signal?: AbortSignal): Promise<VideoInfo> {
  const bvid = bvidFromInput(value);
  if (!bvid) throw new Error('没有识别到 BV 号，请从普通视频播放页打开');
  const body = await apiJson<{
    bvid?: string;
    aid?: number;
    cid?: number;
    title?: string;
    duration?: number;
    pic?: string;
    owner?: { name?: string };
    pages?: { cid?: number; page?: number; part?: string; duration?: number }[];
  }>(`${API}/x/web-interface/view?bvid=${bvid}`, signal);
  if (body.code !== 0 || !body.data) throw new Error(body.message || `读取视频信息失败（${body.code}）`);
  const data = body.data;
  const pages = (data.pages ?? []).flatMap((page) => page.cid && page.page ? [{
    cid: page.cid,
    page: page.page,
    title: page.part || `第 ${page.page} P`,
    duration: Number(page.duration) || 0,
  }] : []);
  if (!data.bvid || !data.cid || !data.title) throw new Error('这个视频没有可下载的普通分 P 信息');
  return {
    bvid: data.bvid,
    aid: Number(data.aid) || 0,
    cid: Number(data.cid),
    title: data.title,
    owner: data.owner?.name || '',
    cover: String(data.pic || '').replace(/^http:/, 'https:'),
    duration: Number(data.duration) || 0,
    pages: pages.length ? pages : [{ cid: Number(data.cid), page: 1, title: data.title, duration: Number(data.duration) || 0 }],
  };
}

export async function getPlayFormats(bvid: string, cid: number, signal?: AbortSignal): Promise<MediaFormats> {
  const data = await wbi<RawPlayInfo>('/x/player/wbi/playurl', {
    bvid,
    cid,
    qn: 127,
    fnval: 4048,
    fnver: 0,
    fourk: 1,
    platform: 'pc',
    high_quality: 1,
    try_look: 1,
  }, signal);
  return selectFormats(data);
}

export async function resolveMedia(value: string, cid?: number, signal?: AbortSignal): Promise<ResolvedMedia> {
  const info = await getVideoInfo(value, signal);
  let selectedCid = info.cid;
  if (cid) {
    if (!info.pages.some((page) => page.cid === cid)) {
      throw new Error('原分 P 已不存在，请在下载中心重新选择分 P 后重试');
    }
    selectedCid = cid;
  }
  const formats = await getPlayFormats(info.bvid, selectedCid, signal);
  return { info, cid: selectedCid, formats };
}
