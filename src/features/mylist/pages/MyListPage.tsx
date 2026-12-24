/**
 * /my-list: what to go on with, then every saved movie and series in the user's order.
 *
 * Two views, remembered in localStorage: posters that open in place, the default, and one line each
 * with its place, how far it was watched, Play and a drag handle. Filter by type, hide what was
 * watched, sort and search are in the page's row of tools and in the URL.
 *
 * The keys are the same in both views, on the title under the cursor: Enter opens it, Delete removes
 * it (with Undo), W marks a movie watched or unwatched, Shift+F10 opens its menu and, in the user's own
 * order, Alt with Up or Down moves it. A move in a filtered list shuffles only the titles on screen.
 */

import { ArrowDown, ArrowUp, ArrowUpDown, CircleCheck, Info, Play, SearchX, SquareCheckBig, Trash2, Tv } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { useRpcQuery } from '@/api/query';
import { itemKey, sameRef, type ItemKey, type PlaybackPosition, type Settings, type WatchlistEntry } from '@/api/types';
import { ContextMenu, type MenuEntry } from '@/features/live/components/ContextMenu';
import { intlLocale, numberFormat } from '@/lib/intl';
import { timeLeftText } from '@/lib/timeLeft';
import { titleOfEntry } from '@/lib/title';
import { itemPath } from '@/shell/dashboard/cards';
import { minutesLeft, watchedFraction } from '@/shell/dashboard/progress';

import { MyListEmpty } from '../components/MyListEmpty';
import { MyListRow } from '../components/MyListRow';
import {
  Button,
  ContinueRow,
  EmptyState,
  ErrorState,
  FilterChip,
  LINE_HEIGHT,
  LINE_SPACING,
  LibraryPage,
  LinesSkeleton,
  LocksContext,
  SectionHeader,
  Select,
  SkeletonGrid,
  Tabs,
  TitleGrid,
  ViewSwitch,
  VirtualRows,
  entryAtFocus,
  errorDescription,
  landingIndex,
  menuAtFocus,
  useCoverWidth,
  useFocusWhenEmptied,
  useLocked,
  usePendingRemovals,
  useRowDrag,
  useRowHeight,
  useSavedView,
  useSettingsValue,
  useShortcut,
  useToast,
  useVisibleSources,
  type TitleLook,
} from '../deps';
import { useListParams } from '../hooks/useListParams';
import { useMyList } from '../hooks/useMyList';
import { useMyListActions } from '../hooks/useMyListActions';
import { readList } from '../lib/cache';
import { buildView, FILTERS, moveInSubset, relativeTime, SORTS, type MyListFilter, type MyListSort } from '../lib/list';

/** The continue-watching answer the VOD grids read too (the same arguments, so one request serves both). */
const RESUME_LOOKUP = { limit: 500 } as const;

/**
 * Watched ticks and order change only through writes that invalidate the list
 * (this page's actions, the toggles, `watchlist.changed`, a finishing save and
 * mark-watched through invalidateWatched) and playback rows (linked in
 * lib/cache.ts). A visit within this time shows the cached list as it is
 * instead of reading it again.
 */
const MY_LIST_STALE_MS = 5 * 60_000;

const FILTER_KEY: Record<MyListFilter, string> = { all: 'filterAll', movie: 'filterMovies', series: 'filterSeries' };
const SORT_KEY: Record<MyListSort, string> = { order: 'sortOrder', added: 'sortAdded', title: 'sortTitle' };

const keyOf = (e: WatchlistEntry) => itemKey(e.ref);
const coverSizeOf = (settings: Settings) => settings.coverSize;

interface Row {
  key: ItemKey;
  kind: 'entry';
  entry: WatchlistEntry;
}

export function MyListPage() {
  const { t, i18n } = useTranslation('mylist');
  const { language } = i18n;
  const navigate = useNavigate();
  const { toast } = useToast();
  const query = useMyList({ staleTime: MY_LIST_STALE_MS });
  const sources = useVisibleSources();
  const hiddenSources = usePendingRemovals((s) => s.ids);
  const [params, setParams] = useListParams();
  const { pending, remove, toggleWatched, reorder } = useMyListActions();
  const [layout, setLayout] = useSavedView('mylist.view');
  const coverWidth = useCoverWidth(useSettingsValue(coverSizeOf).data);
  const rowHeight = useRowHeight(LINE_HEIGHT, LINE_SPACING);

  const all = query.data;
  const view = useMemo(
    () =>
      buildView(all ?? [], {
        filter: params.filter,
        sort: params.sort,
        hideWatched: params.hideWatched,
        query: params.query,
        language,
        hiddenSources,
      }),
    [all, params, language, hiddenSources],
  );
  const shown = view.rows;
  const rows = useMemo<Row[]>(() => shown.map((entry) => ({ key: keyOf(entry), kind: 'entry', entry })), [shown]);
  const canReorder = params.sort === 'order';

  // Its place in the whole (visible) list, so a filtered view still says "7th in your list".
  const ranks = useMemo(() => {
    const nf = numberFormat(intlLocale(language));
    return new Map(view.base.map((e, i) => [keyOf(e), nf.format(i + 1)]));
  }, [view.base, language]);

  const sourcesById = useMemo(() => new Map((sources.data ?? []).map((s) => [s.id, s])), [sources.data]);
  const manySources = useMemo(() => new Set(view.base.map((e) => e.ref.sourceId)).size > 1, [view.base]);
  /** Titles that are in the list more than once: only these say which source they are from. */
  const twins = useMemo(() => {
    const seen = new Map<string, number>();
    const name = (e: WatchlistEntry) => `${e.ref.contentType}|${titleOfEntry(e).title.toLocaleLowerCase()}`;
    if (manySources) for (const e of view.base) seen.set(name(e), (seen.get(name(e)) ?? 0) + 1);
    return new Set(view.base.filter((e) => (seen.get(name(e)) ?? 0) > 1).map(keyOf));
  }, [view.base, manySources]);

  // What was started and not finished, newest first: the shelf at the top, and how far a saved title got.
  const continueQ = useRpcQuery('positions.continueWatching', RESUME_LOOKUP, { staleTime: 30_000 });
  const started = useMemo(() => (continueQ.data ?? []).filter((p) => !hiddenSources.has(p.ref.sourceId)), [continueQ.data, hiddenSources]);
  const locked = useLocked(useMemo(() => [...view.base, ...started].map((e) => e.ref), [view.base, started]));
  const startedByKey = useMemo(() => {
    const out = new Map<string, PlaybackPosition>();
    for (const p of started) {
      if (p.watched || !p.durationSeconds || !(p.positionSeconds > 0)) continue;
      const key = itemKey(p.ref);
      if (!out.has(key)) out.set(key, p);
    }
    return out;
  }, [started]);
  /** How far a title got: 0..1, and "17m left" or the episode a show goes on with. */
  const progressOf = (key: ItemKey) => {
    const p = startedByKey.get(key);
    if (!p) return undefined;
    const left = minutesLeft(p);
    return { progress: watchedFraction(p), left: (p.episodeId && p.snapshot?.subtitle) || (left === undefined ? undefined : timeLeftText(left, t, language)) };
  };

  const title = t('title');
  const { query: search } = params;
  const onSearch = useCallback((value: string) => setParams({ query: value }), [setParams]);
  // Searched, filtered and sorted once there is something to: an empty list has no tools.
  const searchable = !all || view.base.length > 0 || search !== '';

  const open = useCallback((e: WatchlistEntry) => void navigate(itemPath(e.ref)), [navigate]);
  /**
   * Plays a title: from its saved position (a series with the rest of the season queued, as from its
   * page), or a movie from the start. Loaded on use, so the page does not carry the player.
   */
  const play = useCallback(
    (e: WatchlistEntry) => {
      const saved = startedByKey.get(keyOf(e));
      const position: PlaybackPosition = saved
        ? { ...saved, snapshot: saved.snapshot ?? e.snapshot }
        : { ref: e.ref, positionSeconds: 0, updatedAt: e.addedAt, watched: e.watched, snapshot: e.snapshot };
      void import('@/features/library/lib/open')
        .then(({ resumePosition }) => resumePosition(position, sourcesById.get(e.ref.sourceId)))
        .catch((err: unknown) => {
          const gone = err instanceof Error && err.name === 'SourceGoneError';
          toast({ title: gone ? t('errorSourceGone') : t('playFailed'), ...(gone ? {} : { description: errorDescription(err) }), variant: 'error' });
        });
    },
    [startedByKey, sourcesById, toast, t],
  );

  /**
   * Moves `entry` to the place `place` picks among the titles on screen, given its place there. It
   * reads the cache rather than this render's list: every move patches the cache at once, so key
   * repeats that land before the next render still stack instead of repeating the first move.
   */
  const move = useCallback(
    (entry: WatchlistEntry, place: (from: number, subset: readonly WatchlistEntry[]) => number) => {
      const current = readList() ?? all;
      if (!current || !canReorder) return;
      const visible = new Set(shown.map(keyOf));
      const subset = current.filter((e) => visible.has(keyOf(e)));
      const from = subset.findIndex((e) => sameRef(e.ref, entry.ref));
      if (from < 0) return;
      const next = moveInSubset(current, subset, entry.ref, place(from, subset));
      if (next !== current) reorder(next);
    },
    [all, canReorder, shown, reorder],
  );
  const step = (entry: WatchlistEntry, by: -1 | 1) => move(entry, (from) => from + by);
  const drag = useRowDrag({
    land: (held, target, side) => {
      const entry = shown.find((e) => keyOf(e) === held);
      if (!entry) return;
      move(entry, (from, subset) => {
        const at = subset.findIndex((e) => keyOf(e) === target);
        return at < 0 ? from : landingIndex(from, at, side);
      });
    },
  });

  // A title's menu, the same from a poster and a line: a right click, a long press, the line's button,
  // Shift+F10 and the context-menu key.
  const [menu, setMenu] = useState<{ entry: WatchlistEntry; pos: { x: number; y: number } } | null>(null);
  const openMenu = useCallback((entry: WatchlistEntry, pos: { x: number; y: number }) => setMenu({ entry, pos }), []);
  const closeMenu = useCallback(() => setMenu(null), []);

  /** Runs `fn` on the title the keyboard is on; keys pressed elsewhere on the page do nothing. */
  const onFocused = (fn: (entry: WatchlistEntry) => void) => {
    const key = entryAtFocus();
    const entry = key === undefined ? undefined : shown.find((e) => keyOf(e) === key);
    if (entry) fn(entry);
  };
  const openFocusedMenu = () =>
    onFocused((e) => {
      const pos = menuAtFocus();
      if (pos) openMenu(e, pos);
    });
  const some = shown.length > 0;
  useFocusWhenEmptied(all && shown.length);
  useShortcut('alt+arrowup', () => onFocused((e) => step(e, -1)), { description: t('shortcutMoveUp'), area: title, enabled: canReorder });
  useShortcut('alt+arrowdown', () => onFocused((e) => step(e, 1)), { description: t('shortcutMoveDown'), area: title, enabled: canReorder });
  useShortcut('delete', () => onFocused(remove), { description: t('shortcutRemove'), area: title, enabled: some });
  useShortcut(
    'w',
    () =>
      onFocused((e) => {
        if (e.ref.contentType === 'movie') toggleWatched(e);
      }),
    { description: t('shortcutWatched'), area: title, enabled: some },
  );
  useShortcut('shift+f10', openFocusedMenu, { description: t('vod:shortcutPosterMenu'), area: title, enabled: some });
  useShortcut('contextmenu', openFocusedMenu, { description: t('vod:shortcutPosterMenu'), area: title, enabled: some });

  const menuItems = (e: WatchlistEntry): MenuEntry[] => {
    const saved = startedByKey.has(keyOf(e));
    const at = shown.findIndex((x) => sameRef(x.ref, e.ref));
    const movie = e.ref.contentType === 'movie';
    return [
      // A series with nothing started has no one episode to play: its page picks one.
      ...(movie || saved ? [{ id: 'play', label: saved ? t('library:rowResume') : t('vod:play'), icon: <Play className="size-4" />, onSelect: () => play(e) }] : []),
      { id: 'open', label: t('vod:openDetails'), icon: <Info className="size-4" />, onSelect: () => open(e) },
      ...(movie
        ? [{ id: 'watched', label: e.watched ? t('vod:markUnwatched') : t('vod:markWatched'), icon: <CircleCheck className="size-4" />, onSelect: () => toggleWatched(e) }]
        : []),
      ...(canReorder && at >= 0
        ? [
            { id: 'sep-move', type: 'separator' as const },
            { id: 'up', label: t('library:rowMoveUp'), icon: <ArrowUp className="size-4" />, disabled: at === 0, onSelect: () => step(e, -1) },
            { id: 'down', label: t('library:rowMoveDown'), icon: <ArrowDown className="size-4" />, disabled: at === shown.length - 1, onSelect: () => step(e, 1) },
          ]
        : []),
      { id: 'sep-remove', type: 'separator' as const },
      { id: 'remove', label: t('menuRemove'), icon: <Trash2 className="size-4" />, danger: true, onSelect: () => remove(e) },
    ];
  };
  const menuTitle = menu ? titleOfEntry(menu.entry).title : '';

  const dateFormat = useMemo(() => new Intl.DateTimeFormat(intlLocale(language), { dateStyle: 'medium', timeStyle: 'short' }), [language]);

  const renderRow = ({ key, entry: e }: Row) => {
    const at = Date.parse(e.addedAt);
    const ago = relativeTime(e.addedAt, language);
    return (
      <MyListRow
        entry={e}
        rank={canReorder ? ranks.get(key) : undefined}
        source={manySources ? sourcesById.get(e.ref.sourceId) : undefined}
        added={ago ? t('addedAgo', { time: ago }) : ''}
        addedTitle={Number.isFinite(at) ? dateFormat.format(at) : ''}
        busy={pending.has(key)}
        locked={locked(key) === true}
        {...(canReorder ? { drag: drag.handlers, held: drag.held === key, drop: drag.over?.key === key && drag.held !== key ? drag.over.side : null } : {})}
        {...progressOf(key)}
        onOpen={open}
        onMenu={openMenu}
        onPlay={e.ref.contentType === 'movie' || startedByKey.has(key) ? play : undefined}
      />
    );
  };

  const lookOf = (e: WatchlistEntry): TitleLook => {
    const key = keyOf(e);
    return {
      watched: e.watched,
      progress: progressOf(key)?.progress,
      tag: twins.has(key) ? sourcesById.get(e.ref.sourceId)?.name : undefined,
      meta: e.ref.contentType === 'movie' ? t('typeMovie') : t('typeSeries'),
      busy: pending.has(key),
    };
  };

  // The shelf comes with the list, so nothing moves down when it is known a moment later.
  const loading = query.isPending || (continueQ.isPending && !query.isError);
  const shelf = !loading && params.filter === 'all' && !params.hideWatched && search.trim() === '' && started.length > 0;
  const tools = !all || view.base.length > 0;
  const nf = numberFormat(intlLocale(language));

  let body;
  if (loading) {
    body = layout === 'grid' ? <SkeletonGrid count={14} aspect={2 / 3} minColumnWidth={coverWidth} captionHeight={0} /> : <LinesSkeleton placed label={t('loading')} className="-mx-2 max-w-5xl" testId="mylist-loading" />;
  } else if (query.isError && !all) {
    body = <ErrorState error={query.error} hint={t('errorHint')} onRetry={() => void query.refetch()} retrying={query.isFetching} />;
  } else if (view.base.length === 0) {
    body = <MyListEmpty sources={sources.data} {...(params.filter !== 'all' ? { kind: params.filter } : {})} />;
  } else if (view.typed.length === 0) {
    body = (
      <EmptyState
        icon={<Tv size={28} aria-hidden />}
        title={params.filter === 'movie' ? t('emptyMoviesTitle') : t('emptySeriesTitle')}
        description={params.filter === 'movie' ? t('emptyMoviesBody') : t('emptySeriesBody')}
        action={
          <Button onClick={() => setParams({ filter: 'all' })} data-testid="mylist-show-all">
            {t('showAll')}
          </Button>
        }
      />
    );
  } else if (view.unwatched.length === 0) {
    body = (
      <EmptyState
        icon={<SquareCheckBig size={28} aria-hidden />}
        title={t('allWatchedTitle')}
        description={t('allWatchedBody', { count: view.typed.length })}
        action={
          <Button onClick={() => setParams({ hideWatched: false })} data-testid="mylist-show-watched">
            {t('showWatched')}
          </Button>
        }
      />
    );
  } else if (!some) {
    body = (
      <EmptyState
        icon={<SearchX size={28} aria-hidden />}
        title={t('noMatchTitle')}
        description={t('noMatchBody', { query: search })}
        action={
          <Button onClick={() => setParams({ query: '' })} data-testid="mylist-clear-search">
            {t('clearSearch')}
          </Button>
        }
      />
    );
  } else if (layout === 'grid') {
    body = (
      <TitleGrid
        items={shown}
        keyOf={keyOf}
        titleOf={titleOfEntry}
        kindOf={(e) => sourcesById.get(e.ref.sourceId)?.kind}
        lookOf={lookOf}
        locked={locked}
        label={title}
        testId="mylist-list"
        onOpen={open}
        onMenu={openMenu}
      />
    );
  } else {
    body = (
      <VirtualRows
        rows={rows}
        label={title}
        rowHeight={() => rowHeight}
        isFocusable={() => true}
        renderRow={renderRow}
        testId="mylist-list"
        // The rows' padding hangs over the page's edge, so the words line up with it; a reading width
        // keeps the buttons near the title on a wide window.
        className="-mx-2 max-w-5xl"
        onRowKeyDown={(row, e) => {
          if (e.key !== 'Enter' || e.altKey || e.ctrlKey || e.metaKey) return;
          e.preventDefault();
          open(row.entry);
        }}
      />
    );
  }

  return (
    <LibraryPage
      title={title}
      lists={`${params.filter} ${params.sort} ${params.hideWatched} ${search}`}
      data-testid="mylist-page"
      data-view={layout}
      search={searchable ? { value: search, onChange: onSearch, placeholder: t('searchPlaceholder') } : undefined}
      tools={
        tools && (
          <Tabs
            label={t('library:filterByType')}
            value={params.filter}
            onChange={(id) => setParams({ filter: id as MyListFilter })}
            className="min-w-0"
            items={FILTERS.map((f) => ({ id: f, label: t(FILTER_KEY[f]), ...(all ? { badge: nf.format(view.counts[f]) } : {}) }))}
            after={
              (params.hideWatched || view.typed.some((e) => e.watched)) && (
                <FilterChip pressed={params.hideWatched} onClick={() => setParams({ hideWatched: !params.hideWatched })} data-testid="mylist-hide-watched">
                  {t('hideWatched')}
                </FilterChip>
              )
            }
          />
        )
      }
      end={
        tools && (
          <>
            <Select
              aria-label={t('sortLabel')}
              value={params.sort}
              onValueChange={(v) => setParams({ sort: v as MyListSort })}
              options={SORTS.map((s) => ({ value: s, label: t(SORT_KEY[s]) }))}
              className="w-auto"
              phoneIcon={<ArrowUpDown aria-hidden size={18} />}
              data-testid="mylist-sort"
            />
            <ViewSwitch view={layout} onView={setLayout} testId="mylist-view" />
          </>
        )
      }
      shelf={
        shelf && (
          <LocksContext.Provider value={locked}>
            <ContinueRow positions={started} sources={sourcesById} />
          </LocksContext.Provider>
        )
      }
    >
      {shelf && view.base.length > 0 && <SectionHeader title={title} className="mt-6 mb-1.5" />}
      {body}
      <ContextMenu
        pos={menu?.pos ?? null}
        items={menu ? menuItems(menu.entry) : []}
        label={menuTitle}
        {...(menu ? { header: { title: menuTitle, subtitle: menu.entry.ref.contentType === 'movie' ? t('typeMovie') : t('typeSeries') } } : {})}
        onClose={closeMenu}
      />
    </LibraryPage>
  );
}
