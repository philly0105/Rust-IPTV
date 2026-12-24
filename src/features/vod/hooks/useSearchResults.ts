import { useQueries } from '@tanstack/react-query';
import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';

import { useRpcQuery } from '@/api/query';
import { rpcRaw } from '@/api/transport';
import type { Page as PageOf, SeriesItem, Source, VodItem } from '@/api/types';
import { useProgrammeSearch } from '@/features/live/guide/programmeSearch';
import { useDebounced } from '@/features/live/hooks/useDebounced';
import { useDisplayPrefs } from '@/features/live/hooks/useDisplayPrefs';
import { useChannelNumberHits } from '@/shell/channelNumberSearch';

import {
  SEARCH_LIMIT,
  capSearchResult,
  groupSearchResults,
  narrowsQuery,
  nextSearchLimit,
  normalizeQuery,
  previewGroups,
  previewMatches,
  rankChannels,
  searchRequestLimit,
  searchTerms,
  sourceFacets,
  splitStalkerResults,
  withNumberHits,
  type SearchGroup,
  type SearchMore,
  type SourceFacet,
  type SourceSearch,
} from '../lib/search';
import { foldProgrammes, type ProgrammeRow } from '../lib/searchAnswer';
import type { SearchLocks } from './useSearchLocks';

/**
 * Portal searches wait longer than the library's and need a few characters: each one asks every
 * Stalker source for movies and series, up to 4 portal pages a call, so a shorter pause sent dozens of
 * portal requests per typed word.
 */
const PORTAL_DEBOUNCE_MS = 450;
const PORTAL_MIN_CHARS = 3;

/**
 * Guide programmes asked for one query (`epg.search`, per source and in all; the core allows 200). One
 * airing of a network show on regional and backup copies of its channel used up 50, so the page
 * answered "when is it on next" with one time only.
 */
const PROGRAMME_LIMIT = 200;

/** How long the first results of a visit wait for the guide's. */
const GUIDE_WAIT_MS = 200;

const EMPTY_STALKER = splitStalkerResults([]);

/**
 * Stalker portals keep VOD out of SQLite, so their movies and series are searched on the portal,
 * once the query has rested for PORTAL_DEBOUNCE_MS and has PORTAL_MIN_CHARS characters. A query
 * the page opens with (a link, Back) goes out at once.
 */
function useStalkerSearch(sources: readonly Source[], typed: string) {
  const targets = sources.filter((s) => s.kind === 'stalker');
  const wanted = [...typed].length >= PORTAL_MIN_CHARS ? typed : '';
  const rested = useDebounced(wanted, PORTAL_DEBOUNCE_MS);
  // Too short (or cleared): the portal results go at once rather than after the pause.
  const query = wanted ? rested : '';
  const results = useQueries({
    queries: targets.flatMap((s) =>
      (['movie', 'series'] as const).map((contentType) => {
        const args = { sourceId: s.id, query, contentType };
        return {
          queryKey: ['stalker.search', args],
          // The signal aborts a portal search that a newer query replaced.
          queryFn: async ({ signal }) => (await rpcRaw('stalker.search', args, { signal })) as PageOf<VodItem | SeriesItem>,
          enabled: !!query,
          staleTime: 60_000,
        };
      }),
    ),
  });
  // Waiting out the pause counts as pending, so the last portal results stay on screen meanwhile.
  const pending = (targets.length > 0 && !!wanted && wanted !== query) || (!!query && results.some((r) => r.isPending));
  // The same answers give the same arrays, so the result groups only rebuild when a portal answers.
  const stamp = `${query}\u0000${targets.map((s) => s.id).join(',')}\u0000${results.map((r) => r.dataUpdatedAt).join(',')}`;
  const fresh = useMemo(
    () => (query ? splitStalkerResults(results.flatMap((r) => r.data?.items ?? [])) : EMPTY_STALKER),
    [stamp], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // While the portals answer a new query, the last answered results stay on screen (useQueries
  // has no keepPreviousData across keys), so the list never flashes short or empty.
  const [settled, setSettled] = useState(fresh);
  if (!pending && settled !== fresh) setSettled(fresh);
  const failed = results.filter((r) => r.isError);
  return {
    ...(pending ? settled : fresh),
    pending,
    error: failed[0]?.error ?? undefined,
    retry: () => failed.forEach((r) => void r.refetch()),
  };
}

export interface SearchInput {
  /** Normalized; '' asks for nothing. */
  query: string;
  /** What the field holds, a moment ahead of `query`. */
  draft: string;
  /** The one source searched, if the search is that source's own. */
  sourceId: string | undefined;
  /** The source picked in the search of everything. */
  facet: string | undefined;
  /** Every source that is searched. */
  sources: readonly Source[];
  /** What asks for the PIN: what is on such a channel is left out, as Live TV leaves it out. */
  locks: SearchLocks;
}

export interface SearchResults {
  /** What matches in the library, by type, narrowed to what has been typed since. */
  groups: SearchGroup[];
  /** Types with more matches than are listed. */
  more: SearchMore;
  /** The sources that have matches, with how many. */
  facets: SourceFacet[];
  programmes: readonly ProgrammeRow[];
  /** The guide holds more than are listed. */
  programmesMore: boolean;
  /** The guide's part of the page has something to say. While it is asked again, as far as last time. */
  onTv: boolean;
  programmesPending: boolean;
  programmesError: unknown;
  retryProgrammes: () => void;
  /** The query these results answer. */
  answered: string;
  /** They answer an older query than the field holds, and do not narrow to it. */
  stale: boolean;
  /** Nothing to show yet. */
  loading: boolean;
  /** The library could not be searched. */
  error: unknown;
  /** A portal could not be searched. */
  portalError: unknown;
  retry: () => void;
  /** How many of a type are listed at most, the next step up, and going there. */
  limit: number;
  nextLimit: number | undefined;
  loadingMore: boolean;
  showMore: () => void;
}

/** Everything one query finds: the library, the portals, the guide and a channel's number. */
export function useSearchResults({ query, draft, sourceId, facet, sources, locks }: SearchInput): SearchResults {
  // Per-type cap, raised by "Show more"; any new query, scope or picked source starts again at the first step.
  const capKey = `${sourceId ?? ''}\u0000${facet ?? ''}\u0000${query}`;
  const [cap, setCap] = useState({ key: capKey, limit: SEARCH_LIMIT });
  const limit = cap.key === capKey ? cap.limit : SEARCH_LIMIT;
  const nextLimit = nextSearchLimit(limit);

  const requestLimit = searchRequestLimit(limit);
  // A picked source is searched alone, so its results and caps are its own.
  const searchSourceId = sourceId ?? facet;
  const catalogArgs = searchSourceId ? { query, sourceId: searchSourceId, limit: requestLimit } : { query, limit: requestLimit };
  // Its answers re-render the page in a transition, not in one task.
  const catalog = useRpcQuery('catalog.search', catalogArgs, { enabled: !!query, staleTime: 30_000, keepPrevious: true, transition: true });
  // The source menu keeps counting every source while one is picked (the same args as the
  // unfiltered first page, so picking a source reads it from the cache).
  const facetBase = useRpcQuery(
    'catalog.search',
    { query, limit: searchRequestLimit(SEARCH_LIMIT) },
    { enabled: !!query && !!facet, staleTime: 30_000, keepPrevious: true, transition: true },
  );
  const stalker = useStalkerSearch(sources, query);
  const prefs = useDisplayPrefs();
  const guideSources = useMemo(() => (facet ? [facet] : sources.map((s) => s.id)), [facet, sources]);
  const guide = useProgrammeSearch(guideSources, query, { enabled: !!query, limit: PROGRAMME_LIMIT, offsetMinutes: prefs.epgOffsetMinutes });
  // A typed channel number ("12") also finds the channel at that number in each searched source.
  const numbered = useChannelNumberHits(guideSources, query, !!query);

  // While a larger page loads, the previous page stays on screen: cap it by the limit it was fetched with.
  const [settledLimit, setSettledLimit] = useState(limit);
  useEffect(() => {
    if (catalog.data && !catalog.isPlaceholderData) setSettledLimit(limit);
  }, [catalog.data, catalog.isPlaceholderData, limit]);
  const dataLimit = catalog.isPlaceholderData ? settledLimit : limit;
  const capped = useMemo(() => capSearchResult(catalog.data, dataLimit), [catalog.data, dataLimit]);
  const loadingMore = catalog.isPlaceholderData && catalog.isFetching && cap.key === capKey && limit > settledLimit;
  // Channels in the user's region and named by the whole word lead; provider heading rows drop out.
  const ranked = useMemo(() => (capped.result ? { ...capped.result, live: rankChannels(capped.result.live, query) } : undefined), [capped.result, query]);
  const allSources = useMemo(() => [...sources], [sources]);
  const answerGroups = useMemo(
    () =>
      groupSearchResults({
        result: withNumberHits(ranked, numbered.channels),
        extraMovies: stalker.movies,
        extraSeries: stalker.series,
        sources: allSources,
        sourceFilter: facet,
      }),
    [ranked, numbered.channels, stalker.movies, stalker.series, allSources, facet],
  );

  // The query the results on screen answer (catalog.search keeps the last answer while a newer one
  // loads). While the field holds a longer query than that, the results narrow to it at
  // once, from the frame of the key, and the full answer replaces them when it arrives.
  const [answered, setAnswered] = useState(query);
  if (catalog.data && !catalog.isPlaceholderData && !catalog.isFetching && answered !== query) setAnswered(query);
  // The key's own render only echoes it in the field: narrowing the results follows as a deferred
  // render, which the next key interrupts, so a burst of typing never waits on the results.
  const draftQuery = normalizeQuery(useDeferredValue(draft));
  const narrowed = useMemo(() => (draftQuery && narrowsQuery(draftQuery, answered) ? searchTerms(draftQuery) : undefined), [draftQuery, answered]);
  const groups = useMemo(() => (narrowed ? previewGroups(answerGroups, narrowed) : answerGroups), [answerGroups, narrowed]);

  // The guide's rows wait for their own answer in the same way.
  const { locked } = locks;
  const guidePending = guide.pending || locks.pending;
  const guideHits = useMemo(() => guide.hits.filter((hit) => !locked(hit)), [guide.hits, locked]);
  const [rows, setRows] = useState<{ of: typeof guideHits; list: readonly ProgrammeRow[] }>({ of: guideHits, list: [] });
  if (!guidePending && rows.of !== guideHits) setRows({ of: guideHits, list: foldProgrammes(guideHits) });
  const programmes = useMemo(
    () => (query && guidePending && draftQuery ? rows.list.filter((r) => previewMatches(r.hit.program.title, searchTerms(draftQuery))) : query ? rows.list : []),
    [query, guidePending, draftQuery, rows.list],
  );

  const facetCapped = useMemo(() => (facet ? capSearchResult(facetBase.data, SEARCH_LIMIT) : capped), [facet, facetBase.data, capped]);
  // The counts come from the search of every source (each hit names its source): no source is
  // searched alone just to count it. Where a type hit its cap they are lower bounds
  // ("N+"). The picked source's own search is on screen already, so its count comes from that.
  const facetOwn = useMemo(
    () => (facet && catalog.data && !catalog.isPlaceholderData ? new Map<string, SourceSearch>([[facet, { groups: answerGroups, more: capped.more }]]) : undefined),
    [facet, catalog.data, catalog.isPlaceholderData, answerGroups, capped.more],
  );
  const facets = useMemo(
    () =>
      sourceId
        ? []
        : sourceFacets(groupSearchResults({ result: facetCapped.result, extraMovies: stalker.movies, extraSeries: stalker.series, sources: allSources }), facetCapped.more, facetOwn),
    [sourceId, facetCapped.result, facetCapped.more, stalker.movies, stalker.series, allSources, facetOwn],
  );

  const showMore = useCallback(() => nextLimit !== undefined && setCap({ key: capKey, limit: nextLimit }), [capKey, nextLimit]);
  const nothing = groups.length === 0 && programmes.length === 0;
  // Nor does it show anything while it cannot tell what is behind the PIN.
  const waiting = catalog.isPending || locks.pending || (nothing && (stalker.pending || numbered.pending || guidePending));
  // What the guide has decides how the page is laid out. The first results wait a moment for it, and
  // later ones go by its last answer meanwhile: nothing moves twice under the pointer.
  const [laidOut, setLaidOut] = useState(false);
  const ready = !!query && !waiting;
  if (!laidOut && ready && !guidePending) setLaidOut(true);
  useEffect(() => {
    if (laidOut || !ready) return;
    const timer = setTimeout(() => setLaidOut(true), GUIDE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [laidOut, ready]);
  const says = programmes.length > 0 || !!guide.error;
  const [said, setSaid] = useState(says);
  if (!guidePending && said !== says) setSaid(says);
  return {
    groups,
    more: capped.more,
    facets,
    programmes,
    programmesMore: guide.hits.length >= PROGRAMME_LIMIT,
    onTv: says || (guidePending && said),
    programmesPending: guidePending,
    programmesError: guide.error,
    retryProgrammes: guide.retry,
    answered: narrowed ? draftQuery : answered,
    stale: !!draftQuery && draftQuery !== answered && !narrowed,
    loading: !!query && (waiting || !laidOut),
    error: catalog.isError ? catalog.error : undefined,
    portalError: stalker.error,
    retry: () => {
      if (catalog.isError) void catalog.refetch();
      stalker.retry();
    },
    limit: dataLimit,
    nextLimit,
    loadingMore,
    showMore,
  };
}
