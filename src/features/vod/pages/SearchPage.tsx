import { ListFilter, RotateCw, Search, TriangleAlert } from 'lucide-react';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useNavigationType, useParams, useSearchParams } from 'react-router';

import type { Channel, GuideSearchHit, Source } from '@/api/types';
import { useDisplayPrefs } from '@/features/live/hooks/useDisplayPrefs';
import { useParentalStatus } from '@/features/parental/status';
import type { PlayItemArgs } from '@/features/player';
import { NoSourcesState, useNoSourcesAdding } from '@/features/sources/components/NoSourcesState';
import { useShellHeader } from '@/shell';
import { leaveUp } from '@/shell/arrowFlow';
import { ChannelMenuHost } from '@/shell/dashboard/ChannelCardMenu';
import { readLastSource } from '@/shell/navigation';
import { SearchEverythingLink } from '@/shell/SearchEverythingLink';
import { Tools } from '@/shell/Tools';
import { Button, EmptyState, ErrorState, SearchInput, Select, Skeleton, Tabs, cn, errorDescription, scrollerOf, tabPanelProps, useToast } from '@/ui';

import { ChannelTiles } from '../components/search/ChannelTiles';
import { NothingFound } from '../components/search/NothingFound';
import { ProgrammeDays, useProgrammeKit } from '../components/search/ProgrammeRows';
import { SearchStart } from '../components/search/SearchStart';
import { SettingsMatches, useSettingMatches } from '../components/search/SettingsMatches';
import { TitleGrid } from '../components/search/TitleHits';
import { TopResults } from '../components/search/TopResults';
import { isSourceMissing, SourceMissing } from '../components/SourceMissing';
import { useResumeLookup, useSource, useSourcesList } from '../hooks/queries';
import { recallSpot, rememberSpot, useScrollMemory } from '../hooks/useScrollMemory';
import { SEARCHED, useSearchLocks } from '../hooks/useSearchLocks';
import { useSearchResults, type SearchResults } from '../hooks/useSearchResults';
import { useShowSourceName } from '../hooks/useShowSourceName';
import { useUrlSearchDraft } from '../hooks/useUrlSearchDraft';
import { rememberSearch, setRecentSearchesPaused } from '../lib/recentSearches';
import { normalizeQuery, type SearchHit } from '../lib/search';
import type { ProgrammeRow } from '../lib/searchAnswer';

/**
 * Pause after the last keystroke before the query runs: with `catalog.search` under 50 ms the page
 * answers within 150 ms. A request a newer query replaced is aborted (its query loses its observer,
 * and `useRpcQuery` hands the signal to the transport).
 */
const DEBOUNCE_MS = 100;

/** The URL keeps the text as typed (spaces too); blank text removes `q`. */
const keepTyped = (draft: string) => (draft.trim() ? draft : '');

/** Where the results are, apart from the field and the tabs over them. */
const RESULTS = '[data-search-results]';
/** What takes focus for the first result: a grid that keeps its own cursor, or a card, tile or row by its place. */
const resultSelector = (index: number) => `[role="listbox"], a[data-grid-index="${index}"], button[data-grid-index="${index}"]`;

/**
 * Focuses result `index` once it is mounted (lists are virtualized, so one scrolled to a moment ago
 * mounts a frame or two later). `reveal` scrolls it into view; without it, focus already taken
 * elsewhere is never stolen. `section` picks the part of Top results that numbers the index (each
 * counts from 0); without one, the first result with that index.
 */
function focusResult(root: HTMLElement, index: number, reveal: boolean, section?: string, frames = 10): void {
  if (!reveal) {
    const active = document.activeElement;
    if (active && active !== document.body && active.id !== 'main') return;
  }
  // Matched by value, not in a selector: a remembered section is read back from storage.
  const scope = section ? [...root.querySelectorAll<HTMLElement>('[data-search-section]')].find((el) => el.dataset['searchSection'] === section) : root.querySelector(RESULTS);
  const cell = scope?.querySelector<HTMLElement>(resultSelector(index));
  if (cell) {
    cell.focus({ preventScroll: true });
    if (reveal && cell.getAttribute('role') !== 'listbox') cell.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  } else if (frames > 0) {
    requestAnimationFrame(() => focusResult(root, index, reveal, section, frames - 1));
  }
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
  // The field's text, debounced into `q`; a write of its own never comes back over newer typing.
  const [draft, setDraft] = useUrlSearchDraft({ delayMs: DEBOUNCE_MS, toParam: keepTyped });
  const query = normalizeQuery(q);

  // While parental controls are set, recent searches are neither kept nor offered, and setting
  // them clears the list (lib/recentSearches). Before paint, so a stored one never flashes up;
  // until the status says controls are off (a cold start, a status that failed to load), the
  // start view offers none either.
  const parentalOn = useParentalStatus().data?.enabled;
  useLayoutEffect(() => {
    if (parentalOn !== undefined) setRecentSearchesPaused(parentalOn);
  }, [parentalOn]);

  const sourcesQ = useSourcesList();
  const adding = useNoSourcesAdding();
  const scopedSource = useSource(sourceId);
  const allSources = useMemo(() => sourcesQ.data ?? [], [sourcesQ.data]);
  const searched = useMemo(() => (sourceId ? (scopedSource.data ? [scopedSource.data] : []) : allSources), [sourceId, scopedSource.data, allSources]);
  // What asks for the PIN, as the grids and rows show it: asked for with the page, before anything is found.
  const locks = useSearchLocks(
    useMemo(() => searched.map((s) => s.id), [searched]),
    SEARCHED,
  );
  const { locked } = locks;
  const found = useSearchResults({ query, draft, sourceId, facet, sources: searched, locks });
  const { groups, programmes } = found;

  // A source is named only when there are others to tell it from (useShowSourceName); with one,
  // a source's search is "Search this source", as on its landing.
  const severalSources = useShowSourceName();
  const scopeName = severalSources ? scopedSource.data?.name : undefined;
  const placeholder = scoped ? (scopeName ? t('searchInSource', { source: scopeName }) : t('searchSource')) : t('searchEverything');
  const showSource = !scoped && allSources.length > 1;

  const location = useLocation();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const scroller = () => (root.current ? scrollerOf(root.current) : null);
  const toTop = () => {
    const page = scroller();
    if (page && page.scrollTop > 0) page.scrollTop = 0;
  };

  useShellHeader({ title: t('search'), subtitle: scopeName, bare: true }, [t, scopeName]);

  const setParam = (name: string, value: string | undefined) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(name, value);
        else next.delete(name);
        return next;
      },
      { replace: true },
    );
  /** The address of one type's tab, for a "See all". Stable between URL changes, so typing keeps Top results' memo. */
  const typeHref = useCallback(
    (kind: string) => {
      const next = new URLSearchParams(params);
      next.set('type', kind);
      return `${location.pathname}?${next.toString()}`;
    },
    [params, location.pathname],
  );
  /** The same search in another source, or in all of them. */
  const searchIn = (id: string | undefined) => {
    if (!scoped) return setParam('source', id);
    const next = new URLSearchParams(params);
    void navigate(`${id ? `/s/${encodeURIComponent(id)}` : ''}/search?${next.toString()}`);
  };

  // The player loads on the press, as on Home: a static import of the player barrel made a cold
  // Search wait for the player's controls before its first render.
  const play = useCallback(
    (args: PlayItemArgs) => {
      import('@/features/player')
        .then(({ playItem }) => playItem(args))
        .catch((err: unknown) => toast({ title: t('playFailed'), description: errorDescription(err), variant: 'error' }));
    },
    [toast, t],
  );
  const playChannel = useCallback(
    (c: Channel, hit: SearchHit) => {
      if (!hit.sourceKind) return;
      const args: PlayItemArgs = { ref: c.ref, title: c.name, isLive: true, isRadio: c.isRadio, sourceKind: hit.sourceKind, fill: true };
      if (c.logoUrl) args.posterUrl = c.logoUrl;
      if (c.categoryId) args.categoryId = c.categoryId;
      play(args);
    },
    [play],
  );
  const watchProgramme = useCallback(
    (hit: GuideSearchHit) => {
      const sourceKind = allSources.find((s) => s.id === hit.ref.sourceId)?.kind;
      if (!sourceKind) return;
      const args: PlayItemArgs = { ref: hit.ref, title: hit.channelName, isLive: true, isRadio: hit.ref.contentType === 'radio', sourceKind, fill: true };
      if (hit.logoUrl) args.posterUrl = hit.logoUrl;
      if (hit.categoryId) args.categoryId = hit.categoryId;
      play(args);
    },
    [play, allSources],
  );

  const resume = useResumeLookup(!!query);
  const prefs = useDisplayPrefs();

  // One type at a time, or a slice of each under the likeliest answer. A type that is missing from
  // these results falls back to that; the only type there is stands whole under it.
  const whole = groups.length === 1 && !found.onTv;
  const group = whole ? undefined : groups.find((g) => g.kind === typeParam);
  const view = group ? group.kind : typeParam === 'programmes' && found.onTv ? 'programmes' : 'top';
  const anyResults = groups.length > 0 || programmes.length > 0;
  // With one type of thing, or a lone programme, everything is on the page already.
  const lone = groups.length === 0 && !found.programmesError && !found.programmesPending && programmes.length === 1 && programmes[0]!.also.length === 0;
  const tabbed = !whole && !lone;
  const { programmesError, retryProgrammes } = found;
  // One element per failure, so typing does not re-render the memoized Top results.
  const guideError = useMemo(
    () => (programmesError ? <ErrorState size="inline" error={programmesError} title={t('searchGuideFailed')} onRetry={retryProgrammes} /> : null),
    // A new error brings its own retry; the retry of a render with the same error asks the same queries.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [programmesError, t],
  );

  // Back from a result: the page opens where it was left (same query, type and source in the URL),
  // with focus on what was opened. A link here (PUSH) is a fresh visit from the top, and so is what
  // is typed: a query that was asked before does not jump to where that answer was left.
  const typed = useRef(false);
  const returning = navigationType !== 'PUSH';
  const memoryKey = `${location.pathname}${location.search}`;
  useScrollMemory({
    key: memoryKey,
    getScroller: scroller,
    ready: !!query && !found.loading && anyResults,
    restore: returning && !typed.current,
    onRestored: (spot) => {
      if (spot.index !== undefined && root.current) focusResult(root.current, spot.index, false, spot.section);
    },
  });
  const rememberOpened = (index: number, section?: string) => {
    rememberSpot(memoryKey, { scrollTop: scroller()?.scrollTop ?? 0, index, ...(section ? { section } : {}) });
    // Opening a result makes the query one worth offering again.
    rememberSearch(query);
  };
  // Stable, so typing in the field does not re-render the results.
  const latestOpened = useRef(rememberOpened);
  useLayoutEffect(() => {
    latestOpened.current = rememberOpened;
  });
  const onOpen = useCallback((index: number, section?: string) => latestOpened.current(index, section), []);
  /** What Back returns to: a grid puts its cursor there as it mounts. */
  const opened = returning ? recallSpot(memoryKey) : undefined;
  // Enter on a focused result also fires click, so this covers the keyboard too. In Top results the
  // section goes with the index: series #3 is not movie #3. A card that opened in place stands for
  // the poster under it.
  const onResultClick = (e: MouseEvent<HTMLElement>) => {
    const cell = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-grid-index], [data-open-cell]') : null;
    const index = Number(cell?.dataset['gridIndex'] ?? cell?.dataset['openCell']);
    if (cell && Number.isInteger(index)) rememberOpened(index, cell.closest<HTMLElement>('[data-search-section]')?.dataset['searchSection']);
  };

  // Opened from a link, the bar or the palette, the cursor lands in the field, so typing searches at
  // once. Back (POP) leaves focus to the restore above; typing replaces. A "See all" is a PUSH too
  // (Back returns to Top results), but it stays on this search: the page starts again at the top with
  // focus on the opened tab's first result.
  const lastSearch = useRef<{ key: string; pathname: string; q: string } | null>(null);
  useEffect(() => {
    const prev = lastSearch.current;
    lastSearch.current = { key: location.key, pathname: location.pathname, q };
    if (navigationType !== 'PUSH') return;
    typed.current = false;
    if (prev && prev.key !== location.key && prev.pathname === location.pathname && prev.q === q && q) {
      toTop();
      if (root.current) focusResult(root.current, 0, false);
      return;
    }
    field.current?.focus({ preventScroll: true });
    // The location key marks a new visit; the rest is read as it is then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key, navigationType]);

  /** The first result, wherever the page was scrolled to; false when there is none. */
  const toFirstResult = (): boolean => {
    const el = root.current;
    if (!el?.querySelector(`${RESULTS} :is([role="listbox"], [data-grid-index])`)) return false;
    // Scrolled far down, the first one is not mounted: go back up to it.
    if (!el.querySelector(`${RESULTS} :is(${resultSelector(0)})`)) toTop();
    focusResult(el, 0, true);
    return true;
  };
  // Enter goes on to the best answer, whose main button is the obvious thing to press next. It waits
  // for the results of what was typed, and leaves focus that has moved on meanwhile alone.
  const [going, setGoing] = useState('');
  useEffect(() => {
    if (!going || found.stale || found.loading || found.answered !== going) return;
    setGoing('');
    if (document.activeElement === field.current) toFirstResult();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [going, found.stale, found.loading, found.answered]);
  const type = (text: string) => {
    typed.current = true;
    setGoing('');
    setDraft(text);
    toTop();
  };
  const submit = (text: string) => {
    setDraft(text);
    // Enter in the empty field moves to the first recent search, as on a TV remote.
    if (!text.trim()) root.current?.querySelector<HTMLElement>('[data-recent-search]')?.focus();
    else {
      rememberSearch(text);
      setGoing(normalizeQuery(text));
    }
  };
  const pick = (text: string) => {
    type(text);
    rememberSearch(text);
  };
  const onFieldKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'ArrowDown' || e.defaultPrevented || e.nativeEvent.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (toFirstResult()) e.preventDefault();
  };

  const settings = useSettingMatches(query, !scoped);
  const noSources = (sourcesQ.data?.length === 0 || adding) && !scoped;
  // Whose categories the start view offers: the searched source's, else the one used last.
  const browse = scoped ? scopedSource.data : (allSources.find((s) => s.id === readLastSource()) ?? allSources[0]);
  const hint = draft.trim().length === 1 ? t('searchMinLength', { count: 2 }) : t('searchHint');

  let body;
  if (scoped && scopedSource.isError && isSourceMissing(scopedSource.error)) {
    // The scoped source was removed: nothing to search, so offer the way back instead.
    body = <SourceMissing />;
  } else if (noSources) {
    body = <NoSourcesState icon={<Search />} title={t('searchTitle')} description={t('searchNoSources')} />;
  } else if (!query && normalizeQuery(draft)) {
    // The first query is on its way: its skeleton, not the start view under a field that holds it.
    body = <SearchSkeleton />;
  } else if (!query) {
    body = (
      <>
        {draft.trim().length === 1 && <p className="mb-6 text-ui text-fg-muted">{hint}</p>}
        <SearchStart
          sourceId={sourceId}
          sources={allSources}
          browse={browse}
          showSource={severalSources}
          offerRecent={parentalOn === false}
          onPick={pick}
          rootRef={root}
          empty={
            <EmptyState
              icon={<Search />}
              title={scoped ? (scopeName ? t('searchSourceTitle', { source: scopeName }) : t('searchSource')) : t('searchTitle')}
              description={draft.trim().length === 1 ? undefined : hint}
            />
          }
        />
      </>
    );
  } else if (found.error && !anyResults) {
    body = <ErrorState error={found.error} title={t('searchFailed')} onRetry={found.retry} />;
  } else if (found.loading) {
    body = <SearchSkeleton />;
  } else if (!anyResults && found.portalError) {
    body = <ErrorState error={found.portalError} title={t('searchFailed')} onRetry={found.retry} />;
  } else if (!anyResults && !facet && settings.length > 0) {
    // The search of everything also finds settings, as the palette does: when only settings match,
    // they lead, and that the library has nothing is one quiet line, not the page's state.
    body = (
      <div className="flex flex-col gap-4">
        <SettingsMatches rows={settings} />
        <p className="text-body-sm text-fg-muted" data-testid="search-no-catalog">
          {t('noCatalogResults', { query })}
        </p>
        {/* The guide was not searched: saying that nothing matches would say that nothing is on. */}
        {guideError}
      </div>
    );
  } else if (!anyResults) {
    // A source kept from an earlier query: the way out is the search of all of them.
    const facetName = facet && allSources.find((s) => s.id === facet)?.name;
    body = (
      <>
        <NothingFound
          query={query}
          sourceId={sourceId ?? facet}
          title={facetName ? t('noResultsInSourceTitle', { query, source: facetName }) : t('noResultsTitle', { query })}
          hint={t(facet ? 'noResultsInSourceHint' : 'noResultsHint')}
          onPick={pick}
          inline={!!guideError}
          action={facet ? <Button onClick={() => searchIn(undefined)}>{t('searchAllSources')}</Button> : scoped ? <SearchEverythingLink query={query} /> : undefined}
        />
        {guideError}
      </>
    );
  } else {
    const shared = { resume, locked, showSource };
    body = (
      <>
        <ResultTabs found={found} tabbed={tabbed} view={view} onView={(kind) => setParam('type', kind)} sources={allSources} source={sourceId ?? facet} onSource={searchIn} />
        <div aria-busy={found.stale || undefined} className={cn('motion-safe:transition-opacity', found.stale && 'opacity-70')} data-search-results="" data-testid="vod-search-results">
          <div {...(tabbed ? tabPanelProps('search-results', view) : {})} onClickCapture={onResultClick} className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-focus">
            {view === 'top' ? (
              <TopResults
                query={found.answered}
                whole={whole}
                groups={groups}
                more={found.more}
                programmes={programmes}
                programmesMore={found.programmesMore}
                programmesPending={found.programmesPending}
                programmesError={guideError}
                sources={allSources}
                strip={prefs.stripCountryPrefix}
                typeHref={typeHref}
                onPlayChannel={playChannel}
                onWatchProgramme={watchProgramme}
                onOpen={onOpen}
                openedIndex={opened?.index}
                openedSection={opened?.section}
                {...shared}
              />
            ) : view === 'programmes' ? (
              <>
                <Programmes rows={programmes} sources={allSources} showSource={showSource} strip={prefs.stripCountryPrefix} onWatch={watchProgramme} />
                {guideError}
              </>
            ) : view === 'live' ? (
              <ChannelTiles hits={group!.hits} locked={locked} showSource={showSource} strip={prefs.stripCountryPrefix} onPlay={playChannel} />
            ) : (
              <TitleGrid
                key={view}
                kind={view}
                hits={group!.hits}
                initialIndex={opened?.index}
                onOpen={onOpen}
                onLeaveTop={leaveUp}
                {...shared}
              />
            )}
          </div>
        </div>
        <div className="mt-8 flex flex-col gap-6 empty:hidden">
          <Notices found={found} />
          <SettingsMatches rows={settings} />
        </div>
      </>
    );
  }

  return (
    <div
      ref={root}
      data-testid={scoped ? 'vod-search-source' : 'vod-search'}
      // The shell opens a fresh visit at the top; a return is put back here, with the result that was opened.
      data-own-scroll-memory={returning ? '' : undefined}
      className="flex min-h-full flex-col pb-14"
    >
      {/* The bar is all the page has over the field, whose words say what it searches; the h1 is for screen readers. */}
      <h1 className="sr-only">{t('search')}</h1>
      <Tools pinned>
        <SearchInput
          ref={field}
          size="lg"
          data-shell-search=""
          value={draft}
          onChange={type}
          onSubmit={submit}
          onKeyDown={onFieldKeyDown}
          placeholder={placeholder}
          className="w-full"
        />
      </Tools>
      {/* The channel menu (Play, multi-view, lists, edits, locks) for the channel results, as Home's cards have it. */}
      <ChannelMenuHost>
        <div className="flex flex-1 flex-col px-(--page-gutter) pt-3">{body}</div>
      </ChannelMenuHost>
    </div>
  );
}

/** The parts of the answer, and which source it is searched in. */
function ResultTabs({
  found,
  tabbed,
  view,
  onView,
  sources,
  source,
  onSource,
}: {
  found: SearchResults;
  /** There is more than one part to go to. */
  tabbed: boolean;
  view: string;
  onView: (kind: string) => void;
  sources: readonly Source[];
  /** The one source that is searched. */
  source: string | undefined;
  onSource: (id: string | undefined) => void;
}) {
  const { t } = useTranslation('vod');
  const { groups, more, programmes, facets } = found;
  const count = (n: number, capped: boolean) => (capped ? t('searchCountMore', { count: n }) : n);
  const known = facets.length > 0 ? facets.map((f) => ({ value: f.sourceId, label: `${f.sourceName} (${count(f.count, f.partial)})` })) : sources.map((s) => ({ value: s.id, label: s.name }));
  // The picked source stays in the list with nothing found in it.
  const picked = source && !known.some((o) => o.value === source) ? sources.find((s) => s.id === source) : undefined;
  const options = [{ value: '', label: t('allSources') }, ...(picked ? [{ value: picked.id, label: picked.name }] : []), ...known];
  // With one picked, the way back to all of them stays, whatever it holds.
  const pickSource = source ? sources.length > 1 : facets.length > 1;
  if (!tabbed && !pickSource) return null;
  return (
    <div className="mb-3 flex min-w-0 items-center justify-end gap-3 max-sm:gap-2">
      {tabbed && (
        <Tabs
          className="min-w-0 flex-1"
          label={t('search')}
          panelIdPrefix="search-results"
          value={view}
          onChange={onView}
          items={[
            { id: 'top', label: t('topResults') },
            ...groups.map((g) => ({ id: g.kind, label: t(`group_${g.kind}`), badge: count(g.hits.length, more[g.kind]) })),
            ...(found.onTv
              ? // No count when the guide's search failed and found nothing.
                [{ id: 'programmes', label: t('group_programmes'), badge: programmes.length > 0 ? count(programmes.length, found.programmesMore) : undefined }]
              : []),
          ]}
        />
      )}
      {pickSource && (
        <Select
          aria-label={t('filterBySource')}
          title={options.find((o) => o.value === (source ?? ''))?.label}
          options={options}
          value={source ?? ''}
          onValueChange={(id) => onSource(id || undefined)}
          phoneIcon={<ListFilter aria-hidden size={18} />}
          className="h-9 w-auto max-w-72 truncate text-sm"
        />
      )}
    </div>
  );
}

/** Every programme that matches, by day. */
const Programmes = memo(function Programmes({
  rows,
  sources,
  showSource,
  strip,
  onWatch,
}: {
  rows: readonly ProgrammeRow[];
  sources: readonly Source[];
  showSource: boolean;
  strip: boolean;
  onWatch: (hit: GuideSearchHit) => void;
}) {
  const { kit, dialog } = useProgrammeKit({ sources, showSource, strip, onWatch });
  return (
    <>
      {rows.length > 0 && <ProgrammeDays rows={rows} kit={kit} />}
      {dialog}
    </>
  );
});

/** What is missing from the results: a part that could not be searched, or matches past the most that are listed. */
function Notices({ found }: { found: SearchResults }) {
  const { t } = useTranslation(['vod', 'common']);
  const { groups, more, limit, nextLimit, loadingMore } = found;
  // Some results arrived but one lookup failed (the library or a portal): said, not a silently short list.
  const partial = groups.length > 0 ? ((found.error ?? found.portalError) as { message?: string } | undefined) : undefined;
  return (
    <>
      {partial && (
        <div role="alert" data-testid="vod-search-partial-error" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-ui text-fg-muted">
          <TriangleAlert aria-hidden size={18} className="shrink-0 text-warning" />
          <p>
            <span className="text-fg">{t('searchPartialError')}</span> <span className="text-fg-subtle">{partial.message}</span>
          </p>
          <Button size="sm" icon={<RotateCw aria-hidden size={14} />} onClick={found.retry}>
            {t('common:retry')}
          </Button>
        </div>
      )}
      {(more.live || more.movies || more.series) && (
        <div data-testid="vod-search-capped" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-ui text-fg-muted">
          <p role="status">
            {t('searchShowingFirst', { count: limit })} {t(nextLimit === undefined ? 'searchRefineAll' : 'searchRefineHint')}
          </p>
          {nextLimit !== undefined && (
            <Button size="sm" loading={loadingMore} onClick={found.showMore}>
              {t('searchShowMore', { count: nextLimit })}
            </Button>
          )}
        </div>
      )}
    </>
  );
}

/** The shape of an answer while it is on its way: the large card, and rows beside it. */
function SearchSkeleton() {
  const { t } = useTranslation('vod');
  return (
    <div role="status" aria-busy="true" className="@container/results">
      <span className="sr-only">{t('searching')}</span>
      <div className="mb-3 flex h-11 items-center gap-2">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-9 w-28 rounded-control" />
        ))}
      </div>
      <div className="grid gap-6 @min-[58rem]/results:grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)]">
        <Skeleton className="min-h-82 rounded-sheet max-sm:min-h-68" />
        <div className="flex flex-col gap-4 pt-10 max-sm:hidden">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex items-center gap-4">
              <Skeleton className="aspect-video w-30 shrink-0 rounded-[0.75rem]" />
              <span className="grid flex-1 gap-2">
                <Skeleton className="h-4 w-3/5" />
                <Skeleton className="h-3 w-2/5" />
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

