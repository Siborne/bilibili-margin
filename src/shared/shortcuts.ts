export const SHORTCUT_ACTIONS = ['commandPalette', 'speedDown', 'speedUp', 'speedToggle', 'hdrToggle', 'listenAdd'] as const;
export type ShortcutAction = typeof SHORTCUT_ACTIONS[number];
export type ShortcutMap = Record<ShortcutAction, string>;
export type ShortcutModifier = 'Mod' | 'Ctrl' | 'Meta' | 'Alt' | 'Shift';

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  commandPalette: 'Mod+K',
  speedDown: 'X',
  speedUp: 'C',
  speedToggle: 'Z',
  hdrToggle: 'Alt+H',
  listenAdd: 'Alt+Q',
};

export const SHORTCUT_RECORDING_ATTR = 'data-margin-shortcut-recording';
const MODIFIER_KEYS = new Set(['Control', 'Alt', 'Shift', 'Meta', 'OS']);
const MODIFIER_ALIASES: Record<string, ShortcutModifier> = {
  mod: 'Mod', ctrl: 'Ctrl', control: 'Ctrl', meta: 'Meta', cmd: 'Meta', command: 'Meta',
  alt: 'Alt', option: 'Alt', shift: 'Shift',
};
const MODIFIER_ORDER: ShortcutModifier[] = ['Mod', 'Ctrl', 'Meta', 'Alt', 'Shift'];

interface ParsedShortcut {
  mods: Set<ShortcutModifier>;
  key: string;
  canonical: string;
}

const platformName = (): string => typeof navigator !== 'undefined' ? navigator.platform : '';
const isMacPlatform = (platform: string): boolean => /Mac|iPhone|iPad|iPod/i.test(platform);
const isKeyToken = (value: string): boolean => /^[A-Z0-9]$/.test(value) || /^F(?:[1-9]|1[0-2])$/.test(value);

function canonical(modifiers: Iterable<ShortcutModifier>, key: string): string {
  const mods = new Set(modifiers);
  return [...MODIFIER_ORDER.filter((modifier) => mods.has(modifier)), key].join('+');
}

export function parseShortcut(value: unknown): ParsedShortcut | null {
  if (typeof value !== 'string') return null;
  const parts = value.split('+').map((part) => part.trim()).filter(Boolean);
  if (!parts.length) return null;
  const key = parts.at(-1)!.toUpperCase();
  if (!isKeyToken(key)) return null;
  const mods = new Set<ShortcutModifier>();
  for (const part of parts.slice(0, -1)) {
    const modifier = MODIFIER_ALIASES[part.toLowerCase()];
    if (!modifier) return null;
    mods.add(modifier);
  }
  return { mods, key, canonical: canonical(mods, key) };
}

export function normalizeShortcut(value: unknown, fallback = ''): string {
  return parseShortcut(value)?.canonical ?? fallback;
}

export function normalizeShortcuts(raw: unknown): ShortcutMap {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const out = { ...DEFAULT_SHORTCUTS };
  for (const action of SHORTCUT_ACTIONS) {
    const binding = normalizeShortcut(source[action], DEFAULT_SHORTCUTS[action]);
    out[action] = binding || DEFAULT_SHORTCUTS[action];
  }
  return out;
}

export function shortcutTokens(value: unknown, platform = platformName()): string[] {
  const parsed = parseShortcut(value);
  if (!parsed) return [];
  const mac = isMacPlatform(platform);
  const tokens: string[] = MODIFIER_ORDER
    .filter((modifier) => parsed.mods.has(modifier))
    .map((modifier) => modifier === 'Mod' ? (mac ? '⌘' : 'Ctrl')
      : modifier === 'Meta' ? (mac ? '⌘' : 'Meta') : modifier);
  tokens.push(parsed.key);
  return tokens;
}

export function formatShortcut(value: unknown, platform = platformName()): string {
  return shortcutTokens(value, platform).join('+');
}

export function ariaShortcut(value: unknown): string {
  const parsed = parseShortcut(value);
  if (!parsed) return '';
  const extra = [...(parsed.mods.has('Alt') ? ['Alt'] : []), ...(parsed.mods.has('Shift') ? ['Shift'] : [])];
  if (parsed.mods.has('Mod')) {
    return [`Control+${[...extra, parsed.key].join('+')}`, `Meta+${[...extra, parsed.key].join('+')}`].join(' ');
  }
  return [
    ...(parsed.mods.has('Ctrl') ? ['Control'] : []),
    ...(parsed.mods.has('Meta') ? ['Meta'] : []),
    ...extra,
    parsed.key,
  ].join('+');
}

function eventKey(event: KeyboardEvent): string | null {
  const key = event.key;
  if (!key || MODIFIER_KEYS.has(key)) return null;
  const upper = key.toUpperCase();
  if (/^[A-Z0-9]$/.test(upper) || /^F(?:[1-9]|1[0-2])$/.test(upper)) return upper;
  return null;
}

export function matchesShortcut(event: KeyboardEvent, binding: unknown, platform = platformName()): boolean {
  const parsed = parseShortcut(binding);
  const key = eventKey(event);
  if (!parsed || !key || key !== parsed.key) return false;
  const mac = isMacPlatform(platform);
  const wantCtrl = parsed.mods.has('Ctrl') || (!mac && parsed.mods.has('Mod'));
  const wantMeta = parsed.mods.has('Meta') || (mac && parsed.mods.has('Mod'));
  return event.ctrlKey === wantCtrl
    && event.metaKey === wantMeta
    && event.altKey === parsed.mods.has('Alt')
    && event.shiftKey === parsed.mods.has('Shift');
}

export function captureShortcut(
  event: KeyboardEvent,
  platform = platformName(),
): { pending?: true; binding?: string; error?: string } {
  if (MODIFIER_KEYS.has(event.key)) return { pending: true };
  const key = eventKey(event);
  if (!key) return { error: '请按字母、数字或 F1–F12 作为快捷键，可用 Ctrl / Alt / Shift 组合' };
  const mac = isMacPlatform(platform);
  const mods: ShortcutModifier[] = [];
  if (event.ctrlKey) mods.push(!mac && !event.metaKey ? 'Mod' : 'Ctrl');
  if (event.metaKey) mods.push(mac && !event.ctrlKey ? 'Mod' : 'Meta');
  if (event.altKey) mods.push('Alt');
  if (event.shiftKey) mods.push('Shift');
  return { binding: canonical(mods, key) };
}

function resolvedShortcut(value: unknown, platform: string): string {
  const parsed = parseShortcut(value);
  if (!parsed) return '';
  const mac = isMacPlatform(platform);
  const mods = new Set(parsed.mods);
  if (mods.delete('Mod')) mods.add(mac ? 'Meta' : 'Ctrl');
  return canonical(mods, parsed.key);
}

export function shortcutConflict(
  shortcuts: ShortcutMap,
  action: ShortcutAction,
  binding: string,
  platform = platformName(),
): ShortcutAction | null {
  const target = resolvedShortcut(binding, platform);
  return SHORTCUT_ACTIONS.find((other) =>
    other !== action && resolvedShortcut(shortcuts[other], platform) === target) ?? null;
}

export function isShortcutRecording(): boolean {
  return typeof document !== 'undefined' && document.documentElement.hasAttribute(SHORTCUT_RECORDING_ATTR);
}
