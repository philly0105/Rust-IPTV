import { useQueries } from '@tanstack/react-query';
import type { Virtualizer } from '@tanstack/react-virtual';
import { History, Radio, RotateCw, Search, SearchX, Settings as SettingsIcon, TriangleAlert, X } from 'lucide-react';
import { memo, useCallback, useContext, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useNavigationType, useParams, useSearchParams } from 'react-router';

import { useRpcQuery } from '@/api/query';
import { isDesktop, rpcRaw } from '@/api/transport';
import { itemKey, type Channel, type GuideSearchHit, type Page as PageOf, type RecentEntry, type SeriesItem, type Source, type VodItem } from '@/api/types';
import { guideHitLink, useProgrammeSearch } from '@/features/live/guide/programmeSearch';
import { useDebounced } from '@/features/live/hooks/useDebounced';
import { ChannelLogo, ChannelName } from '@/features/live/components/ChannelLogo';
import { useDisplayPrefs } from '@/features/live/hooks/useDisplayPrefs';
import { displayChannelName, plainChannelName } from '@/features/live/lib/channelName';
import { ms } from '@/features/live/lib/epgTime';
// The Scheduled list's clock and day words, from the module itself (pure helpers, no hooks).
import { clockTime, dayHeading } from '@/features/recording/lib/schedule';
import { useParentalStatus } from '@/features/parental/status';
import type { PlayItemArgs } from '@/features/player';
import { NoSourcesState, useNoSourcesAdding } from '@/features/sources/components/NoSourcesState';
import { useChannelNumberHits } from '@/shell/channelNumberSearch';
import { SearchEverythingLink } from '@/shell/SearchEverythingLink';
import { containsWords, SETTING_TARGETS, SETTINGS_SECTIONS } from '@/shell/settingTargets';
import { buttonMenuAnchor, ChannelMenuContext, joinList } from '@/shell/dashboard/cards';
import { ChannelMenuHost } from '@/shell/dashboard/ChannelCardMenu';
import { intlLocale, numberFormat } from '@/lib/intl';
import { snapshotTitle } from '@/lib/title';

import { GridMyListProvider, myListTarget, PosterCard } from '../components/PosterCard';
import { PosterRail } from '../components/PosterRail';
import { isSourceMissing, SourceMissing } from '../components/SourceMissing';
import { resumeKey, useResumeLookup, useSettings, useSource, useSourcesList } from '../hooks/queries';
import { rememberSpot, useScrollMemory } from '../hooks/useScrollMemory';
import { usePosterMenu } from '../hooks/usePosterMenu';
import { useSearchLocks } from '../hooks/useSearchLocks';
import { useWatchedKeys } from '../hooks/useWatched';
import { usePageHeader } from '../hooks/usePageHeader';
import { useShowSourceName } from '../hooks/useShowSourceName';
import { useUrlSearchDraft } from '../hooks/useUrlSearchDraft';
import { handleGridKeyDown } from '../lib/gridNav';
import { itemLanguage } from '../lib/language';
import { clearSearches, forgetSearch, rememberSearch, setRecentSearchesPaused, useRecentSearches } from '../lib/recentSearches';
import {
  SEARCH_LIMIT,
  capSearchResult,
  detailHref,
  groupDuplicateHits,
  groupSearchResults,
  narrowsQuery,
  nextSearchLimit,
  normalizeQuery,
  previewGroups,
  rankChannels,
  searchRequestLimit,
  searchTerms,
  sourceFacets,
  splitStalkerResults,
  type GroupedHit,
  type SearchGroup,
  type SearchGroupKind,
  type SearchHit,
  type SearchMore,
  type SourceSearch,
  withNumberHits,
} from '../lib/search';
import { useCoverWidth } from '../hooks/useCoverWidth';
import { useRailCardWidth } from '../hooks/useRailCardWidth';
import { Badge, Button, EmptyState, ErrorState, FilterChip, IconButton, LivePill, Page, PosterCellWidthContext, SectionHeader, Skeleton, TOUCH_TARGET, Tabs, cn, filterChipClass, gridLayout, tabPanelProps, useListVirtualizer, useScaledPx, useToast, errorDescription } from '@/ui';

/**
 * Pause after the last keystroke before the query runs (L2-perf-ui-5): with `catalog.search`
 * under 50 ms this answers inside the 150 ms budget. A request a newer query replaced is aborted
 * (its query loses its observer, and `useRpcQuery` hands the signal to the transport).
 */
const DEBOUNCE_MS = 100;

/**
 * Portal searches wait longer and need a few characters (VD-6): each one asks every Stalker
 * source for movies and series, up to 4 portal pages a call, so the library's 100 ms pause sent
 * dozens of portal requests per typed word.
 */
const PORTAL_DEBOUNCE_MS = 450;
const PORTAL_MIN_CHARS = 3;

/** The URL keeps the text as typed (spaces too); blank text removes `q`. */
const keepTyped = (draft: string) => (draft.trim() ? draft : '');

/** The shell header's search field, which this page feeds through `usePageHeader`. */
const headerField = () => document.querySelector<HTMLInputElement>('[data-shell-search]');

/**
 * Focuses the header search field once it exists and holds focus (the header mounts or swaps
 * it after this page publishes its header), checking every 50 ms for a moment. Focus the user
 * has moved anywhere else meanwhile is left alone; only `<body>` and the control that opened
 * the page (a rail link) give way. Returns the cancel function.
 */
function focusFieldWhenReady(timeoutMs = 1500): () => void {
  const opener = document.activeElement;
  const deadline = Date.now() + timeoutMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const step = () => {
    const field = headerField();
    const active = document.activeElement;
    if (field && active === field) return;
    if (active && active !== document.body && active !== opener) return;
    field?.focus();
    if (Date.now() < deadline) timer = setTimeout(step, 50);
  };
  step();
  return () => clearTimeout(timer);
}

/**
 * Focuses result `index` once its row is mounted (rows are virtualized, so a row scrolled to a
 * moment ago mounts a frame or two later). `reveal` scrolls it into view; without it, focus
 * already taken elsewhere is never stolen. `section` picks the Top results section that numbers
 * the index (each counts from 0); without one, the first result with that index.
 */
function focusResult(scroller: HTMLElement, index: number, reveal: boolean, section?: string, frames = 10): void {
  if (!reveal) {
    const active = document.activeElement;
    if (active && active !== document.body) return;
  }
  // Matched by value, not in a selector: a remembered section is read back from storage.
  const scope = section ? [...scroller.querySelectorAll<HTMLElement>('[data-search-section]')].find((el) => el.dataset['searchSection'] === section) : scroller;
  const cell = scope?.querySelector<HTMLElement>(`[data-grid-index="${index}"]`);
  if (cell) {
    cell.focus({ preventScroll: true });
    if (reveal) cell.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  } else if (frames > 0) {
    requestAnimationFrame(() => focusResult(scroller, index, reveal, section, frames - 1));
  }
}

const EMPTY_STALKER = splitStalkerResults([]);

/**
 * Guide programmes the Programmes tab asks for one query (`epg.search`, per source and in all;
 * the core allows 200). One airing of a network show on the owner's regional and backup copies
 * used up 50, so the tab answered "when is it on next" with one time only.
 */
const PROGRAMME_LIMIT = 200;

/**
 * Stalker portals keep VOD out of SQLite, so their movies and series are searched on the portal,
 * once the query has rested for PORTAL_DEBOUNCE_MS and has PORTAL_MIN_CHARS characters. A query
 * the page opens with (a link, Back) goes out at once.
 */
function useStalkerSearch(sources: Source[], typed: string) {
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

/** `/search` (every source) and `/s/:sourceId/search` (one source). Movies and series open details; channels play. */
export function SearchPage({ scoped }: { scoped?: boolean }) {
  const { t } = useTranslation('vod');
  const { toast } = useToast();
  const { sourceId: routeSourceId } = useParams();
  const sourceId = scoped ? routeSourceId : undefined;
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const facet = scoped ? undefined : (params.get('source') ?? undefined);
  const typeParam = params.get('type');
  // The field's text, debounced into `q`; a write of its own never comes back over newer typing (L3-vod-1).
  const [draft, setDraft] = useUrlSearchDraft({ delayMs: DEBOUNCE_MS, toParam: keepTyped });
  const query = normalizeQuery(q);

  // While parental controls are set, recent searches are neither kept nor offered, and setting
  // them clears the list (lib/recentSearches). Before paint, so a stored chip never flashes up;
  // until the status says controls are off (a cold start, a status that failed to load), the
  // zero state offers none either.
  const parental = useParentalStatus();
  const parentalOn = parental.data?.enabled;
  useLayoutEffect(() => {
    if (parentalOn !== undefined) setRecentSearchesPaused(parentalOn);
  }, [parentalOn]);

  const sourcesQ = useSourcesList();
  const adding = useNoSourcesAdding();
  const scopedSource = useSource(sourceId);
  const allSources = useMemo(() => sourcesQ.data ?? [], [sourcesQ.data]);
  const searchSources = useMemo(
    () => (sourceId ? (scopedSource.data ? [scopedSource.data] : []) : allSources),
    [sourceId, scopedSource.data, allSources],
  );

  // Per-type cap, raised by "Show more"; any new query, scope, or source facet starts again at the first step.
  const capKey = `${sourceId ?? ''}\u0000${facet ?? ''}\u0000${query}`;
  const [cap, setCap] = useState({ key: capKey, limit: SEARCH_LIMIT });
  const limit = cap.key === capKey ? cap.limit : SEARCH_LIMIT;
  const nextLimit = nextSearchLimit(limit);

  const requestLimit = searchRequestLimit(limit);
  // A source facet searches that source alone, so its results and caps are its own.
  const searchSourceId = sourceId ?? facet;
  const catalogArgs = searchSourceId ? { query, sourceId: searchSourceId, limit: requestLimit } : { query, limit: requestLimit };
  // Its answers re-render the page in a transition (NAV-3), not in one task.
  const catalog = useRpcQuery('catalog.search', catalogArgs, { enabled: !!query, staleTime: 30_000, keepPrevious: true, transition: true });
  // The chips keep counting every source while a facet narrows the results (the same args as the
  // unfiltered first page, so picking a chip reads it from the cache).
  const facetBase = useRpcQuery(
    'catalog.search',
    { query, limit: searchRequestLimit(SEARCH_LIMIT) },
    { enabled: !!query && !!facet, staleTime: 30_000, keepPrevious: true, transition: true },
  );
  const stalker = useStalkerSearch(searchSources, query);
  // Guide programmes: every searched source's, or the picked chip's.
  const prefs = useDisplayPrefs();
  const programmeSources = useMemo(() => (facet ? [facet] : searchSources.map((s) => s.id)), [facet, searchSources]);
  const programmes = useProgrammeSearch(programmeSources, query, { enabled: !!query, limit: PROGRAMME_LIMIT, offsetMinutes: prefs.epgOffsetMinutes });
  // A typed channel number ("12") also finds the channel at that number in each searched source.
  const numbered = useChannelNumberHits(programmeSources, query, !!query);

  // While a larger page loads, the previous page stays on screen: cap it by the limit it was fetched with.
  const [settledLimit, setSettledLimit] = useState(limit);
  useEffect(() => {
    if (catalog.data && !catalog.isPlaceholderData) setSettledLimit(limit);
  }, [catalog.data, catalog.isPlaceholderData, limit]);
  const dataLimit = catalog.isPlaceholderData ? settledLimit : limit;
  const capped = useMemo(() => capSearchResult(catalog.data, dataLimit), [catalog.data, dataLimit]);
  const loadingMore = catalog.isPlaceholderData && catalog.isFetching && cap.key === capKey && limit > settledLimit;
  // Channels in the user's region and named by the whole word lead; provider heading rows drop out.
  const ranked = useMemo(
    () => (capped.result ? { ...capped.result, live: rankChannels(capped.result.live, query) } : undefined),
    [capped.result, query],
  );

  const answerGroups = useMemo(
    () =>
      groupSearchResults({
        result: withNumberHits(ranked, numbered.channels),
        extraMovies: stalker.movies,
        extraSeries: stalker.series,
        sources: allSources.length ? allSources : searchSources,
        sourceFilter: facet,
      }),
    [ranked, numbered.channels, stalker.movies, stalker.series, allSources, searchSources, facet],
  );
  // L3-vod-5: the query the results on screen answer (catalog.search keeps the last answer while a
  // newer one loads). While the box holds a longer query than that, the results narrow to it at
  // once, from the frame of the key, and the full answer replaces them when it arrives.
  const [answered, setAnswered] = useState(query);
  if (catalog.data && !catalog.isPlaceholderData && !catalog.isFetching && answered !== query) setAnswered(query);
  // The key's own render only echoes it in the field: narrowing the results follows as a deferred
  // render, which the next key interrupts, so a burst of typing never waits on the result grids.
  const draftQuery = normalizeQuery(useDeferredValue(draft));
  const previewTerms = useMemo(
    () => (draftQuery && narrowsQuery(draftQuery, answered) ? searchTerms(draftQuery) : undefined),
    [draftQuery, answered],
  );
  const groups = useMemo(() => (previewTerms ? previewGroups(answerGroups, previewTerms) : answerGroups), [answerGroups, previewTerms]);
  const facetCapped = useMemo(
    () => (facet ? capSearchResult(facetBase.data, SEARCH_LIMIT) : capped),
    [facet, facetBase.data, capped],
  );
  // L2-perf-desktop-11: chips count from the all-sources result (every hit names its source); no
  // source is searched alone just to count it. Where a type hit its cap those counts are lower
  // bounds ("N+"). The picked chip's own search is on screen already, so its count comes from it.
  const facetOwn = useMemo(
    () => (facet && catalog.data && !catalog.isPlaceholderData ? new Map<string, SourceSearch>([[facet, { groups: answerGroups, more: capped.more }]]) : undefined),
    [facet, catalog.data, catalog.isPlaceholderData, answerGroups, capped.more],
  );
  const facets = useMemo(
    () =>
      scoped
        ? []
        : sourceFacets(
            groupSearchResults({ result: facetCapped.result, extraMovies: stalker.movies, extraSeries: stalker.series, sources: allSources }),
            facetCapped.more,
            facetOwn,
          ),
    [scoped, facetCapped.result, facetCapped.more, stalker.movies, stalker.series, allSources, facetOwn],
  );

  // A source is named only when there are others to tell it from (useShowSourceName); with one,
  // a source's search is "Search this source", as on its landing.
  const showSourceName = useShowSourceName();
  const scopeName = showSourceName ? scopedSource.data?.name : undefined;
  // One name for the global search: the header box that opened it says "Search everything" too.
  const placeholder = scoped ? (scopeName ? t('searchInSource', { source: scopeName }) : t('searchSource')) : t('searchEverything');
  const startTitle = scoped ? (scopeName ? t('searchSourceTitle', { source: scopeName }) : t('searchSource')) : t('searchTitle');
  // ArrowDown in the header field moves into the results (when there are any on screen).
  // Reads only refs, so the header the shell holds never calls a stale copy.
  const onFieldKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'ArrowDown' || e.defaultPrevented || e.nativeEvent.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const scroller = scrollRef.current;
    if (!scroller?.querySelector('[data-grid-index]')) return;
    e.preventDefault();
    // Scrolled far down, the first row is not mounted: go back up to it.
    if (!scroller.querySelector('[data-grid-index="0"]')) scroller.scrollTop = 0;
    focusResult(scroller, 0, true);
  };
  usePageHeader(
    {
      title: t('search'),
      subtitle: scoped ? scopeName : undefined,
      search: {
        value: draft,
        onChange: setDraft,
        placeholder,
        onSubmit: (v) => {
          setDraft(v);
          // Enter on an empty field moves to the first recent search, as on a TV remote.
          if (!v.trim()) scrollRef.current?.querySelector<HTMLElement>('[data-recent-search]')?.focus();
          else rememberSearch(v);
        },
        onKeyDown: onFieldKeyDown,
        // This field is the global search, so the palette's button does not sit beside it.
        hidePalette: true,
      },
    },
    [draft, placeholder, scopeName],
  );

  const setType = (kind: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('type', kind);
        return next;
      },
      { replace: true },
    );

  const setFacet = (id: string | undefined) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (id) next.set('source', id);
        else next.delete('source');
        return next;
      },
      { replace: true },
    );

  // Stable, so typing in the field does not re-render the result grids.
  const playChannel = useCallback(
    (c: Channel, hit: SearchHit) => {
      if (!hit.sourceKind) return;
      const args: PlayItemArgs = { ref: c.ref, title: c.name, isLive: true, isRadio: c.isRadio, sourceKind: hit.sourceKind, fill: true };
      if (c.logoUrl) args.posterUrl = c.logoUrl;
      if (c.categoryId) args.categoryId = c.categoryId;
      // The player loads on the press, as on Home (performance audit SH-2): a static import of the
      // player barrel made a cold Search wait for the player's controls before its first render.
      import('@/features/player')
        .then(({ playItem }) => playItem(args))
        .catch((err: unknown) => toast({ title: t('playFailed'), description: errorDescription(err), variant: 'error' }));
    },
    [toast, t],
  );

  const scrollRef = useRef<HTMLDivElement>(null);
  const location = useLocation();
  // VL-page-rhythm: the grids' column width at the UI scale (VirtualGrid scales its own the same way),
  // so a search poster is the size of a category poster at every scale.
  const coverWidth = useScaledPx(useCoverWidth(useSettings().coverSize), true);
  const resume = useResumeLookup(!!query);
  // One result type at a time, chosen by tab; a type missing from these results falls back to the first one present.
  const activeGroup = groups.find((g) => g.kind === typeParam) ?? groups[0];
  // Programmes are a tab of their own, after the catalog's; the only one when nothing else matched.
  const programmeHits = programmes.hits;
  // The tab and Top results count shows (rows after folding), not channel-airings: "SportsCenter"
  // at 7:00 on 50 channels is one row, and "+" says the answer stopped at the limit.
  const programmeRows = useMemo(() => countProgrammeRows(programmeHits), [programmeHits]);
  const programmesMore = programmeHits.length >= PROGRAMME_LIMIT;
  // A failed guide search keeps its tab and says so (states-feedback-06): a missing Programmes
  // section read as "nothing is on".
  const programmesFailed = !!programmes.error;
  const programmesTab = programmeHits.length > 0 || programmesFailed;
  // One element per failure, so typing does not re-render the memoized Top results.
  const retryProgrammes = programmes.retry;
  const programmeError = useMemo(
    () => (programmes.error ? <ProgrammeSearchError error={programmes.error} onRetry={retryProgrammes} /> : null),
    // A new error brings its own retry; the retry of a render with the same error asks the same queries.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [programmes.error],
  );
  // Top results (critique: search): when the answer spans more than one type, the page opens on a
  // slice of each (a rail of movies, of series, the first channels and programmes), each with
  // "See all" to its tab, instead of the first type alone and a mostly empty screen.
  const topAvailable = groups.length + (programmesTab ? 1 : 0) > 1;
  const showTop = topAvailable && (typeParam === 'top' || typeParam === null || (!groups.some((g) => g.kind === typeParam) && typeParam !== 'programmes'));
  const showProgrammes = !showTop && programmesTab && (typeParam === 'programmes' || groups.length === 0);
  /** The URL of one type's tab, for a Top results section's "See all". Stable between URL changes, so typing keeps Top results' memo. */
  const typeHref = useCallback(
    (kind: string) => {
      const next = new URLSearchParams(params);
      next.set('type', kind);
      return `${location.pathname}?${next.toString()}`;
    },
    [params, location.pathname],
  );
  const anyResults = groups.length > 0 || programmeHits.length > 0;
  const showBadges = !scoped && allSources.length > 1;
  const loading = !!query && (catalog.isPending || (groups.length === 0 && (stalker.pending || numbered.pending)));
  // Back from a title: the results open where you left them (same query, type and source in the
  // URL), with focus on the title you opened. A link here (PUSH) is a fresh visit from the top.
  const navigationType = useNavigationType();
  const memoryKey = `${location.pathname}${location.search}`;
  useScrollMemory({
    key: memoryKey,
    getScroller: () => scrollRef.current,
    ready: !!query && !loading && groups.length > 0,
    restore: navigationType !== 'PUSH',
    onRestored: (spot, scroller) => {
      if (spot.index !== undefined) focusResult(scroller, spot.index, false, spot.section);
    },
  });
  // Enter on a focused result also fires click, so this covers the keyboard too. In Top results
  // the section goes with the index: series #3 is not movie #3.
  const rememberResult = (e: MouseEvent<HTMLElement>) => {
    const cell = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-grid-index]') : null;
    const index = Number(cell?.dataset['gridIndex']);
    const section = cell?.closest<HTMLElement>('[data-search-section]')?.dataset['searchSection'];
    if (cell && Number.isInteger(index)) rememberSpot(memoryKey, { scrollTop: scrollRef.current?.scrollTop ?? 0, index, ...(section ? { section } : {}) });
    // Opening a result makes the query one worth offering again.
    if (cell) rememberSearch(query);
  };
  // VL-search-locks: the parental lock on every source with hits, as the grids and rails show it.
  const lockedHit = useSearchLocks(useMemo(() => [...new Set(groups.flatMap((g) => g.hits.map((h) => h.sourceId)))], [groups]));

  // L1-vod-3: opened from a link, the rail or the palette, the cursor lands in the field, so
  // typing searches at once. Back (POP) leaves focus to the restore above; typing replaces.
  // A Top results "See all" is a PUSH too (Back returns to Top results), but it stays on this
  // search: the page starts again at the top with focus on the opened tab's first result.
  const lastSearch = useRef<{ key: string; pathname: string; q: string | null } | null>(null);
  useEffect(() => {
    const prev = lastSearch.current;
    const q = params.get('q');
    lastSearch.current = { key: location.key, pathname: location.pathname, q };
    if (navigationType !== 'PUSH') return;
    const scroller = scrollRef.current;
    const sameSearch = !!prev && prev.key !== location.key && prev.pathname === location.pathname && prev.q === q && !!q;
    if (sameSearch && scroller) {
      scroller.scrollTop = 0;
      focusResult(scroller, 0, false);
      return;
    }
    return focusFieldWhenReady();
    // params is read for the query only; the location key marks a new visit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key, navigationType]);

  // Some results arrived but one lookup failed (the library or a portal): say so instead of showing a silently short list.
  const partialError = groups.length > 0 ? (catalog.isError ? catalog.error : stalker.error) : undefined;

  // Settings that match, listed by the search of everything as the palette lists them.
  const settingRows = useSettingMatches(query, !scoped);
  // The results on screen answer an older query than the field holds, and do not narrow to it
  // (a word replaced or shortened): dimmed until the answer comes, as the guide's panel does.
  const stale = !!draftQuery && draftQuery !== answered && !previewTerms;
  // With no source there is nothing to search: the shared no-source state, as every page has.
  const noSources = (sourcesQ.data?.length === 0 || adding) && !scoped;

  let body;
  if (scoped && scopedSource.isError && isSourceMissing(scopedSource.error)) {
    // L1-vod-13: the scoped source was removed; nothing to search, so offer the way back instead.
    body = <SourceMissing />;
  } else if (noSources) {
    body = <NoSourcesState icon={<Search />} title={t('searchTitle')} description={t('searchNoSources')} />;
  } else if (!query && normalizeQuery(draft)) {
    // The first query is on its way: its skeleton, not the start screen under a field that holds it.
    body = <SearchSkeleton />;
  } else if (!query) {
    body = (
      <SearchStart
        sourceId={sourceId}
        sources={allSources}
        offerRecent={parentalOn === false}
        onPick={(q) => {
          setDraft(q);
          rememberSearch(q);
        }}
        title={startTitle}
        hint={draft.trim().length === 1 ? t('searchMinLength', { count: 2 }) : t('searchHint')}
        empty={
          <EmptyState
            icon={<Search size={28} />}
            title={startTitle}
            description={draft.trim().length === 1 ? t('searchMinLength', { count: 2 }) : t('searchHint')}
          />
        }
      />
    );
  } else if (catalog.isError && !anyResults) {
    body = <ErrorState error={catalog.error} title={t('searchFailed')} onRetry={() => void catalog.refetch()} />;
  } else if (loading && programmeHits.length === 0) {
    body = <SearchSkeleton />;
  } else if (!anyResults && stalker.error) {
    body = <ErrorState error={stalker.error} title={t('searchFailed')} onRetry={stalker.retry} />;
  } else if (!anyResults && facet) {
    // A facet kept from an earlier query: say so, and offer the way out (the chips only render with results).
    const facetName = allSources.find((s) => s.id === facet)?.name ?? facets.find((f) => f.sourceId === facet)?.sourceName;
    body = (
      <EmptyState
        // Inline over the guide's error, so the two read as one answer.
        size={programmeError ? 'inline' : 'page'}
        icon={<SearchX size={28} />}
        title={facetName ? t('noResultsInSourceTitle', { query, source: facetName }) : t('noResultsTitle', { query })}
        description={t('noResultsInSourceHint')}
        action={
          <Button variant="secondary" onClick={() => setFacet(undefined)}>
            {t('searchAllSources')}
          </Button>
        }
      />
    );
    if (programmeError) body = <>{body}{programmeError}</>;
  } else if (!anyResults) {
    body = (
      <EmptyState
        size={programmeError ? 'inline' : 'page'}
        icon={<SearchX size={28} />}
        title={t('noResultsTitle', { query })}
        description={t('noResultsHint')}
        // A source's search hands the text to the search of everything.
        action={scoped ? <SearchEverythingLink query={query} /> : undefined}
      />
    );
    // The search of everything also finds settings, as the palette does: when only settings
    // match, they lead and the no-results note under them is one quiet line, not the page's state.
    if (settingRows.length > 0) {
      body = (
        <>
          <SettingsMatches rows={settingRows} />
          {/* One quiet line: the page did find "subtitle", so no empty state and no spelling hint. */}
          <p className="px-3 text-body-sm text-fg-muted" data-testid="search-no-catalog">
            {t('noCatalogResults', { query })}
          </p>
        </>
      );
    }
    // Nothing found, but the guide was not searched: "No results" alone would say nothing is on.
    if (programmeError) body = <>{body}{programmeError}</>;
  } else {
    body = (
      <>
        {facets.length > 1 && (
          // One row that scrolls sideways on a phone instead of three rows of chips (critique: search, phone).
          <div
            role="group"
            aria-label={t('filterBySource')}
            className="flex gap-2 max-sm:-mx-(--page-gutter) max-sm:overflow-x-auto max-sm:px-(--page-gutter) max-sm:scrollbar-none sm:flex-wrap"
          >
            <FacetChip active={!facet} onClick={() => setFacet(undefined)} label={t('allSources')} />
            {facets.map((f) => (
              <FacetChip
                key={f.sourceId}
                active={facet === f.sourceId}
                onClick={() => setFacet(f.sourceId)}
                label={f.sourceName}
                count={f.partial ? t('searchCountMore', { count: f.count }) : f.count}
              />
            ))}
          </div>
        )}
        <Tabs
          label={t('search')}
          panelIdPrefix="search-results"
          value={showTop ? 'top' : showProgrammes ? 'programmes' : (activeGroup?.kind ?? '')}
          onChange={setType}
          items={[
            ...(topAvailable ? [{ id: 'top', label: t('topResults') }] : []),
            ...groups.map((g) => ({
              id: g.kind,
              label: t(`group_${g.kind}`),
              badge: capped.more[g.kind] ? t('searchCountMore', { count: g.hits.length }) : g.hits.length,
            })),
            ...(programmesTab
              ? [
                  {
                    id: 'programmes',
                    label: t('group_programmes'),
                    // No count when the guide search failed and found nothing.
                    badge: programmeHits.length === 0 ? undefined : programmesMore ? t('searchCountMore', { count: programmeRows }) : programmeRows,
                  },
                ]
              : []),
          ]}
        />
        <div aria-busy={stale || undefined} className={cn('motion-safe:transition-opacity', stale && 'opacity-70')} data-testid="vod-search-results">
          {showTop ? (
            <div {...tabPanelProps('search-results', 'top')} onClickCapture={rememberResult} className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-focus">
              <TopResults
                groups={groups}
                more={capped.more}
                programmes={programmeHits}
                programmeRows={programmeRows}
                programmesMore={programmesMore}
                programmeError={programmeError}
                sources={allSources}
                showBadges={showBadges}
                stripCountryPrefix={prefs.stripCountryPrefix}
                resume={resume}
                locked={lockedHit}
                typeHref={typeHref}
                onPlayChannel={playChannel}
              />
            </div>
          ) : showProgrammes ? (
            <div {...tabPanelProps('search-results', 'programmes')} onClickCapture={rememberResult} className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-focus">
              {programmeHits.length > 0 && (
                <ProgrammeList hits={programmeHits} sources={allSources} showSource={showBadges} stripCountryPrefix={prefs.stripCountryPrefix} />
              )}
              {programmeError}
            </div>
          ) : activeGroup && (
            <div
              {...tabPanelProps('search-results', activeGroup.kind)}
              onClickCapture={rememberResult}
              className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-focus"
            >
              {activeGroup.kind === 'live' ? (
                <ChannelGrid hits={activeGroup.hits} showBadges={showBadges} strip={prefs.stripCountryPrefix} onPlayChannel={playChannel} scrollRef={scrollRef} />
              ) : (
                <PosterGrid
                  key={activeGroup.kind}
                  kind={activeGroup.kind}
                  hits={activeGroup.hits}
                  showBadges={showBadges}
                  minWidth={coverWidth}
                  scrollRef={scrollRef}
                  resume={resume}
                  locked={lockedHit}
                />
              )}
            </div>
          )}
        </div>
        {partialError && (
          <PartialErrorNotice
            message={partialError.message}
            onRetry={() => {
              if (catalog.isError) void catalog.refetch();
              stalker.retry();
            }}
          />
        )}
        <CappedNotice
          more={capped.more}
          limit={dataLimit}
          nextLimit={nextLimit}
          loading={loadingMore}
          onShowMore={() => nextLimit !== undefined && setCap({ key: capKey, limit: nextLimit })}
        />
        <SettingsMatches rows={settingRows} />
      </>
    );
  }

  return (
    <div ref={scrollRef} className="h-full overflow-x-hidden overflow-y-auto" data-testid={scoped ? 'vod-search-source' : 'vod-search'}>
      {/* The channel menu (Play, multi-view, lists, edits, locks) for the channel results, as Home's cards have it. */}
      <ChannelMenuHost>
        <Page width="wide" className="flex flex-col gap-6">
          {/* VL-search-title-dup: the header says "Search" (and the source); the page's h1 is for screen readers. */}
          <h1 className="sr-only">{t('search')}</h1>
          {body}
        </Page>
      </ChannelMenuHost>
    </div>
  );
}

/** A source filter chip (the kit's): one line however long the name (it truncates, the native title has it all). */
function FacetChip({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count?: number | string }) {
  return (
    <FilterChip pressed={active} onClick={onClick} title={label} count={count} className="max-w-[min(100%,16rem)]">
      {label}
    </FilterChip>
  );
}

/**
 * Shown when any result type hit its cap: says the list is partial, offers
 * the next step, and at the last step asks for a narrower query instead.
 */
function CappedNotice({
  more,
  limit,
  nextLimit,
  loading,
  onShowMore,
}: {
  more: SearchMore;
  limit: number;
  nextLimit: number | undefined;
  loading: boolean;
  onShowMore: () => void;
}) {
  const { t } = useTranslation('vod');
  if (!more.live && !more.movies && !more.series) return null;
  return (
    <div
      data-testid="vod-search-capped"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border border-edge bg-surface px-4 py-3 text-sm text-fg-muted"
    >
      <p role="status" className="min-w-0 flex-1">
        {t('searchShowingFirst', { count: limit })} {t(nextLimit === undefined ? 'searchRefineAll' : 'searchRefineHint')}
      </p>
      {nextLimit !== undefined && (
        <Button size="sm" variant="secondary" loading={loading} onClick={onShowMore}>
          {t('searchShowMore', { count: nextLimit })}
        </Button>
      )}
    </div>
  );
}

/** The guide's search failed (every source's, or some): said where its programmes would be, with Try again. */
function ProgrammeSearchError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useTranslation('vod');
  return <ErrorState size="inline" error={error} title={t('searchGuideFailed')} onRetry={onRetry} />;
}

/** Inline notice when part of a search failed while other results are shown. */
function PartialErrorNotice({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useTranslation('vod');
  const { t: tc } = useTranslation('common');
  return (
    <div
      role="alert"
      data-testid="vod-search-partial-error"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-edge bg-surface px-4 py-3 text-sm text-fg-muted"
    >
      <TriangleAlert aria-hidden size={16} className="shrink-0 text-warning" />
      <p className="min-w-0 flex-1">
        <span className="text-fg">{t('searchPartialError')}</span> <span className="text-fg-subtle">{message}</span>
      </p>
      <Button size="sm" variant="secondary" icon={<RotateCw aria-hidden size={14} />} onClick={onRetry}>
        {tc('retry')}
      </Button>
    </div>
  );
}

/** The programme rows `hits` fold into: one per title and start (see {@link programmeDays}). */
function programmeRowKey(hit: GuideSearchHit): string {
  return `${hit.program.title.trim().toLowerCase()}\u0000${ms(hit.program.start)}`;
}

function countProgrammeRows(hits: readonly GuideSearchHit[]): number {
  return new Set(hits.map(programmeRowKey)).size;
}

/** Local midnight of the day `at` falls on. */
function dayStart(at: number): number {
  const d = new Date(at);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Other channels a folded programme row lists before "Show all". */
const ALSO_SHOWN = 8;

/**
 * The rows whose channels were all shown, per history entry (`location.key`), so Back from the
 * guide to a channel that sat behind "Show all" finds its link again and focus can land on it.
 */
const openedRows = new Map<string, ReadonlySet<string>>();

/** One programme row: a hit and its place in the whole list, with the other channels airing the same show at the same time. */
interface ProgrammeRow {
  hit: GuideSearchHit;
  index: number;
  at: number;
  also: { hit: GuideSearchHit; index: number }[];
}

/**
 * Programme hits (in start order) folded by title and start, so a show on several channels at
 * once is one row, then grouped by the day they start on; at most `limit` rows. Each hit keeps
 * its place in the whole list (`index`), which focus and Back's return go by.
 */
function programmeDays(hits: readonly GuideSearchHit[], limit = Infinity): { day: number; items: ProgrammeRow[] }[] {
  const rows = new Map<string, ProgrammeRow>();
  hits.forEach((hit, index) => {
    const at = ms(hit.program.start);
    const key = programmeRowKey(hit);
    const row = rows.get(key);
    if (row) row.also.push({ hit, index });
    else if (rows.size < limit) rows.set(key, { hit, index, at, also: [] });
  });
  const days: { day: number; items: ProgrammeRow[] }[] = [];
  for (const row of rows.values()) {
    const day = dayStart(row.at);
    const last = days[days.length - 1];
    if (last && last.day === day) last.items.push(row);
    else days.push({ day, items: [row] });
  }
  return days;
}

/**
 * Guide programmes that match: start, title, channel (and source), under a heading per day, so
 * the time column holds the clock alone ("4:50 AM", "16:50"). One grid serves every row
 * (rows are subgrids): the column takes the widest clock in the locale and the titles share one
 * edge. One opens the guide at the programme, where its row takes the cursor (as a hit of the
 * guide's own search does). A show on several channels at once is one row: the title opens the
 * first channel's, and each of the others is a link of its own on the line under it, so "Inside
 * the NBA" on six channels at 9:00 takes one row, not six. A programme on the air says LIVE
 * beside its title, so its row is as tall as the others.
 */
const ProgrammeList = memo(function ProgrammeList({
  hits,
  sources,
  showSource,
  stripCountryPrefix,
  limit,
}: {
  hits: readonly GuideSearchHit[];
  sources: readonly Source[];
  showSource: boolean;
  stripCountryPrefix: boolean;
  /** Most rows (shows) to list, after folding. */
  limit?: number;
}) {
  const { t, i18n } = useTranslation('vod');
  const navigate = useNavigate();
  const lang = i18n.language;
  const listId = useId();
  const names = useMemo(() => new Map(sources.map((s) => [s.id, s.name])), [sources]);
  const days = useMemo(() => programmeDays(hits, limit), [hits, limit]);
  const fmt = useMemo(() => numberFormat(intlLocale(lang)), [lang]);
  // Rows whose other channels are all shown.
  const entry = useLocation().key;
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => openedRows.get(entry) ?? new Set());
  const rowKey = (hit: GuideSearchHit, at: number) => `${itemKey(hit.ref)}@${at}`;
  const toggle = (key: string) => {
    const next = new Set(opened);
    if (!next.delete(key)) next.add(key);
    openedRows.set(entry, next);
    setOpened(next);
  };
  const now = Date.now();
  // The channel as Live TV's list names it (the country tag after the name, quiet), then its
  // source when more than one is searched.
  const sourceOf = (hit: GuideSearchHit) => (showSource ? names.get(hit.ref.sourceId) : undefined);
  /** The same line as plain text, for a link's name: name computation drops a separator's spaces. */
  const channelLabel = (hit: GuideSearchHit) => {
    const channel = displayChannelName(hit.channelName, stripCountryPrefix);
    const source = sourceOf(hit);
    return source ? `${channel} · ${source}` : channel;
  };
  const channelOf = (hit: GuideSearchHit) => {
    const source = sourceOf(hit);
    return (
      <>
        <ChannelName name={hit.channelName} strip={stripCountryPrefix} className="min-w-0 truncate" />
        {source ? (
          <>
            {/* Spaces kept (a flex item drops its edge spaces), so the row reads and is named as before. */}
            <span className="shrink-0 whitespace-pre">{' · '}</span>
            <span dir="auto" className="min-w-0 shrink-[2] truncate">
              {source}
            </span>
          </>
        ) : null}
      </>
    );
  };
  const open = (hit: GuideSearchHit) => {
    const link = guideHitLink(hit);
    void navigate(link.to, { state: link.state });
  };
  // Up and Down move between the rows and the channel links; ArrowDown in the search field lands on the first.
  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-grid-index]')];
    const i = all.indexOf(document.activeElement as HTMLElement);
    const next = all[Math.max(0, Math.min(all.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (!next) return;
    e.preventDefault();
    next.focus();
  };
  return (
    <ul className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4" onKeyDown={onKeyDown} data-testid="search-programmes">
      {days.map(({ day, items }, d) => {
        const heading = dayHeading(day, now, lang);
        const headingId = `${listId}-${day}`;
        return (
          <li key={day} className="col-span-full grid grid-cols-subgrid">
            <p id={headingId} className={cn('col-span-full flex items-baseline gap-2 px-3 pb-1 text-caption', d > 0 && 'pt-3')} data-testid="search-programme-day">
              <span className="font-medium text-fg-muted first-letter:uppercase">{heading.label}</span>
              {heading.date ? <span className="text-fg-subtle">{heading.date}</span> : null}
            </p>
            <ul aria-labelledby={headingId} className="col-span-full grid grid-cols-subgrid gap-y-1">
              {items.map(({ hit, index, at, also }) => {
                const airing = at <= now && now < ms(hit.program.end);
                return (
                  <li key={`${itemKey(hit.ref)}@${at}`} className="col-span-full grid grid-cols-subgrid" data-testid="search-programme">
                    <button
                      type="button"
                      data-grid-index={index}
                      onClick={() => open(hit)}
                      className={cn(
                        'col-span-full grid grid-cols-subgrid items-start rounded-md px-3 text-start outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus',
                        also.length > 0 ? 'pt-2.5 pb-1' : 'py-2.5',
                      )}
                    >
                      <span className="pt-0.5 text-sm whitespace-nowrap tabular-nums text-fg-muted" data-testid="search-programme-time">
                        {clockTime(at, lang)}
                      </span>
                      <span className="min-w-0">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span dir="auto" className="truncate text-sm font-medium text-fg">
                            {hit.program.title}
                          </span>
                          {airing && <LivePill size="sm" dot="still" className="shrink-0" />}
                        </span>
                        <span className="flex min-w-0 items-baseline text-xs text-fg-muted" data-testid="search-programme-channel">
                          {channelOf(hit)}
                        </span>
                      </span>
                    </button>
                    {also.length > 0 && (
                      // The same show on the other channels, each opening the guide at its own row;
                      // past a few, the rest wait behind "Show all" so one show cannot fill the page.
                      // The wrapper's pull-in matches the links' padding, so every wrapped line's
                      // names start under the channel above; under a finger each link is a full
                      // touch target, not a 15 px line of text.
                      <span className="col-start-2 -ms-1 flex flex-wrap items-center gap-x-1 gap-y-1 pe-3 pb-2 pointer-coarse:ms-0 pointer-coarse:gap-1.5" data-testid="search-programme-also">
                        {(opened.has(rowKey(hit, at)) ? also : also.slice(0, ALSO_SHOWN)).map((a) => (
                          <button
                            key={itemKey(a.hit.ref)}
                            type="button"
                            data-grid-index={a.index}
                            onClick={() => open(a.hit)}
                            aria-label={channelLabel(a.hit)}
                            dir="auto"
                            // Under a finger each is a chip, so a row of channel names reads as
                            // things to tap rather than loose text (walkthrough-06).
                            className={cn(
                              'inline-flex max-w-full items-center rounded-xs px-1 text-xs text-fg-muted outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus',
                              'pointer-coarse:rounded-full pointer-coarse:border pointer-coarse:border-edge pointer-coarse:bg-surface-2 pointer-coarse:px-3 pointer-coarse:text-fg pointer-coarse:active:bg-pressed',
                              TOUCH_TARGET,
                            )}
                          >
                            <span className="flex min-w-0 items-baseline">{channelOf(a.hit)}</span>
                          </button>
                        ))}
                        {also.length > ALSO_SHOWN && (
                          <button
                            type="button"
                            aria-expanded={opened.has(rowKey(hit, at))}
                            onClick={() => toggle(rowKey(hit, at))}
                            className={cn('inline-flex items-center rounded-xs px-1 text-xs font-medium text-fg outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus', TOUCH_TARGET)}
                          >
                            {/* Counts every channel, the one in the row's title too, as the palette's row does. */}
                            {opened.has(rowKey(hit, at)) ? t('showLess') : `${t('showAll')} (${fmt.format(also.length + 1)})`}
                          </button>
                        )}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </li>
        );
      })}
    </ul>
  );
});

const CHANNEL_MIN_WIDTH = 260;
const CHANNEL_GAP = 8;
/** One channel button: its name, what is on and the number over a 48px logo, plus padding and border. Rows are measured after layout; this is the estimate. */
const CHANNEL_ROW_HEIGHT = 74;
const POSTER_GAP = 16;
/** Title (two lines) and meta line under a poster; rows are measured after layout. */
const POSTER_CAPTION_HEIGHT = 64;

/**
 * Whether the grid growing or shrinking by the rows' reported sizes would start or stop its page
 * scroller scrolling (P2-POSTERS-5). Called in the rows' observer callback, after the browser's
 * layout, so its reads force none. The scroller's content ends at its last child's bottom edge
 * (the search page's `Page`, with its own bottom padding).
 */
function changesOverflow(
  scroller: HTMLElement | null,
  list: HTMLElement,
  virtualizer: Virtualizer<HTMLDivElement, Element>,
  sizes: readonly { index: number; size: number }[],
): boolean {
  if (!scroller) return false;
  // The list's height on screen against the virtualizer's total with these sizes in (which counts
  // any it was given since it last rendered).
  let grow = virtualizer.getTotalSize() - (parseFloat(list.style.height) || 0);
  for (const { index, size } of sizes) {
    const item = Number.isInteger(index) ? virtualizer.measurementsCache[index] : undefined;
    if (item) grow += size - (virtualizer.itemSizeCache.get(item.key) ?? item.size);
  }
  if (Math.abs(grow) < 0.5) return false;
  const room = scroller.clientHeight;
  const last = scroller.lastElementChild;
  const content =
    scroller.scrollHeight > room || !last
      ? scroller.scrollHeight
      : last.getBoundingClientRect().bottom - scroller.getBoundingClientRect().top - scroller.clientTop + scroller.scrollTop;
  const after = content + grow;
  // Within a pixel of the edge counts as a change: rounding could put either side over it.
  return (content > room) !== (after > room) || Math.abs(after - room) < 1;
}

/**
 * Hits in a responsive grid whose rows are virtualized against the page
 * scroller, so a 1000-result step mounts only the rows near the viewport.
 * Arrow keys still move by cell and row (`handleGridKeyDown` scrolls the page
 * when the target row is not mounted yet); ArrowUp on the first row returns
 * to the search field, where ArrowDown came in.
 *
 * P2-POSTERS-1: nothing reads layout while cells mount. The grid reads its
 * width and offset once, in a layout effect before it has cells (a page
 * layout without them), and mounts its cells at that width, so a poster grid
 * hands its posters the column width instead of each reading its frame. Rows
 * are measured by an observer of the grid's own, after the browser's layout,
 * where each new row read its offsetHeight as it mounted (react-virtual's
 * measureElement), a forced layout per row between the posters' DOM writes,
 * and the offset was read after every render. A changed row height commits in
 * the observer's callback (flushSync), before paint, so rows do not show a
 * frame at their estimate; unless that would start or stop the page scrolling
 * (P2-POSTERS-5), when it renders as the next task.
 */
function HitGrid({
  hits,
  minWidth,
  gap,
  rowHeight,
  renderCell,
  scrollRef,
  testId,
  postersFillCells,
}: {
  hits: SearchHit[];
  minWidth: number;
  gap: number;
  /** Estimated row height (without the gap) for a cell width. */
  rowHeight: (cellWidth: number) => number;
  renderCell: (hit: SearchHit, index: number, cellWidth: number) => ReactNode;
  scrollRef: RefObject<HTMLDivElement | null>;
  testId: string;
  /** Each cell's poster is as wide as the cell (poster cards): it loads at the column width (P2-POSTERS-1). */
  postersFillCells?: boolean;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(960);
  const [scrollMargin, setScrollMargin] = useState(0);
  // The cells mount once the grid has read its own width, not at the 960 px guess: a poster keeps
  // the column width it mounted with (P2-POSTERS-1).
  const [measured, setMeasured] = useState(false);
  /**
   * The rows' observer. A row mounted while its callback commits is observed from the next frame:
   * observed in the callback, at the depth of the rows it just reported, the browser would hold
   * its first report back and raise a ResizeObserver loop error.
   */
  const rowsSeen = useRef<{ ro: ResizeObserver | null; flushing: boolean; late: Element[] }>({ ro: null, flushing: false, late: [] });

  const latestVirtualizer = useRef<Virtualizer<HTMLDivElement, Element> | null>(null);

  // Before the virtualizer's own observer is made, so this one's callback runs first in a frame,
  // while the layout is still the browser's own.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    // The offset of the grid inside the page scroller: the tabs, facets and notices above it can
    // change height. Only the range of mounted rows depends on it, not where a row is drawn.
    const read = () => {
      const scroller = scrollRef.current;
      const margin = scroller ? Math.round(el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop) : 0;
      return { width: el.clientWidth, margin };
    };
    const first = read();
    if (first.width > 0) setWidth(first.width);
    setScrollMargin(first.margin);
    setMeasured(true);
    if (typeof ResizeObserver === 'undefined') return;
    const seen = rowsSeen.current;
    const ro = new ResizeObserver((entries) => {
      // After the browser's layout: these reads force none. A row's width is the grid's, so a
      // resize reports the rows too.
      const now = read();
      const sizes = entries.map((entry) => ({
        index: Number((entry.target as HTMLElement).dataset['index']),
        size: Math.round(entry.borderBoxSize?.[0]?.blockSize ?? (entry.target as HTMLElement).offsetHeight),
      }));
      const virtualizer = latestVirtualizer.current;
      const commit = () => {
        setScrollMargin(now.margin);
        for (const { index, size } of sizes) if (Number.isInteger(index)) virtualizer?.resizeItem(index, size);
      };
      // P2-POSTERS-5: a commit that starts or stops the page scrolling shows or hides a classic
      // scrollbar (Windows, Linux), which narrows or widens every row and the tabs above them
      // inside this callback: the browser holds those reports back and raises a loop error. That
      // one renders as the next task instead, as react-virtual rendered a row's later size
      // changes, and its rows show one frame at their old sizes.
      if (virtualizer && !changesOverflow(scrollRef.current, el, virtualizer, sizes)) {
        seen.flushing = true;
        try {
          flushSync(commit);
        } finally {
          seen.flushing = false;
        }
      } else commit();
      // A new width lays the rows out again, which this callback must not commit (the rows' new
      // sizes would be a loop error); it renders as the next task, as it did before.
      if (now.width > 0) setWidth(now.width);
      if (seen.late.length > 0) {
        const late = seen.late.splice(0);
        requestAnimationFrame(() => {
          for (const row of late) if (row.isConnected) seen.ro?.observe(row);
        });
      }
    });
    seen.ro = ro;
    return () => {
      ro.disconnect();
      seen.ro = null;
    };
  }, []);

  const { columns, cellWidth } = gridLayout(width, minWidth, gap);
  const rowCount = Math.ceil(hits.length / columns);
  const virtualizer = useListVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight(cellWidth) + gap,
    overscan: 4,
    scrollMargin,
    initialRect: { width: 960, height: 720 },
  });
  latestVirtualizer.current = virtualizer;

  const observeRow = useCallback((row: HTMLDivElement | null) => {
    const seen = rowsSeen.current;
    if (!row || !seen.ro) return;
    if (seen.flushing) seen.late.push(row);
    else seen.ro.observe(row);
    return () => seen.ro?.unobserve(row);
  }, []);

  useEffect(() => {
    virtualizer.measure();
  }, [columns, cellWidth, virtualizer]);

  // Rounded as the frame's clientWidth is, in a box with one identity: posters read it as their
  // pictures mount, so a new width re-renders none of them (P2-POSTERS-1, as P2-GRID-1).
  const posterWidth = useRef(0);
  posterWidth.current = Math.round(cellWidth);

  return (
    <div
      ref={listRef}
      role="list"
      data-testid={testId}
      data-columns={columns}
      style={{ position: 'relative', height: virtualizer.getTotalSize() }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp' && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
          const cell = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-grid-index]') : null;
          const index = Number(cell?.dataset['gridIndex']);
          const field = Number.isInteger(index) && index < columns ? headerField() : null;
          if (field) {
            e.preventDefault();
            field.focus();
            return;
          }
        }
        handleGridKeyDown(e, { count: hits.length });
      }}
    >
      <PosterCellWidthContext.Provider value={postersFillCells ? posterWidth : undefined}>
        {(measured ? virtualizer.getVirtualItems() : []).map((row) => {
          const first = row.index * columns;
          return (
            <div
              key={row.key}
              role="presentation"
              data-index={row.index}
              ref={observeRow}
              className="grid"
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                columnGap: gap,
                paddingBottom: gap,
                transform: `translateY(${row.start - scrollMargin}px)`,
                gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              }}
            >
              {hits.slice(first, first + columns).map((h, j) => {
                const i = first + j;
                return (
                  <div key={h.key} role="listitem" aria-posinset={i + 1} aria-setsize={hits.length} className="min-w-0">
                    {renderCell(h, i, cellWidth)}
                  </div>
                );
              })}
            </div>
          );
        })}
      </PosterCellWidthContext.Provider>
    </div>
  );
}

/** Widest a poster's source badge gets; a narrower poster (phones) keeps its 6px inset on both sides. */
const POSTER_BADGE_MAX = 120;
const POSTER_BADGE_INSETS = 12;
/** Room the rating chip takes on the poster's top-end corner, so the source badge stops short of it. */
const POSTER_RATING_ROOM = 52;
/** Below this poster width the source name moves from the art into the caption. */
const POSTER_BADGE_MIN_CELL = 132;

/**
 * Movie or series hits as poster cards, with the language the provider gives each title.
 * Memoized: typing in the field re-renders the page, not the cards.
 */
const PosterGrid = memo(function PosterGrid({
  kind,
  hits,
  showBadges,
  minWidth,
  scrollRef,
  resume,
  locked,
}: {
  kind: Exclude<SearchGroupKind, 'live'>;
  hits: SearchHit[];
  showBadges: boolean;
  minWidth: number;
  scrollRef: RefObject<HTMLDivElement | null>;
  /** Watched fraction by `resumeKey`, for the poster progress bar. */
  resume: Map<string, number>;
  /** Parental Ask mode: the title asks for the PIN before it opens (VL-search-locks). */
  locked: (item: VodItem | SeriesItem) => boolean;
}) {
  // L1-vod-6: the watched tick, as on the category grid (the first 500 hits; the rest show none).
  const items = useMemo(() => hits.map((h) => h.item as VodItem | SeriesItem), [hits]);
  const watched = useWatchedKeys(items);
  // VD-1: one My List subscription for the grid, and cells whose props are the hit and a few
  // primitives, so a scroll step re-renders only the rows it mounts, not every card.
  return (
    <GridMyListProvider>
      <HitGrid
        hits={hits}
        minWidth={minWidth}
        gap={POSTER_GAP}
        rowHeight={(w) => w * 1.5 + POSTER_CAPTION_HEIGHT}
        scrollRef={scrollRef}
        testId={`vod-search-${kind}`}
        postersFillCells
        renderCell={(h, i, cellWidth) => {
          const item = h.item as VodItem | SeriesItem;
          return (
            <PosterHitCell
              hit={h}
              index={i}
              cellWidth={cellWidth}
              showBadges={showBadges}
              progress={resume.get(resumeKey(item.ref))}
              watched={watched.has(itemKey(item.ref))}
              locked={locked(item)}
            />
          );
        }}
      />
    </GridMyListProvider>
  );
});

/** One poster hit. Memoized on the hit and primitives; the props PosterCard needs are built once per change. */
const PosterHitCell = memo(function PosterHitCell({
  hit: h,
  index,
  cellWidth,
  showBadges,
  progress,
  watched,
  locked,
  tabIndex,
  otherSources = 0,
}: {
  hit: SearchHit;
  index: number;
  cellWidth: number;
  showBadges: boolean;
  progress: number | undefined;
  watched: boolean;
  locked: boolean;
  /** A rail's roving tab index (Top results); a grid leaves it to the grid. */
  tabIndex?: number | undefined;
  /** More sources carry this title (groupDuplicateHits): the badge counts them instead of naming one. */
  otherSources?: number;
}) {
  const { t, i18n } = useTranslation('vod');
  const item = h.item as VodItem | SeriesItem;
  const language = useMemo(() => itemLanguage(item.title, item.categoryName), [item.title, item.categoryName]);
  const myList = useMemo(() => myListTarget(item), [item]);
  // C4: warm the detail page on hover or focus (needs the source kind for its command).
  const prefetch = useMemo(
    () => (h.sourceKind ? { ref: item.ref, sourceKind: h.sourceKind, posterUrl: h.imageUrl, backdropUrl: item.backdropUrl } : undefined),
    [h.sourceKind, h.imageUrl, item],
  );
  const badgeWidth = Math.max(0, Math.min(POSTER_BADGE_MAX, cellWidth - POSTER_BADGE_INSETS - (item.rating ? POSTER_RATING_ROOM : 0)));
  // A phone's posters are too narrow for the source name on the art: it collapsed to "N…" beside
  // the rating. There the source goes into the caption, after the year, in full.
  const narrow = cellWidth < POSTER_BADGE_MIN_CELL;
  const sourceText = otherSources > 0 ? t('sourcesCount', { count: otherSources + 1 }) : h.sourceName;
  const badge = useMemo(
    () =>
      showBadges && !narrow ? (
        // Badge is inline-flex, so the ellipsis needs a block inside it (L2-visual-8).
        <Badge variant="neutral" dir="auto" title={sourceText} className="bg-glass-strong text-on-glass" style={{ maxWidth: badgeWidth }}>
          {sourceText}
        </Badge>
      ) : undefined,
    [showBadges, narrow, sourceText, badgeWidth],
  );
  const meta = showBadges && narrow ? joinList([h.meta, sourceText], i18n.language) : h.meta;
  return (
    <PosterCard
      index={index}
      title={item.titleBase || h.title}
      fullTitle={h.title}
      href={h.href ?? '#'}
      posterUrl={h.imageUrl}
      meta={meta}
      // L4-vod-3: the rating chip, as on the category grid and the rails.
      rating={item.rating}
      progress={progress}
      watched={watched}
      language={language}
      badge={badge}
      badgeLabel={showBadges && !narrow ? sourceText : undefined}
      myList={myList}
      prefetch={prefetch}
      locked={locked}
      tabIndex={tabIndex}
    />
  );
});

/** Channel hits whose programme on now their cards name: the first page (one `epg.nowNext` call). */
const NOW_LIMIT = SEARCH_LIMIT;

/**
 * What is on now on the first channel hits, by `itemKey`: how a user tells "ESPN HD" from
 * "ESPN (Backup)", as Live TV's rows and the multi-view picker show it. Once the guide has
 * answered, a channel it has nothing on now for maps to '' (the card says "No guide data").
 */
function useNowTitles(hits: readonly SearchHit[]): Map<string, string> {
  const { epgOffsetMinutes } = useDisplayPrefs();
  const refs = useMemo(() => hits.slice(0, NOW_LIMIT).map((h) => (h.item as Channel).ref), [hits]);
  const q = useRpcQuery('epg.nowNext', { refs, offsetMinutes: epgOffsetMinutes }, { enabled: refs.length > 0, staleTime: 60_000 });
  return useMemo(() => {
    const titles = new Map<string, string>();
    if (!q.data) return titles;
    for (const ref of refs) {
      const key = itemKey(ref);
      titles.set(key, q.data[key]?.now?.title ?? '');
    }
    return titles;
  }, [q.data, refs]);
}

/** Channel hits; choosing one plays it. Memoized like PosterGrid. */
const ChannelGrid = memo(function ChannelGrid({
  hits,
  showBadges,
  strip,
  onPlayChannel,
  scrollRef,
}: {
  hits: SearchHit[];
  showBadges: boolean;
  /** `settings.stripCountryPrefix`. */
  strip: boolean;
  onPlayChannel: (c: Channel, hit: SearchHit) => void;
  scrollRef: RefObject<HTMLDivElement | null>;
}) {
  const now = useNowTitles(hits);
  return (
    <HitGrid
      hits={hits}
      minWidth={CHANNEL_MIN_WIDTH}
      gap={CHANNEL_GAP}
      rowHeight={() => CHANNEL_ROW_HEIGHT}
      scrollRef={scrollRef}
      testId="vod-search-channels"
      renderCell={(h, i) => (
        <ChannelHitButton hit={h} index={i} showBadges={showBadges} strip={strip} now={now.get(itemKey((h.item as Channel).ref))} onPlayChannel={onPlayChannel} />
      )}
    />
  );
});

/** The channel logo's box, `w-12`: twelve spacing steps of 3.75 px at 100 % scale. */
const CHANNEL_LOGO_PX = 45;

/**
 * One channel hit; choosing it plays the channel. What is on now comes under the name; the source
 * is quiet text, not an outlined chip. Right click, Shift+F10 or the context-menu key opens the
 * channel menu (ChannelMenuHost).
 */
function ChannelHitButton({
  hit: h,
  index,
  showBadges,
  strip,
  now,
  onPlayChannel,
}: {
  hit: SearchHit;
  index: number;
  showBadges: boolean;
  strip: boolean;
  /** The programme on now. */
  now?: string | undefined;
  onPlayChannel: (c: Channel, hit: SearchHit) => void;
}) {
  const { t, i18n } = useTranslation('vod');
  const c = h.item as Channel;
  // The logo's width is known, so it does not read its frame as it mounts (P2-GRID-2).
  const logoWidth = useScaledPx(CHANNEL_LOGO_PX, true);
  const openMenu = useContext(ChannelMenuContext);
  const menu = (pos: { x: number; y: number }) => openMenu?.({ pos, channel: c, onPlay: () => onPlayChannel(c, h), nowTitle: now });
  return (
    <button
      type="button"
      data-grid-index={index}
      // Screen readers hear the name the card shows ("ESPN HD (US)"), not the provider's "US| ESPN HD".
      aria-label={joinList([plainChannelName(h.title, strip), now, c.number, c.categoryName && plainChannelName(c.categoryName, false), showBadges && h.sourceName], i18n.language)}
      onClick={() => onPlayChannel(c, h)}
      onContextMenu={(e) => {
        if (!openMenu) return;
        e.preventDefault();
        menu({ x: e.clientX, y: e.clientY });
      }}
      onKeyDown={(e) => {
        if (!openMenu || !((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu')) return;
        e.preventDefault();
        e.stopPropagation();
        menu(buttonMenuAnchor(e.currentTarget));
      }}
      className="flex w-full items-center gap-3 rounded-lg border border-edge bg-surface p-2 text-start outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-focus motion-safe:transition-colors"
    >
      <div className="w-12 shrink-0">
        {/* The channel's source: the image cache fetches a LAN logo with that source's trust and headers (C2).
            Live TV's tile, so a channel without a logo has the same letters here as in its list. */}
        <ChannelLogo src={h.imageUrl} name={h.title} size={logoWidth} sourceId={c.ref.sourceId} />
      </div>
      <div className="min-w-0 flex-1">
        {/* As Live TV's list names it: the country tag after the name, quiet, or none with the setting. */}
        <ChannelName name={h.title} strip={strip} title={h.title} className="block truncate text-body-sm font-medium text-fg text-match-parent" />
        {/* Always a line, so every card in the grid is one height: the programme, "No guide data"
            once the guide has nothing for it (as Live TV's rows say), or a blank line meanwhile. */}
        {now ? (
          <p dir="auto" title={now} className="truncate text-caption text-fg-muted" data-testid="search-channel-now">
            {now}
          </p>
        ) : (
          <p className="min-h-[1lh] truncate text-caption text-fg-subtle" data-testid="search-channel-no-guide">
            {now === '' ? t('live:noGuideShort') : null}
          </p>
        )}
        {/* Number, group and source as quiet text (no outlined chip). A provider's group name runs to
            90 characters: it truncates first, and the source keeps its own share of the line. */}
        <div className="flex min-w-0 gap-1.5 overflow-hidden text-caption text-fg-subtle" data-testid="search-channel-meta">
          {c.number !== undefined && <span className="tabular shrink-0">{c.number}</span>}
          {/* Drawn as Live TV's groups column draws a group: "SPORTS US", not "US| SPORTS". It takes
              the free room, so when a narrow card drops the tag its space lands before the source,
              which sits at the line's end, not as a gap after the group. */}
          {c.categoryName && <ChannelName name={c.categoryName} title={c.categoryName} className="min-w-0 flex-1 truncate" />}
          {showBadges && (c.number !== undefined || !!c.categoryName) && <span aria-hidden className="shrink-0">·</span>}
          {showBadges && (
            <span dir="auto" title={h.sourceName} className="max-w-[60%] shrink-0 truncate" data-testid="search-channel-source">
              {h.sourceName}
            </span>
          )}
        </div>
      </div>
      {/* Only a station says what it is: a TV glyph on every channel took the width its name lost. */}
      {c.isRadio && <Radio aria-hidden size={16} className="shrink-0 text-fg-subtle" />}
    </button>
  );
}

/** How many of each type Top results shows before "See all". */
const TOP_POSTERS = 12;
const TOP_CHANNELS = 6;
const TOP_PROGRAMMES = 5;
/**
 * Movies and series each this short (in folded titles) share one "Movies and series" rail in Top
 * results: two half-width rails of one poster each left two empty areas and pushed the channels
 * below the first screen on a phone.
 */
const TOP_SHORT_RAIL = 3;

/** One Top results section and the number of results it stands for (the count its tab shows). */
interface TopSection {
  key: string;
  count: number;
  node: ReactNode;
}

/**
 * The Top results view: a section per result type. Posters fold the same title from several
 * sources into one card ("2 sources"), so a film is not listed twice side by side; short movie and
 * series lists share one rail. The sections come in order of how many results they have (the
 * guide's programmes last), so the type the query mostly found leads, and each heading counts what
 * its tab counts, every copy, with the "2 sources" chip explaining a card that stands for two.
 * Each section's "See all" opens its tab. Each section numbers its results from 0, so it carries
 * its kind (`data-search-section`), and Back from a result finds it again in its own section.
 */
const TopResults = memo(function TopResults({
  groups,
  more,
  programmes,
  programmeRows,
  programmesMore,
  programmeError,
  sources,
  showBadges,
  stripCountryPrefix,
  resume,
  locked,
  typeHref,
  onPlayChannel,
}: {
  groups: SearchGroup[];
  more: SearchMore;
  programmes: readonly GuideSearchHit[];
  /** Shows the programmes fold into (the tab's count). */
  programmeRows: number;
  programmesMore: boolean;
  /** The guide's search failed: said under the section's heading. */
  programmeError: ReactNode;
  sources: readonly Source[];
  showBadges: boolean;
  stripCountryPrefix: boolean;
  resume: Map<string, number>;
  locked: (item: VodItem | SeriesItem) => boolean;
  typeHref: (kind: string) => string;
  onPlayChannel: (c: Channel, hit: SearchHit) => void;
}) {
  const { t } = useTranslation('vod');
  const navigate = useNavigate();
  const count = (n: number, capped: boolean | undefined) => (capped ? t('searchCountMore', { count: n }) : n);
  // The posters' menu (right click, the menu key, a long press), as the Movies rails and grids have it.
  const posterMenu = usePosterMenu({ sourceKind: undefined, resume, openDetails: (ref) => void navigate(detailHref(ref) ?? '#') });
  const openPosterMenu = posterMenu.open;
  const railMenu = useCallback(
    (g: GroupedHit, i: number, pos: { x: number; y: number }) => {
      const item = g.hit.item as VodItem | SeriesItem;
      openPosterMenu(
        { ref: item.ref, name: item.titleBase || item.title, title: item.title, year: item.year, posterUrl: item.posterUrl, categoryId: item.categoryId, sourceKind: g.hit.sourceKind },
        i,
        pos,
      );
    },
    [openPosterMenu],
  );
  const posterGroups = useMemo(
    () =>
      groups
        .filter((g) => g.kind !== 'live')
        .map((g) => ({ group: g, folded: showBadges ? groupDuplicateHits(g.hits) : g.hits.map((hit): GroupedHit => ({ hit, others: [] })) })),
    [groups, showBadges],
  );
  const live = groups.find((g) => g.kind === 'live');
  const liveShown = useMemo(() => live?.hits.slice(0, TOP_CHANNELS) ?? [], [live]);
  const now = useNowTitles(liveShown);
  const sections: TopSection[] = [];
  if (posterGroups.length === 2 && posterGroups.every((p) => p.folded.length <= TOP_SHORT_RAIL)) {
    const hits = posterGroups.reduce((n, p) => n + p.group.hits.length, 0);
    sections.push({
      key: 'titles',
      count: hits,
      node: (
        <TopPosterRail
          key="titles"
          section="titles"
          title={t('group_titles')}
          count={count(hits, posterGroups.some((p) => more[p.group.kind]))}
          folded={posterGroups.flatMap((p) => p.folded)}
          showBadges={showBadges}
          resume={resume}
          locked={locked}
          menu={railMenu}
        />
      ),
    });
  } else {
    for (const { group, folded } of posterGroups) {
      sections.push({
        key: group.kind,
        count: group.hits.length,
        node: (
          <TopPosterRail
            key={group.kind}
            section={group.kind}
            title={t(`group_${group.kind}`)}
            count={count(group.hits.length, more[group.kind])}
            folded={folded}
            showBadges={showBadges}
            resume={resume}
            locked={locked}
            seeAll={typeHref(group.kind)}
            menu={railMenu}
          />
        ),
      });
    }
  }
  if (live) {
    sections.push({
      key: 'live',
      count: live.hits.length,
      node: (
        <section key="live" aria-labelledby="search-top-live" className="flex flex-col gap-3" data-search-section="live">
          <SectionHeader id="search-top-live" title={t('group_live')} count={count(live.hits.length, more.live)} seeAll={{ to: typeHref('live') }} />
          <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${CHANNEL_MIN_WIDTH}px, 1fr))` }} role="list">
            {liveShown.map((h, i) => (
              <div key={h.key} role="listitem" className="min-w-0">
                <ChannelHitButton
                  hit={h}
                  index={i}
                  showBadges={showBadges}
                  strip={stripCountryPrefix}
                  now={now.get(itemKey((h.item as Channel).ref))}
                  onPlayChannel={onPlayChannel}
                />
              </div>
            ))}
          </div>
        </section>
      ),
    });
  }
  // Most results first; a tie keeps the order above (movies, series, channels). Sort is stable.
  sections.sort((a, b) => b.count - a.count);
  return (
    <div className="flex flex-col gap-10" data-testid="search-top">
      {sections.map((x) => x.node)}
      {(programmes.length > 0 || programmeError) && (
        <section aria-labelledby="search-top-programmes" className="flex flex-col gap-3" data-search-section="programmes">
          <SectionHeader
            id="search-top-programmes"
            title={t('group_programmes')}
            count={programmes.length > 0 ? count(programmeRows, programmesMore) : undefined}
            seeAll={programmes.length > 0 ? { to: typeHref('programmes') } : undefined}
          />
          {programmes.length > 0 && (
            <ProgrammeList hits={programmes} limit={TOP_PROGRAMMES} sources={sources} showSource={showBadges} stripCountryPrefix={stripCountryPrefix} />
          )}
          {programmeError}
        </section>
      )}
      {posterMenu.element}
    </div>
  );
});

/**
 * One Top results rail of posters, duplicates folded (one film from two sources is one card that
 * says "2 sources"). `section` keys Back's return to the card; the combined movies-and-series
 * rail has no single tab to open, so no "See all".
 */
function TopPosterRail({
  section,
  title,
  count,
  folded,
  showBadges,
  resume,
  locked,
  seeAll,
  menu,
}: {
  section: string;
  title: string;
  count: ReactNode;
  folded: readonly GroupedHit[];
  showBadges: boolean;
  resume: Map<string, number>;
  locked: (item: VodItem | SeriesItem) => boolean;
  seeAll?: string;
  menu: (g: GroupedHit, index: number, pos: { x: number; y: number }) => void;
}) {
  const cardWidth = useRailCardWidth();
  const items = useMemo(() => folded.slice(0, TOP_POSTERS), [folded]);
  const watched = useWatchedKeys(useMemo(() => items.map((g) => g.hit.item as VodItem | SeriesItem), [items]));
  return (
    <div className="min-w-0" data-search-section={section}>
      <PosterRail<GroupedHit>
        title={title}
        count={count}
        seeAll={seeAll ? { to: seeAll } : undefined}
        items={items}
        cardWidth={cardWidth}
        bleed
        myList={(g) => myListTarget(g.hit.item as VodItem | SeriesItem)}
        menu={menu}
        render={(g, i, rail) => {
          const item = g.hit.item as VodItem | SeriesItem;
          return (
            <PosterHitCell
              hit={g.hit}
              index={i}
              cellWidth={cardWidth}
              showBadges={showBadges}
              progress={resume.get(resumeKey(item.ref))}
              watched={watched.has(itemKey(item.ref))}
              locked={locked(item)}
              tabIndex={rail.tabIndex}
              otherSources={g.others.length}
            />
          );
        }}
      />
    </div>
  );
}

/** Most settings the Search page lists for one query. */
const SETTING_ROWS = 5;

/**
 * Settings whose names or keywords match the query, under the results and in the no-results
 * state of the search of everything (`useSettingMatches`, `SettingsMatches`): the palette's settings rows, for the phone, where the
 * palette has no way in, and for a desktop user who searched here. The sections ("Settings:
 * Playback") and the single settings ("Interface size", opening the group that holds it), names
 * first, then keyword matches, at most `SETTING_ROWS`.
 */
function useSettingMatches(query: string, enabled: boolean): SettingRow[] {
  const { t, i18n } = useTranslation(['shell', 'settings', 'player']);
  return useMemo(() => {
    if (!enabled || !query) return [];
    const en = i18n.getFixedT('en', ['shell', 'settings', 'player']);
    const cap = (section: string) => `${section[0]!.toUpperCase()}${section.slice(1)}`;
    const sectionName = (section: string) => t(`settings:section${cap(section)}`);
    const words = (list: string) => list.split(',').map((w) => w.trim());
    const all = [
      ...SETTINGS_SECTIONS.filter((section) => isDesktop || section !== 'players').map((section) => ({
        key: `settings.${section}`,
        title: t('settingsSection', { section: sectionName(section) }),
        to: `/settings/${section}`,
        detail: undefined as string | undefined,
        keywords: [section, ...words(t(`settings${cap(section)}Keywords`)), ...words(en(`settings${cap(section)}Keywords`))].join(' '),
      })),
      ...SETTING_TARGETS.filter((s) => isDesktop || s.section !== 'players').map((s) => ({
        key: `setting.${s.id}`,
        title: t(s.label),
        to: `/settings/${s.section}#${s.id}`,
        detail: t('settingsSection', { section: sectionName(s.section) }),
        keywords: [en(s.label), ...s.keywords].join(' '),
      })),
    ];
    const named = all.filter((r) => containsWords(r.title, query));
    const found = all.filter((r) => !named.includes(r) && containsWords(`${r.title} ${r.keywords}`, query));
    return [...named, ...found].slice(0, SETTING_ROWS);
  }, [query, enabled, t, i18n]);
}

interface SettingRow {
  key: string;
  title: string;
  to: string;
  detail: string | undefined;
}

function SettingsMatches({ rows }: { rows: readonly SettingRow[] }) {
  const { t } = useTranslation('shell');
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby="search-settings" className="flex flex-col gap-3" data-testid="search-settings">
      <SectionHeader id="search-settings" title={t('navSettings')} />
      <ul className="flex flex-col gap-1">
        {rows.map((r) => (
          <li key={r.key}>
            <Link
              to={r.to}
              className={cn(
                'flex min-h-10 items-center gap-3 rounded-md px-3 py-2 text-body-sm text-fg outline-none hover:bg-hover active:bg-active focus-visible:ring-2 focus-visible:ring-focus',
                TOUCH_TARGET,
              )}
            >
              <SettingsIcon aria-hidden size={16} className="shrink-0 text-fg-muted" />
              <span dir="auto" className="min-w-0 truncate font-medium">
                {r.title}
              </span>
              {r.detail && (
                <span dir="auto" className="min-w-0 shrink-[2] truncate text-caption text-fg-subtle">
                  {r.detail}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SearchSkeleton() {
  const { t } = useTranslation('vod');
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-8">
      <span className="sr-only">{t('searching')}</span>
      <div className="flex gap-2">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-8 w-28" />
        ))}
      </div>
      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
        {Array.from({ length: 18 }, (_, i) => (
          <div key={i} className="skeleton-surface w-full rounded-md motion-safe:animate-shimmer" style={{ aspectRatio: 2 / 3 }} />
        ))}
      </div>
    </div>
  );
}

const NO_QUERIES: readonly string[] = [];
/** Titles in "Jump back in" on the search page's zero state. */
const JUMP_BACK_LIMIT = 16;
/** Category chips per section in a scoped search's zero state. */
const BROWSE_CHIPS = 12;

/**
 * What the search page shows before a query (critique: search; CB "Search zero state"): the recent
 * searches as chips (Enter in an empty field lands on the first), the titles you watched lately
 * ("Jump back in"), and in a source's own search its categories, one press from the grid. With
 * none of that yet, the plain prompt (`empty`) stays.
 */
function SearchStart({
  sourceId,
  sources,
  offerRecent,
  onPick,
  title,
  hint,
  empty,
}: {
  sourceId: string | undefined;
  sources: Source[];
  /** True once the parental status says controls are off: with a PIN set, or unknown, none are offered. */
  offerRecent: boolean;
  onPick: (query: string) => void;
  /** The prompt, as a short lead above the sections (the full empty state when there are none). */
  title: string;
  hint: string;
  empty: ReactNode;
}) {
  const { t } = useTranslation('vod');
  const stored = useRecentSearches();
  const queries = offerRecent ? stored : NO_QUERIES;
  // The user's own progress on the posters, as the landings' Continue watching draws it.
  const resume = useResumeLookup();
  const recent = useRpcQuery('recent.list', sourceId ? { sourceId, limit: 60 } : { limit: 60 }, { staleTime: 30_000 });
  const jump = useMemo(
    () => (recent.data ?? []).filter((e) => e.ref.contentType === 'movie' || e.ref.contentType === 'series').slice(0, JUMP_BACK_LIMIT),
    [recent.data],
  );
  // The same arguments as the landings ask, so the categories usually come from the cache.
  const movieCats = useRpcQuery('catalog.categories', { sourceId: sourceId ?? '', contentType: 'movie', includeHidden: true }, { enabled: !!sourceId });
  const seriesCats = useRpcQuery('catalog.categories', { sourceId: sourceId ?? '', contentType: 'series', includeHidden: true }, { enabled: !!sourceId });
  const browse = useMemo(
    () =>
      sourceId
        ? (
            [
              ['movies', movieCats.data],
              ['series', seriesCats.data],
            ] as const
          )
            .map(([section, cats]) => ({ section, cats: (cats ?? []).filter((c) => !c.hidden && c.itemCount > 0).slice(0, BROWSE_CHIPS) }))
            .filter((g) => g.cats.length > 0)
        : [],
    [sourceId, movieCats.data, seriesCats.data],
  );
  const sourceKind = (id: string) => sources.find((s) => s.id === id)?.kind;
  const navigate = useNavigate();
  // Jump back in's menu, as the landings' Continue watching has it.
  const posterMenu = usePosterMenu({ sourceKind: undefined, resume, openDetails: (ref) => void navigate(detailHref(ref) ?? '#') });

  if (queries.length === 0 && jump.length === 0 && browse.length === 0) return <>{empty}</>;
  return (
    <div className="flex flex-col gap-10" data-testid="vod-search-start">
      <div className="flex flex-col gap-1">
        <p className="text-title-sm text-fg">{title}</p>
        <p className="text-body-sm text-fg-muted">{hint}</p>
      </div>
      {queries.length > 0 && (
        <section aria-labelledby="vod-recent-searches" className="flex flex-col gap-3">
          <SectionHeader
            id="vod-recent-searches"
            title={t('recentSearches')}
            action={
              <Button size="sm" variant="ghost" onClick={clearSearches}>
                {t('clearRecentSearches')}
              </Button>
            }
          />
          <ul className="flex flex-wrap gap-2">
            {queries.map((q) => (
              // The kit's filter-chip look (FilterChip at rest), with a remove button inside its end.
              <li
                key={q}
                className="inline-flex h-8 max-w-full items-center rounded-full border border-edge bg-surface-2 pe-0.5 text-fg-muted hover:bg-surface-3 hover:text-fg motion-safe:transition-colors"
              >
                <button
                  type="button"
                  data-recent-search=""
                  onClick={() => onPick(q)}
                  className="inline-flex h-full min-w-0 items-center gap-1.5 rounded-full ps-3 pe-1.5 text-caption font-medium"
                >
                  <History aria-hidden size={14} className="shrink-0 text-fg-subtle" />
                  <span dir="auto" className="min-w-0 truncate">
                    {q}
                  </span>
                </button>
                <IconButton
                  size="sm"
                  label={t('removeRecentSearch', { query: q })}
                  icon={<X aria-hidden size={14} />}
                  onClick={() => forgetSearch(q)}
                  className="h-7 w-7 rounded-full"
                />
              </li>
            ))}
          </ul>
        </section>
      )}
      {jump.length > 0 && (
        <PosterRail<RecentEntry>
          title={t('jumpBackIn')}
          items={jump}
          bleed
          menu={(e, i, pos) =>
            posterMenu.open(
              { ref: e.ref, name: snapshotTitle(e.ref, e.snapshot.title).title, title: e.snapshot.title, posterUrl: e.snapshot.posterUrl, sourceKind: sourceKind(e.ref.sourceId) },
              i,
              pos,
            )
          }
          render={(e, i, rail) => {
            const kind = sourceKind(e.ref.sourceId);
            return (
              <PosterCard
                index={i}
                tabIndex={rail.tabIndex}
                title={snapshotTitle(e.ref, e.snapshot.title).title}
                href={detailHref(e.ref) ?? '#'}
                posterUrl={e.snapshot.posterUrl}
                meta={e.snapshot.subtitle}
                progress={resume.get(resumeKey(e.ref))}
                sourceId={e.ref.sourceId}
                prefetch={kind ? { ref: e.ref, sourceKind: kind, posterUrl: e.snapshot.posterUrl } : undefined}
              />
            );
          }}
        />
      )}
      {browse.length > 0 && sourceId && (
        <section aria-labelledby="vod-browse-categories" className="flex flex-col gap-4">
          <SectionHeader id="vod-browse-categories" title={t('browseCategories')} />
          {browse.map((g) => (
            <div key={g.section} className="flex flex-col gap-2">
              <h3 className="text-caption font-medium text-fg-subtle">{t(g.section === 'movies' ? 'group_movies' : 'group_series')}</h3>
              <ul className="flex flex-wrap gap-2">
                {g.cats.map((c) => (
                  <li key={c.id}>
                    <Link
                      to={`/s/${encodeURIComponent(sourceId)}/${g.section}/c/${encodeURIComponent(c.id)}`}
                      className={filterChipClass(false, 'max-w-[16rem]')}
                      title={c.name}
                    >
                      <span dir="auto" className="truncate">
                        {c.name}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}
      {posterMenu.element}
    </div>
  );
}
