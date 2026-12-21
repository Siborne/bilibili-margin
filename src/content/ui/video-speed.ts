/**
 * Watch-page speed control: owns the speed button in Bilibili's native control bar and its popover
 * menu. The X / C / Z shortcuts stay in WatchSkin, but report changes through syncRate() so the
 * button always shows the live rate. Native speed selections still take precedence.
 */
import { h } from '../dom';
import { DEFAULT_SHORTCUTS, formatShortcut, type ShortcutMap } from '../../shared/shortcuts';

const SPEED_MIN = 0.1;
const SPEED_MAX = 16;
const PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4] as const;
const LABEL = '播放倍速';
const STORAGE_KEY = 'margin:video-speed';

const roundRate = (value: number): number => Math.round(value * 100) / 100;
const clampRate = (value: number): number => Math.min(SPEED_MAX, Math.max(SPEED_MIN, roundRate(value)));
const formatRate = (value: number): string => `${Number(value.toFixed(2))}×`;

function readStoredSpeed(): number | null {
  try {
    const value = Number(localStorage.getItem(STORAGE_KEY));
    return Number.isFinite(value) && value >= SPEED_MIN && value <= SPEED_MAX ? roundRate(value) : null;
  } catch {
    return null;
  }
}

function writeStoredSpeed(rate: number): void {
  try {
    localStorage.setItem(STORAGE_KEY, String(clampRate(rate)));
  } catch {
    /* Storage may be disabled in private mode. */
  }
}

type Shortcut = {
  video: HTMLVideoElement;
  key: string;
  nativeDefault: number;
  rate: number;
};

export class VideoSpeedController {
  private readonly button: HTMLButtonElement;
  private readonly menu: HTMLElement;
  private readonly options = new Map<number, HTMLButtonElement>();
  private readonly valueEl: HTMLElement;
  private readonly customInput: HTMLInputElement;
  private readonly foot: HTMLElement;
  private shortcuts: ShortcutMap;

  private video: HTMLVideoElement | null = null;
  private player: HTMLElement | null = null;
  private shortcut: Shortcut | undefined;
  private committing = false;
  private enabled = true;
  private open = false;
  private hoverOpen = false;
  private closeTimer = 0;
  private disposed = false;
  private observer: MutationObserver | null = null;
  private syncFrame = 0;
  private lastTipAt = 0;
  private mediaEvents: AbortController | null = null;
  private readonly lifetime = new AbortController();

  constructor(private readonly tip: (text: string) => void, private remember = false, shortcuts: ShortcutMap = DEFAULT_SHORTCUTS) {
    this.shortcuts = shortcuts;
    const { signal } = this.lifetime;
    this.valueEl = h('span', { class: 'm-speed-value' }, '1×');
    this.button = h('button', {
      type: 'button',
      class: 'bpx-player-ctrl-btn m-speed-btn',
      title: LABEL,
      'aria-label': LABEL,
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
    }, h('span', { class: 'm-speed-label' }, '倍速'), this.valueEl);
    this.button.addEventListener('click', (event) => {
      event.stopPropagation();
      if (this.open && this.hoverOpen && event.detail > 0) return;
      this.setOpen(!this.open);
    });
    this.button.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'mouse') this.openFromHover();
    });
    this.button.addEventListener('pointerleave', (event) => {
      if (event.pointerType === 'mouse') this.scheduleHoverClose();
    });
    this.button.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      this.apply(1, '恢复 1×');
    });

    const presetButtons = PRESETS.map((rate) => {
      const option = h('button', {
        type: 'button',
        class: 'm-speed-option',
        role: 'menuitemradio',
        'aria-checked': 'false',
        'data-rate': String(rate),
        onclick: (event: Event) => {
          event.stopPropagation();
          this.apply(rate);
        },
      }, formatRate(rate));
      this.options.set(rate, option);
      return option;
    });

    this.customInput = h('input', {
      type: 'number',
      class: 'm-speed-input',
      min: String(SPEED_MIN),
      max: String(SPEED_MAX),
      step: '0.1',
      inputmode: 'decimal',
      'aria-label': '自定义倍速',
      value: '1',
    }) as HTMLInputElement;
    this.customInput.addEventListener('click', (event) => event.stopPropagation());
    this.customInput.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key !== 'Enter') return;
      event.preventDefault();
      this.commitCustom();
      this.customInput.blur();
    });
    this.customInput.addEventListener('blur', () => {
      if (this.committing) return;
      this.commitCustom(false);
    });

    const decrease = h('button', {
      type: 'button',
      class: 'm-speed-step',
      'aria-label': '减速 0.1 倍',
      title: '减速 0.1×',
      onclick: (event: Event) => {
        event.stopPropagation();
        this.nudge(-0.1);
      },
    }, '−');
    const increase = h('button', {
      type: 'button',
      class: 'm-speed-step',
      'aria-label': '加速 0.1 倍',
      title: '加速 0.1×',
      onclick: (event: Event) => {
        event.stopPropagation();
        this.nudge(0.1);
      },
    }, '+');

    this.foot = h('p', { class: 'm-speed-foot' });
    this.menu = h('div', {
      class: 'm-speed-menu',
      role: 'menu',
      'aria-label': LABEL,
      hidden: true,
    },
    h('div', { class: 'm-speed-head' },
      h('span', {}, LABEL),
      h('button', {
        type: 'button',
        class: 'm-speed-reset',
        onclick: (event: Event) => {
          event.stopPropagation();
          this.apply(1);
        },
      }, '恢复 1×')),
    h('div', { class: 'm-speed-presets' }, ...presetButtons),
    h('div', { class: 'm-speed-fine' },
      decrease,
      h('label', { class: 'm-speed-custom' },
        this.customInput,
        h('span', {}, '×')),
      increase),
    this.foot);
    this.paintShortcuts();
    this.menu.addEventListener('click', (event) => event.stopPropagation());
    this.menu.addEventListener('pointerenter', () => this.holdHoverOpen());
    this.menu.addEventListener('pointerleave', (event) => {
      if (event.pointerType === 'mouse') this.scheduleHoverClose();
    });

    document.addEventListener('pointerdown', (event) => {
      if (!this.open || !(event.target instanceof Node)) return;
      if (this.menu.contains(event.target) || this.button.contains(event.target)) return;
      this.setOpen(false);
    }, { capture: true, signal });
    document.addEventListener('keydown', (event) => this.onKeydown(event), { capture: true, signal });
    addEventListener('resize', () => { if (this.open) this.positionMenu(); }, { passive: true, signal });
    document.addEventListener('scroll', () => { if (this.open) this.positionMenu(); }, { capture: true, passive: true, signal });
    document.addEventListener('fullscreenchange', () => this.setOpen(false), { signal });
    document.addEventListener('margin:page-dispose', () => this.dispose(), { once: true, signal });

    this.observer = new MutationObserver(() => this.scheduleSync());
    this.observer.observe(document.documentElement, { childList: true, subtree: true });
    this.scheduleSync();
  }

  setEnabled(enabled: boolean): void {
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    if (!enabled) {
      this.clearHoverClose();
      this.setOpen(false);
      this.releaseShortcut();
      this.button.remove();
      this.menu.remove();
      this.markPlayer(null);
      return;
    }
    this.sync();
  }

  /** Re-read the current video rate after the X / C / Z shortcut or the native menu changed it. */
  syncRate(): void {
    this.video = this.findVideo();
    this.paint(this.current());
  }

  setRemember(enabled: boolean): void {
    if (enabled === this.remember) return;
    this.remember = enabled;
    if (enabled && this.enabled) {
      const current = this.current();
      if (current !== 1 || readStoredSpeed() === null) writeStoredSpeed(current);
    }
  }

  setShortcuts(shortcuts: ShortcutMap): void {
    this.shortcuts = shortcuts;
    this.paintShortcuts();
  }

  rememberRate(rate: number): void {
    if (this.remember) writeStoredSpeed(rate);
  }

  private paintShortcuts(): void {
    this.foot.textContent = `${formatShortcut(this.shortcuts.speedDown)} 减速 · ${formatShortcut(this.shortcuts.speedUp)} 加速 · ${formatShortcut(this.shortcuts.speedToggle)} 在 1× 与上次倍速间切换`;
  }

  private dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.lifetime.abort();
    this.releaseShortcut();
    this.clearHoverClose();
    this.observer?.disconnect();
    this.observer = null;
    cancelAnimationFrame(this.syncFrame);
    this.button.remove();
    this.menu.remove();
    this.markPlayer(null);
  }

  private scheduleSync(): void {
    if (this.disposed || this.syncFrame) return;
    this.syncFrame = requestAnimationFrame(() => {
      this.syncFrame = 0;
      this.sync();
    });
  }

  private sync(): void {
    if (this.disposed || !this.enabled) return;
    const video = this.findVideo();
    const player = video?.closest<HTMLElement>('.bpx-player-container')
      ?? document.querySelector<HTMLElement>('.bpx-player-container');
    // Wait until Bilibili has claimed the server-rendered controls and video wrapper.
    const container = player?.closest('[data-server-rendered]') ? null : player;
    const controls = container?.querySelector<HTMLElement>('.bpx-player-control-bottom-right');
    if (!container || !controls) {
      this.button.remove();
      this.menu.remove();
      this.markPlayer(null);
      this.video = video;
      return;
    }

    this.markPlayer(container);
    if (video !== this.video) {
      this.releaseShortcut();
      this.video = video;
      if (video) {
        this.bindVideo(video);
        if (this.remember) this.restoreRemembered(video);
      }
    }
    const before = controls.querySelector(':scope > .bpx-player-ctrl-wide')
      ?? controls.querySelector(':scope > .bpx-player-ctrl-web')
      ?? null;
    if (this.button.parentElement !== controls || (before && this.button.nextElementSibling !== before)) {
      controls.insertBefore(this.button, before);
    }
    if (this.menu.parentElement !== container) container.append(this.menu);
    if (this.video) this.bindVideo(this.video);
    this.paint(this.current());
    if (this.open) this.positionMenu();
  }

  private findVideo(): HTMLVideoElement | null {
    const wrap = document.querySelector('.bpx-player-video-wrap');
    return wrap?.querySelector<HTMLVideoElement>('video')
      ?? wrap?.querySelector<HTMLVideoElement>('bwp-video')
      ?? document.querySelector<HTMLVideoElement>(
        ':is(.bpx-player-container, #bilibili-player, .bilibili-player, .bilibili-player-video) :is(video, bwp-video)',
      )
      ?? document.querySelector<HTMLVideoElement>('video, bwp-video');
  }

  private current(): number {
    const rate = this.video?.playbackRate ?? this.shortcut?.rate ?? 1;
    return Number.isFinite(rate) ? roundRate(rate) : 1;
  }

  private paint(rate: number): void {
    const text = formatRate(rate);
    if (this.valueEl.textContent !== text) this.valueEl.textContent = text;
    this.button.setAttribute('aria-label', `${LABEL} ${text}`);
    this.button.dataset.rate = String(rate);
    for (const [preset, option] of this.options) {
      option.setAttribute('aria-checked', String(Math.abs(preset - rate) < 0.005));
    }
    if (document.activeElement !== this.customInput) this.customInput.value = String(rate);
  }

  private setOpen(open: boolean): void {
    if (open === this.open || this.disposed) return;
    this.open = open;
    this.menu.hidden = !open;
    this.button.setAttribute('aria-expanded', String(open));
    if (!open) {
      this.hoverOpen = false;
      this.clearHoverClose();
      return;
    }
    this.paint(this.current());
    this.positionMenu();
  }

  private openFromHover(): void {
    if (this.disposed || !this.enabled) return;
    this.clearHoverClose();
    this.hoverOpen = true;
    this.setOpen(true);
  }

  private holdHoverOpen(): void {
    this.clearHoverClose();
  }

  private scheduleHoverClose(): void {
    this.clearHoverClose();
    this.closeTimer = window.setTimeout(() => {
      this.closeTimer = 0;
      this.setOpen(false);
    }, 180);
  }

  private clearHoverClose(): void {
    if (!this.closeTimer) return;
    window.clearTimeout(this.closeTimer);
    this.closeTimer = 0;
  }

  private positionMenu(): void {
    const container = this.menu.parentElement;
    if (!container || !this.open) return;
    const box = container.getBoundingClientRect();
    const button = this.button.getBoundingClientRect();
    const gap = 28;
    const above = Math.max(0, button.top - box.top - gap - 8);
    this.menu.style.maxHeight = `${Math.max(88, Math.floor(above))}px`;
    const menu = this.menu.getBoundingClientRect();
    const left = Math.max(8, Math.min(
      button.right - box.left - menu.width,
      Math.max(8, box.width - menu.width - 8),
    ));
    const top = Math.max(8, button.top - box.top - menu.height - gap);
    this.menu.style.left = `${Math.round(left)}px`;
    this.menu.style.top = `${Math.round(top)}px`;
    this.menu.style.right = 'auto';
    this.menu.style.bottom = 'auto';
  }

  private commitCustom(announce = true): void {
    if (this.committing) return;
    const rate = Number(this.customInput.value);
    if (!Number.isFinite(rate)) {
      this.customInput.value = String(this.current());
      return;
    }
    this.committing = true;
    this.apply(rate, undefined, announce);
    queueMicrotask(() => { this.committing = false; });
  }

  private apply(rate: number, message?: string, announce = true): void {
    if (this.disposed || !this.enabled) return;
    const next = clampRate(rate);
    const video = this.video = this.video ?? this.findVideo();
    if (!video) return;
    this.install(video, next);
    this.paint(next);
    this.rememberRate(next);
    if (!announce) return;
    const now = performance.now();
    if (now - this.lastTipAt < 120) return;
    this.lastTipAt = now;
    this.tip(message ?? formatRate(next));
  }

  private nudge(delta: number): void {
    this.apply(this.current() + delta);
  }

  private install(video: HTMLVideoElement, rate: number): void {
    if (this.shortcut && (this.shortcut.video !== video || this.shortcut.key !== this.videoKey())) this.releaseShortcut();
    if (!this.mediaEvents) {
      const events = this.mediaEvents = new AbortController();
      video.addEventListener('ratechange', this.checkShortcut, { signal: events.signal });
      video.addEventListener('loadstart', this.checkShortcut, { signal: events.signal });
    }
    const nativeDefault = this.shortcut?.nativeDefault ?? video.defaultPlaybackRate;
    this.shortcut = { video, key: this.videoKey(), nativeDefault, rate };
    video.defaultPlaybackRate = rate;
    video.playbackRate = rate;
  }

  private readonly checkShortcut = (): void => {
    if (!this.shortcut) return;
    const { video, rate, key } = this.shortcut;
    if (key !== this.videoKey() || !this.enabled) {
      const inherited = video.playbackRate === rate && video.defaultPlaybackRate === rate;
      this.releaseShortcut();
      if (inherited) video.playbackRate = video.defaultPlaybackRate;
      this.paint(this.current());
      return;
    }
    if (video.playbackRate !== rate || video.defaultPlaybackRate !== rate) {
      // The native menu changed the speed; hand control back to Bilibili.
      this.releaseShortcut();
      this.paint(this.current());
      return;
    }
    this.paint(rate);
  };

  private releaseShortcut(): void {
    this.mediaEvents?.abort();
    this.mediaEvents = null;
    if (!this.shortcut) return;
    const { video, nativeDefault, rate } = this.shortcut;
    if (video.defaultPlaybackRate === rate) video.defaultPlaybackRate = nativeDefault;
    this.shortcut = undefined;
  }

  private onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && this.open) {
      event.preventDefault();
      event.stopPropagation();
      this.setOpen(false);
    }
  }

  private bindVideo(video: HTMLVideoElement): void {
    if (video.hasAttribute('data-margin-speed-watch')) return;
    video.setAttribute('data-margin-speed-watch', '');
    video.addEventListener('ratechange', () => this.paint(this.current()), { signal: this.lifetime.signal });
    video.addEventListener('loadstart', () => {
      if (this.enabled && this.remember) this.restoreRemembered(video);
    }, { signal: this.lifetime.signal });
  }

  private restoreRemembered(video: HTMLVideoElement): void {
    const stored = readStoredSpeed();
    if (stored === null) return;
    if (this.shortcut?.key === this.videoKey() && video.playbackRate === stored && video.defaultPlaybackRate === stored) {
      this.paint(stored);
      return;
    }
    this.install(video, stored);
    this.paint(stored);
  }

  private markPlayer(container: HTMLElement | null): void {
    if (this.player && this.player !== container) this.player.classList.remove('margin-speed-enabled');
    this.player = container;
    if (container) container.classList.add('margin-speed-enabled');
  }

  private videoKey(): string {
    return location.pathname + '?p=' + (new URLSearchParams(location.search).get('p') || '1');
  }
}
