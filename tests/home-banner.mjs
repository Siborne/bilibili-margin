import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { installMocks } from './mocks.mjs';

const ext = resolve(process.env.SMOKE_EXT || 'dist'), out = resolve(process.env.SMOKE_OUT || 'tests/artifacts/home-banner');
mkdirSync(out, { recursive: true });
const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'margin-home-banner-')), {
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chromium' }),
  headless: true,
  viewport: { width: 1440, height: 1000 },
  args: ['--headless=new', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
const requests = [], errors = [];
try {
  await installMocks(context, (url) => {
    if (!url.includes('/x/web-show/page/header/v2')) return;
    requests.push(url);
    return {
      code: 0,
      data: {
        id: 846,
        style: 2,
        name: '点击进入年度报告',
        pic: 'http://i0.hdslb.com/bfs/archive/banner.png',
        litpic: 'http://i0.hdslb.com/bfs/archive/logo.png',
        url: '//www.bilibili.com/blackboard/era/tm2026.html?navhide=1',
      },
    };
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const seed = (patch) => worker.evaluate(async (p) => {
    const key = 'margin:settings';
    const current = (await chrome.storage.local.get(key))[key] ?? {};
    await chrome.storage.local.set({ [key]: { ...current, intro: false, footprint: false, weather: false, bg: { mode: 'off' }, ...p } });
  }, patch);
  await seed({ homeBanner: false, homeSeasonLogo: false });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('https://www.bilibili.com/');
  await page.locator('#margin-root .home-grid').waitFor();
  assert.equal(requests.length, 0, 'disabled banner and logo must not fetch header data');
  assert.equal(await page.locator('#margin-root .native-banner').count(), 0);
  assert.equal(await page.locator('#margin-root .brand .tv').isVisible(), true);

  await page.locator('#margin-root .top [aria-label="设置"]').click();
  await page.getByRole('tab', { name: '首页', exact: true }).click();
  const bannerToggle = page.getByRole('switch', { name: 'B 站首页 Banner', exact: true });
  const logoToggle = page.getByRole('switch', { name: 'B 站季节 Logo', exact: true });
  assert.equal(await bannerToggle.getAttribute('aria-checked'), 'false');
  assert.equal(await logoToggle.getAttribute('aria-checked'), 'false');

  await bannerToggle.click();
  const banner = page.locator('#margin-root .native-banner');
  await banner.waitFor();
  assert.equal(requests.length, 1);
  assert.equal(await banner.locator('.native-banner-title').textContent(), '点击进入年度报告');
  assert.equal(await banner.locator('.native-banner-title').getAttribute('href'), 'https://www.bilibili.com/blackboard/era/tm2026.html?navhide=1');
  assert.equal(await banner.locator('.native-banner-link').getAttribute('href'), 'https://www.bilibili.com/blackboard/era/tm2026.html?navhide=1');
  assert.equal(await banner.locator('.native-banner-media img').getAttribute('src'), 'https://i0.hdslb.com/bfs/archive/banner.png@3840w_360h_1c');
  assert.equal(await banner.locator('.native-banner-logo').count(), 0);
  const layout = await page.evaluate(() => {
    const root = document.querySelector('#margin-root').shadowRoot;
    const bannerRect = root.querySelector('.native-banner').getBoundingClientRect();
    const headerRect = root.querySelector('.top').getBoundingClientRect();
    const app = root.querySelector('.app');
    const headerStyle = getComputedStyle(root.querySelector('.top'));
    const brandStyle = getComputedStyle(root.querySelector('.brand'));
    return {
      bannerTop: bannerRect.top,
      bannerBottom: bannerRect.bottom,
      headerTop: headerRect.top,
      headerBottom: headerRect.bottom,
      bannerHeight: bannerRect.height,
      overflow: app.scrollWidth > app.clientWidth + 1,
      overlay: app.classList.contains('banner-over') && app.classList.contains('has-native-banner'),
      headerPointer: headerStyle.pointerEvents,
      brandVisibility: brandStyle.visibility,
    };
  });
  assert(layout.bannerHeight > 100, 'banner should keep a visible height');
  assert(Math.abs(layout.bannerTop - layout.headerTop) < 1, 'MARGIN top bar should overlay the banner top');
  assert(layout.bannerBottom >= layout.headerBottom - 1, 'banner should sit behind the top bar, not below it');
  assert.equal(layout.overflow, false, 'banner must not cause horizontal overflow');
  assert.equal(layout.overlay, true, 'banner overlay state should be active at the top of the page');
  assert.equal(layout.headerPointer, 'none', 'empty top bar space should pass clicks through to the banner');
  assert.equal(layout.brandVisibility, 'hidden', 'MARGIN TV should hide while the native banner is under the top bar');
  assert.equal(await page.locator('#margin-root .brand .tv').isVisible(), false);

  await logoToggle.click();
  const bannerLogo = banner.locator('.native-banner-logo img');
  await bannerLogo.waitFor();
  assert.equal(await bannerLogo.getAttribute('src'), 'https://i0.hdslb.com/bfs/archive/logo.png');
  assert.equal(requests.length, 1, 'toggling the logo should reuse the fetched header data');

  await bannerToggle.click();
  await banner.waitFor({ state: 'detached' });
  const brandLogo = page.locator('#margin-root .brand .brand-season-logo');
  await brandLogo.waitFor();
  assert.equal(await brandLogo.getAttribute('src'), 'https://i0.hdslb.com/bfs/archive/logo.png');
  assert.equal(await page.locator('#margin-root .brand .tv').isVisible(), false);
  assert.equal(requests.length, 1);

  await logoToggle.click();
  await brandLogo.waitFor({ state: 'detached' });
  assert.equal(await page.locator('#margin-root .brand .tv').isVisible(), true);

  await seed({ homeBanner: true, homeSeasonLogo: true });
  await page.reload();
  await page.locator('#margin-root .native-banner').waitFor();
  await page.locator('#margin-root .native-banner .native-banner-logo img').waitFor();
  await page.screenshot({ path: join(out, 'home-banner.png') });

  await page.evaluate(() => {
    const app = document.querySelector('#margin-root').shadowRoot.querySelector('.app');
    app.scrollTop = 900;
    app.dispatchEvent(new Event('scroll'));
  });
  await page.waitForFunction(() => !document.querySelector('#margin-root').shadowRoot.querySelector('.app').classList.contains('banner-over'));
  assert.equal(await page.locator('#margin-root .brand .tv').isVisible(), true, 'MARGIN TV should return after scrolling past the banner');
  assert.equal(await page.locator('#margin-root .top').evaluate(el => getComputedStyle(el).pointerEvents), 'auto', 'top bar should restore pointer events after leaving the banner');
  await page.evaluate(() => {
    const app = document.querySelector('#margin-root').shadowRoot.querySelector('.app');
    app.scrollTop = 0;
    app.dispatchEvent(new Event('scroll'));
  });
  await page.waitForFunction(() => document.querySelector('#margin-root').shadowRoot.querySelector('.app').classList.contains('banner-over'));
  assert.equal(await page.locator('#margin-root .brand .tv').isVisible(), false);

  await context.route('**/x/web-show/page/header/v2*', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ code: -500, message: 'temporary' }),
  }));
  await context.route('https://www.bilibili.com/', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><html><head><meta charset="utf-8"><title>bilibili</title></head><body><div id="app">
      <div class="bili-header__banner">
        <picture class="v-img banner-img" id="bili-header-banner-img"><img src="//i0.hdslb.com/bfs/archive/dom-banner.png@3840w_360h_1c"></picture>
        <div class="header-banner__inner">
          <a class="inner-logo" href="//www.bilibili.com"><picture><img src="//i0.hdslb.com/bfs/archive/dom-logo.png"></picture></a>
          <a class="head-title" href="//www.bilibili.com/blackboard/dom">原版 SSR 活动</a>
        </div>
        <a class="banner-link" href="//www.bilibili.com/blackboard/dom"></a>
      </div>
    </div></body></html>`,
  }));
  await page.goto('https://www.bilibili.com/');
  const fallback = page.locator('#margin-root .native-banner');
  await fallback.waitFor();
  assert.equal(await fallback.locator('.native-banner-media img').getAttribute('src'), 'https://i0.hdslb.com/bfs/archive/dom-banner.png@3840w_360h_1c');
  assert.equal(await fallback.locator('.native-banner-title').textContent(), '原版 SSR 活动');
  assert.equal(await fallback.locator('.native-banner-logo img').getAttribute('src'), 'https://i0.hdslb.com/bfs/archive/dom-logo.png');
  assert.deepEqual(errors, []);
  console.log('PASS home banner overlays, sticky top bar glass handoff, seasonal logo toggles, persistence and DOM fallback');
} finally {
  await context.close();
}
