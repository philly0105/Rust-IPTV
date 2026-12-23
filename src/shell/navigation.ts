/**
 * The shell's destinations: Watch (where playback starts) and Library (what the user kept,
 * downloaded, recorded or watched). The top bar, the Library page's tabs, the phone tab bar's More
 * sheet, the boot skeleton and the command palette's order all read these lists, so they never
 * drift apart.
 */

import {
  AlarmClock,
  Bookmark,
  CalendarRange,
  ChartColumn,
  Clapperboard,
  Download,
  HardDrive,
  Heart,
  History,
  House,
  Layers,
  LayoutGrid,
  Library,
  ListVideo,
  MonitorPlay,
  Radio,
  Search,
  Server,
  SlidersHorizontal,
  Trophy,
  Tv,
  type LucideIcon,
} from 'lucide-react';

import type { Source } from '@/api/types';

import { railLinkCurrent, railLinkIds, routeSourceId, sourceBasePath, sourceHomePath } from './railLinks';

/** The sections of a source that the top bar links to directly. */
export type SourceSection = 'live' | 'movies' | 'series';

export interface NavLinkDef {
  to: string;
  /** i18n key; a bare key is in the `shell` namespace. */
  labelKey: string;
  icon: LucideIcon;
  end?: boolean;
  /** First-run tour anchor (Run 3 C7, `src/features/onboarding/tour/steps.ts`). */
  tour?: 'live' | 'vod';
  /**
   * Live TV, Movies or Series: the link opens that section of a source, picked for the page on
   * show (`watchLinks`), and is current by `sectionCurrent`. Its `to` here is where it leads while
   * there are no sources.
   */
  section?: SourceSection;
  /** Stepped back: there are no sources, and the page has nothing to show until one is added. */
  dim?: boolean;
  /** Its page is of use with no sources (Home's welcome, Search, Game Day, Lists): never stepped back. */
  noSourceNeeded?: boolean;
  /** What runs away from the page that the link marks while it runs (activityMarks.tsx). */
  activity?: 'downloads' | 'recording';
  /**
   * Streaming: shown only while the page is on and has a tab to open (useStreamingNav), so
   * `watchLinks` leaves it out unless told it shows.
   */
  streaming?: boolean;
}

/**
 * Where Live TV, Movies or Series leads with no sources: the Sources page, as the phone tab's Live
 * TV, saying which link led there (`for`), so that link stays current there (sectionCurrent) rather
 * than giving its mark to Sources and settings.
 */
export function noSourcesTarget(section: SourceSection): string {
  return `/sources?for=${section}`;
}

/** The section whose link led to the Sources page (`/sources?for=…`), else null. */
export function sourcesFor(pathname: string, search: string): SourceSection | null {
  if (pathname !== '/sources') return null;
  const section = new URLSearchParams(search).get('for');
  return section === 'live' || section === 'movies' || section === 'series' ? section : null;
}

// Home is a house, not a layout glyph: a tile-shaped Home would echo Multi-view's grid (LayoutGrid,
// as in its page and menus).
export const WATCH_LINKS: readonly NavLinkDef[] = [
  { to: '/dashboard', labelKey: 'navDashboard', icon: House, noSourceNeeded: true },
  { to: '/search', labelKey: 'navSearch', icon: Search, noSourceNeeded: true },
  // A source's sections, with the icons of its own links (railLinks).
  // The tour's first step points here: Live TV leads to a source with channels to watch (liveTabTarget).
  { to: noSourcesTarget('live'), labelKey: 'railLive', icon: Tv, section: 'live', tour: 'live' },
  { to: '/epg', labelKey: 'navGuide', icon: CalendarRange },
  // The tour's movies step points here, or at My List when no source has movies.
  { to: noSourcesTarget('movies'), labelKey: 'railMovies', icon: Clapperboard, section: 'movies', tour: 'vod' },
  { to: noSourcesTarget('series'), labelKey: 'railSeries', icon: Layers, section: 'series' },
  // A tab per streaming service found in the playlists' group names, beside the catalog it draws on.
  { to: '/streaming', labelKey: 'navStreaming', icon: MonitorPlay, streaming: true },
  // Game Day: games from ESPN with the channels that carry them; the label is the page's title.
  // ESPN's games show with no sources too, only without channels to watch them on.
  { to: '/sports', labelKey: 'sports:title', icon: Trophy, noSourceNeeded: true },
  { to: '/multiview', labelKey: 'navMultiview', icon: LayoutGrid },
];

export const LIBRARY_LINKS: readonly NavLinkDef[] = [
  // The tour's "Movies, series and My List" step falls back on Library's link in the bar, which
  // stands for this page: unlike Movies, which a bar with no movies leaves out, it is always there.
  { to: '/my-list', labelKey: 'navMyList', icon: Bookmark, tour: 'vod' },
  { to: '/favorites', labelKey: 'navFavorites', icon: Heart },
  // Run 2: custom channel lists and watch stats reuse their pages' titles.
  // A list can be created before any source is added.
  // ListVideo, as the list page, its column and its empty state draw a channel list (library-12).
  { to: '/lists', labelKey: 'lists:title', icon: ListVideo, noSourceNeeded: true },
  { to: '/recent', labelKey: 'navRecent', icon: History },
  { to: '/downloads', labelKey: 'navDownloads', icon: Download, activity: 'downloads' },
  { to: '/my-videos', labelKey: 'navMyVideos', icon: HardDrive },
  // recording:
  { to: '/scheduled', labelKey: 'navScheduled', icon: AlarmClock, activity: 'recording' },
  { to: '/stats', labelKey: 'stats:title', icon: ChartColumn },
];

/** Whether `pathname` is `to` or a page under it. */
const under = (pathname: string, to: string) => pathname === to || pathname.startsWith(`${to}/`);

/**
 * The Library page `pathname` belongs to: a list belongs to Lists, one source's favorites or history
 * (`/s/:id/favorites`) to Favorites or Recently watched. Undefined for a page outside Library.
 */
export function libraryLink(pathname: string): NavLinkDef | undefined {
  const own = /^\/s\/[^/]+(\/(?:favorites|recent))(?:\/|$)/.exec(pathname)?.[1];
  return LIBRARY_LINKS.find((l) => (own ? l.to === own : under(pathname, l.to)));
}

/** The phone tab bar's width limit (Tailwind `sm`): below it the bar of places is at the foot. */
export const PHONE_QUERY = '(max-width: 639px)';

// ---------------------------------------------------------------------------
// The last source the user opened, for the top bar's Live, Movies and Series and the phone's tabs.

const LAST_SOURCE_KEY = 'tsrust.lastSource';

export function readLastSource(): string | null {
  try {
    return localStorage.getItem(LAST_SOURCE_KEY);
  } catch {
    return null;
  }
}

/** Remembers the source of a `/s/:id/...` (or archive) route; other routes leave it alone. */
export function rememberRouteSource(pathname: string): void {
  const id = routeSourceId(pathname);
  if (!id) return;
  try {
    if (localStorage.getItem(LAST_SOURCE_KEY) !== id) localStorage.setItem(LAST_SOURCE_KEY, id);
  } catch {
    // storage blocked: the tab falls back to the first source with channels
  }
}

/**
 * Where the Live TV tab goes: the live channels of the source the user last opened, when it still
 * exists and has channels; else the first source with channels that imported cleanly (as the
 * tour's Live step picks it), else the first with channels at all, else the first source's home
 * (a VOD-only account opens on its movies). Null with no sources.
 */
export function liveTabTarget(sources: readonly Source[] | undefined, lastSourceId: string | null): string | null {
  const list = sources ?? [];
  if (list.length === 0) return null;
  const live = (s: Source) => `${sourceBasePath(s.id)}/live`;
  const last = lastSourceId ? list.find((s) => s.id === lastSourceId) : undefined;
  if (last && last.channelCount > 0) return live(last);
  const watchable = list.filter((s) => s.channelCount > 0);
  const pick = watchable.find((s) => !s.lastError) ?? watchable[0];
  if (pick) return live(pick);
  return sourceHomePath(last ?? list[0]!);
}

/**
 * The catch-up archive opened from the TV guide (the guide passes `state.from`, and the archive's
 * Back leads there): the bars mark the guide on it rather than Live TV.
 */
export function archiveFromGuide(pathname: string, state: unknown): boolean {
  if (!pathname.startsWith('/live/archive/')) return false;
  const from = (state as { from?: unknown } | null)?.from;
  return typeof from === 'string' && /^\/epg(?:[/?#]|$)/.test(from);
}

/** True for the routes the Live TV tab stands for: a source's live or radio pages and the archive. */
export function isLiveRoute(pathname: string): boolean {
  return /^\/s\/[^/]+\/(live|radio)(\/|$)/.test(pathname) || pathname.startsWith('/live/archive/');
}

/**
 * Where the Movies or Series link goes: that section of `preferredId` when that source has it,
 * else of the first source that has it. "Has it" is a source's own rule (railLinkIds): always for
 * a Stalker portal and for an Xtream account before its first import, otherwise by the count.
 * Null when no source has it.
 */
export function vodTarget(sources: readonly Source[] | undefined, section: 'movies' | 'series', preferredId: string | null): string | null {
  const having = (sources ?? []).filter((s) => railLinkIds(s).includes(section));
  const pick = having.find((s) => s.id === preferredId) ?? having[0];
  return pick ? `${sourceBasePath(pick.id)}/${section}` : null;
}

/**
 * Where a section link goes. `preferredId` is the source on show, else the one last opened
 * (`routeSourceId(pathname) ?? readLastSource()`, as the phone tab reads it). Live TV goes where
 * the phone tab goes (liveTabTarget), Movies and Series by vodTarget. With no sources, or before
 * they have loaded, all three lead to the Sources page. Null when there are sources and none has
 * the section.
 */
export function sectionTarget(section: SourceSection, sources: readonly Source[] | undefined, preferredId: string | null): string | null {
  if (!sources?.length) return noSourcesTarget(section);
  return section === 'live' ? liveTabTarget(sources, preferredId) : vodTarget(sources, section, preferredId);
}

/**
 * Whether the page on show belongs to a section link, in any source: Live TV stands for the live
 * pages and the archive (isLiveRoute without radio, which has its own link), Movies and Series for what
 * railLinkCurrent counts for a source's own link (a movie's detail and player beside Movies). With
 * no sources, the Sources page the link led to (`search` holds its `for`). Callers pass `search`
 * only while there are no sources: `for` outlives the first add, and then the page is the sources'.
 */
export function sectionCurrent(section: SourceSection, pathname: string, search = ''): boolean {
  if (sourcesFor(pathname, search) === section) return true;
  // Radio has a link of its own in the phone's sheet and the palette, so Live TV leaves its pages to
  // that one there rather than lighting up beside it. The top bar has no Radio: see barCurrent.
  if (section === 'live') return isLiveRoute(pathname) && !/^\/s\/[^/]+\/radio(\/|$)/.test(pathname);
  // The route's own source segment, as it is in the path: decoding and encoding it again could
  // spell it differently.
  const base = /^\/s\/[^/?#]+/.exec(pathname)?.[0];
  return base !== undefined && railLinkCurrent({ id: section, to: `${base}/${section}` }, pathname);
}

/**
 * The Watch links as the bar, the sheet and the palette offer them: Live TV, Movies and Series pointed at a
 * source by sectionTarget, Movies or Series left out while no source has them, Streaming left
 * out unless `streaming` says it shows (useStreamingNav), and every link whose page needs a source
 * stepped back (`dim`) while there are none.
 */
export function watchLinks(sources: readonly Source[] | undefined, preferredId: string | null, streaming = false): NavLinkDef[] {
  const none = sources?.length === 0;
  return WATCH_LINKS.flatMap((l) => {
    if (l.streaming && !streaming) return [];
    const dim = none && !l.noSourceNeeded;
    if (!l.section) return [dim ? { ...l, dim } : l];
    const to = sectionTarget(l.section, sources, preferredId);
    return to === null ? [] : [{ ...l, to, dim }];
  });
}

/**
 * Radio as a Watch link, for the phone's More sheet: only with exactly one source, and only when
 * that source has stations by railLinkIds' rules. Null otherwise: with two or more sources each
 * one's Radio stays in its own card there.
 */
export function loneSourceRadio(sources: readonly Source[] | undefined): NavLinkDef | null {
  if (sources?.length !== 1) return null;
  const only = sources[0]!;
  if (!railLinkIds(only, { hasRadio: only.radioCount > 0 }).includes('radio')) return null;
  return { to: `${sourceBasePath(only.id)}/radio`, labelKey: 'railRadio', icon: Radio };
}

// ---------------------------------------------------------------------------
// The top bar.

/** What the top bar lists: the everyday places, one word each. */
export type BarId = 'home' | 'live' | 'guide' | 'movies' | 'series' | 'streaming' | 'sports' | 'library' | 'search';

export interface BarLink {
  id: BarId;
  to: string;
  labelKey: string;
  icon: LucideIcon;
  dim?: boolean;
  tour?: 'live' | 'vod' | 'search';
  activity?: 'any';
}

const BAR_IDS: Record<string, BarId> = { '/dashboard': 'home', '/epg': 'guide', '/streaming': 'streaming', '/sports': 'sports' };
/** Shorter words than the pages' own titles where there are any; the phone's tabs use them too. */
const BAR_LABELS: Partial<Record<BarId, string>> = { home: 'tabHome', live: 'tabLive', guide: 'tabGuide' };

/**
 * The top bar's links, in order: Home, Live, Guide, Movies, Series, Streaming (while it shows),
 * Game Day, Library, Search. Multi-view is opened from Live TV, Game Day and the player instead.
 */
export function barLinks(sources: readonly Source[] | undefined, preferredId: string | null, streaming: boolean): BarLink[] {
  const watch = watchLinks(sources, preferredId, streaming).flatMap((l): BarLink[] => {
    const id = l.section ?? BAR_IDS[l.to];
    if (!id) return [];
    return [{ id, to: l.to, labelKey: BAR_LABELS[id] ?? l.labelKey, icon: l.icon, ...(l.dim ? { dim: true } : {}), ...(l.tour ? { tour: l.tour } : {}) }];
  });
  return [
    ...watch,
    // Downloads and recordings run on pages inside Library, so their mark shows on it.
    { id: 'library', to: LIBRARY_LINKS[0]!.to, labelKey: 'navGroupLibrary', icon: Library, tour: 'vod', activity: 'any' },
    { id: 'search', to: '/search', labelKey: 'navSearch', icon: Search, tour: 'search' },
  ];
}

/**
 * The place the page on show belongs to, for the top bar: Live also stands for a source's radio and
 * for Multi-view, which it leads to; a page deeper in belongs to the place above it. Null for a page
 * in no place (Sources, Settings, a page that is not there). `search` counts only while there are no
 * sources (sectionCurrent).
 */
export function barCurrent(pathname: string, search: string, state: unknown): BarId | null {
  if (archiveFromGuide(pathname, state)) return 'guide';
  if (isLiveRoute(pathname) || under(pathname, '/multiview') || sectionCurrent('live', pathname, search)) return 'live';
  for (const section of ['movies', 'series'] as const) if (sectionCurrent(section, pathname, search)) return section;
  for (const [to, id] of Object.entries(BAR_IDS)) if (under(pathname, to)) return id;
  if (libraryLink(pathname)) return 'library';
  if (under(pathname, '/search') || /^\/s\/[^/]+\/search(\/|$)/.test(pathname)) return 'search';
  return null;
}

/** The two pages behind "Sources and settings". */
export const SETUP_LINKS: readonly NavLinkDef[] = [
  { to: '/sources', labelKey: 'sources', icon: Server, noSourceNeeded: true },
  { to: '/settings', labelKey: 'navSettings', icon: SlidersHorizontal, noSourceNeeded: true },
];
