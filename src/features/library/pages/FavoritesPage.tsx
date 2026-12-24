/**
 * /favorites (every source) and /s/:sourceId/favorites: channels, movies and shows, each kind in the
 * user's order.
 *
 * Two views, remembered in localStorage: channels as tiles that say what is on them now, movies and
 * shows as posters that open in place, or one entry on a line with a handle to move it by. The kind, the
 * source and the search are in the page's row of tools and in the URL.
 *
 * The keys work on the entry the keyboard is at in both views: Enter plays or opens it, Delete removes
 * it (with Undo), Alt with Up or Down moves it within its kind, L puts a channel on a list, Shift+F10
 * opens its menu.
 */

import { ArrowDown, ArrowUp, Heart, Info, Trash2 } from 'lucide-react';
import { useCallback, useMemo } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';

import { queryClient, rpcKey, useRpcQuery } from '@/api/query';
import { rpc } from '@/api/transport';
import { itemKey, sameRef, type FavoriteEntry, type ItemRef } from '@/api/types';
import { useDisplayPrefs } from '@/features/live/hooks/useDisplayPrefs';
import { useLocked } from '@/features/parental/useLocked';
import { titleOfEntry } from '@/lib/title';
import { LibraryPage } from '@/shell/LibraryPage';
import { usePlayingChannel } from '@/shell/playing';

import { BrowseAction } from '../components/bits';
import { lockedLook } from '../components/ChannelMarks';
import { ChannelTile, TILE_HEIGHT, TILE_WIDTH, TilesSkeleton } from '../components/ChannelTile';
import { EntryLine } from '../components/EntryLine';
import { KIND_TEXT, KindTabs, useKinds } from '../components/KindTabs';
import { LinesSkeleton } from '../components/LinesSkeleton';
import { SourceSelect } from '../components/SourceSelect';
import { TitleGrid } from '../components/TitleGrid';
import { ViewSwitch } from '../components/ViewSwitch';
import { VirtualRows } from '../components/VirtualRows';
import { Button, EmptyState, ErrorState, QualityFilterNote, SectionHeader, TEXT_LINK, errorDescription, useLiveQuality, useNoSourcesAdding, useScaledPx, useShortcut, useToast } from '../deps';
import { useEntryKeys } from '../hooks/useEntryKeys';
import { useEntryMenus } from '../hooks/useEntryMenus';
import { useFocusWhenEmptied, useFocusWhenListGoes } from '../hooks/useFocusWhenEmptied';
import { usePending, useSourcesById } from '../hooks/useLibraryData';
import { useLineHeights } from '../hooks/useLineHeights';
import { useNowOn } from '../hooks/useNowOn';
import { landingIndex, useRowDrag } from '../hooks/useRowDrag';
import { useSavedView } from '../hooks/useSavedView';
import { useUrlSearch } from '../hooks/useUrlSearch';
import { FAVORITE_GROUPS, buildFavoriteRows, favoriteKey, moveWithinGroup, reinsertFavorite, reorderArgs, sortFavorites, withPositions, type FavoriteGroup, type FavoriteRow } from '../lib/favorites';
import { SourceGoneError, openEntry, relativeTime, spokenEntryTitle } from '../lib/open';

type Item = Extract<FavoriteRow, { kind: 'item' }>;

/** The test id of a kind's tiles or posters: each kind is a list of its own. */
const gridId = (group: FavoriteGroup): string => `favorites-${group === 'live' ? 'channels' : group}`;

export function FavoritesPage() {
  const { t, i18n } = useTranslation('library');
  const { language } = i18n;
  const { sourceId } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { byId: sources, isLoading: sourcesLoading } = useSourcesById();
  const { stripCountryPrefix: strip } = useDisplayPrefs();
  // Add a source's dialog is open: the no-source line stays with it (see BrowseAction).
  const adding = useNoSourcesAdding();
  const args = useMemo(() => (sourceId ? { sourceId } : {}), [sourceId]);
  const query = useRpcQuery('favorites.list', args);
  const { pending, run } = usePending<string>();
  const [search, setSearch] = useUrlSearch();
  const [view, setView] = useSavedView('favorites.view');
  // An empty page may be the Live TV quality filter's doing: it leaves out the channels it hides.
  const quality = useLiveQuality();
  const playing = usePlayingChannel();

  const entries = useMemo(() => sortFavorites(query.data ?? []), [query.data]);
  const refs = useMemo(() => entries.map((e) => e.ref), [entries]);
  const kinds = useKinds(refs);
  const { kind } = kinds;
  const rows = useMemo(() => buildFavoriteRows(entries, search, kind === 'all' ? undefined : kind), [entries, search, kind]);
  const items = useMemo(() => rows.filter((r): r is Item => r.kind === 'item'), [rows]);
  const locked = useLocked(refs);
  const nowOn = useNowOn(refs, locked);
  const manySources = !sourceId && sources.size > 1;
  /** Entries whose name another one of their kind has too: only these say which source they are from in the tiles and posters. */
  const twins = useMemo(() => {
    const seen = new Map<string, number>();
    const name = (e: FavoriteEntry) => `${e.ref.contentType}|${spokenEntryTitle(e.ref, e.snapshot.title, strip).toLocaleLowerCase()}`;
    if (manySources) for (const e of entries) seen.set(name(e), (seen.get(name(e)) ?? 0) + 1);
    return new Set(entries.filter((e) => (seen.get(name(e)) ?? 0) > 1).map((e) => favoriteKey(e.ref)));
  }, [entries, manySources, strip]);
  const sourceName = (ref: ItemRef) => sources.get(ref.sourceId)?.name ?? (sourcesLoading ? undefined : t('sourceRemoved'));

  const commitOrder = useCallback(
    async (next: FavoriteEntry[]) => {
      const key = rpcKey('favorites.list', args);
      const previous = queryClient.getQueryData<FavoriteEntry[]>(key);
      queryClient.setQueryData(key, withPositions(next));
      try {
        await rpc('favorites.reorder', reorderArgs(next, sourceId));
      } catch (err) {
        queryClient.setQueryData(key, previous);
        toast({ title: t('reorderFailed'), description: errorDescription(err), variant: 'error' });
      } finally {
        void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'favorites.list' });
      }
    },
    [args, sourceId, t, toast],
  );

  const move = useCallback(
    (ref: ItemRef, toIndex: number) => {
      const next = moveWithinGroup(entries, ref, toIndex);
      if (next.every((e, i) => e === entries[i])) return;
      void commitOrder(next);
    },
    [commitOrder, entries],
  );

  const remove = useCallback(
    (entry: FavoriteEntry) => {
      const index = entries.findIndex((e) => sameRef(e.ref, entry.ref));
      // Undo puts the favorite back in its old place. A toggle alone would add it
      // at the end, or switch it off again if it was re-added meanwhile.
      const restore = async () => {
        const present = await rpc('favorites.contains', { refs: [entry.ref] });
        if (!present.some((r) => sameRef(r, entry.ref))) await rpc('favorites.toggle', { ref: entry.ref, snapshot: entry.snapshot });
        if (index < 0) return;
        const current = await rpc('favorites.list', args);
        await rpc('favorites.reorder', reorderArgs(reinsertFavorite(current, entry, index), sourceId));
      };
      const refresh = () => queryClient.invalidateQueries({ predicate: (q) => typeof q.queryKey[0] === 'string' && q.queryKey[0].startsWith('favorites.') });
      void run(favoriteKey(entry.ref), async () => {
        try {
          await rpc('favorites.remove', { ref: entry.ref });
          toast({
            title: t('favoriteRemoved', { title: spokenEntryTitle(entry.ref, entry.snapshot.title, strip) }),
            variant: 'info',
            action: {
              label: t('undo'),
              onClick: () => {
                void restore()
                  .catch((err: unknown) => toast({ title: t('undoFailed'), description: errorDescription(err), variant: 'error' }))
                  .finally(refresh);
              },
            },
          });
        } catch (err) {
          toast({ title: t('removeFailed'), description: errorDescription(err), variant: 'error' });
        } finally {
          await refresh();
        }
      });
    },
    [args, entries, run, sourceId, strip, t, toast],
  );

  const open = useCallback(
    (entry: FavoriteEntry) => {
      // Channel up/down then walks this page's favorites in their order.
      openEntry(entry.ref, entry.snapshot, sources.get(entry.ref.sourceId), navigate, args).catch((err: unknown) => {
        toast({
          title: t('openFailed', { title: spokenEntryTitle(entry.ref, entry.snapshot.title, strip) }),
          description: err instanceof SourceGoneError ? t('sourceRemovedHint') : errorDescription(err),
          variant: 'error',
        });
      });
    },
    [args, navigate, sources, strip, t, toast],
  );

  const { openChannelMenu, openTitleMenu, menus } = useEntryMenus(sources);
  /** A channel's menu is Live TV's, with this page's moves among Organize. A search shows a part of the order, so nothing moves in it. */
  const openMenu = ({ entry: e, group, indexInGroup: at, groupSize }: Item, pos: { x: number; y: number }) => {
    const moves = search
      ? []
      : [
          { id: 'up', label: t('rowMoveUp'), icon: <ArrowUp className="size-4" />, disabled: at === 0, onSelect: () => move(e.ref, at - 1) },
          { id: 'down', label: t('rowMoveDown'), icon: <ArrowDown className="size-4" />, disabled: at >= groupSize - 1, onSelect: () => move(e.ref, at + 1) },
        ];
    if (group === 'live') {
      openChannelMenu({ pos, ref: e.ref, snapshot: e.snapshot, nowTitle: nowOn.get(itemKey(e.ref))?.title, onPlay: () => open(e), removeFavorite: () => remove(e), organize: moves });
      return;
    }
    openTitleMenu({
      pos,
      title: titleOfEntry(e).title,
      about: t(e.ref.contentType === 'movie' ? 'typeMovie' : 'typeSeries'),
      items: [
        { id: 'open', label: t('rowDetails'), icon: <Info className="size-4" />, onSelect: () => open(e) },
        ...(moves.length > 0 ? [{ id: 'sep-move', type: 'separator' as const }, ...moves] : []),
        { id: 'sep-remove', type: 'separator' as const },
        { id: 'remove', label: t('removeFromFavorites'), icon: <Trash2 className="size-4" />, danger: true, onSelect: () => remove(e) },
      ],
    });
  };

  const title = sourceId ? t('sourceFavoritesTitle', { source: sources.get(sourceId)?.name ?? (sourcesLoading ? '' : t('sourceRemoved')) }) : t('favoritesTitle');
  const area = t('favoritesTitle');
  const itemOf = (key: string) => items.find((r) => r.key === key);
  const { focused } = useEntryKeys({
    area,
    find: (key) => itemOf(key)?.entry,
    remove,
    removeText: t('removeFromFavorites'),
    menu: (e, pos) => openMenu(itemOf(favoriteKey(e.ref))!, pos),
  });
  const moveFocused = (by: -1 | 1) => {
    const entry = focused();
    const row = entry && itemOf(favoriteKey(entry.ref));
    if (row) move(row.entry.ref, row.indexInGroup + by);
  };
  useShortcut('alt+arrowup', () => moveFocused(-1), { description: t('shortcutMoveUp'), area, enabled: !search });
  useShortcut('alt+arrowdown', () => moveFocused(1), { description: t('shortcutMoveDown'), area, enabled: !search });

  const drag = useRowDrag({
    may: (held, target) => itemOf(held)?.group === itemOf(target)?.group,
    land: (held, target, side) => {
      const from = itemOf(held);
      const to = itemOf(target);
      if (from && to) move(from.entry.ref, landingIndex(from.indexInGroup, to.indexInGroup, side));
    },
  });

  useFocusWhenEmptied(query.isSuccess ? items.length : undefined);
  useFocusWhenListGoes(useMemo(() => (view === 'grid' ? FAVORITE_GROUPS.filter((g) => items.some((r) => r.group === g)).map(gridId) : []), [view, items]));
  const tileHeight = useScaledPx(TILE_HEIGHT);
  const height = useLineHeights();
  // One kind alone has no heading: its chip says it.
  const headed = new Set(items.map((r) => r.group)).size > 1;

  const renderLine = (row: FavoriteRow) => {
    if (row.kind === 'header') return <SectionHeader title={t(KIND_TEXT[row.group])} className="h-full items-end px-2 pb-1.5" />;
    const { entry: e, key } = row;
    return (
      <EntryLine
        entryKey={key}
        entryRef={e.ref}
        snapshot={e.snapshot}
        now={nowOn.get(itemKey(e.ref))}
        {...lockedLook(locked(itemKey(e.ref)), e.ref, t)}
        strip={strip}
        source={manySources ? sourceName(e.ref) : undefined}
        added={t('addedAgo', { time: relativeTime(e.addedAt, language) })}
        busy={pending.has(key)}
        {...(search ? {} : { drag: drag.handlers, held: drag.held === key, drop: drag.over?.key === key && drag.held !== key ? drag.over.side : null })}
        removeLabel={t('removeFavorite', { title: spokenEntryTitle(e.ref, e.snapshot.title, strip) })}
        onOpen={() => open(e)}
        onMenu={(pos) => openMenu(row, pos)}
        onRemove={() => remove(e)}
      />
    );
  };

  const renderGroup = (group: FavoriteGroup) => {
    const own = items.filter((r) => r.group === group);
    if (own.length === 0) return null;
    const heading = t(KIND_TEXT[group]);
    return (
      <section key={group} className="not-first:mt-7">
        {headed && <SectionHeader title={heading} className="mb-1.5" />}
        {group === 'live' ? (
          <VirtualRows
            rows={own}
            label={heading}
            columnWidth={TILE_WIDTH}
            rowHeight={() => tileHeight}
            isFocusable={() => true}
            // The tiles' own padding lines their pictures up with the page.
            className="-mx-2 w-auto"
            testId={gridId(group)}
            onRowKeyDown={(row, ev) => {
              if (ev.key !== 'Enter' || ev.altKey || ev.ctrlKey || ev.metaKey) return;
              ev.preventDefault();
              open(row.entry);
            }}
            renderRow={(row) => (
              <ChannelTile
                entryKey={row.key}
                channel={row.entry.ref}
                snapshot={row.entry.snapshot}
                now={nowOn.get(itemKey(row.entry.ref))}
                {...lockedLook(locked(itemKey(row.entry.ref)), row.entry.ref, t)}
                source={twins.has(row.key) ? sourceName(row.entry.ref) : undefined}
                strip={strip}
                current={playing === itemKey(row.entry.ref)}
                busy={pending.has(row.key)}
                onOpen={() => open(row.entry)}
                onMenu={(pos) => openMenu(row, pos)}
              />
            )}
          />
        ) : (
          <TitleGrid
            items={own}
            keyOf={(row) => row.key}
            titleOf={(row) => titleOfEntry(row.entry)}
            kindOf={(row) => sources.get(row.entry.ref.sourceId)?.kind}
            lookOf={(row) => ({
              tag: twins.has(row.key) ? sourceName(row.entry.ref) : undefined,
              meta: t(group === 'movies' ? 'typeMovie' : 'typeSeries'),
              busy: pending.has(row.key),
            })}
            locked={locked}
            label={heading}
            testId={gridId(group)}
            onOpen={(row) => open(row.entry)}
            onMenu={openMenu}
          />
        )}
      </section>
    );
  };

  let body;
  if (query.isLoading) body = view === 'grid' ? <TilesSkeleton label={t('common:loading')} /> : <LinesSkeleton wide label={t('common:loading')} className="-mx-2 max-w-5xl" />;
  else if (query.isError && !query.data) body = <ErrorState error={query.error} title={t('favoritesLoadFailed')} onRetry={() => void query.refetch()} retrying={query.isFetching} />;
  else if (entries.length === 0)
    body = (
      <EmptyState
        icon={<Heart size={28} aria-hidden />}
        title={t('favoritesEmptyTitle')}
        description={
          !sourceId && (sources.size === 0 || adding) && !sourcesLoading ? (
            t('emptyNoSourcesBody')
          ) : (
            <>
              {sourceId ? t('favoritesEmptySourceBody') : t('favoritesEmptyBody')}{' '}
              {/* A movie for later belongs in My List: the two are side by side in Library. */}
              <Trans t={t} i18nKey="favoritesEmptyMyList" components={{ mylist: <Link to="/my-list" className={TEXT_LINK} /> }} />
            </>
          )
        }
        action={
          <>
            <BrowseAction sourceId={sourceId} sources={sources} loading={sourcesLoading} />
            <QualityFilterNote quality={quality} />
          </>
        }
      />
    );
  else if (items.length === 0)
    body = (
      <EmptyState
        title={t('noMatchTitle')}
        description={t('noMatchSearch', { query: search })}
        action={
          <Button onClick={() => setSearch('')} data-testid="library-clear-search">
            {t('clearSearch')}
          </Button>
        }
      />
    );
  else if (view === 'grid') body = FAVORITE_GROUPS.map(renderGroup);
  else
    body = (
      <VirtualRows
        rows={headed ? rows : items}
        label={title}
        rowHeight={(r) => height(r.kind !== 'header' ? 'line' : r === rows[0] ? 'first' : 'heading')}
        isFocusable={(r) => r.kind === 'item'}
        renderRow={renderLine}
        testId="favorites-list"
        // The rows' padding hangs over the page's edge, so the words line up with it; a reading width
        // keeps the buttons near the title on a wide window.
        className="-mx-2 max-w-5xl"
        onRowKeyDown={(r, e) => {
          if (r.kind !== 'item' || e.key !== 'Enter' || e.altKey || e.ctrlKey || e.metaKey) return;
          e.preventDefault();
          open(r.entry);
        }}
      />
    );

  const some = entries.length > 0;
  return (
    <LibraryPage
      title={title}
      lists={`${sourceId ?? ''} ${kind} ${search}`}
      data-testid="favorites-page"
      data-view={view}
      // Nothing to search in an empty page. While the favorites load the field is there, so it does not come in late.
      search={!query.data || some || search !== '' ? { value: search, onChange: setSearch, placeholder: t('searchFavorites') } : undefined}
      tools={some && <KindTabs kinds={kinds} />}
      end={
        <>
          <SourceSelect page="favorites" sourceId={sourceId} sources={sources} />
          {some && <ViewSwitch view={view} onView={setView} testId="favorites-view" />}
        </>
      }
    >
      {body}
      {menus}
    </LibraryPage>
  );
}
