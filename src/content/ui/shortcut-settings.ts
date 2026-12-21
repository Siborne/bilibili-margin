import type { Settings } from '../../shared/settings';
import {
  captureShortcut,
  DEFAULT_SHORTCUTS,
  formatShortcut,
  normalizeShortcuts,
  SHORTCUT_ACTIONS,
  SHORTCUT_RECORDING_ATTR,
  shortcutConflict,
  shortcutTokens,
  type ShortcutAction,
  type ShortcutMap,
} from '../../shared/shortcuts';
import { h } from '../dom';
import { row } from './controls';

const ITEMS: Record<ShortcutAction, { label: string; hint: string }> = {
  commandPalette: { label: '打开命令面板', hint: '在页面任意位置唤出搜索与命令面板；/ 始终可用' },
  speedDown: { label: '倍速减速', hint: '播放页每次减少 0.1×（0.1×–16×）' },
  speedUp: { label: '倍速加速', hint: '播放页每次增加 0.1×（0.1×–16×）' },
  speedToggle: { label: '倍速切换 1×', hint: '在当前倍速与 1× 之间切换' },
  hdrToggle: { label: 'SDR 转 HDR 增强', hint: '播放页切换 HDR 增强' },
  listenAdd: { label: '加入聆听列表', hint: '播放页把当前视频加入聆听列表' },
};

function renderTokens(button: HTMLButtonElement, tokens: string[]): void {
  button.replaceChildren(...tokens.flatMap((token, index) => {
    const key = h('kbd', {}, token);
    return index ? [h('span', { class: 'shortcut-plus', 'aria-hidden': 'true' }, '+'), key] : [key];
  }));
}

export function createShortcutSettings(
  get: () => Settings,
  save: (patch: { shortcuts: ShortcutMap }) => Promise<Settings>,
  say: (message: string) => void,
): { el: HTMLElement; sync(settings: Settings): void } {
  let settings = get();
  let current: ShortcutMap = normalizeShortcuts(settings.shortcuts);
  let recording: ShortcutAction | null = null;
  let recordAbort: AbortController | null = null;
  const buttons = new Map<ShortcutAction, HTMLButtonElement>();

  const paint = (): void => {
    for (const action of SHORTCUT_ACTIONS) {
      const button = buttons.get(action);
      if (!button || recording === action) continue;
      const binding = current[action];
      renderTokens(button, shortcutTokens(binding));
      button.dataset.disabled = String(action === 'commandPalette' && !settings.cmdK);
      button.title = action === 'commandPalette' && !settings.cmdK
        ? `${formatShortcut(binding)}（已在「搜索与顶栏」关闭）`
        : '点击后按下新的快捷键';
      button.setAttribute('aria-label', `修改${ITEMS[action].label}快捷键，当前 ${formatShortcut(binding)}`);
      delete button.dataset.recording;
    }
  };

  const cancelRecording = (): void => {
    if (!recording) return;
    recording = null;
    recordAbort?.abort();
    recordAbort = null;
    document.documentElement.removeAttribute(SHORTCUT_RECORDING_ATTR);
    paint();
  };

  const commit = (next: ShortcutMap, message?: string): void => {
    cancelRecording();
    current = next;
    paint();
    if (message) say(message);
    void save({ shortcuts: next }).then((saved) => {
      settings = saved;
      current = normalizeShortcuts(saved.shortcuts);
      paint();
    }).catch(() => {
      current = normalizeShortcuts(settings.shortcuts);
      paint();
      say('快捷键保存失败，请重试');
    });
  };

  const startRecording = (action: ShortcutAction): void => {
    cancelRecording();
    recording = action;
    const button = buttons.get(action)!;
    button.dataset.recording = 'true';
    button.replaceChildren('按下新快捷键…');
    button.setAttribute('aria-label', `正在录制${ITEMS[action].label}快捷键，按 Esc 取消`);
    document.documentElement.setAttribute(SHORTCUT_RECORDING_ATTR, '1');
    const controller = new AbortController();
    recordAbort = controller;
    const { signal } = controller;
    window.addEventListener('keydown', (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!recording || event.isComposing) return;
      if (event.key === 'Escape') {
        cancelRecording();
        return;
      }
      if ((event.key === 'Backspace' || event.key === 'Delete') && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
        const reset = { ...current, [recording]: DEFAULT_SHORTCUTS[recording] };
        commit(reset, `已恢复「${ITEMS[recording].label}」默认快捷键`);
        return;
      }
      const captured = captureShortcut(event);
      if (captured.pending) {
        button.replaceChildren('继续按键…');
        return;
      }
      if (captured.error) {
        say(captured.error);
        return;
      }
      const binding = captured.binding!;
      const conflict = shortcutConflict(current, recording, binding);
      if (conflict) {
        say(`该快捷键已被「${ITEMS[conflict].label}」占用`);
        button.replaceChildren('请重新按键…');
        return;
      }
      const action = recording;
      commit({ ...current, [action]: binding }, `已设置「${ITEMS[action].label}」为 ${formatShortcut(binding)}`);
    }, { capture: true, signal });
    document.addEventListener('pointerdown', (event) => {
      if (event.target instanceof Node && button.contains(event.target)) return;
      cancelRecording();
    }, { capture: true, signal });
    window.addEventListener('blur', cancelRecording, { signal });
  };

  const rows = SHORTCUT_ACTIONS.map((action) => {
    const button = h('button', {
      type: 'button',
      class: 'shortcut-key',
      'aria-label': `修改${ITEMS[action].label}快捷键`,
      onclick: () => {
        if (recording === action) cancelRecording();
        else startRecording(action);
      },
    }) as HTMLButtonElement;
    buttons.set(action, button);
    return row(ITEMS[action].label, ITEMS[action].hint, button);
  });

  const resetAll = h('button', {
    type: 'button',
    class: 'ghost small',
    onclick: () => commit({ ...DEFAULT_SHORTCUTS }, '已恢复默认快捷键'),
  }, '恢复默认快捷键');

  const el = h('div', { class: 'shortcut-list' },
    ...rows,
    h('div', { class: 'shortcut-actions' }, resetAll));
  paint();

  return {
    el,
    sync(next) {
      settings = next;
      current = normalizeShortcuts(next.shortcuts);
      if (!recording) paint();
    },
  };
}
