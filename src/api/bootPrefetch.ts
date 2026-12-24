/**
 * The first data of the screen the app opens on, asked for at boot (L3-ui-data-x7). A cold start
 * or reload of a channel list, a VOD landing page or Home otherwise sends its first requests only
 * once the page chunk has loaded and the page has rendered. main.tsx calls {@link prefetchScreenData}
 * with the URL (a deep link) or the saved screen (after settings arrive), so those requests run
 * alongside the chunk download and the first render, under the keys and arguments the pages ask
 * with: the pages' queries then read the cache (or join the request in flight) instead of asking
 * again. The pages build their arguments with the same functions below, so the two cannot drift.
 *
 * Kept small and free of page code: it is part of the entry chunk.
 */

import { matchPath } from 'react-router';

// A leaf module (no imports): the source the guide opens on when its URL names none.
import { defaultGuideSource } from '@/features/live/guide/lastSource';
// The Streaming page's query arguments, shared with its hooks so the keys match (types only).
import { serviceRowsArgs } from '@/features/streaming/args';
// Paths and remembered state only (it imports nothing but the types).
import { isStreamingPath, parseStreamingPath, readServiceLang } from '@/features/streaming/nav';

import { queryClient, rpcKey, type RpcCommand } from './query';
import { rpcRaw, type RpcArgs } from './transport';
import type { Category, Channel, ContentType, ItemRef, Page, Settings, Source } from './types';

/** Rows per `catalog.channels` page (usePagedChannels). */
export const CHANNEL_PAGE_SIZE = 120;

/** Titles in the recently added rail (useRecentlyAdded). */
export const RECENTLY_ADDED_LIMIT = 24;

/** `catalog.categories` as the live, radio and VOD landing pages ask it: shown and hidden in one request. */
export function categoriesArgs(sourceId: string, contentType: ContentType): RpcArgs<'catalog.categories'> {
  return { sourceId, contentType, includeHidden: true };
}

export interface ChannelListArgs {
  sourceId: string;
  categoryId?: string;
  search?: string;
  radio?: boolean;
}

/** One `catalog.channels` page of a channel list, as usePagedChannels asks it. */
export function channelPageArgs(list: ChannelListArgs, page: number, size: number = CHANNEL_PAGE_SIZE): RpcArgs<'catalog.channels'> {
  return {
    sourceId: list.sourceId,
    categoryId: list.categoryId,
    radio: list.radio || undefined,
    query: { offset: page * size, limit: size, search: list.search || undefined },
  };
}

/**
 * Live's pinned views, Favorites and Recently watched, by the ids the route has where a group id
 * would be (`/s/:id/live/@favorites`, `?category=@recent` on Radio).
 */
export const LIVE_VIEW_ID = { favorites: '@favorites', recent: '@recent' } as const;

/** A custom list opened in Live has its id behind this, in the same place (`/s/:id/live/@list:12`). */
export const LIVE_LIST_PREFIX = '@list:';

/** Channels in one of the rows All channels is made of: a group's first page there. */
export const SHELF_CHANNELS = 24;

/** Recently watched entries Live reads: for its view of them, and for the channel at its top. */
export const LIVE_RECENT_LIMIT = 100;

/** `favorites.list` as Live's Favorites view (and the guide's) asks it: the source's favorites. */
export function liveFavoritesArgs(sourceId: string): RpcArgs<'favorites.list'> {
  return { sourceId };
}

/** `recent.list` as Live's Recently watched view asks it. */
export function liveRecentArgs(sourceId: string): RpcArgs<'recent.list'> {
  return { sourceId, limit: LIVE_RECENT_LIMIT };
}

/**
 * `epg.nowNext` for a channel page's refs, as usePagedChannels asks it. The rows show titles and
 * times only (a play takes the title too), so the descriptions stay behind: about half the bytes
 * (L3-serve-ui-5).
 */
export function nowNextArgs(refs: ItemRef[], offsetMinutes: number): RpcArgs<'epg.nowNext'> {
  return offsetMinutes ? { refs, offsetMinutes, withDescription: false } : { refs, withDescription: false };
}

/** `favorites.contains` for a channel page's refs, as usePagedChannels asks it. */
export function favoritesContainsArgs(refs: ItemRef[]): RpcArgs<'favorites.contains'> {
  return { refs };
}

/** `settings.epgOffsetMinutes` as the live views apply it: whole minutes, 0 when unset or unusable. */
export function epgOffsetMinutesOf(settings: Settings | undefined): number {
  const offset = Number((settings as { epgOffsetMinutes?: unknown } | undefined)?.epgOffsetMinutes ?? 0);
  return Number.isFinite(offset) ? Math.trunc(offset) : 0;
}

/** `catalog.categories` as the guide's group picker asks it: the shown groups only. */
export function guideCategoriesArgs(sourceId: string): RpcArgs<'catalog.categories'> {
  return { sourceId, contentType: 'live' };
}

/** Asks for the guide's first grid chunk for these rows, as the guide page will (see {@link setGuideGridPrefetch}). */
export type GuideGridPrefetch = (refs: ItemRef[], params: URLSearchParams, settings: Settings | undefined) => void;

let guideGrid: GuideGridPrefetch | null = null;

/**
 * Set by the guide page's module as it loads. The grid's window follows the page's width, which
 * only a guide laid out earlier in the session knows, and its arguments are the page's own; until
 * then the function asks for nothing. Kept here as a hook, so no guide code joins the entry chunk.
 */
export function setGuideGridPrefetch(fn: GuideGridPrefetch | null): void {
  guideGrid = fn;
}

/** `catalog.recentlyAdded` for the recently added rail of a source kept in SQLite (not Stalker). */
export function recentlyAddedArgs(sourceId: string, kind: 'movie' | 'series', limit: number = RECENTLY_ADDED_LIMIT): RpcArgs<'catalog.recentlyAdded'> {
  return { sourceId, contentType: kind, limit };
}

/** Cards in each Home rail (DashboardPage). */
export const HOME_RAIL_LIMIT = 24;

/** Recent entries Home reads: its recently watched live rail and the source ranking. */
export const HOME_RECENT_LIMIT = 60;

/** `positions.continueWatching` as Home's hero and Continue watching rail ask it. */
export function homeContinueArgs(): RpcArgs<'positions.continueWatching'> {
  return { limit: HOME_RAIL_LIMIT };
}

/** `favorites.list` as Home's two favourites rails ask it: every source. */
export function homeFavoritesArgs(): RpcArgs<'favorites.list'> {
  return {};
}

/** `recent.list` as Home asks it. */
export function homeRecentArgs(): RpcArgs<'recent.list'> {
  return { limit: HOME_RECENT_LIMIT };
}

/** `catalog.recentlyAdded` across every source, for Home's hero and new arrivals rail. */
export function homeRecentlyAddedArgs(kind: 'movie' | 'series'): RpcArgs<'catalog.recentlyAdded'> {
  return { contentType: kind, limit: HOME_RAIL_LIMIT };
}

/** `services.rows` as a Streaming tab asks it; re-exported for the callers that found it here. */
export { serviceRowsArgs };

function prefetch<K extends RpcCommand>(cmd: K, args: RpcArgs<K>): void {
  void fetched(cmd, args).catch(() => undefined);
}

/** The answer under the page's key: the cached one while fresh, else a request (or the one in flight). */
function fetched<K extends RpcCommand>(cmd: K, args: RpcArgs<K>): Promise<unknown> {
  return queryClient.fetchQuery({ queryKey: rpcKey(cmd, args), queryFn: () => rpcRaw(cmd, args) });
}

/**
 * A page of channels, with their now/next and favourite flags after it, under usePagedChannels'
 * keys: the page asks for those only once the channels have rendered, a second round trip later.
 */
function prefetchChannels(args: RpcArgs<'catalog.channels'>): void {
  void fetched('catalog.channels', args)
    .then(async (page) => {
      const refs = (page as Page<Channel> | undefined)?.items.map((c) => c.ref) ?? [];
      if (refs.length === 0) return;
      const settings = await queryClient.ensureQueryData({ queryKey: rpcKey('settings.get'), queryFn: () => rpcRaw('settings.get') });
      prefetch('epg.nowNext', nowNextArgs(refs, epgOffsetMinutesOf(settings as Settings | undefined)));
      prefetch('favorites.contains', favoritesContainsArgs(refs));
    })
    .catch(() => undefined);
}

function prefetchChannelList(sourceId: string, categoryId: string | undefined, radio: boolean): void {
  prefetch('sources.get', { id: sourceId });
  const groups = fetched('catalog.categories', categoriesArgs(sourceId, radio ? 'radio' : 'live'));
  // The channel at the top is the one watched last, whatever is open under it.
  prefetch('recent.list', liveRecentArgs(sourceId));
  // The page's own views and the user's lists are not a page of a group: no group has their ids.
  if (categoryId === LIVE_VIEW_ID.recent) return void groups.catch(() => undefined);
  if (categoryId === LIVE_VIEW_ID.favorites || !categoryId) prefetch('favorites.list', liveFavoritesArgs(sourceId));
  if (categoryId?.startsWith(LIVE_LIST_PREFIX)) prefetch('lists.items', { id: categoryId.slice(LIVE_LIST_PREFIX.length) });
  else if (categoryId && categoryId !== LIVE_VIEW_ID.favorites) prefetchChannels(channelPageArgs({ sourceId, categoryId, radio }, 0));
  void groups
    .then((all) => {
      if (categoryId) return;
      // All channels: a row for each group. A source's only group is shown as a whole.
      const filled = (all as Category[] | undefined)?.filter((c) => !c.hidden && c.itemCount > 0) ?? [];
      if (filled.length === 1) prefetchChannels(channelPageArgs({ sourceId, radio }, 0));
      else if (filled[0]) prefetchChannels(channelPageArgs({ sourceId, categoryId: filled[0].id, radio }, 0, SHELF_CHANNELS));
    })
    .catch(() => undefined);
}

function prefetchVodLanding(sourceId: string, kind: 'movie' | 'series'): void {
  prefetch('catalog.categories', categoriesArgs(sourceId, kind));
  // The rail's request depends on the source's kind, which the boot `sources.list` answers (the
  // page seeds `sources.get` from it too, so that one is not asked for here).
  void queryClient
    .ensureQueryData({ queryKey: rpcKey('sources.list'), queryFn: () => rpcRaw('sources.list') })
    .then((list) => {
      const source = (list as Source[] | undefined)?.find((s) => s.id === sourceId);
      if (source && source.kind !== 'stalker') prefetch('catalog.recentlyAdded', recentlyAddedArgs(sourceId, kind));
    })
    .catch(() => undefined);
}

/**
 * The guide's first data, as EpgGridPage asks it: its source (the URL's, else the one browsed
 * last, else the first with live channels), the source's groups, then the first channel page and,
 * once a window has been laid out this session, the first grid chunk for it. A favorites or list
 * view asks for its list instead; a `focus` link opens elsewhere in the list, so its first chunk
 * is left to the page.
 */
function prefetchGuide(params: URLSearchParams): void {
  void queryClient
    .ensureQueryData({ queryKey: rpcKey('sources.list'), queryFn: () => rpcRaw('sources.list') })
    .then(async (list) => {
      const live = (list as Source[] | undefined)?.filter((s) => s.channelCount !== 0);
      const sourceId = params.get('source') ?? defaultGuideSource(live);
      if (!sourceId) return;
      prefetch('catalog.categories', guideCategoriesArgs(sourceId));
      const view = params.get('view');
      if (view === 'favorites') return prefetch('favorites.list', liveFavoritesArgs(sourceId));
      if (view?.startsWith('list:') && view.length > 5) return prefetch('lists.items', { id: view.slice(5) });
      const page = await fetched('catalog.channels', channelPageArgs({ sourceId, categoryId: params.get('category') ?? undefined }, 0));
      const refs = (page as Page<Channel> | undefined)?.items.map((c) => c.ref) ?? [];
      if (refs.length === 0 || params.get('focus') || !guideGrid) return;
      const settings = await queryClient.ensureQueryData({ queryKey: rpcKey('settings.get'), queryFn: () => rpcRaw('settings.get') });
      guideGrid(refs, params, settings as Settings | undefined);
    })
    .catch(() => undefined);
}

/**
 * Home's rail queries (performance audit SH-3), once the boot `settings.get` and `sources.list`
 * answer, under DashboardPage's keys and arguments: nothing without a source (Home shows its
 * welcome), and the new arrivals and TMDB trending only when a rail on screen reads them.
 */
function prefetchHome(): void {
  void Promise.all([
    queryClient.ensureQueryData({ queryKey: rpcKey('settings.get'), queryFn: () => rpcRaw('settings.get') }),
    queryClient.ensureQueryData({ queryKey: rpcKey('sources.list'), queryFn: () => rpcRaw('sources.list') }),
  ])
    .then(([settings, sources]) => {
      if (((sources as Source[] | undefined)?.length ?? 0) === 0) return;
      const s = settings as Settings | undefined;
      const show = (rail: keyof Settings['dashboardRails']) => s?.dashboardRails?.[rail] ?? true;
      prefetch('positions.continueWatching', homeContinueArgs());
      prefetch('favorites.list', homeFavoritesArgs());
      prefetch('recent.list', homeRecentArgs());
      if (show('hero') || show('recentlyAdded')) {
        prefetch('catalog.recentlyAdded', homeRecentlyAddedArgs('movie'));
        prefetch('catalog.recentlyAdded', homeRecentlyAddedArgs('series'));
      }
      // My List's shared query (LIST_ARGS in features/mylist/lib/cache.ts) and the custom list rails.
      prefetch('watchlist.list', {});
      prefetch('lists.list', undefined);
      if (s?.tmdb?.enabled && show('tmdbTrending')) prefetch('tmdb.trending', undefined);
    })
    .catch(() => undefined);
}

/**
 * The Streaming page: its tab list (which the index redirect and the tab strip wait for), and on
 * a tab's Home, Series or Movies the rows it lays out, in the tab's remembered language.
 */
function prefetchStreaming(pathname: string): void {
  prefetch('services.list', undefined);
  const at = parseStreamingPath(pathname);
  if (!at) return;
  const kind = at.section === 'series' ? 'series' : at.section === 'movies' ? 'movie' : at.section === 'home' ? undefined : null;
  if (kind === null) return;
  prefetch('services.rows', serviceRowsArgs(at.service, kind, readServiceLang(at.service)));
}

/**
 * Starts the first requests of the page at `path` (pathname and query), if it is a channel list
 * (`/s/:id/live[/:categoryId]`, `/s/:id/radio[?category=]`, Favorites, Recently watched and the
 * custom lists included; a group's first page with its now/next and favourite flags, and for All
 * channels the first group's), the TV guide (`/epg`),
 * a VOD landing page (`/s/:id/movies`, `/s/:id/series`), Home (`/dashboard`) or the Streaming
 * page (`/streaming...`). Any other path asks for nothing.
 */
export function prefetchScreenData(path: string): void {
  let url: URL;
  let pathname: string;
  try {
    url = new URL(path, 'http://boot.invalid');
    // Decoded a segment at a time, as the router matches it: links encode their ids (a pinned
    // view is `/live/%40favorites`), and matchPath leaves them encoded. An encoded slash stays
    // one, and matchPath turns it back into a slash inside its param.
    pathname = url.pathname
      .split('/')
      .map((s) => decodeURIComponent(s).replace(/\//g, '%2F'))
      .join('/');
  } catch {
    return;
  }
  const at = (pattern: string) => matchPath(pattern, pathname)?.params;
  if (at('/dashboard')) return prefetchHome();
  if (isStreamingPath(url.pathname)) return prefetchStreaming(url.pathname);
  if (at('/epg')) return prefetchGuide(url.searchParams);
  const live = at('/s/:sourceId/live/:categoryId') ?? at('/s/:sourceId/live');
  if (live?.sourceId) return prefetchChannelList(live.sourceId, live.categoryId, false);
  const radio = at('/s/:sourceId/radio');
  if (radio?.sourceId) return prefetchChannelList(radio.sourceId, url.searchParams.get('category') ?? undefined, true);
  const movies = at('/s/:sourceId/movies');
  if (movies?.sourceId) return prefetchVodLanding(movies.sourceId, 'movie');
  const series = at('/s/:sourceId/series');
  if (series?.sourceId) return prefetchVodLanding(series.sourceId, 'series');
}
