/**
 * LG-12: Live's two pinned groups, Favorites and Recently watched, as `PagedChannels`, so the
 * same `ChannelList` shows them with what is on, progress, the ribbon and the stage. They used to
 * be separate pages with an "Added 3 days ago" column and no programme at all.
 *
 * The route names them like a group (`/s/:id/live/@favorites`, `?category=@recent` on Radio).
 * Both come from the core as refs (`favorites.list` in the user's order, `recent.list` newest
 * first); the rows near the screen ask for their channels in one `catalog.items` call (each under
 * its own `catalog.item` key, lib/itemBatch.ts), and now/next follows the
 * visible rows in fixed chunks, keyed by the entries' refs so it does not wait on the channels.
 * Only XMLTV now/next: a Stalker portal's own guide and the short EPG stay with the groups.
 */

import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { LIVE_VIEW_ID, liveFavoritesArgs, liveRecentArgs } from '@/api/bootPrefetch';
import { batchedItemQuery, rpcKey, useRpcQuery } from '@/api/query';
import type { RpcResult } from '@/api/transport';
import { itemKey, type Channel, type ContentType, type EpgNowNext, type FavoriteEntry, type ItemKey, type ItemRef, type RecentEntry } from '@/api/types';

import { MINUTE, ms } from '../lib/epgTime';
import { foldForFilter } from '../lib/groupFilter';
import { refreshNowNext } from './refreshNowNext';
import type { PagedChannels } from './usePagedChannels';

export type LiveView = 'favorites' | 'recent';

// The pinned groups' ids in the route and their list args live with the boot prefetch, so it asks
// for the same lists.
export { LIVE_VIEW_ID };

/** The view a route's group id names, if any. */
export function liveViewOf(categoryId: string | undefined): LiveView | undefined {
  if (categoryId === LIVE_VIEW_ID.favorites) return 'favorites';
  if (categoryId === LIVE_VIEW_ID.recent) return 'recent';
  return undefined;
}

/** Favorites past this many are left to their page. */
const VIEW_CAP = 1000;
/** Rows fetched beyond the visible ones, so a short scroll finds them drawn. */
const AROUND = 20;
/** now/next chunk: the one or two chunks on screen are asked, with stable keys while scrolling. */
const CHUNK = 60;
const CHANNEL_STALE_MS = 5 * 60_000;
const NO_ENTRIES: readonly ChannelEntry[] = [];

/** A channel known by its ref, with what to draw should the catalog no longer have it. */
export interface ChannelEntry {
  ref: ItemRef;
  /** Its row, where that is at hand: it is not asked for again. */
  channel?: Channel;
  snapshot: { title: string; subtitle?: string | null | undefined; posterUrl?: string | null | undefined };
}

/** An entry the catalog no longer answers for: its stored name and logo still fill the row. */
function snapshotChannel(e: ChannelEntry): Channel {
  return {
    ref: e.ref,
    name: e.snapshot.title,
    logoUrl: e.snapshot.posterUrl ?? undefined,
    categoryId: '',
    categoryName: e.snapshot.subtitle ?? '',
    isRadio: e.ref.contentType === 'radio',
  };
}

export interface LiveViewArgs {
  sourceId: string;
  contentType: ContentType;
  search?: string;
  /** The page clock: now/next refreshes once an airing programme ends. */
  now?: number;
  epgOffsetMinutes?: number;
}

export function useLiveViewChannels(view: LiveView | undefined, args: LiveViewArgs): PagedChannels | null {
  const { sourceId, contentType } = args;
  const favs = useRpcQuery('favorites.list', liveFavoritesArgs(sourceId), { enabled: view === 'favorites' && !!sourceId });
  const recents = useRpcQuery('recent.list', liveRecentArgs(sourceId), { enabled: view === 'recent' && !!sourceId });
  const q = view === 'favorites' ? favs : recents;

  const search = foldForFilter(args.search?.trim() ?? '');
  const entries = useMemo((): readonly ChannelEntry[] => {
    if (!view) return NO_ENTRIES;
    const raw: (FavoriteEntry | RecentEntry)[] =
      view === 'favorites'
        ? [...(favs.data ?? [])].sort((a, b) => a.position - b.position || a.addedAt.localeCompare(b.addedAt))
        : [...(recents.data ?? [])];
    // A search narrows the view by name, as it narrows a group.
    return raw
      .filter((e) => e.ref.contentType === contentType && (!search || foldForFilter(e.snapshot.title).includes(search)))
      .slice(0, VIEW_CAP);
  }, [view, favs.data, recents.data, contentType, search]);

  const refetch = q.refetch;
  const retry = useCallback(() => void refetch(), [refetch]);
  const paged = useEntryChannels(entries, { known: !!q.data, isLoading: q.isLoading, error: q.error, retry, allFavorites: view === 'favorites', now: args.now, epgOffsetMinutes: args.epgOffsetMinutes });
  return view ? paged : null;
}

export interface EntryChannelsArgs {
  /** The entries are the answer, not what stands in for it. */
  known: boolean;
  isLoading: boolean;
  error: unknown;
  retry(): void;
  /** Every one of them is a favorite: that need not be asked. */
  allFavorites?: boolean;
  now?: number | undefined;
  epgOffsetMinutes?: number | undefined;
}

/**
 * Channels known by their refs alone, as a paged list: the rows near the screen ask for their
 * channels in one call, and what is on follows the rows in view.
 */
export function useEntryChannels(entries: readonly ChannelEntry[], args: EntryChannelsArgs): PagedChannels {
  const queryClient = useQueryClient();
  const { known, isLoading, error, retry, allFavorites = false } = args;
  const offsetMinutes = args.epgOffsetMinutes ?? 0;
  const [range, setRange] = useState({ start: 0, end: 0 });
  const setVisibleRange = useCallback((start: number, end: number) => {
    setRange((r) => (r.start === start && r.end === end ? r : { start, end }));
  }, []);
  const nearFrom = Math.max(0, range.start - AROUND);
  const near = entries.slice(nearFrom, range.end + AROUND + 1);
  // The rows asked for together go out as one `catalog.items` call: one call per row sent about 40
  // on open and re-rendered the page once per answer.
  const items = useQueries({ queries: near.filter((e) => !e.channel).map((e) => batchedItemQuery(e.ref, CHANNEL_STALE_MS)) });
  // A new function whenever a channel arrives, so the rows read it.
  const stamp = items.map((i) => `${i.dataUpdatedAt}:${i.errorUpdatedAt}`).join(',');
  const getChannel = useCallback(
    (index: number): Channel | undefined => {
      const e = entries[index];
      if (!e || e.channel) return e?.channel;
      const state = queryClient.getQueryState<RpcResult<'catalog.item'>>(rpcKey('catalog.item', { ref: e.ref }));
      if (state?.data && 'isRadio' in state.data) return state.data;
      return state?.status === 'error' ? snapshotChannel(e) : undefined;
    },
    [entries, queryClient, stamp], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // now/next and the favorite flags of the one or two chunks on screen.
  const a = Math.floor(range.start / CHUNK);
  const b = Math.max(a, Math.floor(range.end / CHUNK));
  const refsA = useMemo((): ItemRef[] => entries.slice(a * CHUNK, (a + 1) * CHUNK).map((e) => e.ref), [entries, a]);
  const refsB = useMemo((): ItemRef[] => (b !== a ? entries.slice(b * CHUNK, (b + 1) * CHUNK).map((e) => e.ref) : []), [entries, a, b]);
  const nnArgs = (refs: ItemRef[]) => (offsetMinutes ? { refs, offsetMinutes, withDescription: false } : { refs, withDescription: false });
  const nnA = useRpcQuery('epg.nowNext', nnArgs(refsA), { enabled: refsA.length > 0, staleTime: 60_000 });
  const nnB = useRpcQuery('epg.nowNext', nnArgs(refsB), { enabled: refsB.length > 0, staleTime: 60_000 });
  const favA = useRpcQuery('favorites.contains', { refs: refsA }, { enabled: !allFavorites && refsA.length > 0 });
  const favB = useRpcQuery('favorites.contains', { refs: refsB }, { enabled: !allFavorites && refsB.length > 0 });
  const favSet = useMemo(() => new Set<ItemKey>([...(favA.data ?? []), ...(favB.data ?? [])].map(itemKey)), [favA.data, favB.data]);

  const getNowNext = useCallback(
    (index: number): EpgNowNext | undefined => {
      const e = entries[index];
      if (!e) return undefined;
      const key = itemKey(e.ref);
      return nnA.data?.[key] ?? nnB.data?.[key];
    },
    [entries, nnA.data, nnB.data],
  );
  const isFavorite = useCallback(
    (index: number) => {
      const e = entries[index];
      return !!e && (allFavorites || favSet.has(itemKey(e.ref)));
    },
    [allFavorites, entries, favSet],
  );

  // Refresh now/next once an airing programme has ended, at most once per clock tick.
  const now = args.now;
  useEffect(() => {
    if (now === undefined) return;
    const guideNow = now - offsetMinutes * MINUTE;
    const ended = (nn: EpgNowNext) =>
      nn.now ? ms(nn.now.end) > 0 && ms(nn.now.end) <= guideNow : !!nn.next && ms(nn.next.start) > 0 && ms(nn.next.start) <= guideNow;
    if ([nnA.data, nnB.data].some((m) => m && Object.values(m).some(ended))) refreshNowNext(queryClient, now);
  }, [queryClient, now, offsetMinutes, nnA.data, nnB.data]);

  const pendingA = refsA.length > 0 && nnA.isPending;
  const pendingB = refsB.length > 0 && nnB.isPending;
  const guidePending = pendingA || pendingB;
  const guidePendingAt = useCallback(
    (index: number) => {
      const chunk = Math.floor(index / CHUNK);
      return chunk === a ? pendingA : chunk === b ? pendingB : true;
    },
    [a, b, pendingA, pendingB],
  );
  return useMemo(() => {
    const loaded: { index: number; channel: Channel }[] = [];
    for (let i = nearFrom; i < nearFrom + near.length; i++) {
      const channel = getChannel(i);
      if (channel) loaded.push({ index: i, channel });
    }
    return {
      total: known ? entries.length : undefined,
      getChannel,
      getNowNext,
      isFavorite,
      setVisibleRange,
      isLoading,
      refreshing: false,
      error,
      retry,
      loaded,
      pageSize: CHUNK,
      guidePending,
      guidePendingAt,
      guideUnavailable: false,
      retryGuide: () => undefined,
    };
    // `near` follows `entries` and the range.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [known, isLoading, error, entries, nearFrom, near.length, getChannel, getNowNext, isFavorite, setVisibleRange, guidePending, guidePendingAt, retry]);
}
