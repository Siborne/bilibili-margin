/**
 * 首页可选的 B 站原版元素（GitHub #357）：顶部 Banner（图 + 活动入口）和季节 Logo。
 * Banner 数据和原版页面同源；只在用户打开任一开关时请求，接口失败时回退到被隐藏的原版 DOM。
 */
import { fetchHomeBanner, type HomeBannerData } from '../api/home-banner';
import { https } from '../api/http';
import { h } from '../dom';

export type { HomeBannerData } from '../api/home-banner';

let cachedApi: HomeBannerData | null = null;
let pending: Promise<HomeBannerData | null> | null = null;

const httpsMedia = (value: unknown): string => {
  const url = https(value);
  return /^https:\/\//i.test(url) ? url : '';
};

const httpsLink = (value: unknown): string => {
  const url = https(value);
  return /^https:\/\//i.test(url) || url.startsWith('/') ? url : '';
};

function readNativeBannerDom(): HomeBannerData | null {
  const banner = document.querySelector('.bili-header__banner');
  if (!banner) return null;
  const image = banner.querySelector<HTMLImageElement>('#bili-header-banner-img img, picture img');
  const logo = banner.querySelector<HTMLImageElement>('.inner-logo img');
  const title = banner.querySelector<HTMLElement>('.head-title');
  const link = banner.querySelector<HTMLAnchorElement>('.head-title, .banner-link');
  const pic = httpsMedia(image?.currentSrc || image?.getAttribute('src') || '');
  const litpic = httpsMedia(logo?.currentSrc || logo?.getAttribute('src') || '');
  if (!pic && !litpic) return null;
  const name = (title?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  return { name, pic, litpic, url: httpsLink(link?.getAttribute('href') || '') };
}

function waitForNativeBanner(): Promise<HomeBannerData | null> {
  const now = readNativeBannerDom();
  if (now || document.readyState !== 'loading') return Promise.resolve(now);
  return new Promise((resolve) => {
    let settled = false;
    let timer = 0;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      document.removeEventListener('DOMContentLoaded', finish);
      resolve(readNativeBannerDom());
    };
    timer = window.setTimeout(finish, 2500);
    document.addEventListener('DOMContentLoaded', finish, { once: true });
  });
}

export function loadHomeBanner(): Promise<HomeBannerData | null> {
  if (cachedApi) return Promise.resolve(cachedApi);
  if (pending) return pending;
  const run = (async (): Promise<HomeBannerData | null> => {
    try {
      const data = await fetchHomeBanner();
      if (data) {
        cachedApi = data;
        return data;
      }
    } catch { /* fall back to the SSR DOM */ }
    return waitForNativeBanner();
  })();
  pending = run;
  void run.then(
    () => { if (pending === run) pending = null; },
    () => { if (pending === run) pending = null; },
  );
  return run;
}

function bannerPicture(pic: string, alt: string): HTMLElement {
  const resizable =
    /^https:\/\/[^/]*\.hdslb\.com\/bfs\/(?:archive|banner)\//i.test(pic) && !pic.includes('@');
  const img = h('img', {
    src: resizable ? `${pic}@3840w_360h_1c` : pic,
    alt,
    loading: 'eager',
    decoding: 'async',
  }) as HTMLImageElement;
  if (resizable) img.addEventListener('error', () => { img.src = pic; }, { once: true });
  const sources = resizable ? [
    h('source', { srcset: `${pic}@3840w_360h_1c.avif`, type: 'image/avif', referrerpolicy: 'no-referrer' }),
    h('source', { srcset: `${pic}@3840w_360h_1c.webp`, type: 'image/webp', referrerpolicy: 'no-referrer' }),
  ] : [];
  return h('picture', { class: 'native-banner-media' }, ...sources, img);
}

export function createNativeBanner(data: HomeBannerData, showLogo: boolean): HTMLElement {
  const label = data.name || 'B 站首页 Banner';
  const logo = showLogo && data.litpic
    ? h('a', { class: 'native-banner-logo', href: 'https://www.bilibili.com/', 'aria-label': '哔哩哔哩首页' },
        h('img', { src: data.litpic, alt: 'bilibili', loading: 'eager', decoding: 'async' }))
    : null;
  const title = data.name
    ? (data.url
      ? h('a', { class: 'native-banner-title', href: data.url, target: '_blank' }, data.name)
      : h('span', { class: 'native-banner-title' }, data.name))
    : null;
  const overlay = data.url
    ? h('a', { class: 'native-banner-link', href: data.url, target: '_blank', 'aria-label': label })
    : null;
  return h('section', { class: 'native-banner', 'aria-label': 'B 站首页 Banner' },
    bannerPicture(data.pic, label),
    h('div', { class: 'native-banner-inner' }, logo, title),
    overlay,
  );
}

export function syncSeasonBrand(brand: Element | null, data: HomeBannerData | null, show: boolean): void {
  if (!brand) return;
  const src = show ? data?.litpic ?? '' : '';
  const existing = brand.querySelector<HTMLImageElement>('.brand-season-logo');
  if (!src) {
    existing?.remove();
    brand.classList.remove('has-season-logo');
    return;
  }
  let img = existing;
  if (!img) {
    img = h('img', { class: 'brand-season-logo', alt: 'bilibili', loading: 'eager', decoding: 'async' }) as HTMLImageElement;
    brand.append(img);
  }
  if (img.getAttribute('src') !== src) img.src = src;
  brand.classList.add('has-season-logo');
}
