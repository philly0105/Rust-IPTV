/**
 * Shell hooks and the layout route component.
 */

export { useHeaderTitleAnchor, useShell, useShellHeader, useShellStore, useTakeover } from './store';
export type { HeaderBack, HeaderSearch, HeaderState, ShellApi, ShellStore } from './store';
export { focusRoom, pictureSeed, useRoom } from './ambient';
export type { RoomArt } from './ambient';
export { registerCommands, useCommandList, commandRegistry } from './commands';
export type { Command } from './commands';
export { useShortcut, useShortcutList, shortcutRegistry, parseCombo, normalizeCombo, matches as comboMatches } from './shortcuts';
export type { ShortcutInfo, ShortcutOptions } from './shortcuts';
export { railLinks, railLinkIds, sourceBasePath, sourceHomePath } from './railLinks';
export type { RailLink, RailLinkId, RailLinkOptions, RailLinkSource } from './railLinks';
export {
  useTheme,
  persistTheme,
  resolveTheme,
  useAppearance,
  previewAppearance,
  sanitizeAppearance,
  clampUiScale,
  applyAppearanceToDocument,
  APPEARANCE_STORAGE_KEY,
  DEFAULT_APPEARANCE,
} from './theme';
export type { Appearance, ResolvedTheme, ThemeApi } from './theme';
export { useSettings } from './useSettings';
export { ShellLayout } from './ShellLayout';
export { DOCUMENTED_SHORTCUTS, SHORTCUT_AREA_KEYS, groupShortcuts } from './ShortcutOverlay';
