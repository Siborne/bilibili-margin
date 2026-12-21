import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { installMocks } from './mocks.mjs';

const out = resolve(process.env.SMOKE_OUT || 'tests/artifacts/shortcuts');
mkdirSync(out, { recursive: true });
const ext = resolve(process.env.SMOKE_EXT || 'dist');
const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'margin-shortcuts-')), {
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
  await worker.evaluate(() => chrome.storage.local.set({
    'margin:settings': {
      intro: false, weather: false, footprint: false, bg: { mode: 'off' },
      theme: 'light', autoWeb: false, wide: false, speedKeys: true,
    },
  }));
  const stored = () => worker.evaluate(async () =>
    (await chrome.storage.local.get('margin:settings'))['margin:settings']);
  const waitStored = async (path, value) => {
    await assert.doesNotReject(async () => {
      for (let i = 0; i < 80; i++) {
        let current = await stored();
        for (const part of path.split('.')) current = current?.[part];
        if (current === value) return;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(`stored ${path} did not become ${JSON.stringify(value)}`);
    });
  };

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
          <button class="bpx-player-ctrl-wide" type="button">宽屏</button>
          <button class="bpx-player-ctrl-web" type="button">网页全屏</button>
        </div>`;
    }, { once: true });
  });
  await page.goto('https://www.bilibili.com/video/BV1mdxN68E7F/');
  await page.locator('#margin-watch-top .top').waitFor({ state: 'attached' });
  await page.locator('.bpx-player-control-bottom-right .m-speed-btn').waitFor({ state: 'visible' });

  await page.locator('#margin-watch-top .hd-settings').click();
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  const shortcutsTab = dialog.getByRole('tab', { name: '快捷键', exact: true });
  await shortcutsTab.click();
  assert.equal(await dialog.locator('.shortcut-key').count(), 6);
  assert.equal(await dialog.getByRole('button', { name: /倍速减速快捷键/ }).locator('kbd').textContent(), 'X');
  assert.equal(await dialog.getByRole('button', { name: /倍速加速快捷键/ }).locator('kbd').textContent(), 'C');
  assert.equal(await dialog.getByRole('button', { name: /倍速切换 1×快捷键/ }).locator('kbd').textContent(), 'Z');
  checks.push('shortcut overview lists the default shortcuts');

  const speedDown = dialog.getByRole('button', { name: /倍速减速快捷键/ });
  await speedDown.click();
  assert.equal(await speedDown.getAttribute('data-recording'), 'true');
  assert.equal(await page.evaluate(() => document.documentElement.hasAttribute('data-margin-shortcut-recording')), true);
  await page.keyboard.press('v');
  await waitStored('shortcuts.speedDown', 'V');
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-margin-shortcut-recording') === false);
  assert.equal(await speedDown.locator('kbd').textContent(), 'V');
  assert.equal(await page.locator('.bpx-player-video-wrap video').evaluate((video) => video.playbackRate), 1);
  checks.push('recording captures a new key without triggering playback shortcuts');

  const speedUp = dialog.getByRole('button', { name: /倍速加速快捷键/ });
  await speedUp.click();
  await page.keyboard.press('v');
  const toast = page.locator('#margin-watch-top .toast');
  await toast.waitFor({ state: 'visible' });
  assert.match(await toast.textContent(), /已被「倍速减速」占用/);
  await page.keyboard.press('Escape');
  assert.equal((await stored()).shortcuts.speedUp, 'C');
  checks.push('duplicate shortcuts are rejected with a clear warning');

  const hdr = dialog.getByRole('button', { name: /HDR 增强快捷键/ });
  await hdr.click();
  await page.keyboard.press('Alt+J');
  await waitStored('shortcuts.hdrToggle', 'Alt+J');
  assert.deepEqual(await hdr.locator('kbd').allTextContents(), ['Alt', 'J']);

  const paletteKey = dialog.getByRole('button', { name: /打开命令面板快捷键/ });
  await paletteKey.click();
  await page.keyboard.press('Alt+P');
  await waitStored('shortcuts.commandPalette', 'Alt+P');
  assert.deepEqual(await paletteKey.locator('kbd').allTextContents(), ['Alt', 'P']);

  await dialog.getByRole('tab', { name: '播放页', exact: true }).click();
  const speedRow = dialog.locator('#stg-playback .row', { hasText: '播放器倍速菜单' });
  assert.match(await speedRow.locator('small').textContent(), /V 减速、C 加速、Z 在 1×/);
  const hdrRow = dialog.locator('#stg-playback .row', { hasText: 'SDR 转 HDR 增强' });
  assert.match(await hdrRow.locator('small').textContent(), /Alt\+J/);
  await dialog.getByRole('tab', { name: '搜索与顶栏', exact: true }).click();
  const paletteRow = dialog.locator('#stg-bar .row', { hasText: '打开命令面板' });
  assert.match(await paletteRow.locator('.row-label > span:first-child').textContent(), /Alt\+P/);
  assert.equal(await dialog.getByRole('switch', { name: 'Alt+P 打开命令面板', exact: true }).count(), 1);
  checks.push('settings hints and labels follow customized shortcuts');

  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });

  const speedButton = page.locator('.bpx-player-control-bottom-right .m-speed-btn');
  await speedButton.hover();
  const menu = page.locator('.bpx-player-container .m-speed-menu');
  await menu.waitFor({ state: 'visible' });
  assert.match(await menu.locator('.m-speed-foot').textContent(), /^V 减速 · C 加速 · Z 在 1×/);
  await page.mouse.move(4, 4);
  await menu.waitFor({ state: 'hidden' });
  await page.keyboard.press('v');
  await page.waitForFunction(() => Math.abs(document.querySelector('video').playbackRate - 0.9) < 0.01);
  await page.keyboard.press('c');
  await page.waitForFunction(() => Math.abs(document.querySelector('video').playbackRate - 1) < 0.01);
  checks.push('custom speed shortcuts work and the speed panel footer updates');

  const hdrButton = page.locator('.bpx-player-control-bottom-right .m-hdr-btn');
  await hdrButton.waitFor({ state: 'attached' });
  assert.equal(await hdrButton.getAttribute('aria-label'), 'SDR 转 HDR 增强 (Alt+J)');
  await page.keyboard.press('Alt+J');
  await waitStored('hdrEnhance', true);
  await page.keyboard.press('Alt+H');
  assert.equal((await stored()).hdrEnhance, true);
  checks.push('custom HDR shortcut toggles HDR and updates the control label');

  await page.waitForFunction(() => document.getElementById('margin-watch-top').shadowRoot
    .querySelector('.search')?.getAttribute('data-kbd') === 'Alt P');
  await page.keyboard.press('Alt+P');
  const palette = page.locator('#margin-watch-top .cp');
  await page.waitForFunction(() => document.getElementById('margin-watch-top').shadowRoot
    .querySelector('.cp')?.getAttribute('data-open') === 'true');
  assert.deepEqual(await palette.locator('.cp-hint').first().locator('kbd').allTextContents(), ['Alt', 'P']);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.getElementById('margin-watch-top').shadowRoot
    .querySelector('.cp')?.getAttribute('data-open') === 'false');
  await page.keyboard.press('Control+K');
  await page.waitForTimeout(200);
  assert.equal(await palette.getAttribute('data-open'), 'false');
  checks.push('custom command-palette shortcut updates hints, opens the palette and leaves the old key free');

  await page.locator('#margin-watch-top .hd-settings').click();
  await dialog.getByRole('tab', { name: '快捷键', exact: true }).click();
  await dialog.getByRole('button', { name: '恢复默认快捷键', exact: true }).click();
  await waitStored('shortcuts.speedDown', 'X');
  assert.equal((await stored()).shortcuts.hdrToggle, 'Alt+H');
  assert.equal((await stored()).shortcuts.commandPalette, 'Mod+K');
  assert.equal(await dialog.getByRole('button', { name: /倍速减速快捷键/ }).locator('kbd').textContent(), 'X');
  checks.push('reset restores all default shortcuts');

  await page.screenshot({ path: join(out, 'shortcut-overview.png') });
  assert.deepEqual(errors, []);
  checks.forEach((check) => console.log('PASS ' + check));
} finally {
  writeFileSync(join(out, 'results.json'), JSON.stringify({ checks, errors }, null, 2));
  await context.close();
}

console.log('All shortcut checks passed.');
