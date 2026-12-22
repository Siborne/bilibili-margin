/** B 站首页原版 Header 数据（Banner 图、活动入口、季节 Logo），公开接口，无需登录。 */
import { getJSON, https } from './http';

export interface HomeBannerData {
  name: string;
  pic: string;
  litpic: string;
  url: string;
}

const imageUrl = (value: unknown): string => {
  const url = https(value);
  return /^https:\/\//i.test(url) ? url : '';
};

const linkUrl = (value: unknown): string => {
  const url = https(value);
  return /^https:\/\//i.test(url) || url.startsWith('/') ? url : '';
};

export function normalizeHomeBanner(raw: unknown): HomeBannerData | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  const pic = imageUrl(item.pic);
  const litpic = imageUrl(item.litpic);
  if (!pic && !litpic) return null;
  const name = typeof item.name === 'string' ? item.name.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
  return { name, pic, litpic, url: linkUrl(item.url) };
}

export async function fetchHomeBanner(): Promise<HomeBannerData | null> {
  return normalizeHomeBanner(await getJSON<unknown>('/x/web-show/page/header/v2'));
}
