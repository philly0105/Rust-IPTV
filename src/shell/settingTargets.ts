/**
 * Single settings the palette (and the Search page's "Settings and actions") lists by name, so
 * "subtitles" or "font size" opens the setting itself rather than the top of a long section. Each
 * opens `/settings/<section>#<id>`; the Settings page finds the setting by its label (the same i18n
 * key the row draws), scrolls to it and marks it, so the entries hold wherever in its section a
 * setting is moved. The keywords also serve the Settings page's own search. Keyed by setting,
 * never by position.
 *
 * Plain data (no React, no settings feature import), so the palette's chunk stays light.
 */

/**
 * Every Settings section, in page order. A copy of the settings feature's `SECTION_IDS` (importing
 * it would pull that module into the main chunk); a shell test fails when the two drift apart.
 */
export const SETTINGS_SECTIONS = [
  'everyday',
  'general',
  'appearance',
  'playback',
  'subtitles',
  'players',
  'epg',
  'recording',
  'downloads',
  'metadata',
  'streaming',
  'parental',
  'remote',
  'backup',
  'shortcuts',
  'about',
] as const;

export interface SettingTarget {
  /** The URL hash, and the palette item's id (`setting.<id>`). */
  id: string;
  /** The Settings section that holds it (`SETTINGS_SECTIONS`). */
  section: string;
  /** The setting's own label, namespaced (`settings:uiScale`): the palette row's title and what the page looks for. */
  label: string;
  /** More words it is found by, in English (the UI language's label always counts). */
  keywords: readonly string[];
  /**
   * A list, a form or a panel rather than one row with one control. The Settings page's search shows
   * rows with their controls; these it lists as links to where they are.
   */
  block?: true;
}

export const SETTING_TARGETS: readonly SettingTarget[] = [
  { id: 'language', section: 'general', label: 'settings:language', keywords: ['language', 'translation'] },
  { id: 'startup', section: 'general', label: 'settings:startupBehavior', keywords: ['start page', 'startup', 'on startup'] },
  { id: 'source-refresh', section: 'general', label: 'settings:refreshInterval', keywords: ['refresh', 'auto refresh', 'refresh interval'] },
  { id: 'min-rating', section: 'general', label: 'settings:vodMinRating', keywords: ['rating', 'minimum rating'] },
  { id: 'theme', section: 'appearance', label: 'settings:theme', keywords: ['theme', 'dark mode', 'light mode', 'oled'] },
  { id: 'accent', section: 'appearance', label: 'settings:accent', keywords: ['accent', 'colour', 'color'] },
  { id: 'interface-size', section: 'appearance', label: 'settings:uiScale', keywords: ['font size', 'text size', 'interface size', 'zoom', 'bigger text', 'scale'] },
  { id: 'density', section: 'appearance', label: 'settings:density', keywords: ['density', 'compact'] },
  { id: 'poster-size', section: 'appearance', label: 'settings:coverSize', keywords: ['poster size', 'cover size'] },
  { id: 'stream-format', section: 'playback', label: 'settings:streamFormat', keywords: ['hls', 'mpeg-ts', 'stream quality', 'quality'] },
  { id: 'reconnect', section: 'playback', label: 'settings:streamReconnect', keywords: ['reconnect', 'failover', 'dropped'] },
  { id: 'autoplay', section: 'playback', label: 'settings:autoplayNext', keywords: ['autoplay', 'next episode', 'up next'] },
  { id: 'captions', section: 'subtitles', label: 'settings:showCaptions', keywords: ['captions', 'closed captions', 'cc'] },
  { id: 'subtitles', section: 'subtitles', label: 'player:subtitleStyle.size', keywords: ['subtitles', 'subtitle style', 'subtitle size', 'subtitle color'] },
  { id: 'guide-offset', section: 'epg', label: 'settings:epgOffset', keywords: ['time offset', 'time shift', 'time zone', 'timezone'] },
  { id: 'guide-status', section: 'epg', label: 'settings:epgStatus', keywords: ['refresh guide', 'epg', 'xmltv'], block: true },
  { id: 'guide-urls', section: 'epg', label: 'settings:epgGlobalUrls', keywords: ['guide address', 'epg url', 'xmltv'], block: true },
  { id: 'recordings-folder', section: 'recording', label: 'settings:recordingsFolder', keywords: ['recordings', 'folder', 'dvr'] },
  { id: 'reminders', section: 'recording', label: 'settings:remindersEnabled', keywords: ['reminders', 'notifications', 'alerts'] },
  { id: 'downloads-folder', section: 'downloads', label: 'settings:downloadsFolder', keywords: ['downloads', 'folder', 'save to'] },
  { id: 'download-speed', section: 'downloads', label: 'settings:downloadSpeed', keywords: ['speed limit', 'bandwidth'] },
  { id: 'tmdb-key', section: 'metadata', label: 'settings:tmdbApiKey', keywords: ['tmdb', 'api key', 'the movie database'] },
  { id: 'streaming-page', section: 'streaming', label: 'settings:streamingEnabled', keywords: ['streaming', 'streaming page', 'netflix', 'disney', 'services'] },
  { id: 'streaming-tabs', section: 'streaming', label: 'settings:streamingTabsGroup', keywords: ['streaming tabs', 'order', 'services'], block: true },
  { id: 'trailer-banners', section: 'streaming', label: 'settings:streamingTrailers', keywords: ['trailers', 'trailer', 'youtube', 'banner'] },
  { id: 'remote', section: 'remote', label: 'settings:remoteEnabled', keywords: ['remote', 'phone', 'pairing'] },
  { id: 'backup-export', section: 'backup', label: 'settings:backupExport', keywords: ['backup', 'save a copy'] },
  { id: 'backup-secrets', section: 'backup', label: 'settings:backupIncludeSecrets', keywords: ['password', 'passwords', 'credentials', 'keys'] },
  { id: 'backup-import', section: 'backup', label: 'settings:backupImport', keywords: ['restore', 'backup'] },
  { id: 'image-cache', section: 'backup', label: 'settings:imageCache', keywords: ['cache', 'disk space', 'storage', 'posters'] },
  { id: 'reset', section: 'backup', label: 'settings:resetButton', keywords: ['reset', 'defaults'] },
  { id: 'updates', section: 'about', label: 'settings:updates', keywords: ['update', 'new version', 'upgrade'] },
  { id: 'diagnostics', section: 'about', label: 'settings:aboutDiagnostics', keywords: ['diagnostics', 'log', 'bug report'] },
];

/** The target a Settings URL hash names (`#interface-size`), if any. */
export function settingTarget(hash: string): SettingTarget | undefined {
  const id = hash.replace(/^#/, '');
  return SETTING_TARGETS.find((s) => s.id === id);
}

/** True when every typed word appears, unbroken, in `text` (case-insensitive), as the palette matches. */
export function containsWords(text: string, search: string): boolean {
  const hay = text.toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => hay.includes(word));
}
