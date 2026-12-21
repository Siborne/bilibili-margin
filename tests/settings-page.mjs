import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { installMocks } from './mocks.mjs';

const out = resolve(process.env.SMOKE_OUT || 'tests/artifacts/settings-page');
mkdirSync(out, { recursive: true });
const ext = resolve(process.env.SMOKE_EXT || 'dist');
const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'margin-settings-page-')), {
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chromium' }),
  headless: true, viewport: { width: 1440, height: 1000 },
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
const errors = [], results = [];
try {
  await installMocks(ctx);
  const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  await worker.evaluate(() => chrome.storage.local.set({ 'margin:settings': { intro: false, theme: 'dark', bg: { mode: 'off' } } }));
  const page = await ctx.newPage(); page.on('pageerror', e => errors.push(e.message));
  await page.goto('https://www.bilibili.com/');
  await page.locator('#margin-root .top [aria-label="设置"]').click();
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  const modified = dialog.getByRole('button', { name: /^仅显示已更改/ });
  const badge = modified.locator('.stg-mod-count');
  const pref = key => dialog.locator(`[data-pref="${key}"]`);
  const focused = locator => locator.evaluate(el => el.getRootNode().activeElement === el);
  assert.equal(await modified.getAttribute('aria-pressed'), 'false');
  assert.equal(await badge.textContent(), '3', 'first lazy build includes theme, intro and background mode');
  const tabs = dialog.getByRole('tab'); assert.equal(await tabs.count(), 9);
  for (let i = 0; i < 9; i++) { await tabs.nth(i).click(); assert.equal(await dialog.getByRole('tabpanel').count(), 1); }
  const checkDialogSize = async () => {
    const viewport = page.viewportSize(), box = await dialog.boundingBox();
    assert(box.width <= 960 && box.height <= 680, `settings too large: ${box.width}x${box.height}`);
    assert(Math.abs(box.x + box.width / 2 - viewport.width / 2) < 2, 'settings not horizontally centered');
    assert(Math.abs(box.y + box.height / 2 - viewport.height / 2) < 2, 'settings not vertically centered');
    assert(box.x >= 10 && box.y >= 10, 'settings has no viewport clearance');
  };
  await checkDialogSize();
  await tabs.first().focus(); await page.keyboard.press('End'); assert.equal(await tabs.last().getAttribute('aria-selected'), 'true');
  await page.keyboard.press('Home'); assert.equal(await tabs.first().getAttribute('aria-selected'), 'true');
  results.push('nine categories, single panel and keyboard navigation');
  await tabs.nth(1).click();
  const search = dialog.getByRole('searchbox', { name: '搜索设置' });
  await search.fill('搜索历史');
  await dialog.getByRole('switch', { name: '保存最近搜索', exact: true }).waitFor();
  await search.fill('播放器圆角');
  const corners = dialog.getByRole('switch', { name: '播放器圆角', exact: true });
  await corners.waitFor(); assert.equal(await tabs.nth(5).getAttribute('aria-selected'), 'true');
  await corners.click();
  await page.waitForFunction(async () => {
    const button = document.querySelector('#margin-root')?.shadowRoot?.querySelector('[aria-label="播放器圆角"]');
    return button?.getAttribute('aria-checked') === 'false';
  });
  // The switch updates optimistically. Keep the storage assertion and wait for
  // the worker's actual write before seeding other settings from this fixture.
  assert.equal(await worker.evaluate(async () => {
    const deadline = Date.now() + 4000;
    let saved;
    do {
      saved = (await chrome.storage.local.get('margin:settings'))['margin:settings'].playerCorners;
      if (saved === false) return saved;
      await new Promise(resolve => setTimeout(resolve, 25));
    } while (Date.now() < deadline);
    return saved;
  }), false);
  await search.focus(); await page.keyboard.press('Escape');
  assert.equal(await search.inputValue(), ''); assert.equal(await tabs.nth(1).getAttribute('aria-selected'), 'true');
  results.push('cross-category search retains player-corner setting and restores original category');
  const imageDrawer = dialog.locator('.sd-head').filter({ hasText: '强度与自定义图片' });
  await imageDrawer.click();
  const seedChanges = patch => worker.evaluate(async patch => {
    const key = 'margin:settings';
    const old = (await chrome.storage.local.get(key))[key];
    await chrome.storage.local.set({ [key]: { ...old, ...patch, bg: { ...old.bg, ...patch.bg }, filters: { ...old.filters, ...patch.filters } } });
  }, patch);
  await seedChanges({ autoplayExt: true, hdrStrength: 'vivid', bg: { intensity: .3 }, filters: { minViews: 10000, minDuration: 180 } });
  await dialog.locator('.stg-mod-count').filter({ hasText: /^9$/ }).waitFor();
  assert.equal(await pref('bg.intensity').locator('input').inputValue(), '30');
  assert.equal(await pref('autoplayExt').locator('[role=switch]').getAttribute('aria-checked'), 'true');
  assert.equal(await pref('filters.minDuration').locator('[aria-checked=true]').textContent(), '3 分钟');
  await modified.click();
  assert.equal(await modified.getAttribute('aria-pressed'), 'true');
  assert.equal(await tabs.nth(1).getAttribute('data-count'), '3');
  assert.equal(await tabs.nth(5).getAttribute('data-count'), '3');
  assert.equal(await tabs.nth(6).getAttribute('data-count'), '2');
  assert.equal(await dialog.locator('[data-sec=appearance] [data-pref]:visible').count(), 3);
  assert.equal(await dialog.getByText('字体', { exact: true }).isVisible(), false);
  await search.fill('最低播放量');
  const viewRow = pref('filters.minViews'), viewSlider = viewRow.locator('input[type=range]');
  const viewDrawer = dialog.locator('.sd').filter({ has: page.locator('[data-pref="filters.minViews"]') });
  await viewSlider.waitFor();
  assert.equal(await tabs.nth(6).getAttribute('data-count'), '1');
  assert.equal(await tabs.nth(1).getAttribute('data-count'), null);
  assert.equal(await viewDrawer.locator('.sd-head').getAttribute('aria-expanded'), 'true');
  assert.equal(await viewDrawer.locator('.sd-in').evaluate(el => el.inert), false);
  assert.equal(await viewSlider.inputValue(), '2');
  await viewDrawer.locator('.sd-head').focus();
  await page.keyboard.press('Tab'); assert(await focused(viewRow.getByRole('button', { name: '重置', exact: true })));
  await page.keyboard.press('Tab'); assert(await focused(viewSlider));
  await page.keyboard.press('Shift+Tab'); assert(await focused(viewRow.getByRole('button', { name: '重置', exact: true })));
  await page.screenshot({ path: join(out, 'dark-modified-filter.png') });
  await search.fill('HDR 增强强度');
  const disabledRow = pref('hdrStrength');
  assert(await disabledRow.evaluate(el => el.hasAttribute('data-off')));
  assert(await disabledRow.getByRole('radio').first().isDisabled());
  const resetStrength = disabledRow.getByRole('button', { name: '重置', exact: true });
  assert(await resetStrength.isEnabled());
  await resetStrength.click();
  await disabledRow.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.querySelector('#margin-root').shadowRoot.activeElement?.matches('.stg-mod-filter'));
  assert.equal(await badge.textContent(), '8');
  assert.equal(await worker.evaluate(async () => (await chrome.storage.local.get('margin:settings'))['margin:settings'].hdrStrength), 'standard');
  await search.fill('最低播放量');
  await worker.evaluate(() => {
    globalThis.sectionWrites = 0;
    globalThis.countSectionWrite = (changes, area) => { if (area === 'local' && changes['margin:settings']) globalThis.sectionWrites++; };
    chrome.storage.onChanged.addListener(globalThis.countSectionWrite);
  });
  await dialog.getByRole('button', { name: '重置本页', exact: true }).click();
  await page.getByText('本页设置已重置', { exact: true }).waitFor();
  const saved = await worker.evaluate(async () => {
    chrome.storage.onChanged.removeListener(globalThis.countSectionWrite);
    return { settings: (await chrome.storage.local.get('margin:settings'))['margin:settings'], writes: globalThis.sectionWrites };
  });
  assert.equal(saved.writes, 1);
  assert.equal(saved.settings.filters.minViews, 0);
  assert.equal(saved.settings.filters.minDuration, 0, 'section reset includes keyword-hidden rows');
  assert.equal(saved.settings.bg.intensity, .3);
  assert.equal(saved.settings.playerCorners, false);
  assert.equal(await viewSlider.inputValue(), '0');
  assert.equal(await pref('filters.minDuration').locator('[aria-checked=true]').textContent(), '不限');
  assert.equal(await badge.textContent(), '6');
  await search.focus(); await page.keyboard.press('Escape');
  assert.equal(await modified.getAttribute('aria-pressed'), 'false');
  assert.equal(await tabs.nth(1).getAttribute('aria-selected'), 'true');
  assert.equal(await imageDrawer.getAttribute('aria-expanded'), 'true');
  await tabs.nth(6).click();
  assert.equal(await dialog.locator('.sd-head').filter({ hasText: '播放量与时长' }).getAttribute('aria-expanded'), 'false');
  await tabs.nth(1).click();
  const duration = await dialog.getByRole('tabpanel').evaluate(el => parseFloat(getComputedStyle(el).animationDuration) * 1000);
  assert(duration > 0 && duration < 220, `tab transition took ${duration}ms`);
  results.push('composed modified search, keyboard-accessible drawers, scoped resets, synchronized controls and filter focus');
  await page.waitForTimeout(350); await page.screenshot({ path: join(out, 'dark-desktop.png') });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await tabs.first().click();
  assert.equal(await dialog.getByRole('tabpanel').evaluate(el => el.getAnimations().length), 0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await seedChanges({ uiEffects: false });
  await page.waitForFunction(() => document.documentElement.classList.contains('margin-ui-still'));
  await tabs.nth(1).click();
  assert.equal(await dialog.getByRole('tabpanel').evaluate(el => el.getAnimations().length), 0);
  await seedChanges({ uiEffects: true });
  await worker.evaluate(() => chrome.storage.local.get('margin:settings').then(s => chrome.storage.local.set({ 'margin:settings': { ...s['margin:settings'], theme: 'light', reduceMotion: true } })));
  await page.waitForFunction(() => document.documentElement.classList.contains('margin-reduce'));
  await tabs.first().click();
  assert.equal(await dialog.locator('.stg-indicator').evaluate(el => el.getAnimations().length), 0);
  assert.equal(await dialog.getByRole('tabpanel').evaluate(el => el.getAnimations().length), 0);
  await page.setViewportSize({ width: 720, height: 900 });
  await tabs.last().click(); await tabs.nth(1).click(); await tabs.last().click();
  const box = await dialog.boundingBox(); assert(box.x >= 0 && box.x + box.width <= 720);
  assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
  await checkDialogSize();
  await page.screenshot({ path: join(out, 'light-narrow.png') });
  results.push('reduced motion, light theme and narrow tab navigation');
  await search.focus(); await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'hidden' });
  await page.locator('#margin-root .top [aria-label="设置"]').click();
  await tabs.nth(5).click(); assert.equal(await corners.getAttribute('aria-checked'), 'false');
  for (const viewport of [{ width: 1920, height: 1080 }, { width: 1280, height: 600 }]) {
    await page.setViewportSize(viewport); await checkDialogSize();
    assert(await dialog.locator('.stg-body').evaluate(el => el.scrollHeight > el.clientHeight), 'long settings panel must scroll internally');
  }
  results.push('compact centered dialog on desktop, narrow and short windows');
  await tabs.nth(1).click();
  await modified.click();
  await search.fill('连播方式扩展');
  assert.equal(await tabs.nth(5).getAttribute('aria-selected'), 'true');
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  await page.locator('#margin-root .top [aria-label="设置"]').click();
  assert.equal(await tabs.nth(1).getAttribute('aria-selected'), 'true');
  assert.equal(await modified.getAttribute('aria-pressed'), 'false');
  assert.equal(await search.inputValue(), '');
  assert.equal(await imageDrawer.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(errors, []); results.push('saved preference survives close and reopen');

  await dialog.getByRole('tab', { name: '隐私与数据', exact: true }).click();
  await dialog.getByRole('switch', { name: '保存最近搜索', exact: true }).click();
  await pref('searchHistory').locator('.stg-mod-label').waitFor();
  assert.equal(await pref('searchHistory').locator('.stg-row-reset').count(), 0);
  assert.equal(await dialog.getByRole('button', { name: '重置本页', exact: true }).count(), 0);
  const entry = { text: 'private fixture', at: Date.now() };
  await worker.evaluate(value => chrome.storage.local.set({ 'margin:private-search-history': [value] }), entry);
  await dialog.getByRole('tab', { name: '总览', exact: true }).click();
  const accept = page.waitForEvent('dialog').then(d => d.accept());
  await dialog.getByRole('button', { name: '恢复默认', exact: true }).click();
  await accept;
  await page.getByText('已恢复默认设置', { exact: true }).waitFor();
  const resetState = await worker.evaluate(() => chrome.storage.local.get(['margin:settings', 'margin:private-search-history']));
  assert.equal(resetState['margin:settings'].searchHistory, true);
  assert.equal(resetState['margin:settings'].playerCorners, true);
  assert.deepEqual(resetState['margin:private-search-history'], [entry]);
  assert.deepEqual(errors, []);
  results.push('reset preserves recording and existing private history');
  results.forEach(result => console.log('PASS ' + result));
} finally {
  writeFileSync(join(out, 'results.json'), JSON.stringify({ results, errors }, null, 2));
  await ctx.close();
}
