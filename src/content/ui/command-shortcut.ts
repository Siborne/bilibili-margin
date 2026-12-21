import { DEFAULT_SHORTCUTS, shortcutTokens } from '../../shared/shortcuts';

/** Visible palette shortcut; slash is available even when the configurable shortcut is switched off. */
export const commandKeys = (enabled: boolean, platform = navigator.platform, binding = DEFAULT_SHORTCUTS.commandPalette): string[] =>
  enabled ? shortcutTokens(binding, platform) : ['/'];
