import { Clapperboard, Tv, X } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useState, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';

import { SERVICE_NAMES, itemKey, type SeriesItem, type SourceKind, type VodItem } from '@/api/types';
import { ChannelName } from '@/features/live/components/ChannelLogo';
// The module itself, not the player barrel: small, no imports, already in the player core chunk.
import { preloadEngines } from '@/features/player/enginePreload';
import { useUpdateSettings } from '@/features/settings/lib/useUpdateSettings';
import { intlLocale } from '@/lib/intl';
import { useShortcut } from '@/shell';
import { Button, EmptyState, ErrorState, Page, SectionHeader, Skeleton, buttonClass, whenIdle } from '@/ui';

import { BrowseHero, BrowseHeroSkeleton } from '../components/browse/BrowseHero';
import { BrowseTools } from '../components/browse/BrowseTools';
import { ContinueRow } from '../components/browse/ContinueRow';
import { CatalogRail, type CatalogRailProps } from '../components/CatalogRail';
import { titleOf, useOpenTitles } from '../components/OpenTitle';
import { myListTarget, PosterCard } from '../components/PosterCard';
import { PosterRail, type RailCardProps } from '../components/PosterRail';
import { SourceMissing, isSourceMissing } from '../components/SourceMissing';
import type { PrefetchTarget } from '../hooks/prefetch';
import { resumeKey, useRecentlyAdded, useResumeMap, useSectionContinue, useSettings, useSource } from '../hooks/queries';
import { useCategories } from '../hooks/useCategories';
import { useLead } from '../hooks/useLead';
import { usePageHeader } from '../hooks/usePageHeader';
import { usePageScroller, usePageScrollMemory } from '../hooks/usePageScroller';
import { usePosterMenu } from '../hooks/usePosterMenu';
import { useShowSourceName } from '../hooks/useShowSourceName';
import { useServiceCategories, useSourceServices } from '../hooks/useSourceServices';
import { useVodLocks } from '../hooks/useVodLocks';
import { useWatchedKeys } from '../hooks/useWatched';
import { useYearFilter } from '../hooks/useYearFilter';
import { FROM_LANDING, readService, serviceHref } from '../lib/browse';
import { sectionlessCategoryName } from '../lib/categoryName';
import { itemLanguage } from '../lib/language';
import { ALL_CATEGORIES, effectiveMinRating, type GridQueryInput, type VodKind } from '../lib/paging';
import { detailHref } from '../lib/search';
import { writeYearRange, type YearRange } from '../lib/years';
import { loadSearchPage } from '../routes';

/** Categories that get a row; the rest are one press away, in the chips and in the list of all of them. */
export const CATEGORY_RAIL_LIMIT = 12;

/** The page shows every year and every rating the settings allow: a pick opens the grid of all titles. */
const NO_PICKS = new URLSearchParams();
const NO_YEARS: YearRange = {};

/**
 * Movies or Series: one good title they have not started, the tools to find one, and rows to look
 * through: what they were watching, what is new, what is rated best, then the provider's categories.
 */
export function VodLandingPage({ kind }: { kind: VodKind }) {
  const { t, i18n } = useTranslation('vod');
  const { sourceId = '' } = useParams();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { page, scroller } = usePageScroller();
  const source = useSource(sourceId);
  const settings = useSettings();
  const updateSettings = useUpdateSettings();
  const categories = useCategories(source.data, sourceId, kind);
  const locks = useVodLocks(sourceId, kind);
  const services = useSourceServices(sourceId, kind);
  const recent = useRecentlyAdded(source.data, kind);
  const resume = useResumeMap(sourceId, kind);
  const continuing = useSectionContinue(sourceId, kind);
  const watched = useWatchedKeys(recent.data);
  const [listOpen, setListOpen] = useState(false);

  const sourceKind = source.data?.kind;
  const stalker = sourceKind === 'stalker';
  const sectionHref = `/s/${encodeURIComponent(sourceId)}/${kind === 'movie' ? 'movies' : 'series'}`;
  const hrefFor = (id: string) => `${sectionHref}/c/${encodeURIComponent(id)}`;
  const allHref = hrefFor(ALL_CATEGORIES);
  const title = kind === 'movie' ? t('movies') : t('series');
  const fmt = useMemo(() => new Intl.NumberFormat(intlLocale(i18n.language)), [i18n.language]);

  // The page of one service: its categories alone.
  const service = readService(params);
  const ofService = useServiceCategories(service, categories.shown, sourceId, kind);
  const narrowed = !!service && ofService?.length !== 0;

  // The rows ask for each grid's first page with the grid's own arguments (the lowest rating and Hide
  // watched from Settings), so See all opens on a page that is here already.
  const minRating = effectiveMinRating(settings.vodMinRating, NO_PICKS);
  const hideWatched = settings.vodHideWatched === true;
  const grid = useMemo<RailGrid | undefined>(
    () => (sourceKind ? { sourceKind, kind, sourceId, dir: 'desc', search: '', minRating, ...(hideWatched ? { hideWatched } : {}) } : undefined),
    [sourceKind, kind, sourceId, minRating, hideWatched],
  );

  const sourceCount = source.data ? (kind === 'movie' ? source.data.movieCount : source.data.seriesCount) : undefined;
  const isEmptySource = !!source.data && !stalker && sourceCount === 0 && categories.shown?.length === 0 && categories.hiddenCount === 0;
  // One failure, one message: when the categories and Recently added both fail, the library itself is
  // failing, and every row below would say the same with a Try again of its own. Continue watching
  // reads the saved positions, not the catalog, so it stays.
  const catalogDown = !isEmptySource && categories.query.isError && recent.isError;

  const fits = useCallback((item: VodItem | SeriesItem) => !locks.itemLocked(item) && (minRating <= 0 || (item.rating ?? 0) >= minRating), [locks, minRating]);
  const { lead, pending: leadPending } = useLead({
    scope: `${sourceId}:${kind}`,
    recent: recent.data ?? (recent.isError ? NO_TITLES : undefined),
    // A portal sorts by name or by date added only: its "best rated" would be the newest.
    rated: stalker ? undefined : grid,
    ready: !!source.data && !locks.pending,
    started: resume,
    fits,
  });
  const leadService = lead && services.serviceOf(lead.categoryId, lead.categoryName);
  const failed = source.isError || isEmptySource || catalogDown;
  const heroOn = !failed && (!!lead || leadPending);

  // The source's name only when there are others to tell it from.
  const sourceName = useShowSourceName() ? source.data?.name : undefined;
  const placeholder =
    kind === 'movie'
      ? sourceName
        ? t('searchMoviesInSource', { source: sourceName })
        : t('searchMovies')
      : sourceName
        ? t('searchSeriesInSource', { source: sourceName })
        : t('searchSeries');
  // The first words typed in the page's field open the source's search with them, on this section's
  // tab; what is typed before it opens replaces that step instead of stacking up.
  const searchHref = `/s/${encodeURIComponent(sourceId)}/search?type=${kind === 'movie' ? 'movies' : 'series'}`;
  const [draft, setDraft] = useState('');
  const [searching, setSearching] = useState(false);
  const onSearch = (text: string) => {
    setDraft(text);
    if (!text.trim()) return;
    void navigate(`${searchHref}&q=${encodeURIComponent(text)}`, { replace: searching });
    setSearching(true);
  };
  // Under the picture there is no field to type in, so the keys that lead to it open the search itself.
  const openSearch = () => void navigate(searchHref);
  useShortcut('mod+f', openSearch, { description: placeholder, area: 'Vod', enabled: heroOn, allowInInput: true, priority: 1 });
  useShortcut('/', openSearch, { description: placeholder, area: 'Vod', enabled: heroOn, priority: 1 });
  useShortcut('shift+w', () => void updateSettings({ vodHideWatched: !hideWatched }), { description: t('shortcutHideWatched'), area: 'Vod', enabled: !failed });
  // Search is warmed while the page idles, so the first letter opens it at once; the players too, so
  // the first film does not fetch them after the press.
  useEffect(() => whenIdle(() => void loadSearchPage().catch(() => undefined)), []);
  useEffect(() => preloadEngines(), []);

  const countText = categories.titles ? t('titleCount', { count: categories.titles, formatted: fmt.format(categories.titles) }) : undefined;
  const subtitle = [sourceName, countText].filter(Boolean).join(' · ');
  usePageHeader(
    { title, subtitle, bare: heroOn, search: { value: draft, onChange: onSearch, placeholder, onSubmit: onSearch } },
    [title, subtitle, heroOn, draft, placeholder, sourceId],
  );
  // A page that comes back is as long as it was once its rows are there.
  usePageScrollMemory(scroller, service ? serviceHref(sectionHref, service) : sectionHref, categories.shown !== undefined && !locks.pending);

  const openAll = (picks: URLSearchParams) => void navigate(`${allHref}?${picks.toString()}`, { state: FROM_LANDING });
  const years = useYearFilter({
    sourceId,
    kind,
    categoryId: ALL_CATEGORIES,
    ready: !!source.data,
    stalker,
    yearsLikely: sourceKind !== 'm3u',
    range: NO_YEARS,
    onRangeChange: (range) => openAll(writeYearRange(NO_PICKS, range)),
    hideWatched,
  });

  // Locked categories get no row: their posters would show before the PIN is asked. Until the locks
  // are known any of them may be, so none is asked for. One that holds every title here gets none
  // either when Recently added shows them already (a playlist without dates has no Recently added).
  const recentShown = (recent.data?.length ?? 0) > 0;
  const railCategories = useMemo(
    () =>
      locks.pending
        ? []
        : ((narrowed ? ofService : categories.picked) ?? [])
            .filter(
              (c) =>
                (c.itemCount > 0 || stalker) && !locks.categoryLocked(c.id) && (narrowed || !(recentShown && c.itemCount > 0 && c.itemCount === categories.titles)),
            )
            .slice(0, CATEGORY_RAIL_LIMIT),
    [categories.picked, categories.titles, narrowed, ofService, stalker, locks, recentShown],
  );
  const chips = useMemo(() => (narrowed ? ofService : categories.picked)?.filter((c) => c.itemCount > 0 || stalker), [narrowed, ofService, categories.picked, stalker]);

  const card = useCallback<RowCardRender>(
    (item, i, rail, isWatched, quietLanguage) => (
      <RowCard
        item={item}
        index={i}
        tabIndex={rail.tabIndex}
        progress={resume.get(resumeKey(item.ref))}
        watched={isWatched}
        locked={locks.itemLocked(item)}
        sourceKind={sourceKind}
        quietLanguage={quietLanguage}
      />
    ),
    [resume, locks, sourceKind],
  );

  // The posters' menu (right click, the menu key, a long press), as in a category's grid.
  const posterMenu = usePosterMenu({ sourceKind, resume, openDetails: (ref) => void navigate(detailHref(ref) ?? '#') });
  const { open: openMenu } = posterMenu;
  const rowMenu = useCallback(
    (item: VodItem | SeriesItem, i: number, pos: { x: number; y: number }) =>
      openMenu({ ref: item.ref, name: item.titleBase || item.title, title: item.title, year: item.year, posterUrl: item.posterUrl, categoryId: item.categoryId }, i, pos),
    [openMenu],
  );
  const open = useOpenTitles<VodItem | SeriesItem>({ title: titleOf, sourceKind: () => sourceKind, menu: rowMenu });

  if (source.isError) {
    return (
      <>
        <h1 className="sr-only">{title}</h1>
        {isSourceMissing(source.error) ? <SourceMissing /> : <ErrorState error={source.error} onRetry={() => void source.refetch()} />}
      </>
    );
  }

  // Here when it is empty too: it hands on the focus its last card had.
  const half = <ContinueRow positions={continuing} locked={locks.itemLocked} sourceKind={sourceKind} />;
  const total = categories.shown?.length;
  return (
    <div ref={page} className="relative isolate flex min-w-0 flex-1 flex-col" data-testid={`vod-landing-${kind}`}>
      <h1 className="sr-only">{title}</h1>
      {heroOn &&
        (lead ? (
          <BrowseHero
            item={lead}
            sourceKind={sourceKind}
            service={leadService && SERVICE_NAMES[leadService]}
            onMenu={(pos) => rowMenu(lead, 0, pos)}
          />
        ) : (
          <BrowseHeroSkeleton />
        ))}
      {isEmptySource ? (
        <EmptyState
          icon={kind === 'movie' ? <Clapperboard size={32} /> : <Tv size={32} />}
          title={kind === 'movie' ? t('noMoviesTitle') : t('noSeriesTitle')}
          description={t('noVodDescription')}
          action={
            <Link to="/sources" className={buttonClass('secondary', 'md')}>
              {t('openSources')}
            </Link>
          }
        />
      ) : catalogDown ? (
        <Page width="full" className="flex flex-col gap-10">
          {half}
          <ErrorState
            error={categories.query.error}
            title={t('pageLoadFailed')}
            retrying={categories.query.isFetching || recent.isFetching}
            onRetry={() => {
              // The rows' own pages are asked again as they mount, since their queries failed.
              void categories.query.refetch();
              void recent.refetch();
            }}
          />
        </Page>
      ) : (
        <>
          <BrowseTools
            kind={kind}
            sourceId={sourceId}
            sourceKind={sourceKind}
            categories={categories}
            chips={chips}
            locks={locks}
            services={services}
            service={narrowed ? service : undefined}
            params={NO_PICKS}
            onParams={openAll}
            years={years}
            minRating={minRating}
            minRatingSetting={minRating}
            hideWatched={hideWatched}
            // Without the picture the page's head has the field.
            search={heroOn ? { label: placeholder, onOpen: openSearch } : undefined}
            listOpen={listOpen}
            onList={setListOpen}
          />
          <Page width="full" className="flex flex-col gap-10 pt-5 max-sm:gap-8 max-sm:pt-4">
            {narrowed && service ? (
              <SectionHeader
                title={SERVICE_NAMES[service]}
                count={ofService && fmt.format(ofService.reduce((n, c) => n + Math.max(0, c.itemCount), 0))}
                action={
                  <Button variant="ghost" size="sm" icon={<X aria-hidden size={16} />} onClick={() => void navigate(sectionHref)}>
                    {t('library:clearFilters')}
                  </Button>
                }
                className="-mb-6"
              />
            ) : (
              <>
                {half}
                <PosterRail<VodItem | SeriesItem>
                  title={t('recentlyAdded')}
                  seeAll={{ to: allHref }}
                  items={recent.data ?? []}
                  bleed
                  // Placeholders from the first frame: the row never pops in and pushes the others down.
                  loading={recent.isPending}
                  empty={recent.isError ? <ErrorState size="inline" error={recent.error} onRetry={() => void recent.refetch()} /> : undefined}
                  myList={myListTarget}
                  menu={rowMenu}
                  open={open}
                  render={(item, i, rail) => card(item, i, rail, watched.has(itemKey(item.ref)))}
                />
                {!stalker && (
                  <CategoryRow title={t('topRated')} seeAllTo={`${allHref}?sort=rating&dir=desc`} grid={grid} categoryId={ALL_CATEGORIES} sort="rating" rootRef={scroller} card={card} menu={rowMenu} />
                )}
              </>
            )}
            {railCategories.map((c) => (
              <CategoryRow
                key={c.id}
                title={sectionlessCategoryName(c.name, kind)}
                count={c.itemCount > 0 ? fmt.format(c.itemCount) : undefined}
                seeAllTo={hrefFor(c.id)}
                grid={grid}
                categoryId={c.id}
                categoryLanguage={itemLanguage('', c.name)?.code}
                sort="added"
                rootRef={scroller}
                card={card}
                menu={rowMenu}
              />
            ))}
            {categories.query.isError ? (
              <ErrorState size="inline" error={categories.query.error} onRetry={() => void categories.query.refetch()} />
            ) : total === undefined ? (
              <div role="status" aria-busy="true">
                <span className="sr-only">{t('loading')}</span>
                <Skeleton className="h-13 w-52 rounded-control" />
              </div>
            ) : (
              total > 0 && (
                <Button size="lg" onClick={() => setListOpen(true)} aria-haspopup="dialog" className="self-start" data-testid="vod-all-categories">
                  {t('allCategories')}
                  <span className="text-ui font-medium text-fg-muted tabular">{fmt.format(total)}</span>
                </Button>
              )
            )}
          </Page>
        </>
      )}
      {posterMenu.element}
    </div>
  );
}

const NO_TITLES: readonly (VodItem | SeriesItem)[] = [];

/** The grid arguments every row shares; each adds its category and order. */
type RailGrid = Omit<GridQueryInput, 'categoryId' | 'sort'>;

/** A poster for a row, told the language its category already names (`quietLanguage`). */
type RowCardRender = (item: VodItem | SeriesItem, index: number, rail: RailCardProps, watched: boolean, quietLanguage?: string) => ReactNode;

/**
 * Top rated, or a category's row. Memoized on plain props, and it builds its grid's arguments and See
 * all itself, so a page that renders again (another query's answer) leaves it and its cards alone.
 */
const CategoryRow = memo(function CategoryRow({
  title,
  count,
  seeAllTo,
  grid,
  categoryId,
  sort,
  rootRef,
  card,
  menu,
  categoryLanguage,
}: {
  title: string;
  count?: string | undefined;
  seeAllTo: string;
  grid: RailGrid | undefined;
  categoryId: string;
  sort: GridQueryInput['sort'];
  rootRef: RefObject<HTMLElement | null>;
  card: RowCardRender;
  menu: CatalogRailProps['menu'];
  /** The category's own language ("EN" for "EN | ACTION"): its posters' names leave it out. */
  categoryLanguage?: string | undefined;
}) {
  const input = useMemo(() => (grid ? { ...grid, categoryId, sort } : undefined), [grid, categoryId, sort]);
  const seeAll = useMemo(() => ({ to: seeAllTo }), [seeAllTo]);
  // A category's name as the chips draw it, its language's tag after it, quiet; "Top rated" as it is.
  const heading = useMemo(() => (categoryId === ALL_CATEGORIES ? title : <ChannelName name={title} className="block min-w-0 truncate" />), [categoryId, title]);
  const rowCard = useMemo<CatalogRailProps['card']>(
    () => (categoryLanguage ? (item, i, rail, watched) => card(item, i, rail, watched, categoryLanguage) : card),
    [card, categoryLanguage],
  );
  return <CatalogRail title={heading} count={count} seeAll={seeAll} input={input} rootRef={rootRef} card={rowCard} menu={menu} />;
});

/**
 * A poster of the rows. Memoized, and it builds the card's My List target, prefetch target and
 * language once per title, as the grids do, so a row that renders again draws only the cards whose
 * title, progress, watched mark or lock changed.
 */
const RowCard = memo(function RowCard({
  item,
  index,
  tabIndex,
  progress,
  watched,
  locked,
  sourceKind,
  quietLanguage,
}: {
  item: VodItem | SeriesItem;
  index: number;
  tabIndex: number;
  progress: number | undefined;
  watched: boolean;
  locked: boolean;
  sourceKind: SourceKind | undefined;
  quietLanguage: string | undefined;
}) {
  const myList = useMemo(() => myListTarget(item), [item]);
  // In "EN | ACTION" every poster would say English; one in another language than its category still says so.
  const language = useMemo(() => {
    const lang = itemLanguage(item.title, item.categoryName);
    return lang?.code === quietLanguage ? undefined : lang;
  }, [item, quietLanguage]);
  const prefetch = useMemo<PrefetchTarget | undefined>(
    () => (sourceKind ? { ref: item.ref, sourceKind, posterUrl: item.posterUrl, backdropUrl: item.backdropUrl } : undefined),
    [item, sourceKind],
  );
  return (
    <PosterCard
      index={index}
      tabIndex={tabIndex}
      title={item.titleBase || item.title}
      fullTitle={item.title}
      href={detailHref(item.ref) ?? '#'}
      posterUrl={item.posterUrl}
      year={item.year}
      rating={item.rating}
      progress={progress}
      watched={watched}
      language={language}
      myList={myList}
      locked={locked}
      prefetch={prefetch}
    />
  );
});
