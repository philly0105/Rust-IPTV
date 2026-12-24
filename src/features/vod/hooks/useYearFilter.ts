import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { rpcKey } from '@/api/query';
import { rpc, type RpcError } from '@/api/transport';
import type { YearFacet } from '@/api/types';
import { intlLocale } from '@/lib/intl';
import type { SelectOption } from '@/ui';

import { ALL_CATEGORIES, type VodKind } from '../lib/paging';
import { decadeRange, hasYearRange, yearChoices, yearOptions, type YearRange } from '../lib/years';

/** What a page's year filter reads: its source, kind and category, and the range that is on. */
export interface YearFilterProps {
  sourceId: string;
  kind: VodKind;
  categoryId: string;
  /** False while the kind of the source is not known yet: nothing is asked for until then. Defaults to true. */
  ready?: boolean;
  /** A portal counts nothing: fixed decades, and the titles are filtered as they arrive. */
  stalker: boolean;
  /**
   * Whether this kind of source usually gives years (Xtream does, M3U mostly not). While the years are
   * being read the pick holds its place only where it does, or where this source has shown some before.
   */
  yearsLikely: boolean;
  range: YearRange;
  onRangeChange(range: YearRange): void;
  /** The counts leave out what "Hide watched" leaves out. */
  hideWatched: boolean;
}

/** One choice: a year, or a decade, and how many titles it has where the app knows. */
export interface YearChoice {
  name: string;
  range: YearRange;
  count?: string | undefined;
}

/** Sources whose titles had years this session: their pick keeps its place while it loads. */
const sourcesWithYears = new Set<string>();

/** The years a page's titles are from, and the range that is on. */
export function useYearFilter({ sourceId, kind, categoryId, ready = true, stalker, yearsLikely, range, onRangeChange, hideWatched }: YearFilterProps) {
  const { t, i18n } = useTranslation('vod');
  const facetArgs = useMemo(
    () => ({
      sourceId,
      contentType: kind,
      ...(categoryId && categoryId !== ALL_CATEGORIES ? { categoryId } : {}),
      ...(hideWatched ? { hideWatched: true } : {}),
    }),
    [sourceId, kind, categoryId, hideWatched],
  );
  const facets = useQuery<YearFacet[], RpcError>({
    queryKey: rpcKey('catalog.yearFacets', facetArgs),
    queryFn: () => rpc('catalog.yearFacets', facetArgs),
    enabled: ready && !stalker && !!sourceId,
    staleTime: 60_000,
    // Another category, or Hide watched: the old counts stay until the new ones are here.
    placeholderData: (prev, prevQuery) => {
      const p = prevQuery?.queryKey[1] as typeof facetArgs | null | undefined;
      return p && p.sourceId === sourceId && p.contentType === kind ? prev : undefined;
    },
  });
  // Years that could not be read are still there to choose from, without their counts.
  const blind = stalker || facets.isError;
  const choices = useMemo<YearChoice[]>(() => {
    const fmt = new Intl.NumberFormat(intlLocale(i18n.language));
    return yearChoices(blind, facets.data).map(({ year, decade, count }) => ({
      name: decade === undefined ? String(year) : t('decade', { decade }),
      range: decade !== undefined ? decadeRange(decade) : year !== undefined ? { from: year, to: year } : {},
      count: count === undefined ? undefined : fmt.format(count),
    }));
  }, [blind, facets.data, t, i18n.language]);
  const loading = !stalker && facets.isPending;
  if (!stalker && (facets.data?.length ?? 0) > 0) sourcesWithYears.add(sourceId);
  // Titles without any year have nothing to choose from, unless a link has set a range.
  const shown = (loading && (yearsLikely || sourcesWithYears.has(sourceId))) || choices.length > 0 || hasYearRange(range);

  const years = useMemo(() => yearOptions(blind, facets.data), [blind, facets.data]);
  /** The years for one end of a range, open-ended first. One that a link names is among them. */
  const boundOptions = (which: 'from' | 'to', of: YearRange): SelectOption[] => {
    const current = of[which];
    const list = current !== undefined && !years.includes(current) ? [...years, current].sort((a, b) => b - a) : years;
    return [{ value: '', label: '–' }, ...list.map((y) => ({ value: String(y), label: String(y) }))];
  };
  return { choices, loading, shown, range, onRangeChange, boundOptions };
}

export type YearFilter = ReturnType<typeof useYearFilter>;
