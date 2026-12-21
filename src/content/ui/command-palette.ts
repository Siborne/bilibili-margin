/**
 * Command palette (Ctrl/⌘+K): Raycast-style two-column overlay — the left column handles search only
 * (suggestions / recent / trending), the right column holds MARGIN commands; springs open from the trigger element, command history sorted by usage count.
 */
import { loadSettings, onSettingsChange, saveSettings } from '../../shared/settings';
import { openBili } from '../navigation';
import { uiReducedMotion as reducedMotion } from '../motion';
import { forgetSearch, hotSearch, peekHotSearch, rememberSearch, searchHistory, searchUrl, suggest } from '../api/search';
import { isSearchHistoryEnabled } from '../api/search-history';
import { highlight } from './highlight';
import { h, icon, ICONS } from '../dom';
import { acceptTextDrop } from './text-drop';
import { completeSuggestion } from './search-completion';
import { WATCH_SEARCH_KEY } from '../watch-search-keys';
import { commandKeys } from './command-shortcut';
import { DEFAULT_SHORTCUTS, isShortcutRecording, matchesShortcut, type ShortcutMap } from '../../shared/shortcuts';
import { attachGlassInteraction } from './glass-interact';

/**
 * 命令面板：21st「Command Palette」（rafa-porto，Raycast 风格）的原生移植。
 * v0.10：改成两栏——左边只管搜索（联想 / 最近 / 热搜），右边一栏放命令；搜索框里不再混命令。
 * 弹簧缩放入场、↑↓ 选择、↵ 执行、Esc 关闭、按使用次数排序的命令历史。
 * 内容换成 B 站：搜索联想、最近搜索、bilibili 热搜，加上 MARGIN 自己的命令。
 */
export type Cat = '搜索' | '跳转' | '操作';
export interface Command { id: string; title: string; desc?: string; cat: Exclude<Cat, '搜索'>; icon: string; keys?: string[]; shortcut?: string; run: () => void }
interface Row { id: string; title: string; titleHtml?: string; desc?: string; cat: Cat; icon: string; shortcut?: string; run: () => void; remove?: () => void }

const USE_KEY = 'margin:cmd-usage';
const usage = (): Record<string, number> => { try { return JSON.parse(localStorage.getItem(USE_KEY) || '{}'); } catch { return {}; } };
const bump = (id: string) => { const u = usage(); u[id] = (u[id] ?? 0) + 1; localStorage.setItem(USE_KEY, JSON.stringify(u)); };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export interface Palette { el: HTMLElement; open: (q?: string, origin?: HTMLElement) => void; close: () => void; isOpen: () => boolean }

export function createCommandPalette(commands: Command[], available = () => true): Palette {
  const input = h('input', { type: 'text', placeholder: '搜索视频、UP 主', autocomplete: 'off', spellcheck: 'false', 'aria-label': '搜索', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'cp-list' }) as HTMLInputElement;
  const list = h('div', { class: 'cp-list', id: 'cp-list', role: 'listbox', 'aria-label': '搜索' });
  const side = h('div', { class: 'cp-side', role: 'listbox', 'aria-label': '命令' });
  const tabHint = h('span', {}, '切换搜索 / 命令');
  const keyHint = h('span', { class: 'cp-hint' });
  let cmdK = true;
  let shortcuts: ShortcutMap = { ...DEFAULT_SHORTCUTS };
  const syncKeyHint = (enabled: boolean, binding = DEFAULT_SHORTCUTS.commandPalette) => {
    keyHint.replaceChildren(...commandKeys(enabled, undefined, binding).flatMap((key, i) => i ? [h('i', {}, '+'), h('kbd', {}, key)] : [h('kbd', {}, key)]), h('span', {}, '随时唤出'));
  };
  syncKeyHint(true);
  const panel = h('div', { class: 'cp-panel', id: 'margin-command-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': '搜索与命令' },
    h('div', { class: 'cp-input' }, icon(ICONS.search), input, h('kbd', {}, 'Esc')),
    h('div', { class: 'cp-body' }, list, side),
    h('div', { class: 'cp-foot' },
      keyHint,
      h('span', { class: 'cp-hint' }, h('span', {}, '选择'), h('kbd', {}, '↑'), h('kbd', {}, '↓'), h('b', {}, '|'), tabHint, h('kbd', {}, 'Tab'), h('b', {}, '|'), h('span', {}, '执行'), h('kbd', {}, '↵')),
    ),
  );
  // 形变期间贴着裁剪边缘显示按键：展开时是 Esc（搜索框的 / 当帧就消失了），
  // 收回时反过来从第一帧换回 /，结束时正好由搜索框自己的键原位接替
  const morphKbd = h('kbd', { class: 'cp-morph-kbd', 'aria-hidden': 'true' }, 'Esc');
  panel.append(morphKbd);
  const morphShadow = h('div', { class: 'cp-morph-shadow', 'aria-hidden': 'true' });
  const morphRim = h('div', { class: 'cp-morph-rim', 'aria-hidden': 'true' });
  const shell = h('div', { class: 'cp-shell' }, panel);
  const el = h('div', { class: 'cp', 'data-open': 'false', hidden: '' }, h('div', { class: 'cp-scrim' }), morphShadow, shell, morphRim);
  acceptTextDrop(panel.querySelector<HTMLElement>('.cp-input')!, (text) => {
    input.value = text;
    input.focus();
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });

  // 左栏 = 搜索（联想 / 最近 / 热搜），右栏 = 命令；两栏各自一套选中，Tab 切换当前栏
  let pane: 'l' | 'r' = 'l';
  let rows: Row[] = [];
  let cmds: Row[] = [];
  let sel = 0;
  let csel = 0;
  let sugg: Row[] = [];
  let hot: Row[] = [];
  let hideHot = false, hotPrefsReady = false, loadingHot = false, pendingHotRender = false;
  let ctrl: AbortController | null = null;
  let timer = 0;
  let lastFocus: Element | null = null;
  let activeRow: HTMLElement | null = null;
  const lifetime = new AbortController();
  const { signal } = lifetime;
  addEventListener('margin:search-history', () => { if (el.dataset.open === 'true') render(); }, { signal });

  const go = (q: string) => { rememberSearch(q); close(true); openBili(searchUrl(q)); };
  const searchRow = (q: string, kind: 'history' | 'hot' | 'sugg', html?: string, n?: number): Row => ({
    id: `${kind}:${q}`, title: q, titleHtml: html, cat: '搜索',
    icon: kind === 'history' ? ICONS.history : ICONS.search,
    desc: kind === 'hot' && n ? String(n) : undefined,
    run: () => go(q),
    remove: kind === 'history' ? () => { forgetSearch(q); render(); } : undefined,
  });
  const cmdRow = (c: Command): Row => ({ id: c.id, title: c.title, desc: c.desc, cat: c.cat, icon: c.icon, shortcut: c.shortcut, run: () => { bump(c.id); close(); c.run(); } });

  function seedCachedHot(): void {
    if (!hotPrefsReady || hideHot || hot.length) return;
    const cached = peekHotSearch();
    if (cached?.length) hot = cached.map((x, n) => searchRow(x.keyword, 'hot', esc(x.name), n + 1));
  }
  function fetchHot(): void {
    if (!hotPrefsReady || hideHot || loadingHot) return;
    if (!hot.length) seedCachedHot();
    loadingHot = true;
    void hotSearch().then(items => {
      if (hideHot) return;
      const next = items.map((x, n) => searchRow(x.keyword, 'hot', esc(x.name), n + 1));
      const same = next.length === hot.length && next.every((r, idx) => r.id === hot[idx]?.id && r.titleHtml === hot[idx]?.titleHtml);
      hot = next;
      if (same) return;
      if (el.dataset.open === 'true' && !input.value.trim()) {
        if (el.classList.contains('cp-clipping')) pendingHotRender = true;
        else render();
      }
    }).catch(() => {}).finally(() => { loadingHot = false; });
  }

  function searchSections(): [string, Row[]][] {
    const q = input.value.trim();
    const out: [string, Row[]][] = [];
    if (!q) {
      const hist = searchHistory().slice(0, 5).map((s) => searchRow(s, 'history'));
      if (hist.length) out.push(['最近搜索', hist]);
      if (!hideHot && hot.length) out.push(['bilibili 热搜', hot]);
    } else {
      out.push(['搜索', [
        { id: 'go', title: `搜索「${q}」`, cat: '搜索', icon: ICONS.search, shortcut: '↵', run: () => go(q) },
        ...sugg.filter((s) => s.title !== q),
      ]]);
    }
    return out.filter(([, r]) => r.length);
  }
  function cmdSections(): [string, Row[]][] {
    const lq = input.value.trim().toLowerCase();
    const u = usage();
    if (lq) {
      const hits = commands.filter((c) => [c.title, c.desc ?? '', ...(c.keys ?? [])].some((t) => t.toLowerCase().includes(lq))).map(cmdRow);
      if (hits.length) return [['匹配的命令', hits]];
    }
    const recent = commands.filter((c) => u[c.id]).sort((a, b) => u[b.id] - u[a.id]).slice(0, 3);
    const rest = commands.filter((c) => !recent.includes(c));
    const out: [string, Row[]][] = [];
    if (recent.length) out.push(['常用', recent.map(cmdRow)]);
    for (const k of ['跳转', '操作'] as const) {
      const r = rest.filter((c) => c.cat === k).map(cmdRow);
      if (r.length) out.push([k, r]);
    }
    return out;
  }

  function item(row: Row, idx: number, key: 'cp' | 'cc', compact: boolean): HTMLElement {
    const t = h('span', { class: 'cp-t' });
    if (row.titleHtml) highlight(t, row.titleHtml); else t.textContent = row.title;
    const p = key === 'cp' ? 'l' : 'r';
    return h('div', { class: 'cp-item', role: 'option', 'aria-selected': 'false', id: `${key}-${idx}`,
      onpointermove: () => { if (pane !== p || (p === 'l' ? sel : csel) !== idx) { pane = p; if (p === 'l') sel = idx; else csel = idx; mark(); } },
      onclick: () => row.run(),
    },
    row.desc && row.cat === '搜索' && /^\d+$/.test(row.desc) ? h('span', { class: 'cp-n', 'data-top': String(Number(row.desc) <= 3) }, row.desc) : h('span', { class: 'cp-ic' }, icon(row.icon)),
    t,
    !compact && row.desc && !/^\d+$/.test(row.desc) ? h('span', { class: 'cp-d' }, row.desc) : null,
    h('span', { class: 'cp-r' },
      row.shortcut ? h('kbd', {}, row.shortcut) : null,
      row.remove ? h('button', { type: 'button', class: 'cp-x', title: '删除这条记录', 'aria-label': '删除这条记录', onclick: (e: Event) => { e.stopPropagation(); row.remove!(); input.focus(); } }, icon(ICONS.close)) : null),
    );
  }
  const group = (title: string, n: number, kids: HTMLElement[]) => h('div', { class: 'cp-group' }, h('div', { class: 'cp-gt' }, h('span', {}, title), h('i', {}, String(n))), ...kids);

  function render(): void {
    const ls = searchSections();
    const rs = cmdSections();
    rows = ls.flatMap(([, r]) => r);
    cmds = rs.flatMap(([, r]) => r);
    sel = Math.min(sel, Math.max(0, rows.length - 1));
    csel = Math.min(csel, Math.max(0, cmds.length - 1));
    if (pane === 'l' && !rows.length && cmds.length) pane = 'r';
    if (pane === 'r' && !cmds.length && rows.length) pane = 'l';
    let i = 0;
    activeRow = null;
    list.replaceChildren(...ls.map(([t, r]) => group(t, r.length, r.map((row) => item(row, i++, 'cp', false)))));
    if (!input.value.trim() && !isSearchHistoryEnabled()) {
      list.prepend(h('div', { class: 'cp-hist-hint' }, h('span', {}, '搜索记录未开启'),
        h('button', { class: 'cp-hist-enable', type: 'button',
          onpointerdown: (e: Event) => e.preventDefault(),
          onclick: () => { input.focus(); void saveSettings({ searchHistory: true }).catch(() => {}); },
        }, '开启记录')));
    }
    if (!rows.length) list.append(h('div', { class: 'cp-empty' }, icon(ICONS.search), h('p', {}, '输入关键词搜索视频和 UP 主')));
    let j = 0;
    side.replaceChildren(...rs.map(([t, r]) => group(t, r.length, r.map((row) => item(row, j++, 'cc', true)))));
    if (!cmds.length) side.append(h('div', { class: 'cp-empty' }, h('p', {}, '没有匹配的命令')));
    mark();
  }
  function revealRow(container: HTMLElement, row: HTMLElement | null): void {
    if (!row || el.hidden || el.classList.contains('cp-clipping')) return;
    const top = row.offsetTop;
    const bottom = top + row.offsetHeight;
    if (top < container.scrollTop) container.scrollTop = top;
    else if (bottom > container.scrollTop + container.clientHeight) container.scrollTop = bottom - container.clientHeight;
  }
  let completion: string | undefined;
  function mark(keyboard = false): void {
    completion = keyboard && pane === 'l' && rows[sel]?.id.startsWith('sugg:') ? rows[sel].title : undefined;
    tabHint.textContent = completion ? '补全搜索词' : '切换搜索 / 命令';
    if (list.dataset.active !== String(pane === 'l')) {
      list.dataset.active = String(pane === 'l'); side.dataset.active = String(pane === 'r');
    }
    const container = pane === 'l' ? list : side;
    const id = pane === 'l' ? `cp-${sel}` : `cc-${csel}`;
    const row = container.querySelector<HTMLElement>(`#${id}`);
    if (row !== activeRow) {
      activeRow?.setAttribute('aria-selected', 'false');
      row?.setAttribute('aria-selected', 'true');
      activeRow = row;
    }
    input.setAttribute('aria-activedescendant', id);
    if ((pane === 'l' ? sel : csel) > 0) revealRow(container, row);
  }

  input.addEventListener('input', () => {
    sel = 0; csel = 0; pane = 'l'; sugg = []; render();
    cancelSuggestions();
    const q = input.value.trim();
    if (!q) return;
    timer = window.setTimeout(async () => {
      const request = ctrl = new AbortController();
      try {
        const s = await suggest(q, request.signal);
        if (ctrl !== request || el.dataset.open !== 'true' || input.value.trim() !== q) return;
        sugg = s.map((x) => searchRow(x.term, 'sugg', x.html)); render();
      } catch { /* 联想失败不影响搜索 */ }
    }, 120);
  });
  function cancelSuggestions(): void {
    clearTimeout(timer);
    ctrl?.abort();
    ctrl = null;
  }
  const isCommandShortcut = (e: KeyboardEvent) => cmdK && !isShortcutRecording() && matchesShortcut(e, shortcuts.commandPalette);
  const handleInputKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (completeSuggestion(e, input, completion)) return;
    if (isCommandShortcut(e)) { e.preventDefault(); close(); return; }
    const n = pane === 'l' ? rows.length : cmds.length;
    const step = (d: number) => { if (!n) return; if (pane === 'l') sel = (sel + d + n) % n; else csel = (csel + d + n) % n; mark(true); };
    if (e.key === 'ArrowDown') { e.preventDefault(); step(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); step(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); (pane === 'l' ? rows[sel] : cmds[csel])?.run(); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Tab') { e.preventDefault(); const to = pane === 'l' ? 'r' : 'l'; if ((to === 'l' ? rows : cmds).length) { pane = to; mark(); } }
  };
  input.addEventListener('keydown', handleInputKey);
  input.addEventListener(WATCH_SEARCH_KEY, (e) => {
    const key = (e as CustomEvent<unknown>).detail;
    if (key instanceof KeyboardEvent) handleInputKey(key);
  });
  el.querySelector('.cp-scrim')!.addEventListener('click', () => close());

  // 搜索框展开成面板：外壳固定为终态尺寸，全程只走 GPU 合成 transform + clip-path + 圆角，
  // 零逐帧布局重排；内容随扩展分阶段显现。快捷键和减少动画使用轻量缩放淡入。
  interface Box { left: number; top: number; width: number; height: number }
  const OPEN_MS = 250;
  const CLOSE_MS = 190;
  let animK = 1;
  let morphOrigin: HTMLElement | null = null;
  let morphTarget: Box | null = null;
  let hiddenOrigin: HTMLElement | null = null;
  let morphTimer = 0;
  let hideTimer = 0;
  let openFrame = 0;
  let onMorphEnd: ((e: TransitionEvent) => void) | null = null;
  let disposePanelGlass: (() => void) | null = null;

  /** 首次稳定展开时挂接 GPU 合成指针光池（大面板走纯 CSS 硬件模糊，避免 760×480 SVG 位移滤镜拖垮帧率） */
  function ensurePanelGlass(): void {
    if (disposePanelGlass) return;
    disposePanelGlass = attachGlassInteraction(panel, { ripple: false, large: true });
  }

  /** 展开期间藏起原搜索框：保留占位避免顶栏重排，同时 visibility:hidden 暂停其 SVG 折射滤镜省出 GPU */
  function concealOrigin(): void {
    if (!morphOrigin || hiddenOrigin === morphOrigin) return;
    revealOrigin();
    morphOrigin.style.removeProperty('transition');
    morphOrigin.style.opacity = '0';
    morphOrigin.style.visibility = 'hidden';
    morphOrigin.style.pointerEvents = 'none';
    hiddenOrigin = morphOrigin;
  }
  function revealOrigin(): void {
    if (!hiddenOrigin) return;
    hiddenOrigin.style.removeProperty('transition');
    hiddenOrigin.style.removeProperty('opacity');
    hiddenOrigin.style.removeProperty('visibility');
    hiddenOrigin.style.removeProperty('pointer-events');
    hiddenOrigin = null;
  }

  const rect = (el: Element): Box => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  };
  const onScreen = (r: Box) => r.width > 0 && r.height > 0 && r.top + r.height > 0 && r.top < innerHeight;
  /** 胶囊的 999px 计算值按短边夹取；直角档保留 0，不能再拿 height / 2 猜起点 */
  function usedRadius(el: Element, r: Box): string {
    const css = parseFloat(getComputedStyle(el).borderTopLeftRadius);
    const cap = Math.min(r.width, r.height) / 2;
    return `${Math.min(Number.isFinite(css) ? css : cap, cap)}px`;
  }
  const cornerShape = (el: Element) => getComputedStyle(el).getPropertyValue('corner-shape').trim() || 'round';
  /** 读取正在形变中的实际可视矩形（包含实时 GPU transform 与 clip-path inset），用于中途无缝反向 */
  function currentClipBox(): Box {
    const r = panel.getBoundingClientRect();
    const clip = getComputedStyle(panel).clipPath;
    const match = clip.match(/^inset\(([^)]+)\)/);
    if (!match) return { left: r.left, top: r.top, width: r.width, height: r.height };
    const vals = match[1].split('round')[0].trim().split(/\s+/).map((v) => parseFloat(v) || 0);
    const t = vals[0] ?? 0;
    const ri = vals[1] ?? t;
    const b = vals[2] ?? t;
    const l = vals[3] ?? ri;
    return { left: r.left + l, top: r.top + t, width: Math.max(0, r.width - l - ri), height: Math.max(0, r.height - t - b) };
  }
  function anchorShell(anchor: Box, shadowRadius: string): void {
    shell.style.left = `${anchor.left}px`;
    shell.style.top = `${anchor.top}px`;
    shell.style.width = `${anchor.width}px`;
    shell.style.height = `${anchor.height}px`;
    morphShadow.style.left = `${anchor.left}px`;
    morphShadow.style.top = `${anchor.top}px`;
    morphShadow.style.width = `${anchor.width}px`;
    morphShadow.style.height = `${anchor.height}px`;
    morphShadow.style.borderRadius = shadowRadius;
  }
  function setMorphFrame(anchor: Box, box: Box, radius: string, shape: string, shadowOpacity: number): void {
    const dx = box.left - anchor.left;
    const dy = box.top - anchor.top;
    const rInset = Math.max(0, anchor.width - box.width);
    const bInset = Math.max(0, anchor.height - box.height);
    const sx = anchor.width > 0 ? Math.max(0.05, box.width / anchor.width) : 1;
    const sy = anchor.height > 0 ? Math.max(0.05, box.height / anchor.height) : 1;
    panel.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
    panel.style.clipPath = `inset(0px ${rInset}px ${bInset}px 0px round ${radius})`;
    shell.style.borderRadius = radius;
    shell.style.setProperty('corner-shape', shape);
    shell.style.caretColor = shadowOpacity > 0.5 ? '#000' : 'transparent';
    morphKbd.style.transform = `translate3d(${-rInset}px, -50%, 0)`;
    morphShadow.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`;
    morphShadow.style.opacity = String(shadowOpacity);
    morphRim.style.transform = `translate3d(${box.left}px, ${box.top}px, 0)`;
    morphRim.style.width = `${box.width}px`;
    morphRim.style.height = `${box.height}px`;
    morphRim.style.borderRadius = radius;
  }
  function clearMorphListener(): void {
    if (!onMorphEnd) return;
    panel.removeEventListener('transitionend', onMorphEnd);
    onMorphEnd = null;
  }
  function waitMorphFinish(fallbackMs: number, done: () => void, isOpen: boolean): void {
    clearMorphListener();
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearMorphListener();
      window.clearTimeout(isOpen ? morphTimer : hideTimer);
      done();
    };
    onMorphEnd = (e: TransitionEvent) => {
      if (e.target === panel && e.propertyName === 'clip-path') finish();
    };
    panel.addEventListener('transitionend', onMorphEnd);
    const id = window.setTimeout(finish, fallbackMs);
    if (isOpen) morphTimer = id; else hideTimer = id;
  }
  function clearMorphNodes(): void {
    clearMorphListener();
    el.classList.remove('cp-measuring', 'cp-clipping');
    delete el.dataset.morph;
    shell.removeAttribute('style');
    panel.style.removeProperty('transform');
    panel.style.removeProperty('clip-path');
    panel.style.removeProperty('transition');
    morphKbd.removeAttribute('style');
    morphShadow.removeAttribute('style');
    morphRim.removeAttribute('style');
    morphTarget = null;
  }
  function cleanupMorph(): void {
    cancelAnimationFrame(openFrame);
    window.clearTimeout(morphTimer);
    window.clearTimeout(hideTimer);
    clearMorphNodes();
    revealOrigin();
  }

  function open(q = '', origin?: HTMLElement): void {
    if (el.dataset.open === 'true') { input.focus(); return; }
    const reversing = !el.hidden && el.classList.contains('cp-clipping');
    const current = reversing ? currentClipBox() : null;
    const currentRadius = reversing ? getComputedStyle(shell).borderTopLeftRadius : '';
    const currentShape = reversing ? cornerShape(shell) : '';
    const currentShadowOpacity = reversing ? parseFloat(getComputedStyle(morphShadow).opacity) || 0.3 : 0.28;
    origin ??= reversing ? morphOrigin ?? undefined : undefined;
    cleanupMorph();
    lastFocus = (el.getRootNode() as ShadowRoot).activeElement ?? document.activeElement;
    const from = origin && origin.isConnected ? rect(origin) : null;
    // 减少动画时不做几何过渡，但原点同样要在点击当帧隐藏，不能只靠展开动画盖住
    const morph = !!from && onScreen(from);
    const animate = morph && !reducedMotion();
    morphOrigin = morph ? origin! : null;
    el.hidden = false;
    morphKbd.textContent = 'Esc';
    el.style.setProperty('--cp-k', String(animK));
    // 顶栏搜索框可能正在轮播热搜；形变当帧沿用同一句话，避免点击瞬间文字跳变
    const word = !hideHot && origin?.querySelector('.search-ph-w:not(.out)')?.textContent?.trim();
    input.placeholder = word || '搜索视频、UP 主';
    input.classList.toggle('hot-ph', !!word);
    input.value = q; pane = 'l'; sel = 0; csel = 0; sugg = []; pendingHotRender = false;
    seedCachedHot();
    render();
    // 外壳锚定在终态面板框上，点击当帧通过 GPU transform + clip-path 裁到搜索框位置，
    // 全程零 left/top/width/height 重排，圆角、阴影与快捷键同步跟进
    let to: Box | null = null;
    let toRadius = '', toShape = '';
    if (animate) {
      el.classList.add('cp-measuring');
      to = rect(panel);
      toRadius = getComputedStyle(panel).borderTopLeftRadius;
      toShape = cornerShape(panel);
      el.classList.remove('cp-measuring');
      morphTarget = to;
      el.classList.add('cp-clipping');
      el.dataset.morph = reversing ? 'open' : 'start';
      anchorShell(to, toRadius);
      shell.style.transition = 'none';
      panel.style.transition = 'none';
      morphKbd.style.transition = 'none';
      morphShadow.style.transition = 'none';
      morphRim.style.transition = 'none';
      setMorphFrame(to, current ?? from!, currentRadius || usedRadius(origin!, from!), currentShape || cornerShape(origin!), currentShadowOpacity);
      void panel.offsetWidth;
      shell.style.removeProperty('transition');
      panel.style.removeProperty('transition');
      morphKbd.style.removeProperty('transition');
      morphShadow.style.removeProperty('transition');
      morphRim.style.removeProperty('transition');
    }
    concealOrigin();
    el.dataset.open = 'true';
    input.focus({ preventScroll: true });
    input.setSelectionRange(q.length, q.length);
    openFrame = requestAnimationFrame(() => {
      if (to) {
        el.dataset.morph = 'open';
        setMorphFrame(to, to, toRadius, toShape, 1);
        waitMorphFinish(Math.round(OPEN_MS * animK) + 45, () => {
          clearMorphNodes();
          ensurePanelGlass();
          if (pendingHotRender && el.dataset.open === 'true' && !input.value.trim()) {
            pendingHotRender = false;
            render();
          }
        }, true);
      } else {
        ensurePanelGlass();
      }
    });
    if (q) input.dispatchEvent(new Event('input'));
    fetchHot();
  }
  function close(immediate = false): void {
    if (immediate) {
      el.dataset.open = 'false';
      el.hidden = true;
      cancelSuggestions();
      cleanupMorph();
      input.blur();
      return;
    }
    if (el.dataset.open !== 'true') return;
    cancelAnimationFrame(openFrame);
    // 展开途中也要能反向：从外壳当前可视位置收回，而不是跳回全尺寸再淡出
    const clipping = el.classList.contains('cp-clipping');
    const anchor = clipping && morphTarget ? morphTarget : rect(panel);
    const from = clipping ? currentClipBox() : anchor;
    const fromRadius = clipping ? getComputedStyle(shell).borderTopLeftRadius : getComputedStyle(panel).borderTopLeftRadius;
    const fromShape = clipping ? cornerShape(shell) : cornerShape(panel);
    const fromShadowOpacity = clipping ? parseFloat(getComputedStyle(morphShadow).opacity) || 0.7 : 1;
    const panelRadius = getComputedStyle(panel).borderTopLeftRadius;
    const to = morphOrigin?.isConnected ? rect(morphOrigin) : null;
    el.dataset.open = 'false';
    input.blur();
    cancelSuggestions();
    clearMorphListener();
    window.clearTimeout(morphTimer);
    window.clearTimeout(hideTimer);
    // 反向裁剪回搜索框；没有来源或减少动画时直接轻量缩放淡出
    if (to && onScreen(to) && !reducedMotion()) {
      morphTarget = anchor;
      morphKbd.textContent = '/';
      el.classList.add('cp-clipping');
      anchorShell(anchor, panelRadius);
      shell.style.transition = 'none';
      panel.style.transition = 'none';
      morphKbd.style.transition = 'none';
      morphShadow.style.transition = 'none';
      morphRim.style.transition = 'none';
      if (hiddenOrigin) {
        hiddenOrigin.style.transition = 'none';
        hiddenOrigin.style.visibility = 'visible';
        hiddenOrigin.style.opacity = '0';
      }
      setMorphFrame(anchor, from, fromRadius, fromShape, fromShadowOpacity);
      void panel.offsetWidth;
      shell.style.removeProperty('transition');
      panel.style.removeProperty('transition');
      morphKbd.style.removeProperty('transition');
      morphShadow.style.removeProperty('transition');
      morphRim.style.removeProperty('transition');
      el.dataset.morph = 'close';
      setMorphFrame(anchor, to, usedRadius(morphOrigin!, to), cornerShape(morphOrigin!), 0);
      if (hiddenOrigin) {
        hiddenOrigin.style.transition = `opacity ${Math.round(55 * animK)}ms var(--ease-out) ${Math.round(130 * animK)}ms`;
        hiddenOrigin.style.opacity = '1';
      }
      // 收到搜索框尺寸后在完成帧无缝换回原控件，无多余尾停顿
      waitMorphFinish(Math.round(CLOSE_MS * animK) + 45, () => {
        el.hidden = true;
        cleanupMorph();
      }, false);
    } else {
      cleanupMorph();
      hideTimer = window.setTimeout(() => { if (el.dataset.open === 'false') el.hidden = true; }, reducedMotion() ? 0 : 180);
    }
    // Only the plain button can safely regain focus; focusing the old search field would reopen the palette.
    if (lastFocus instanceof HTMLButtonElement && lastFocus.getAttribute('aria-controls') === panel.id && lastFocus.isConnected) lastFocus.focus({ preventScroll: true });
    else (lastFocus as HTMLElement | null)?.blur?.();
  }

  addEventListener('pagehide', () => close(true), { signal });
  addEventListener('pageshow', (e) => { if (e.persisted) close(true); }, { signal });
  document.addEventListener('visibilitychange', () => { if (document.hidden) close(true); }, { signal });

  const applyHideHot = (hide: boolean) => {
    hotPrefsReady = true;
    hideHot = hide;
    if (hideHot) {
      hot = [];
      input.placeholder = '搜索视频、UP 主';
      input.classList.remove('hot-ph');
      if (el.dataset.open === 'true') render();
    } else if (el.dataset.open === 'true') fetchHot();
  };
  loadSettings().then((st) => {
    cmdK = st.cmdK; shortcuts = st.shortcuts; syncKeyHint(cmdK, shortcuts.commandPalette); animK = 100 / st.paletteSpeed; applyHideHot(st.hideHotSearch);
    // 空闲期预构建隐藏态命令 DOM（零布局零网络），缩短首次点击的建节点开销
    const warm = () => { if (!signal.aborted && el.hidden && !side.childElementCount) { seedCachedHot(); render(); } };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(warm, { timeout: 1500 });
    else setTimeout(warm, 600);
  }).catch(() => {});
  const unsubscribe = onSettingsChange((n, p) => {
    if (n.searchStyle !== p.searchStyle) close();
    if (n.cmdK !== p.cmdK || n.shortcuts.commandPalette !== p.shortcuts.commandPalette) syncKeyHint(n.cmdK, n.shortcuts.commandPalette);
    cmdK = n.cmdK; shortcuts = n.shortcuts; animK = 100 / n.paletteSpeed;
    if (!hotPrefsReady || n.hideHotSearch !== p.hideHotSearch) applyHideHot(n.hideHotSearch);
  });
  addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing || !available() || isShortcutRecording()) return;
    if (e.key === 'Escape' && el.dataset.open === 'true') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (isCommandShortcut(e)) { e.preventDefault(); el.dataset.open === 'true' ? close() : open(); return; }
  }, { capture: true, signal });
  // 单键 `/` 放冒泡阶段并尊重 defaultPrevented，避免抢在 Vimium 等键盘扩展的捕获监听前劫持查找键。
  addEventListener('keydown', (e) => {
    if (isShortcutRecording() || e.defaultPrevented || !available() || e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || el.dataset.open === 'true') return;
    const typing = e.composedPath().some((n) => n instanceof HTMLInputElement || n instanceof HTMLTextAreaElement || (n instanceof HTMLElement && n.isContentEditable));
    if (typing) return;
    e.preventDefault(); open();
  }, { signal });
  document.addEventListener('margin:page-dispose', () => {
    lifetime.abort();
    unsubscribe();
    disposePanelGlass?.();
    disposePanelGlass = null;
    close(true);
  }, { once: true });

  return { el, open, close, isOpen: () => el.dataset.open === 'true' };
}
