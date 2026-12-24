import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo } from 'react';

import type { RpcError } from '@/api/transport';
import { itemKey, type SeriesItem, type VodItem } from '@/api/types';

import { isNonEnglish } from '../lib/language';
import { buildPageRequest, filterByRating, pageOf, pageSizeFor, ratingFilterInCore, type GridQueryInput } from '../lib/paging';
import { filterByYear, hasYearRange, yearRangeKey, type YearRange } from '../lib/years';
import { useVodPage, useVodPagesInOrder } from './queries';
import { useWatchedPages } from './useWatched';

type Title = VodItem | SeriesItem;

/** Below this many titles left by its filters, a portal's grid goes on loading pages by itself. */
const FILTERED_MIN_VISIBLE = 60;

/**
 * A loaded page's titles that pass the rating, year and language filters, kept per page object: a new
 * page filters only itself instead of every page loaded before it. Watched titles are taken out after
 * this, since their lookup changes as pages arrive.
 */
const filteredPages = new WeakMap<object, { key: string; items: Title[] }>();

interface PortalFilter {
  minRating: number;
  years: YearRange;
  englishOnly: boolean;
  key: string;
}

function filteredPage(page: { items: Title[] }, f: PortalFilter): Title[] {
  const hit = filteredPages.get(page);
  if (hit && hit.key === f.key) return hit.items;
  const kept = filterByYear(filterByRating(page.items, f.minRating), f.years);
  const items = f.englishOnly ? kept.filter((i) => !isNonEnglish(i.title, i.categoryName)) : kept;
  filteredPages.set(page, { key: f.key, items });
  return items;
}

export interface GridTitles {
  /** What a portal's filters leave, as it arrives; undefined where the cells ask for their own pages. */
  loaded: readonly Title[] | undefined;
  /** Of `loaded`, those that have been watched. */
  watched: ReadonlySet<string>;
  total: number;
  /** `total` is all there is; a portal's filters know it once its last page is here. */
  counted: boolean;
  pending: boolean;
  error: RpcError | null;
  refetch(): void;
  /** Another order or filter has been asked for, and the titles of the last one are still on show. */
  refreshing: boolean;
  /** The title at a place of the grid, once its page is here. */
  itemAt(index: number): Title | undefined;
  /** Asks again for the page of a title that could not be loaded. */
  retryAt(index: number): void;
  /** The end of `loaded` is near. */
  loadMore(): void;
  loadingMore: boolean;
}

/**
 * The titles of a grid. m3u and Xtream catalogs are filtered in SQLite and page like any grid. A portal
 * can filter neither by rating, year and language nor by what has been watched, so with one of those on
 * its pages are loaded in order and filtered as they arrive.
 */
export function useGridTitles(input: GridQueryInput | undefined, englishOnlySetting: boolean): GridTitles {
  const qc = useQueryClient();
  const minRating = input?.minRating ?? 0;
  const { yearFrom, yearTo, hideWatched = false } = input ?? {};
  const years = useMemo<YearRange>(() => ({ ...(yearFrom !== undefined ? { from: yearFrom } : {}), ...(yearTo !== undefined ? { to: yearTo } : {}) }), [yearFrom, yearTo]);
  const portal = !!input && !ratingFilterInCore(input.sourceKind);
  const englishOnly = portal && englishOnlySetting;
  const here = portal && (minRating > 0 || englishOnly || hasYearRange(years) || hideWatched);

  const pages = useVodPagesInOrder(input, here);
  const seen = useWatchedPages(pages.data?.pages, here);
  const kept = useMemo(() => {
    if (!here) return undefined;
    const filter = { minRating, years, englishOnly, key: `${minRating}|${yearRangeKey(years)}|${englishOnly}` };
    const all = pages.data?.pages ?? [];
    // With Hide watched a page shows once its own lookup has answered.
    const items = (hideWatched ? all.slice(0, seen.settled) : all).flatMap((p) => filteredPage(p, filter));
    return hideWatched ? items.filter((i) => !seen.keys.has(itemKey(i.ref))) : items;
  }, [here, englishOnly, pages.data, minRating, years, hideWatched, seen]);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = pages;
  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  useEffect(() => {
    if (kept && kept.length < FILTERED_MIN_VISIBLE) loadMore();
  }, [kept, loadMore]);
  const allHere = here && pages.isSuccess && !hasNextPage && (!hideWatched || seen.settled >= (pages.data?.pages.length ?? 0));

  const first = useVodPage(here ? undefined : input, 0);
  const pageSize = pageSizeFor(input?.sourceKind ?? 'xtream');
  const itemAt = useCallback(
    (index: number) => {
      if (kept || !input) return kept?.[index];
      const page = pageOf(index, pageSize);
      const { cmd, args } = buildPageRequest(input, page);
      return qc.getQueryData<{ items: Title[] }>([cmd, args])?.items[index - page * pageSize];
    },
    [kept, input, pageSize, qc],
  );
  const retryAt = useCallback(
    (index: number) => {
      if (!input) return;
      const { cmd, args } = buildPageRequest(input, pageOf(index, pageSize));
      void qc.refetchQueries({ queryKey: [cmd, args], exact: true });
    },
    [input, pageSize, qc],
  );
  return {
    loaded: kept,
    watched: seen.keys,
    total: kept ? kept.length : (first.data?.total ?? 0),
    counted: here ? allHere : !!first.data,
    pending: !input || (kept ? pages.isPending || (kept.length === 0 && !allHere) : first.isPending),
    error: here ? pages.error : first.error,
    refetch: () => void (here ? pages.refetch() : first.refetch()),
    refreshing: !here && first.isPlaceholderData && first.isFetching,
    itemAt,
    retryAt,
    loadMore,
    loadingMore: here && isFetchingNextPage,
  };
}
