import { CalendarX2, CircleCheck, Clapperboard, FolderX, ListFilter, SearchX, Star, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useNavigationType, useParams, useSearchParams } from 'react-router';

import type { ItemRef, SeriesItem, VodItem } from '@/api/types';
import { itemKey } from '@/api/types';
import { useLongPress } from '@/features/live/hooks/useLongPress';
import { useMyListToggle } from '@/features/mylist/hooks/useMyListToggle';
import { useUpdateSettings } from '@/features/settings/lib/useUpdateSettings';
import { plainChannelName } from '@/lib/channelName';
import { intlLocale } from '@/lib/intl';
import { useShortcut } from '@/shell';
import { leaveUp } from '@/shell/arrowFlow';
import { SearchEverythingLink } from '@/shell/SearchEverythingLink';
import { Button, EmptyState, ErrorState, SkeletonGrid, VirtualGrid, buttonClass, cn, whenIdle, type OpenCards, type VirtualItemState } from '@/ui';

import { BrowseTools } from '../components/browse/BrowseTools';
import { GridCell, GridPoster } from '../components/browse/GridCells';
import { titleOf, useOpenTitles } from '../components/OpenTitle';
import { GridMyListProvider, myListTarget } from '../components/PosterCard';
import { SourceMissing, isSourceMissing } from '../components/SourceMissing';
import { PageGate, PageGateProvider } from '../hooks/pageGate';
import { preloadDetailChunk } from '../hooks/prefetch';
import { useResumeMap, useSettings, useSource } from '../hooks/queries';
import { useEscapeBack } from '../hooks/useBackKey';
import { useCategories } from '../hooks/useCategories';
import { useCoverWidth } from '../hooks/useCoverWidth';
import { useGridTitles } from '../hooks/useGridTitles';
import { usePageHeader } from '../hooks/usePageHeader';
import { usePageScroller, usePageScrollMemory } from '../hooks/usePageScroller';
import { usePosterMenu } from '../hooks/usePosterMenu';
import { recallSpot, rememberSpot } from '../hooks/useScrollMemory';
import { useShowSourceName } from '../hooks/useShowSourceName';
import { useSourceServices } from '../hooks/useSourceServices';
import { useUrlSearchDraft } from '../hooks/useUrlSearchDraft';
import { useVodLocks } from '../hooks/useVodLocks';
import { useToggleWatched } from '../hooks/useWatched';
import { useYearFilter } from '../hooks/useYearFilter';
import { withoutFilters } from '../lib/browse';
import { sectionlessCategoryName } from '../lib/categoryName';
import { formatRating } from '../lib/format';
import { itemLanguage } from '../lib/language';
import { ALL_CATEGORIES, ALL_RATINGS_PARAM, effectiveMinRating, pageSizeFor, readGridParams, type GridQueryInput, type VodKind } from '../lib/paging';
import { detailHref } from '../lib/search';
import { hasYearRange, writeYearRange, type YearRange } from '../lib/years';

type Title = VodItem | SeriesItem;

const SEARCH_DEBOUNCE_MS = 250;

/** Characters of the query the no-results title echoes; a longer one ends in an ellipsis. */
const ECHO_QUERY_MAX = 60;

/** The query as the no-results title echoes it: at most {@link ECHO_QUERY_MAX} characters (code points). */
function echoQuery(query: string): string {
  const chars = Array.from(query);
  return chars.length > ECHO_QUERY_MAX ? `${chars.slice(0, ECHO_QUERY_MAX - 1).join('')}…` : query;
}

/** Below this many titles, a row or two of posters, a category has no find field of its own. */
const FEW_TITLES = 12;

const NO_PICKS = new URLSearchParams();

/** The titles of one category, or of all of them: the tools of Movies and Series over a wall of posters. */
export function CategoryGridPage({ kind }: { kind: VodKind }) {
  const { t, i18n } = useTranslation('vod');
  const navigate = useNavigate();
  const location = useLocation();
  const { sourceId = '', categoryId = ALL_CATEGORIES } = useParams();
  const [params, setParams] = useSearchParams();
  const { page, scroller } = usePageScroller();
  const { sort, dir, search, yearFrom, yearTo } = readGridParams(params);
  // The address is the source of truth for the words looked for; the field debounces into it.
  const [draft, setDraft] = useUrlSearchDraft({ delayMs: SEARCH_DEBOUNCE_MS });
  const settings = useSettings();
  const updateSettings = useUpdateSettings();
  const source = useSource(sourceId);
  const categories = useCategories(source.data, sourceId, kind);
  const services = useSourceServices(sourceId, kind);
  const locks = useVodLocks(sourceId, kind);
  const resume = useResumeMap(sourceId, kind);
  const [listOpen, setListOpen] = useState(false);

  // Warm the title page's chunk while the grid idles: a finger gets no hover prefetch, so the first
  // title opened would otherwise wait for its code too.
  useEffect(() => {
    if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return;
    return whenIdle(() => preloadDetailChunk(kind));
  }, [kind]);

  const sourceKind = source.data?.kind;
  const sectionHref = `/s/${encodeURIComponent(sourceId)}/${kind === 'movie' ? 'movies' : 'series'}`;
  const years = useMemo<YearRange>(() => ({ ...(yearFrom !== undefined ? { from: yearFrom } : {}), ...(yearTo !== undefined ? { to: yearTo } : {}) }), [yearFrom, yearTo]);
  const yearFiltered = hasYearRange(years);
  const setYears = (range: YearRange) => setParams((prev) => writeYearRange(prev, range));
  const minRatingSetting = effectiveMinRating(settings.vodMinRating, NO_PICKS);
  const minRating = effectiveMinRating(settings.vodMinRating, params);
  const hideWatched = settings.vodHideWatched === true;
  const setHideWatched = (on: boolean) => void updateSettings({ vodHideWatched: on });
  const input = useMemo<GridQueryInput | undefined>(
    () =>
      sourceKind && {
        sourceKind,
        kind,
        sourceId,
        categoryId,
        sort,
        dir,
        search,
        minRating,
        ...(yearFrom !== undefined ? { yearFrom } : {}),
        ...(yearTo !== undefined ? { yearTo } : {}),
        ...(hideWatched ? { hideWatched } : {}),
      },
    [sourceKind, kind, sourceId, categoryId, sort, dir, search, minRating, yearFrom, yearTo, hideWatched],
  );
  const titles = useGridTitles(input, settings.englishOnly === true);
  const { total, loaded, itemAt } = titles;
  const indices = useMemo(() => Array.from({ length: loaded ? 0 : total }, (_, i) => i), [loaded, total]);
  const pageSize = pageSizeFor(sourceKind ?? 'xtream');
  // The cells ask for their page once the grid rests on it, not for every page a drag passes.
  const pageGate = useMemo(() => new PageGate(), [categoryId]);
  useEffect(() => () => pageGate.dispose(), [pageGate]);

  const all = categoryId === ALL_CATEGORIES;
  const category = categories.query.data?.find((c) => c.id === categoryId);
  // A link to a category the source has no longer. Decided only once the categories are here, so a slow
  // list never flashes this.
  const categoryMissing = !all && categories.query.isSuccess && !category;
  const categoryName = all ? (kind === 'movie' ? t('allMovies') : t('allSeries')) : (category?.name ?? '');
  // Under Movies "Movies | Action" reads "Action", and "EN | ACTION" reads "ACTION (EN)"; the grid's own
  // name for a screen reader stays the provider's.
  const shownName = all ? categoryName : plainChannelName(sectionlessCategoryName(categoryName, kind), false);
  // In "EN | ACTION" every poster would say English; one in another language than its category still does.
  const quietLanguage = category && itemLanguage('', category.name)?.code;
  const sectionName = kind === 'movie' ? t('movies') : t('series');
  const pageTitle = shownName || sectionName;

  // How many there are: of the category, and under the tools what the words, years and rating leave of them.
  const fmt = useMemo(() => new Intl.NumberFormat(intlLocale(i18n.language)), [i18n.language]);
  const countOf = (n: number | undefined) => (n ? t('titleCount', { count: n, formatted: fmt.format(n) }) : undefined);
  const narrowed = !!search || yearFiltered || minRating > minRatingSetting;
  const ownCount = all ? categories.titles : category?.itemCount;
  const countText = titles.counted ? countOf(total) : undefined;
  const headCount = narrowed ? countOf(ownCount) : countText;
  // The source's name only when there are others to tell it from.
  const sourceName = useShowSourceName() ? source.data?.name : undefined;
  const subtitle = [sourceName, headCount].filter(Boolean).join(' · ');

  // Escape and Back lead to Movies or Series: one step back when it was opened from there; otherwise
  // that page takes this one's place, so the two never pile up.
  const fromLanding = (location.state as { fromLanding?: unknown } | null)?.fromLanding === true;
  const goBack = () => void (fromLanding ? navigate(-1) : navigate(sectionHref, { replace: true }));
  useEscapeBack(true, goBack);

  const gridRef = useRef<HTMLDivElement>(null);
  const getListbox = () => gridRef.current?.querySelector<HTMLElement>('[role="listbox"]') ?? null;
  const focusGrid = () => getListbox()?.focus();
  const placeholder = all ? (kind === 'movie' ? t('searchAllMovies') : t('searchAllSeries')) : t('searchInCategory');
  const findable = (ownCount || Infinity) >= FEW_TITLES || draft !== '';
  usePageHeader(
    {
      title: pageTitle,
      subtitle,
      back: { onClick: goBack, label: sectionName },
      ...(findable && !source.isError
        ? {
            search: {
              value: draft,
              onChange: setDraft,
              placeholder,
              onSubmit: focusGrid,
              onKeyDown: (e) => {
                // Down leaves the field for the posters.
                if (e.key !== 'ArrowDown' || !getListbox()) return;
                e.preventDefault();
                focusGrid();
              },
            },
          }
        : {}),
    },
    [pageTitle, subtitle, sectionName, findable, source.isError, draft, placeholder],
  );

  const yearPicks = useYearFilter({
    sourceId,
    kind,
    categoryId,
    ready: !!sourceKind,
    stalker: sourceKind === 'stalker',
    yearsLikely: sourceKind !== 'm3u',
    range: years,
    onRangeChange: setYears,
    hideWatched,
  });
  const chips = useMemo(() => categories.picked?.filter((c) => c.itemCount > 0 || sourceKind === 'stalker' || c.id === categoryId), [categories.picked, sourceKind, categoryId]);

  // Back from a title: the shell puts the page where it was, and the cursor goes to that title. Only on
  // a return (Back, or the start of the app, which replaces the entry); a link or a new order starts anew.
  const memoryKey = `${location.pathname}${location.search}`;
  const gridShown = titles.counted && total > 0;
  usePageScrollMemory(scroller, memoryKey, gridShown);
  const returning = useNavigationType() !== 'PUSH';
  /** The title opened from here last time (VirtualGrid reads it as it mounts). */
  const restoredIndex = returning ? recallSpot(memoryKey)?.index : undefined;
  const remember = (index: number) => rememberSpot(memoryKey, { scrollTop: scroller.current?.scrollTop ?? 0, index });
  const openTitle = (ref: ItemRef, index: number) => {
    const href = detailHref(ref);
    if (!href) return;
    remember(index);
    void navigate(href);
  };

  // Other titles start at their first row: with the tools held under the bar, the page goes back to
  // where they stand. Hide watched keeps the place.
  const viewKey = `${categoryId}|${sort}|${dir}|${search}|${minRating}|${yearFrom ?? ''}-${yearTo ?? ''}`;
  const shownView = useRef(viewKey);
  useLayoutEffect(() => {
    if (shownView.current === viewKey) return;
    shownView.current = viewKey;
    const tools = page.current?.querySelector<HTMLElement>('[data-page-tools][data-stuck]');
    // The mark before them stands where they do when nothing holds them.
    const held = tools?.previousElementSibling ? tools.getBoundingClientRect().top - tools.previousElementSibling.getBoundingClientRect().top : 0;
    if (held > 0 && scroller.current) scroller.current.scrollTop -= held;
  }, [viewKey, page, scroller]);

  // The keys below act on the title under the grid's cursor, so they are bound only while the listbox has
  // focus: bound all the time, S would take the player's screenshot key on this page.
  const [gridFocused, setGridFocused] = useState(false);
  const cursorKeys = gridShown && gridFocused;
  /** The cell the cursor rests on, with its title, while the grid has focus. */
  const atCursor = (): { cell: HTMLElement; index: number; item: Title } | undefined => {
    const listbox = getListbox();
    if (!listbox || document.activeElement !== listbox) return undefined;
    const cell = document.getElementById(listbox.getAttribute('aria-activedescendant') ?? '');
    const index = Number(cell?.dataset.index);
    const item = cell && Number.isInteger(index) ? itemAt(index) : undefined;
    return cell && item ? { cell, index, item } : undefined;
  };
  const toggleMyList = useMyListToggle();
  useShortcut(
    's',
    () => {
      const at = atCursor();
      if (!at) return;
      const { itemRef, snapshot } = myListTarget(at.item);
      void toggleMyList(itemRef, snapshot);
    },
    { description: t('shortcutMyList'), area: 'Vod', enabled: cursorKeys },
  );
  const toggleWatched = useToggleWatched();
  useShortcut(
    'w',
    () => {
      const at = atCursor();
      if (at) void toggleWatched(at.item.ref);
    },
    { description: t('shortcutWatched'), area: 'Vod', enabled: cursorKeys },
  );
  // Shift+W changes what the grid holds, so the focused listbox may go and another one come. Pressed on
  // the grid, focus goes to the new one, and never away from where it has been moved to.
  const refocusFor = useRef<boolean | null>(null);
  useShortcut(
    'shift+w',
    () => {
      refocusFor.current = document.activeElement === getListbox() ? !hideWatched : null;
      setHideWatched(!hideWatched);
    },
    { description: t('shortcutHideWatched'), area: 'Vod', enabled: !!input },
  );
  useEffect(() => {
    if (refocusFor.current !== hideWatched) return;
    const listbox = getListbox();
    if (!listbox && !(titles.counted && total === 0)) return;
    refocusFor.current = null;
    if (listbox && (!document.activeElement || document.activeElement === document.body)) listbox.focus({ preventScroll: true });
  });

  // A poster's menu (right click, Shift+F10, the menu key, a long press), the same as on Movies and Series.
  const posterMenu = usePosterMenu({ sourceKind, resume, openDetails: openTitle });
  const openMenu = (item: Title, index: number, pos: { x: number; y: number }) =>
    posterMenu.open({ ref: item.ref, name: item.titleBase || item.title, title: item.title, year: item.year, posterUrl: item.posterUrl, categoryId: item.categoryId }, index, pos);
  const openMenuOn = (cell: HTMLElement | null | undefined, pos: { x: number; y: number }): boolean => {
    const index = Number(cell?.dataset.index);
    const item = cell && gridRef.current?.contains(cell) && Number.isInteger(index) ? itemAt(index) : undefined;
    if (item) openMenu(item, index, pos);
    return !!item;
  };
  // iOS fires no contextmenu on a long press: a timer opens the menu there (Android gets both, to the same effect).
  const longPress = useLongPress((x, y) => void openMenuOn(document.elementFromPoint(x, y)?.closest<HTMLElement>('[role="option"]'), { x, y }));
  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    if (openMenuOn((e.target as HTMLElement).closest<HTMLElement>('[role="option"]'), { x: e.clientX, y: e.clientY })) e.preventDefault();
  };
  const openCursorMenu = () => {
    const at = atCursor();
    if (!at) return;
    const r = at.cell.getBoundingClientRect();
    openMenu(at.item, at.index, { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 120) });
  };
  useShortcut('shift+f10', openCursorMenu, { description: t('shortcutPosterMenu'), area: 'Vod', enabled: cursorKeys });
  useShortcut('contextmenu', openCursorMenu, { description: t('shortcutPosterMenu'), area: 'Vod', enabled: cursorKeys });

  // Stable cell renderers, so the grid's memoised cells hold while the page renders again (menus, the
  // head, focus). Only the cursor's cell sees `gridFocused`.
  const { watched } = titles;
  const renderLoaded = useCallback(
    (item: Title, _index: number, { active }: VirtualItemState) =>
      sourceKind ? (
        <GridPoster
          item={item}
          sourceKind={sourceKind}
          active={active}
          gridFocused={active && gridFocused}
          resume={resume}
          watched={watched.has(itemKey(item.ref))}
          locked={locks.itemLocked(item)}
          quietLanguage={quietLanguage}
        />
      ) : null,
    [sourceKind, gridFocused, resume, watched, locks, quietLanguage],
  );
  const renderPaged = useCallback(
    (i: number, _index: number, { active }: VirtualItemState) =>
      input ? <GridCell input={input} index={i} pageSize={pageSize} active={active} gridFocused={active && gridFocused} resume={resume} locks={locks} quietLanguage={quietLanguage} /> : null,
    [input, pageSize, gridFocused, resume, locks, quietLanguage],
  );
  const open = useOpenTitles<Title>({ title: titleOf, sourceKind: () => sourceKind, onOpen: (_item, _e, index) => remember(index), menu: openMenu });
  // A paged grid's entries are places; the title is the one its page has there.
  const latestItemAt = useRef(itemAt);
  latestItemAt.current = itemAt;
  const openPaged = useMemo<OpenCards<number>>(
    () => ({
      render: (i, index, at) => {
        const item = latestItemAt.current(i);
        return item ? open.render(item, index, at) : null;
      },
      onOpen: (i) => open.onOpen?.(i === null ? null : (latestItemAt.current(i) ?? null)),
    }),
    [open],
  );

  const coverWidth = useCoverWidth(settings.coverSize);
  const grid = {
    // Keyed on the category alone: another order, words or filter refills the cells on screen, whose
    // pages keep their titles until the new ones arrive (useVodPage).
    key: categoryId,
    minColumnWidth: coverWidth,
    aspect: 'poster',
    postersFillCells: true,
    captionHeight: 0,
    scroll: 'page',
    onLeaveTop: leaveUp,
    label: categoryName,
    testId: 'vod-grid',
    initialActiveIndex: restoredIndex,
    resetKey: viewKey,
  } as const;
  const clearFilters = () => setParams((prev) => withoutFilters(prev));

  return (
    // The grid's posters share one subscription to My List.
    <GridMyListProvider>
      <div ref={page} className="relative isolate flex min-w-0 flex-1 flex-col" data-testid={`vod-grid-${kind}`}>
        <h1 className="sr-only">{pageTitle}</h1>
        {!source.isError && (
          <BrowseTools
            kind={kind}
            sourceId={sourceId}
            sourceKind={sourceKind}
            categories={categories}
            chips={chips}
            locks={locks}
            services={services}
            current={categoryId}
            service={category && services.serviceOf(category.id, category.name)}
            params={params}
            onParams={setParams}
            years={yearPicks}
            minRating={minRating}
            minRatingSetting={minRatingSetting}
            hideWatched={hideWatched}
            listOpen={listOpen}
            onList={setListOpen}
          />
        )}
        {/* What the filters leave, and the way back to all of them. A phone's bar has no room for the count, so it is here. */}
        {(narrowed || countText) && !categoryMissing && !source.isError && (
          <div className={cn('flex min-h-11 items-center justify-between gap-4 px-(--page-gutter) max-sm:-mb-2', !narrowed && 'sm:hidden')} data-testid="vod-grid-result">
            <p role="status" className="min-w-0 truncate text-ui font-medium text-fg-muted tabular">
              {countText}
            </p>
            {narrowed && total > 0 && (
              <Button variant="ghost" size="sm" icon={<X aria-hidden size={16} />} onClick={clearFilters} data-testid="vod-clear-filters">
                {t('library:clearFilters')}
              </Button>
            )}
          </div>
        )}
        {/* Right clicks bubble here from the grid's options; so do focus changes (React's focusin and focusout). */}
        <div
          ref={gridRef}
          // The shell's skip link lands on the grid, past the tools.
          data-skip-target=""
          aria-busy={titles.refreshing || undefined}
          data-refreshing={titles.refreshing || undefined}
          className={cn(
            'px-(--page-gutter) pt-3 pb-14 motion-safe:transition-opacity motion-safe:duration-200',
            // While the tools are held, fewer titles do not let go of them.
            'peer-data-stuck/tools:min-h-[calc(100dvh-var(--top-bar))]',
            // The old titles stay while the new ones load: dimmed once the wait is long enough to notice.
            titles.refreshing && 'motion-safe:opacity-60 motion-safe:delay-150',
            // A long press opens the poster's menu: no link preview or text selection on touch.
            'pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]',
          )}
          onContextMenu={onContextMenu}
          {...longPress}
          onFocus={(e) => setGridFocused(e.target.getAttribute('role') === 'listbox')}
          onBlur={(e) => {
            if (e.target.getAttribute('role') === 'listbox') setGridFocused(false);
          }}
        >
          {source.isError && isSourceMissing(source.error) ? (
            <SourceMissing />
          ) : !source.isError && categoryMissing ? (
            <EmptyState
              icon={<FolderX size={32} />}
              title={t('categoryMissingTitle')}
              description={t('categoryMissingBody')}
              action={
                <Link to={sectionHref} className={buttonClass('secondary', 'md')}>
                  {t('backToCategories')}
                </Link>
              }
            />
          ) : source.isError || titles.error ? (
            <ErrorState
              error={source.error ?? titles.error}
              onRetry={() => {
                void source.refetch();
                titles.refetch();
              }}
            />
          ) : titles.pending ? (
            <SkeletonGrid count={18} minColumnWidth={coverWidth} captionHeight={0} />
          ) : total === 0 ? (
            <NothingLeft
              search={search}
              minRating={minRating}
              yearFiltered={yearFiltered}
              hideWatched={hideWatched}
              sectionHref={sectionHref}
              onClear={clearFilters}
              onClearSearch={() => setDraft('')}
              onAllRatings={() =>
                setParams(
                  (prev) => {
                    const next = new URLSearchParams(prev);
                    next.set(ALL_RATINGS_PARAM, 'all');
                    return next;
                  },
                  { replace: true },
                )
              }
              onAllYears={() => setYears({})}
              onShowWatched={() => setHideWatched(false)}
            />
          ) : loaded ? (
            <VirtualGrid<Title>
              {...grid}
              key={grid.key}
              items={loaded}
              getKey={(item) => item.ref.itemId}
              render={renderLoaded}
              open={open}
              onEndReached={titles.loadMore}
              footer={
                titles.loadingMore ? (
                  <p role="status" className="py-4 text-center text-body-sm text-fg-muted">
                    {t('ratingFilterLoading')}
                  </p>
                ) : undefined
              }
              onSelect={(item, index) => openTitle(item.ref, index)}
            />
          ) : (
            <PageGateProvider value={pageGate}>
              <VirtualGrid<number>
                {...grid}
                key={grid.key}
                items={indices}
                render={renderPaged}
                open={openPaged}
                onSelect={(i) => {
                  const item = itemAt(i);
                  // A cell whose page failed: selecting it asks for that page again.
                  if (item) openTitle(item.ref, i);
                  else titles.retryAt(i);
                }}
              />
            </PageGateProvider>
          )}
        </div>
        {posterMenu.element}
      </div>
    </GridMyListProvider>
  );
}

interface NothingLeftProps {
  search: string;
  minRating: number;
  yearFiltered: boolean;
  hideWatched: boolean;
  sectionHref: string;
  onClear(): void;
  onClearSearch(): void;
  onAllRatings(): void;
  onAllYears(): void;
  onShowWatched(): void;
}

/** A grid without titles says why, and offers the one press that brings them back. */
function NothingLeft({ search, minRating, yearFiltered, hideWatched, sectionHref, onClear, onClearSearch, onAllRatings, onAllYears, onShowWatched }: NothingLeftProps) {
  const { t, i18n } = useTranslation('vod');
  if ([!!search, minRating > 0, yearFiltered].filter(Boolean).length > 1) {
    return (
      <EmptyState
        icon={<ListFilter size={32} />}
        title={t('filtersEmptyTitle')}
        description={t('filtersEmptyHint')}
        action={
          <>
            {search && <SearchEverythingLink query={search} size="md" />}
            <Button onClick={onClear}>{t('library:clearFilters')}</Button>
          </>
        }
      />
    );
  }
  if (search) {
    return (
      <EmptyState
        icon={<SearchX size={32} />}
        // A pasted paragraph would fill the page: the title echoes its start, the whole of it on hover.
        title={<span title={echoQuery(search) !== search ? search : undefined}>{t('noSearchMatchTitle', { query: echoQuery(search) })}</span>}
        description={t('noSearchMatchHint')}
        action={
          <>
            <SearchEverythingLink query={search} size="md" />
            <Button onClick={onClearSearch}>{t('clearSearch')}</Button>
          </>
        }
      />
    );
  }
  if (minRating > 0) {
    return (
      <EmptyState
        icon={<Star size={32} />}
        title={t('ratingFilterEmptyTitle', { rating: formatRating(minRating, i18n.language) })}
        description={t('ratingFilterEmptyHint')}
        action={<Button onClick={onAllRatings}>{t('ratingFilterClear')}</Button>}
      />
    );
  }
  if (yearFiltered) return <EmptyState icon={<CalendarX2 size={32} />} title={t('yearEmptyTitle')} action={<Button onClick={onAllYears}>{t('yearAll')}</Button>} />;
  if (hideWatched) return <EmptyState icon={<CircleCheck size={32} />} title={t('watchedEmptyTitle')} action={<Button onClick={onShowWatched}>{t('showWatched')}</Button>} />;
  return (
    <EmptyState
      icon={<Clapperboard size={32} />}
      title={t('emptyCategoryTitle')}
      description={t('emptyCategoryHint')}
      action={
        <Link to={sectionHref} className={buttonClass('secondary', 'md')}>
          {t('backToCategories')}
        </Link>
      }
    />
  );
}
