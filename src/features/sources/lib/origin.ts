/** Where a source comes from, in words that never hold a password, a token or a whole MAC address. */

import type { Source } from '@/api/types';

import { baseName } from './files';
import { displayHost } from './validate';

/** A pasted or uploaded playlist: nothing to download again, so its refresh re-imports the stored text. */
export function isTextSource(s: Pick<Source, 'm3u'>): boolean {
  return s.m3u?.origin === 'text';
}

type Translate = (k: string, o?: Record<string, unknown>) => string;

/**
 * "amber77 at line.example.com", each part kept whole in its own direction: next to an Arabic "at"
 * the digits of an address change sides.
 */
export function accountAt(user: string, host: string, t: Translate): string {
  return t('originAccount', { user: `\u2068${user}\u2069`, host: `\u2068${host}\u2069` });
}

/** One-line description of where a source comes from. Never shows secrets. */
export function sourceOrigin(s: Source, t: Translate): string {
  if (s.kind === 'm3u') {
    if (s.m3u?.origin === 'url') return displayHost(s.m3u.url) ?? t('originUrl');
    if (s.m3u?.origin === 'file') return s.m3u.filePath ? baseName(s.m3u.filePath) : t('originFile');
    return t('originPasted');
  }
  if (s.kind === 'xtream') {
    const host = displayHost(s.xtream?.serverUrl) ?? '';
    return s.xtream?.username ? accountAt(s.xtream.username, host, t) : host;
  }
  const host = displayHost(s.stalker?.portalUrl) ?? '';
  return s.stalker?.macAddress ? accountAt(maskMac(s.stalker.macAddress), host, t) : host;
}

/**
 * A Stalker MAC is the whole login, so the card shows only enough to tell two
 * accounts apart: the vendor prefix and the last byte (`00:1A:79:••:••:56`).
 * Anything that is not a MAC keeps its first and last two characters.
 */
export function maskMac(mac: string): string {
  const parts = mac.trim().split(/[:-]/);
  if (parts.length === 6) return [...parts.slice(0, 3), '••', '••', parts[5]].join(':');
  const v = mac.trim();
  return v.length <= 4 ? '••••' : `${v.slice(0, 2)}••••${v.slice(-2)}`;
}

/** Host of the source's own address, for error messages that do not name one. */
export function sourceHost(s: Source): string | undefined {
  if (s.kind === 'm3u') return s.m3u?.origin === 'url' ? displayHost(s.m3u.url) : undefined;
  if (s.kind === 'xtream') return displayHost(s.xtream?.serverUrl);
  return displayHost(s.stalker?.portalUrl);
}
