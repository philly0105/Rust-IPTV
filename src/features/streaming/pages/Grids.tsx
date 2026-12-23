/**
 * The grid pages of a tab: See all for a row (sort kept in the URL, sparse paging so a 20,000-title
 * row scrolls without loading it all), Search inside the service (results for `?q=`, the field
 * being the top bar's), and My List on this service.
 *
 * Each owns its scroller (the grid), comes back to the same scroll position and cursor on Back,
 * and has its states: loading in the grid's shape, nothing in this language, no result, failure.
 */

import { Bookmark, Languages, Search, SearchX, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type Ref, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useNavigationType, useParams, useSearchParams } from 'react-router';

import type { ServiceId, ServiceKind, ServiceSort, ServiceTitlesArgs } from '@/api/types';
import { SERVICE_NAMES } from '@/api/types';
import { recallSpot, rememberSpot, useScrollMemory } from '@/features/vod/hooks/useScrollMemory';
import { useGoBack } from '@/features/vod/hooks/useBackKey';
import { SEARCH_FIELD, focusSearchWhenReady } from '@/shell/focusSearch';
import { PHONE_QUERY } from '@/shell/navigation';
import { useMediaQuery } from '@/shell/useMediaQuery';
import { Select } from '@/ui';

import { rowFromId, rowTitlesArgs, useServiceMyList, useServiceTitles, useServiceTitlesPage } from '../hooks/queries';
import { EmptyPanel, ErrorPanel } from '../kit';
import { TitleGrid, TitleGridSkeleton, type TitleGridPage, type TitleView } from '../kit/content';
import { servicePath } from '../nav';
import { PreviewActions } from './PreviewActions';
import { entryView } from './rows';
import { langToRemember, setServiceLang, TabMarksProvider, useCardCallbacks, useLanguageNamer, useRowLabels, useRowTitle, useServiceId, useTabHeader, useTabLanguage, useTabMarks, useTitleViews } from './shared';

/** Titles per grid page (one `services.titles` call each). */
export const GRID_PAGE_SIZE = 60;
/** How long typing rests before Search asks. */
export const SEARCH_DEBOUNCE_MS = 250;
/** Fewer characters than this are not searched (the core ignores them too). */
export const SEARCH_MIN_CHARS = 2;

const SORTS: readonly ServiceSort[] = ['added', 'rating', 'year', 'name'];

function isSort(value: string | null): value is ServiceSort {
  return value !== null && (SORTS as readonly string[]).includes(value);
}

function isKind(value: string | null): value is ServiceKind {
  return value === 'movie' || value === 'series';
}

const previewActions = (view: TitleView) => <PreviewActions view={view} />;

/**
 * The frame of a grid page: its own scroller holder, the heading block and the grid below.
 *
 * One gutter, the look's, as on Home: the heading starts on the wordmark's line and the grid's
 * first column under the heading's first letter (the grid adds no padding of its own). The grid's
 * scroller keeps its scrollbar's room inside that gutter, so the heading's end (the sort control)
 * pads by the gutter plus that room and ends on the line of the last column and of the bar's Exit.
 */
function GridFrame({ testId, head, children, rootRef }: { testId: string; head: ReactNode; children: ReactNode; rootRef?: Ref<HTMLDivElement> }) {
  return (
    <div ref={rootRef} data-own-scroll-memory="" data-svc-page={testId} data-testid={testId} className="absolute inset-0 flex flex-col overflow-hidden" style={{ paddingTop: 'var(--svc-top-bar-offset)' }}>
      <div data-svc-page="grid-head" className="flex shrink-0 flex-wrap items-end gap-x-6 gap-y-3 ps-(--svc-gutter) pe-(--svc-gutter-end) pt-6 pb-2">
        {head}
      </div>
      <div data-svc-page="grid-body" className="flex min-h-0 flex-1 flex-col px-(--svc-gutter)">
        {children}
      </div>
    </div>
  );
}

/**
 * The heading block keeps room for a readable name (16rem) before it shares the line with the
 * tools: on a phone the Sort by control wraps under it instead of squeezing the page's name to
 * "New on Disne...". A name longer than the line wraps rather than being cut.
 */
const HEADING_BLOCK = 'flex min-w-0 flex-1 basis-64 flex-col gap-1';
const HEADING = 'text-2xl font-semibold text-balance break-words text-fg';

/**
 * Scroll and cursor memory of a grid, keyed by path and query. `frame` must be on an element the
 * calling component renders itself (its GridFrame): React attaches a parent's ref only after the
 * child's layout effects, so on a Back with the titles cached a parent's ref was still empty when
 * the memory looked for the grid, and nothing was restored.
 */
function useGridMemory(ready: boolean, frame: RefObject<HTMLDivElement | null>) {
  const { pathname, search } = useLocation();
  const key = pathname + search;
  const navType = useNavigationType();
  const initialIndex = useMemo(() => (navType === 'POP' ? recallSpot(key)?.index : undefined), [key, navType]);
  useScrollMemory({
    key,
    getScroller: () => frame.current?.querySelector<HTMLElement>('[role="listbox"]') ?? null,
    ready,
    restore: navType === 'POP',
    // Back to the grid: the cursor is already on the title opened (initialIndex), and the grid takes
    // the focus again so the arrows carry on from there, as Home hands focus back to its card.
    onRestored: (spot, scroller) => {
      if (spot.index !== undefined && !scroller.contains(document.activeElement)) scroller.focus({ preventScroll: true });
    },
  });
  const onOpen = useCallback((_: TitleView, index: number) => rememberSpot(key, { index }), [key]);
  return { initialIndex, onOpen };
}

/** A grid page hook over `services.titles`, stable for one set of arguments. */
function usePageHook(args: ServiceTitlesArgs): (pageIndex: number, fetchNow: boolean) => TitleGridPage {
  return useMemo(
    () =>
      function useGridPage(pageIndex: number, fetchNow: boolean): TitleGridPage {
        const q = useServiceTitlesPage(args, pageIndex, GRID_PAGE_SIZE, fetchNow);
        const titles = useTitleViews(q.data?.items);
        const error = q.isError && !q.isFetching;
        return useMemo(() => ({ titles, error }), [titles, error]);
      },
    [args],
  );
}

function useGridLabels(title: string, count: number) {
  const { t } = useTranslation('streaming');
  const row = useRowLabels();
  return useMemo(
    () => ({ ...row, grid: t('gridLabel', { title, countLabel: t('titleCount', { count }) }), pageError: t('gridPageError'), myListShortcut: t('myListShortcut') }),
    [row, t, title, count],
  );
}

// ---------------------------------------------------------------------------
// See all
// ---------------------------------------------------------------------------

export function ServiceGridPage() {
  const service = useServiceId();
  return (
    <TabMarksProvider>
      <SeeAll service={service} />
    </TabMarksProvider>
  );
}

function SeeAll({ service }: { service: ServiceId }) {
  const { t } = useTranslation('streaming');
  const { rowId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const name = SERVICE_NAMES[service];
  const row = rowFromId(rowId);
  const kindParam = params.get('kind');
  const kind = isKind(kindParam) ? kindParam : undefined;
  const sortParam = params.get('sort');
  const sort: ServiceSort = isSort(sortParam) ? sortParam : (row?.sort ?? 'added');
  const tab = useTabLanguage(service);
  const rowTitle = useRowTitle(service);
  const title = row ? rowTitle(row) : t('rowUnknownTitle');
  const goBack = useGoBack(servicePath(service));
  const back = useMemo(() => ({ onClick: goBack }), [goBack]);
  useTabHeader(service, title, back);

  const args = useMemo(
    () => (row ? rowTitlesArgs({ ...row, sort }, { service, kind, lang: tab.lang }) : null),
    // The row is parsed from the id each render; its id stands for its shape.
    [row?.id, sort, service, kind, tab.lang],
  );
  if (!row || !args) {
    return (
      <GridFrame testId="streaming-see-all" head={<h1 className="text-2xl font-semibold text-fg">{title}</h1>}>
        <EmptyPanel icon={<SearchX aria-hidden size={28} />} title={t('rowUnknownTitle')} description={t('rowUnknownText', { service: name })} action={{ label: t('emptyKindAction', { service: name }), onClick: back.onClick }} />
      </GridFrame>
    );
  }

  const setSort = (next: string) => {
    if (!isSort(next)) return;
    const p = new URLSearchParams(params);
    if (next === row.sort) p.delete('sort');
    else p.set('sort', next);
    setParams(p, { replace: true });
  };

  return (
    <TitlesGrid
      service={service}
      args={args}
      title={title}
      testId="streaming-see-all"
      resetKey={sort}
      tools={
        <Select
          label={t('sortLabel')}
          value={sort}
          onValueChange={setSort}
          options={SORTS.map((s) => ({ value: s, label: t(s === 'added' ? 'sortAdded' : s === 'rating' ? 'sortRating' : s === 'year' ? 'sortYear' : 'sortName') }))}
          wrapperClassName="w-44"
          data-testid="streaming-sort"
        />
      }
    />
  );
}

/**
 * The shared grid body of See all and Search: the count in the heading is the grid's total, the
 * first page decides the states, and later pages arrive as the grid rests on them.
 */
function TitlesGrid({
  service,
  args,
  title,
  heading,
  testId,
  resetKey,
  tools,
  empty,
  failedTitle,
}: {
  service: ServiceId;
  args: ServiceTitlesArgs;
  title: string;
  heading?: string;
  testId: string;
  resetKey?: string;
  tools?: ReactNode;
  empty?: ReactNode;
  failedTitle?: string;
}) {
  const { t } = useTranslation('streaming');
  const name = SERVICE_NAMES[service];
  const tab = useTabLanguage(service);
  const langName = useLanguageNamer();
  const first = useServiceTitlesPage(args, 0, GRID_PAGE_SIZE);
  const total = first.data?.total ?? 0;
  const usePage = usePageHook(args);
  const labels = useGridLabels(title, total);
  const cards = useCardCallbacks(service);
  const frame = useRef<HTMLDivElement>(null);
  const { initialIndex, onOpen } = useGridMemory(first.data !== undefined, frame);
  // Empty in the tab's language: one title asked for under every language tells "nothing in
  // French" (offer all languages) from a row whose groups are gone, as the landing does.
  const narrowed = tab.effective !== 'all';
  const everyLangArgs = useMemo<ServiceTitlesArgs>(() => ({ ...args, lang: 'all', offset: 0, limit: 1 }), [args]);
  const everyLang = useServiceTitles(everyLangArgs, { enabled: !empty && narrowed && first.data?.total === 0 });
  const emptyInLang = narrowed && (everyLang.isError || (everyLang.data?.total ?? 0) > 0);

  let body: ReactNode;
  if (first.isError && !first.data) {
    body = (
      <ErrorPanel
        icon={<TriangleAlert aria-hidden size={28} />}
        title={failedTitle ?? t('gridFailedTitle')}
        description={t('rowsFailedText')}
        retry={{ label: t('retry'), onClick: () => void first.refetch(), busy: first.isFetching }}
      />
    );
  } else if (!first.data || (total === 0 && !empty && narrowed && everyLang.isPending)) {
    body = <TitleGridSkeleton />;
  } else if (total === 0) {
    body =
      empty ??
      (emptyInLang ? (
        <EmptyPanel
          icon={<Languages aria-hidden size={28} />}
          title={t('emptyLangTitle', { language: langName(tab.effective), service: name })}
          description={t('emptyLangText', { language: langName(tab.effective), service: name })}
          action={{ label: t('emptyLangAction'), onClick: () => setServiceLang(service, langToRemember('all', tab.englishOnly)) }}
        />
      ) : (
        <EmptyPanel icon={<SearchX aria-hidden size={28} />} title={t('goneTitle', { service: name })} description={t('goneText')} />
      ));
  } else {
    body = (
      <TitleGrid
        total={total}
        pageSize={GRID_PAGE_SIZE}
        usePage={usePage}
        labels={labels}
        hrefFor={cards.hrefFor}
        prefetch={cards.prefetch}
        myList={cards.myList}
        previewActions={previewActions}
        onOpen={onOpen}
        initialIndex={initialIndex}
        resetKey={resetKey}
        queryKey={JSON.stringify(args)}
        className="min-h-0 flex-1"
        testId={`${testId}-grid`}
      />
    );
  }

  return (
    <GridFrame
      testId={testId}
      rootRef={frame}
      head={
        <>
          <div className={HEADING_BLOCK}>
            <h1 className={HEADING} dir="auto">
              {heading ?? title}
            </h1>
            {first.data && total > 0 && (
              <p className="tabular text-sm text-fg-muted" data-testid="streaming-grid-count">
                {t('titleCount', { count: total })}
              </p>
            )}
          </div>
          {tools}
        </>
      }
    >
      {body}
    </GridFrame>
  );
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

/** `value`, once it has rested for `ms`. */
export function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (Object.is(settled, value)) return;
    const id = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(id);
  }, [value, ms, settled]);
  return settled;
}

/**
 * Arriving on Search (the phone's bottom bar, a link, the palette) puts the cursor in the field, so
 * the keyboard opens and the prompt's "type in the field above" is already true. Typing from another
 * page arrives with the field focused and is left alone; Back keeps the focus the grid gives back.
 */
function useFocusFieldOnArrival(): void {
  const navType = useNavigationType();
  const arrivedBy = useRef(navType);
  useEffect(() => {
    if (arrivedBy.current === 'POP') return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.matches(SEARCH_FIELD)) return;
    focusSearchWhenReady();
  }, []);
}

export function ServiceSearchPage() {
  const service = useServiceId();
  return (
    <TabMarksProvider>
      <SearchResults service={service} />
    </TabMarksProvider>
  );
}

function SearchResults({ service }: { service: ServiceId }) {
  const { t } = useTranslation('streaming');
  const [params] = useSearchParams();
  const name = SERVICE_NAMES[service];
  const raw = (params.get('q') ?? '').trim();
  const query = useDebounced(raw, SEARCH_DEBOUNCE_MS);
  const tab = useTabLanguage(service);
  const langName = useLanguageNamer();
  const goBack = useGoBack(servicePath(service));
  const back = useMemo(() => ({ onClick: goBack }), [goBack]);
  // A phone's bar holds Back, the field and Exit here: the language and groups buttons would leave
  // the field too narrow for its placeholder. Both stay on the tab's other pages, and a search with
  // no result in the tab's language offers all languages itself.
  const phone = useMediaQuery(PHONE_QUERY);
  useTabHeader(service, t('searchTitle'), back, !phone);
  useFocusFieldOnArrival();
  const args = useMemo<ServiceTitlesArgs>(() => (tab.lang ? { service, search: query, lang: tab.lang } : { service, search: query }), [service, query, tab.lang]);

  if (query.length < SEARCH_MIN_CHARS) {
    return (
      <GridFrame testId="streaming-search" head={<h1 className="text-2xl font-semibold text-fg">{t('searchHeading', { service: name })}</h1>}>
        <EmptyPanel icon={<Search aria-hidden size={28} />} title={t('searchPromptTitle', { service: name })} description={t('searchPromptText')} />
      </GridFrame>
    );
  }

  const narrowed = tab.effective !== 'all';
  const none = (
    <EmptyPanel
      icon={<SearchX aria-hidden size={28} />}
      title={t('searchNoneTitle', { query })}
      description={narrowed ? t('searchNoneLangText', { language: langName(tab.effective) }) : t('searchNoneText')}
      {...(narrowed ? { action: { label: t('searchAllLanguages'), onClick: () => setServiceLang(service, langToRemember('all', tab.englishOnly)) } } : {})}
    />
  );
  return (
    <TitlesGrid service={service} args={args} title={t('searchHeading', { service: name })} heading={t('searchResultsHeading', { query })} testId="streaming-search" empty={none} failedTitle={t('searchFailedTitle')} />
  );
}

// ---------------------------------------------------------------------------
// My List
// ---------------------------------------------------------------------------

export function ServiceMyListPage() {
  const service = useServiceId();
  return (
    <TabMarksProvider>
      <MyListGrid service={service} />
    </TabMarksProvider>
  );
}

function MyListGrid({ service }: { service: ServiceId }) {
  const { t } = useTranslation('streaming');
  const navigate = useNavigate();
  const name = SERVICE_NAMES[service];
  useTabHeader(service, t('sectionMyList'));
  const q = useServiceMyList(service);
  const marks = useTabMarks();
  const views = useMemo(
    () => q.data?.map((e) => entryView(e.ref, e.snapshot.title, e.snapshot.posterUrl, { onMyList: true, watched: e.watched, locked: marks.locked({ ref: e.ref }) })),
    [q.data, marks],
  );
  const usePage = useMemo(
    () =>
      function useListPage(pageIndex: number): TitleGridPage {
        return { titles: views?.slice(pageIndex * GRID_PAGE_SIZE, (pageIndex + 1) * GRID_PAGE_SIZE) };
      },
    [views],
  );
  const total = views?.length ?? 0;
  const heading = t('myListHeading', { service: name });
  const labels = useGridLabels(heading, total);
  const cards = useCardCallbacks(service);
  const frame = useRef<HTMLDivElement>(null);
  const { initialIndex, onOpen } = useGridMemory(views !== undefined, frame);

  let body: ReactNode;
  if (q.isError && !q.data) {
    body = (
      <ErrorPanel
        icon={<TriangleAlert aria-hidden size={28} />}
        title={t('myListFailedTitle')}
        description={t('rowsFailedText')}
        retry={{ label: t('retry'), onClick: () => void q.refetch(), busy: q.isFetching }}
      />
    );
  } else if (!views) {
    body = <TitleGridSkeleton />;
  } else if (total === 0) {
    body = (
      <EmptyPanel
        icon={<Bookmark aria-hidden size={28} />}
        title={t('myListEmptyTitle', { service: name })}
        description={t('myListEmptyText')}
        action={{ label: t('myListEmptyAction', { service: name }), onClick: () => navigate(servicePath(service)) }}
      />
    );
  } else {
    body = (
      <TitleGrid
        total={total}
        pageSize={GRID_PAGE_SIZE}
        usePage={usePage}
        labels={labels}
        hrefFor={cards.hrefFor}
        prefetch={cards.prefetch}
        myList={cards.myList}
        previewActions={previewActions}
        onOpen={onOpen}
        initialIndex={initialIndex}
        className="min-h-0 flex-1"
        testId="streaming-my-list-grid"
      />
    );
  }

  return (
    <GridFrame
      testId="streaming-my-list"
      rootRef={frame}
      head={
        <div className={HEADING_BLOCK}>
          <h1 className={HEADING}>{heading}</h1>
          {total > 0 && <p className="tabular text-sm text-fg-muted">{t('titleCount', { count: total })}</p>}
        </div>
      }
    >
      {body}
    </GridFrame>
  );
}
