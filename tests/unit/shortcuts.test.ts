import { describe, expect, it } from 'vitest';
import {
  ariaShortcut,
  captureShortcut,
  DEFAULT_SHORTCUTS,
  formatShortcut,
  matchesShortcut,
  normalizeShortcuts,
  shortcutConflict,
  shortcutTokens,
} from '../../src/shared/shortcuts';

const key = (event: Partial<KeyboardEvent>): KeyboardEvent => ({
  key: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false, ...event,
}) as KeyboardEvent;

describe('shortcut model', () => {
  it('formats platform-aware modifier keys and preserves single-key shortcuts', () => {
    expect(formatShortcut('Mod+K', 'Win32')).toBe('Ctrl+K');
    expect(formatShortcut('Mod+K', 'MacIntel')).toBe('⌘+K');
    expect(formatShortcut('Alt+H', 'Win32')).toBe('Alt+H');
    expect(formatShortcut('X', 'Win32')).toBe('X');
    expect(shortcutTokens('Mod+K', 'MacIntel')).toEqual(['⌘', 'K']);
    expect(ariaShortcut('Mod+K')).toBe('Control+K Meta+K');
    expect(ariaShortcut('Alt+H')).toBe('Alt+H');
  });

  it('matches exact modifiers and rejects extra modifiers', () => {
    expect(matchesShortcut(key({ key: 'x' }), 'X', 'Win32')).toBe(true);
    expect(matchesShortcut(key({ key: 'x', ctrlKey: true }), 'X', 'Win32')).toBe(false);
    expect(matchesShortcut(key({ key: 'h', altKey: true }), 'Alt+H', 'Win32')).toBe(true);
    expect(matchesShortcut(key({ key: 'h', altKey: true, shiftKey: true }), 'Alt+H', 'Win32')).toBe(false);
    expect(matchesShortcut(key({ key: 'k', ctrlKey: true }), 'Mod+K', 'Win32')).toBe(true);
    expect(matchesShortcut(key({ key: 'k', metaKey: true }), 'Mod+K', 'MacIntel')).toBe(true);
    expect(matchesShortcut(key({ key: 'k', ctrlKey: true }), 'Mod+K', 'MacIntel')).toBe(false);
  });

  it('captures combinations into canonical cross-platform bindings', () => {
    expect(captureShortcut(key({ key: 'k', ctrlKey: true }), 'Win32').binding).toBe('Mod+K');
    expect(captureShortcut(key({ key: 'k', metaKey: true }), 'MacIntel').binding).toBe('Mod+K');
    expect(captureShortcut(key({ key: 'j', altKey: true }), 'Win32').binding).toBe('Alt+J');
    expect(captureShortcut(key({ key: 'Shift', shiftKey: true }), 'Win32').pending).toBe(true);
    expect(captureShortcut(key({ key: 'Tab' }), 'Win32').error).toBeTruthy();
  });

  it('normalizes persisted maps and detects conflicts', () => {
    const normalized = normalizeShortcuts({
      commandPalette: 'bogus',
      speedDown: 'j',
      hdrToggle: 'Alt+H',
    });
    expect(normalized).toMatchObject({
      commandPalette: DEFAULT_SHORTCUTS.commandPalette,
      speedDown: 'J',
      hdrToggle: 'Alt+H',
      listenAdd: DEFAULT_SHORTCUTS.listenAdd,
    });
    expect(shortcutConflict(normalized, 'speedUp', 'J', 'Win32')).toBe('speedDown');
    expect(shortcutConflict(normalized, 'speedUp', 'Ctrl+K', 'Win32')).toBe('commandPalette');
    expect(shortcutConflict(normalized, 'speedUp', 'Ctrl+K', 'MacIntel')).toBeNull();
  });
});
