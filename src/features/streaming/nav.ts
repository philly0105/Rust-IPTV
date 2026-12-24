/**
 * Paths of the Streaming page and the little it remembers per device. The shell imports this
 * from the entry chunk, so it reads nothing but `@/api/types`.
 *
 * Every storage access sits in try/catch: a private window, blocked site data or a full quota
 * makes the browser throw, and none of this is worth a broken page.
 */

import type { ItemRef, ServiceId, ServiceKind } from '@/api/types';
import { isServiceId } from '@/api/types';

export const STREAMING_PATH = '/streaming';

export type ServiceSection = 'home' | 'series' | 'movies' | 'my-list' | 'search';

/** Sections with a path segment of their own (Home is the service's bare path). */
const SECTION_SEGMENTS: ReadonlySet<string> = new Set<ServiceSection>(['series', 'movies', 'my-list', 'search']);

function isSectionSegment(value: string): value is Exclude<ServiceSection, 'home'> {
  return SECTION_SEGMENTS.has(value);
}

/** `/streaming/netflix` for Home, `/streaming/netflix/series` for a section. */
export function servicePath(id: ServiceId, section: ServiceSection = 'home'): string {
  return section === 'home' ? `${STREAMING_PATH}/${id}` : `${STREAMING_PATH}/${id}/${section}`;
}

/** See all for a row: `/streaming/netflix/browse/new`, with `?kind=` when the row is asked for one kind. */
export function serviceBrowsePath(id: ServiceId, rowId: string, kind?: ServiceKind): string {
  const path = `${STREAMING_PATH}/${id}/browse/${encodeURIComponent(rowId)}`;
  return kind ? `${path}?kind=${kind}` : path;
}

/** A title's page inside the takeover; undefined for anything but a movie or a series. */
export function serviceTitlePath(id: ServiceId, ref: ItemRef): string | undefined {
  if (ref.contentType !== 'movie' && ref.contentType !== 'series') return undefined;
  return `${STREAMING_PATH}/${id}/${ref.contentType}/${encodeURIComponent(ref.sourceId)}/${encodeURIComponent(ref.itemId)}`;
}

export interface ParsedStreamingPath {
  service: ServiceId;
  section: ServiceSection | 'browse' | 'title';
  /** The path after the service id, without the slashes around it and still URL-encoded: '' on Home, 'browse/new', 'movie/src1/42'. */
  rest: string;
}

/**
 * Reads a pathname under `/streaming/<serviceId>`. Null for `/streaming` itself, for an id that is
 * not one of the twelve (the development gallery's `preview` included) and for any shape no route
 * draws. A query string or hash, if one is passed along, is ignored.
 */
export function parseStreamingPath(pathname: string): ParsedStreamingPath | null {
  const path = pathname.split(/[?#]/, 1)[0] ?? '';
  if (!isStreamingPath(path)) return null;
  const segments = path.slice(STREAMING_PATH.length).split('/').filter((s) => s !== '');
  const [service, head, ...tail] = segments;
  if (!isServiceId(service)) return null;
  const rest = segments.slice(1).join('/');
  if (head === undefined) return { service, section: 'home', rest };
  if (isSectionSegment(head) && tail.length === 0) return { service, section: head, rest };
  if (head === 'browse' && tail.length === 1) return { service, section: 'browse', rest };
  if ((head === 'movie' || head === 'series') && tail.length === 2) return { service, section: 'title', rest };
  return null;
}

/** True for `/streaming` and everything under it. */
export function isStreamingPath(pathname: string): boolean {
  return pathname === STREAMING_PATH || pathname.startsWith(`${STREAMING_PATH}/`);
}

// ---------------------------------------------------------------------------
// Remembered state
// ---------------------------------------------------------------------------

const LAST_SERVICE_KEY = 'tsrust.streaming.lastService';
const LANG_KEY_PREFIX = 'tsrust.streaming.lang.';
const NAV_VISIBLE_KEY = 'tsrust.streaming.navVisible';
const IDENT_KEY = 'tsrust.streaming.ident';
const ENTRY_KEY = 'tsrust.streaming.entry';
const EXIT_FALLBACK = '/dashboard';
/** Longer than any path the app makes; a stored value past it is junk, not a place to go back to. */
const ENTRY_MAX_LENGTH = 2048;

type Store = 'local' | 'session';

function storage(store: Store): Storage {
  return store === 'local' ? window.localStorage : window.sessionStorage;
}

function read(store: Store, key: string): string | null {
  try {
    return storage(store).getItem(key);
  } catch {
    return null;
  }
}

function write(store: Store, key: string, value: string | undefined): void {
  try {
    if (value === undefined) storage(store).removeItem(key);
    else storage(store).setItem(key, value);
  } catch {
    // Not remembered this time; the page still works.
  }
}

/** The tab open last on this device, if it is still one of the twelve. */
export function readLastService(): ServiceId | null {
  const value = read('local', LAST_SERVICE_KEY);
  return isServiceId(value) ? value : null;
}

export function rememberLastService(id: ServiceId): void {
  write('local', LAST_SERVICE_KEY, id);
}

/** Language groups the core tags a group with when no single language fits (ServiceGroup.lang). */
const LANGUAGE_GROUP_IDS: ReadonlySet<string> = new Set(['multisub', 'scandinavian', 'african', 'indian', 'southIndian', 'exYu']);
/** A BCP 47 tag the way the core writes one: a language, then region or script subtags ('en', 'pt-BR'). */
const LANGUAGE_TAG = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

/**
 * True for a value a tab's language can hold: 'all', a language group id, or a well-formed
 * language tag. Anything else in storage (hand-edited, or written by a broken build) would reach
 * the language namer and every query, so it is ignored rather than trusted.
 */
export function isServiceLang(value: string): boolean {
  if (value === 'all' || LANGUAGE_GROUP_IDS.has(value)) return true;
  if (value.length > 35 || !LANGUAGE_TAG.test(value)) return false;
  try {
    // The browser's own check: a tag it rejects here would throw again wherever it is named.
    return Intl.getCanonicalLocales(value).length === 1;
  } catch {
    return false;
  }
}

/** The language picked in a tab; undefined follows the English-only setting, as does a stored value that is not a language. */
export function readServiceLang(id: ServiceId): string | undefined {
  const value = read('local', LANG_KEY_PREFIX + id);
  return value && isServiceLang(value) ? value : undefined;
}

/** True for the storage key of a tab's language, so another window's change can be followed. */
export function isServiceLangKey(key: string | null): boolean {
  return key !== null && key.startsWith(LANG_KEY_PREFIX);
}

/** `undefined` (or '') forgets the choice, so the tab follows the English-only setting again. */
export function rememberServiceLang(id: ServiceId, lang: string | undefined): void {
  write('local', LANG_KEY_PREFIX + id, lang ? lang : undefined);
}

/** Whether the sidebar row showed last time, so it does not pop in after the first answers; null when never known. */
export function readNavVisible(): boolean | null {
  const value = read('local', NAV_VISIBLE_KEY);
  if (value === '1') return true;
  if (value === '0') return false;
  return null;
}

export function rememberNavVisible(visible: boolean): void {
  write('local', NAV_VISIBLE_KEY, visible ? '1' : '0');
}

/** Services whose entrance animation has played in this session (a JSON array of ids). */
function identsPlayed(): ServiceId[] {
  const raw = read('session', IDENT_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isServiceId) : [];
  } catch {
    return [];
  }
}

/** True once the service's entrance animation has played in this session. */
export function identPlayed(id: ServiceId): boolean {
  return identsPlayed().includes(id);
}

export function markIdentPlayed(id: ServiceId): void {
  const played = identsPlayed();
  if (played.includes(id)) return;
  write('session', IDENT_KEY, JSON.stringify([...played, id]));
}

/** An in-app path outside the Streaming page that Exit may lead back to. */
function isExitTarget(value: string): boolean {
  if (value.length === 0 || value.length > ENTRY_MAX_LENGTH) return false;
  // One leading slash: '//host' would read as another origin.
  if (!value.startsWith('/') || value.startsWith('//')) return false;
  const pathname = value.split(/[?#]/, 1)[0] ?? '';
  // The root only redirects to the start screen: passing through it on the way in must not
  // replace the page the user was actually on.
  if (pathname === '/') return false;
  return !isStreamingPath(pathname);
}

/**
 * Remembers where the user was before the Streaming page (path plus search). Paths under
 * `/streaming`, the root redirect `/` and the empty path are ignored, whoever calls.
 */
export function rememberStreamingEntry(pathWithSearch: string): void {
  if (isExitTarget(pathWithSearch)) write('session', ENTRY_KEY, pathWithSearch);
}

/** Where Exit leads: the page the user came from in this session, else the dashboard. */
export function streamingExitTarget(): string {
  const value = read('session', ENTRY_KEY);
  return value !== null && isExitTarget(value) ? value : EXIT_FALLBACK;
}
