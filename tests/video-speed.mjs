import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { installMocks } from './mocks.mjs';

const out = resolve(process.env.SMOKE_OUT || 'tests/artifacts/video-speed');
mkdirSync(out, { recursive: true });
const ext = resolve(process.env.SMOKE_EXT || 'dist');
const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'margin-video-speed-')), {
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chromium' }),
  headless: true,
  viewport: { width: 1440, height: 900 },
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
const checks = [];
const errors = [];

try {
  await installMocks(context);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const settings = (patch) => worker.evaluate(async (value) => {
    const key = 'margin:settings';
    const current = await chrome.storage.local.get(key);
    await chrome.storage.local.set({ [key]: { ...current[key], ...value } });
  }, patch);
  const stored = () => worker.evaluate(async () =>
    (await chrome.storage.local.get('margin:settings'))['margin:settings']);

  await settings({
    intro: false, weather: false, footprint: false, bg: { mode: 'off' },
    theme: 'light', autoWeb: false, wide: false, speedKeys: true,
  });

  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const player = document.querySelector('.bpx-player-container');
      if (!player) return;
      player.innerHTML = `
        <div class="bpx-player-primary-area" style="width:100%;height:100%">
          <div class="bpx-player-video-area" style="position:relative;width:100%;height:100%">
            <div class="bpx-player-video-wrap" style="width:100%;height:100%"><video muted playsinline></video></div>
          </div>
        </div>
        <div class="bpx-player-control-bottom-right">
          <button class="bpx-player-ctrl-playbackrate" type="button">1.0x</button>
          <button class="bpx-player-ctrl-wide" type="button">宽屏</button>
          <button class="bpx-player-ctrl-web" type="button">网页全屏</button>
        </div>`;
    }, { once: true });
  });
  await page.goto('https://www.bilibili.com/video/BV1mdxN68E7F/');
  await page.locator('#margin-watch-top .top').waitFor({ state: 'attached' });

  const button = page.locator('.bpx-player-control-bottom-right .m-speed-btn');
  const menu = page.locator('.bpx-player-container .m-speed-menu');
  const rate = () => page.locator('.bpx-player-video-wrap video').evaluate((video) => video.playbackRate);

  await button.waitFor({ state: 'visible' });
  assert.equal(await page.locator('.bpx-player-ctrl-playbackrate').isVisible(), false, 'native speed button is hidden while the custom speed menu is on');
  assert.equal(await button.getAttribute('aria-label'), '播放倍速 1×');
  assert.equal(await button.locator('.m-speed-value').textContent(), '1×');
  assert.equal(await menu.isVisible(), false);
  assert.equal(await button.evaluate((element) => {
    const wide = document.querySelector('.bpx-player-ctrl-wide');
    return element.nextElementSibling === wide;
  }), true, 'speed button sits immediately before the wide-screen button');
  checks.push('speed button mounts in the native control bar before wide screen');

  await button.click();
  await menu.waitFor({ state: 'visible' });
  assert.equal(await button.getAttribute('aria-expanded'), 'true');
  assert.equal(await menu.locator('.m-speed-option').count(), 8);
  const menuBox = await menu.boundingBox();
  const buttonBox = await button.boundingBox();
  assert(menuBox.y + menuBox.height <= buttonBox.y + 1, 'menu must sit above the speed button without covering controls');
  const optionColors = await menu.locator('.m-speed-option').first().evaluate((element) => {
    const style = getComputedStyle(element);
    return { background: style.backgroundColor, color: style.color };
  });
  assert.notEqual(optionColors.background, 'rgb(239, 239, 239)', 'option must not use the native light button background');
  assert.equal(optionColors.color, 'rgb(255, 255, 255)', 'option text must be clearly readable');
  assert.equal(await menu.locator('.m-speed-option[aria-checked="true"]').textContent(), '1×');
  assert.equal(await menu.locator('.m-speed-input').inputValue(), '1');

  await menu.getByRole('menuitemradio', { name: '1.5×', exact: true }).click();
  assert.equal(await rate(), 1.5);
  assert.equal(await button.locator('.m-speed-value').textContent(), '1.5×');
  assert.equal(await button.getAttribute('aria-label'), '播放倍速 1.5×');
  assert.equal(await menu.locator('.m-speed-option[aria-checked="true"]').textContent(), '1.5×');
  assert.equal(await page.locator('.m-voltip').textContent(), '1.5×');
  checks.push('preset selection applies the rate, marks it selected and shows the center tip');

  await menu.getByRole('button', { name: '加速 0.1 倍', exact: true }).click();
  assert.equal(await rate(), 1.6);
  await menu.getByRole('button', { name: '减速 0.1 倍', exact: true }).click();
  await menu.getByRole('button', { name: '减速 0.1 倍', exact: true }).click();
  assert.equal(await rate(), 1.4);
  assert.equal(await button.locator('.m-speed-value').textContent(), '1.4×');
  checks.push('fine +/- controls adjust by 0.1x');

  const custom = menu.locator('.m-speed-input');
  await custom.fill('2.35');
  await custom.press('Enter');
  assert.equal(await rate(), 2.35);
  assert.equal(await button.locator('.m-speed-value').textContent(), '2.35×');
  await custom.fill('99');
  await custom.press('Enter');
  assert.equal(await rate(), 16);
  assert.equal(await button.locator('.m-speed-value').textContent(), '16×');
  await custom.fill('0');
  await custom.press('Enter');
  assert.equal(await rate(), 0.1);
  checks.push('custom input applies decimals and clamps to 0.1x–16x');

  await menu.getByRole('button', { name: '恢复 1×', exact: true }).click();
  assert.equal(await rate(), 1);
  await page.mouse.move(4, 4);
  await menu.waitFor({ state: 'hidden' });

  await page.keyboard.press('c');
  assert.equal(await rate(), 1.1);
  assert.equal(await button.locator('.m-speed-value').textContent(), '1.1×');
  await page.keyboard.press('x');
  assert.equal(await rate(), 1);
  await page.keyboard.press('c');
  await page.keyboard.press('c');
  assert.equal(await rate(), 1.2);
  await page.keyboard.press('z');
  assert.equal(await rate(), 1);
  await page.keyboard.press('z');
  assert.equal(await rate(), 1.2);
  assert.equal(await button.locator('.m-speed-value').textContent(), '1.2×');
  checks.push('X / C / Z shortcuts share the same displayed rate and preserve the last speed');

  await page.locator('.bpx-player-video-wrap video').evaluate((video) => {
    video.defaultPlaybackRate = 1.75;
    video.playbackRate = 1.75;
  });
  assert.equal(await button.locator('.m-speed-value').textContent(), '1.75×');
  assert.equal(await menu.locator('.m-speed-option[aria-checked="true"]').count(), 0);
  await page.keyboard.press('c');
  assert.equal(await rate(), 1.9);
  checks.push('native speed selection takes precedence and the next shortcut continues from it');

  await button.click();
  await menu.waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'hidden' });
  await button.click();
  await menu.waitFor({ state: 'visible' });
  await page.locator('.video-info-container').click();
  await menu.waitFor({ state: 'hidden' });
  checks.push('menu closes with Escape and outside clicks');

  await page.locator('#margin-watch-top .hd-settings').click();
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  await dialog.getByRole('tab', { name: '播放页', exact: true }).click();
  const control = dialog.getByRole('switch', { name: '播放器倍速菜单', exact: true });
  assert.equal(await control.getAttribute('aria-checked'), 'true');
  assert.equal(await dialog.getByRole('switch', { name: '倍速快捷键', exact: true }).count(), 0);
  const beforeShortcut = await rate();
  await control.click();
  await page.waitForFunction(() => !document.querySelector('.m-speed-btn'));
  assert.equal((await stored()).speedKeys, false);
  assert.equal(await page.locator('.bpx-player-ctrl-playbackrate').isVisible(), true, 'native speed button returns when the custom speed menu is off');
  await page.keyboard.press('c');
  await control.click();
  assert.equal(await rate(), beforeShortcut, 'the unified setting disables the speed shortcuts too');
  await button.waitFor({ state: 'visible' });
  assert.equal(await page.locator('.bpx-player-ctrl-playbackrate').isVisible(), false);
  await page.keyboard.press('c');
  assert.notEqual(await rate(), beforeShortcut, 'the unified setting enables both the menu and shortcuts');
  checks.push('one setting replaces the native control and enables the menu and shortcuts together');

  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await button.hover();
  await menu.waitFor({ state: 'visible' });
  await page.screenshot({ path: join(out, 'menu.png') });
  await page.mouse.move(4, 4);
  await menu.waitFor({ state: 'hidden' });
  checks.push('the speed menu opens on hover and closes after the pointer leaves');

  await page.locator('#margin-watch-top .hd-settings').click();
  await dialog.getByRole('tab', { name: '播放页', exact: true }).click();
  const remember = dialog.getByRole('switch', { name: '记住上次倍速', exact: true });
  assert.equal(await remember.getAttribute('aria-checked'), 'false');
  await remember.click();
  assert.equal((await stored()).rememberSpeed, true);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await button.hover();
  await menu.getByRole('menuitemradio', { name: '1.25×', exact: true }).click();
  await page.mouse.move(4, 4);
  await page.reload();
  await page.locator('#margin-watch-top .top').waitFor({ state: 'attached' });
  await button.waitFor({ state: 'visible' });
  await page.waitForFunction(() => Math.abs(document.querySelector('video').playbackRate - 1.25) < 0.01);
  assert.equal(await button.locator('.m-speed-value').textContent(), '1.25×');
  await page.keyboard.press('c');
  await page.waitForFunction(() => Math.abs(document.querySelector('video').playbackRate - 1.4) < 0.01);
  await page.reload();
  await page.locator('#margin-watch-top .top').waitFor({ state: 'attached' });
  await button.waitFor({ state: 'visible' });
  await page.waitForFunction(() => Math.abs(document.querySelector('video').playbackRate - 1.4) < 0.01);
  assert.equal(await button.locator('.m-speed-value').textContent(), '1.4×');
  checks.push('remember last speed restores menu and shortcut choices after reload');
  assert.deepEqual(errors, []);
  checks.forEach((check) => console.log('PASS ' + check));
} finally {
  writeFileSync(join(out, 'results.json'), JSON.stringify({ checks, errors }, null, 2));
  await context.close();
}

console.log('All video speed checks passed.');
