/**
 * /lists/:listId: one of the user's channel lists. The lists are chips in the page's row of tools; the
 * one that is open shows its channels in its own order, as tiles that say what is on them now, or one on
 * a line with a handle to move it by. A channel plays in the full window, and channel up and down then
 * walk the list.
 *
 * The keys act on the channel the keyboard is at, in both views: Enter plays it, Delete takes it off the
 * list (with Undo), Alt with Up or Down moves it, S makes it a favorite, L puts it on another list, F2
 * renames it, Shift+Delete hides it, Shift+F10 opens its menu.
 */

import { ArrowDown, ArrowUp, CalendarClock, Heart, History, ListVideo, Lock, Plus, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useParams } from 'react-router';

import { useRpcQuery } from '@/api/query';
import { itemKey, type Channel, type CustomListEntry, type EpgProgram, type ItemKey, type ItemSnapshot } from '@/api/types';
import { useChannelEditShortcuts } from '@/features/channeledit';
import type { ChannelMark } from '@/features/library/components/ChannelMarks';
import { ChannelTile, TILE_HEIGHT, TILE_WIDTH, TilesSkeleton } from '@/features/library/components/ChannelTile';
import { EntryLine } from '@/features/library/components/EntryLine';
import { LinesSkeleton } from '@/features/library/components/LinesSkeleton';
import { LINE_HEIGHT, LINE_SPACING } from '@/features/library/components/SavedLine';
import { ViewSwitch } from '@/features/library/components/ViewSwitch';
import { VirtualRows } from '@/features/library/components/VirtualRows';
import { useEntryKeys } from '@/features/library/hooks/useEntryKeys';
import { useFocusWhenEmptied } from '@/features/library/hooks/useFocusWhenEmptied';
import type { NowOn } from '@/features/library/hooks/useNowOn';
import { landingIndex, useRowDrag } from '@/features/library/hooks/useRowDrag';
import { useSavedView } from '@/features/library/hooks/useSavedView';
import { useUrlSearch } from '@/features/library/hooks/useUrlSearch';
import { catchupResumeFor } from '@/features/player/catchupResume';
import { intlLocale, numberFormat } from '@/lib/intl';
import { registerCommands } from '@/shell/commands';
import { LibraryPage } from '@/shell/LibraryPage';
import { PHONE_QUERY } from '@/shell/navigation';
import { usePlayingChannel } from '@/shell/playing';
import { useMediaQuery } from '@/shell/useMediaQuery';

import {
  Button,
  ContextMenu,
  EmptyState,
  EpgMappingDialog,
  ErrorState,
  ProgramsSheet,
  QualityFilterNote,
  archiveText,
  buttonClass,
  canCatchUp,
  canZap,
  channelMenuHeader,
  cn,
  displayChannelName,
  errorDescription,
  onAir,
  plainChannelName,
  playCatchup,
  useChannelMenuItems,
  useDisplayPrefs,
  useFavoriteToggles,
  useLiveQuality,
  useNow,
  usePlayerStore,
  useRowHeight,
  useScaledPx,
  useShortcut,
  useToast,
  useVisibleSources,
  type MenuItem,
} from '../deps';
import { DroppedChannels } from '../components/DroppedChannels';
import { ListHead } from '../components/ListHead';
import { ListTabs } from '../components/ListTabs';
import { useListActions } from '../hooks/useListActions';
import { useListChannels } from '../hooks/useListChannels';
import { useListLocks } from '../hooks/useListLocks';
import { useListMenu } from '../hooks/useListMenu';
import { useLists } from '../hooks/useLists';
import { moveAvailable, snapshotOf } from '../lib/cache';
import { playFromList } from '../lib/play';
import { LISTS_PATH } from '../paths';
import { openAddChannels, openEditListItems } from '../store';

const MINUTE = 60_000;
/** Enough of the history to find a channel of the list among what was watched since. */
const RECENT_LIMIT = 30;

interface Row {
  key: ItemKey;
  kind: 'channel';
  /** Its place among the rows. */
  index: number;
  channel: Channel;
  snapshot: ItemSnapshot;
}

const anyRow = () => true;

export function ListPage() {
  const { t, i18n } = useTranslation('lists');
  const { t: tl } = useTranslation('live');
  const { language } = i18n;
  const nf = numberFormat(intlLocale(language));
  const listId = useParams().listId ?? '';
  const navigate = useNavigate();
  const location = useLocation();
  const { toast } = useToast();
  const now = useNow(30_000);
  const { stripCountryPrefix: strip, epgOffsetMinutes } = useDisplayPrefs();
  const offset = epgOffsetMinutes * MINUTE;
  const actions = useListActions();
  const lists = useLists();
  const list = lists.data?.find((l) => l.id === listId);
  const [search, setSearch] = useUrlSearch();
  const [view, setView] = useSavedView('lists.view');
  const match = useMemo(() => {
    const words = search.trim().toLocaleLowerCase();
    return words ? (c: Channel) => c.name.toLocaleLowerCase().includes(words) || `${c.number ?? ''}` === words : undefined;
  }, [search]);
  const paged = useListChannels(listId, { now, epgOffsetMinutes, match });
  const { channels, entries, unavailable, getNowNext } = paged;
  // Which channels ask for the PIN, and none says what is on while that is being read.
  const { locks, pending: locksPending } = useListLocks(channels);
  const settings = useRpcQuery('settings.get', undefined);
  const twice = settings.data?.openStreamOnDoubleClick ?? false;
  // An empty list may be the Live TV quality filter's doing: it leaves out the channels it hides.
  const quality = useLiveQuality();
  const mouse = useMediaQuery('(pointer: fine)');
  const phone = useMediaQuery(PHONE_QUERY);
  const sources = useVisibleSources().data;
  const sourceById = useMemo(() => new Map((sources ?? []).map((s) => [s.id, s])), [sources]);
  const kindOf = (c: Channel) => sourceById.get(c.ref.sourceId)?.kind;
  const hearts = useFavoriteToggles(strip);
  // Right after another list was opened the rows are still the last one's: nothing is done to them then.
  const own = paged.rowsListId === listId;

  const rows = useMemo(() => paged.loaded.map(({ index, channel }): Row => ({ key: itemKey(channel.ref), kind: 'channel', index, channel, snapshot: snapshotOf(channel) })), [paged.loaded]);
  const rowByKey = useMemo(() => new Map(rows.map((r) => [r.key, r])), [rows]);
  const placeByKey = useMemo(() => new Map(channels.map((c, i) => [itemKey(c.ref), i])), [channels]);
  const entryByKey = useMemo(() => new Map((entries ?? []).map((e) => [itemKey(e.ref), e])), [entries]);
  const composition = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of channels) counts.set(c.ref.sourceId, (counts.get(c.ref.sourceId) ?? 0) + 1);
    return [...counts].map(([id, count]) => ({ id, count, name: sourceById.get(id)?.name ?? t('unknownSource') }));
  }, [channels, sourceById, t]);
  const mixed = composition.length > 1;
  /** Channels whose name another one of the list has too: only their tiles say which source they are from. */
  const twins = useMemo(() => {
    const seen = new Map<string, number>();
    const name = (c: Channel) => plainChannelName(c.name, strip).toLocaleLowerCase();
    if (mixed) for (const c of channels) seen.set(name(c), (seen.get(name(c)) ?? 0) + 1);
    return new Set(channels.filter((c) => (seen.get(name(c)) ?? 0) > 1).map((c) => itemKey(c.ref)));
  }, [channels, mixed, strip]);
  const nameOf = useCallback((title: string) => plainChannelName(title, strip), [strip]);

  // ---- what plays ------------------------------------------------------------
  const playing = usePlayingChannel();
  // PageUp and PageDown are channel up and down while a live channel plays in the app.
  const zapKeys = usePlayerStore((s) => !!s.source && s.mode !== 'external' && canZap(s));
  const play = useCallback(
    (channel: Channel, nowTitle?: string) => {
      if (!own) return;
      playFromList(channel, listId, nowTitle, displayChannelName(channel.name, strip)).catch((err: unknown) =>
        toast({ title: tl('playFailed', { name: nameOf(channel.name) }), description: errorDescription(err), variant: 'error' }),
      );
    },
    [own, listId, strip, nameOf, tl, toast],
  );
  // What plays from somewhere else and is on this list too: channel up and down walk the list from here on.
  useEffect(() => {
    if (!own) return;
    const { zapContext, source } = usePlayerStore.getState();
    if (source?.ref && placeByKey.has(itemKey(source.ref)) && zapContext?.listId !== listId) usePlayerStore.setState({ zapContext: { sourceId: source.ref.sourceId, listId } });
  }, [own, listId, placeByKey]);

  // "Watch this list" goes on with the channel of it that was watched last; a new list begins at its top.
  const recent = useRpcQuery('recent.list', { limit: RECENT_LIMIT }, { enabled: own && channels.length > 0, staleTime: MINUTE });
  const lastWatched = recent.data?.map((e) => itemKey(e.ref)).find((key) => placeByKey.has(key));
  const start = channels[placeByKey.get((playing ?? '') as ItemKey) ?? (lastWatched ? (placeByKey.get(lastWatched) ?? 0) : 0)];
  const saved = catchupResumeFor(start?.ref);
  const startKind = start && kindOf(start);
  const resume = saved && start && startKind && playing !== itemKey(start.ref) && canCatchUp(saved.program, start, startKind, now) ? { ...saved, channel: start, kind: startKind } : null;
  const resumeCatchup = () => {
    if (!resume) return;
    void playCatchup(resume.channel, resume.kind, resume.program, Date.now(), displayChannelName(resume.channel.name, strip), resume.positionSeconds).catch((err: unknown) =>
      toast({ title: tl('catchupFailed'), description: errorDescription(err), variant: 'error' }),
    );
  };

  // ---- the order, and taking a channel off -------------------------------------
  const [said, say] = useState('');
  const movable = own && !search;
  const move = useCallback(
    (row: Row | undefined, to: number) => {
      if (!movable || !row || !entries || to === row.index || to < 0 || to >= rows.length) return;
      actions.reorderEntries(listId, moveAvailable(entries, row.index, to));
      say(t('movedTo', { name: nameOf(row.channel.name), position: to + 1, total: rows.length }));
    },
    [movable, entries, rows.length, actions, listId, t, nameOf],
  );
  const remove = useCallback(
    (gone: readonly CustomListEntry[], label: string) => {
      if (own && list) actions.removeEntries(list, gone, label);
    },
    [own, list, actions],
  );
  const removeOne = (entry: CustomListEntry) => remove([entry], nameOf(entry.channel?.name ?? entry.snapshot.title));

  useFocusWhenEmptied(own ? channels.length : undefined, '[data-testid="list-empty-add"]');

  // ---- menus -------------------------------------------------------------------
  const [menu, setMenu] = useState<{ pos: { x: number; y: number }; key: ItemKey } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [programsOf, setProgramsOf] = useState<Channel | null>(null);
  const [mapping, setMapping] = useState<Channel | null>(null);
  const listMenu = useListMenu({ lists: lists.data ?? [], onRemoved: (gone) => gone.id === listId && void navigate(LISTS_PATH, { replace: true }) });
  const locked = (c: Channel) => locksPending || locks.channelLocked(c);
  const asked = menu ? rowByKey.get(menu.key) : undefined;
  const askedOn = asked && onAir(getNowNext(asked.index), now, offset, locked(asked.channel)).cur;
  const guideHref = (c: Channel) => `/epg?${new URLSearchParams({ source: c.ref.sourceId, view: `list:${listId}`, focus: c.ref.itemId }).toString()}`;
  const organize: MenuItem[] = [];
  if (asked && own) {
    const { index } = asked;
    if (movable) {
      organize.push(
        { id: 'up', label: t('library:rowMoveUp'), icon: <ArrowUp className="size-4" />, disabled: index === 0, onSelect: () => move(asked, index - 1) },
        { id: 'down', label: t('library:rowMoveDown'), icon: <ArrowDown className="size-4" />, disabled: index === rows.length - 1, onSelect: () => move(asked, index + 1) },
      );
    }
    const entry = entryByKey.get(asked.key);
    if (entry) organize.push({ id: 'remove', label: t('removeFromList'), icon: <X className="size-4" />, onSelect: () => removeOne(entry) });
  }
  const tv = asked && asked.channel.ref.contentType !== 'radio';
  const channelItems = useChannelMenuItems(asked?.channel ?? null, {
    source: asked && sourceById.get(asked.channel.ref.sourceId),
    favorite: asked && hearts.favorite(asked.channel, paged.isFavorite(asked.index)),
    onPlay: (c) => play(c, askedOn?.title),
    onToggleFavorite: hearts.toggle,
    onMapGuide: setMapping,
    ...(tv ? { onPrograms: setProgramsOf, guide: { label: tl('openGroupInGuide'), icon: <CalendarClock className="size-4" />, onSelect: () => void navigate(guideHref(asked.channel)) } } : {}),
    organize,
    editHints: true,
    now,
  });

  // ---- keys and commands ---------------------------------------------------------
  const area = t('title');
  const { focused } = useEntryKeys({
    area,
    find: (key) => entryByKey.get(key as ItemKey),
    remove: removeOne,
    removeText: t('removeFromList'),
    menu: (entry, pos) => rowByKey.has(itemKey(entry.ref)) && setMenu({ pos, key: itemKey(entry.ref) }),
  });
  const focusedRow = () => {
    const entry = focused();
    return entry && rowByKey.get(itemKey(entry.ref));
  };
  const moveFocused = (by: -1 | 1) => {
    const row = focusedRow();
    move(row, (row?.index ?? 0) + by);
  };
  const onRow = () => focusedRow() !== undefined;
  useShortcut('alt+arrowup', () => moveFocused(-1), { description: t('shortcutMoveUp'), area, enabled: movable });
  useShortcut('alt+arrowdown', () => moveFocused(1), { description: t('shortcutMoveDown'), area, enabled: movable });
  const toggleFavorite = (row: Row | undefined) => row && hearts.toggle(row.channel, hearts.favorite(row.channel, paged.isFavorite(row.index)));
  useShortcut('s', (e) => !e.repeat && toggleFavorite(focusedRow()), { description: t('shell:scChannelFavorite'), area, when: onRow });
  // Read when the key is pressed: focus that a closing dialog hands back sends no event to follow.
  const latestRow = useRef(focusedRow);
  latestRow.current = focusedRow;
  const focusedChannel = useCallback(() => latestRow.current()?.channel, []);
  useChannelEditShortcuts(own && rows.length > 0 ? focusedChannel : undefined);
  useEffect(
    () =>
      list
        ? registerCommands([
            { id: 'lists.addChannels', title: t('addChannelsTo', { list: list.name }), group: t('title'), run: () => openAddChannels(list.id) },
            { id: 'lists.editChannels', title: t('editTitle', { list: list.name }), group: t('title'), run: () => openEditListItems(list.id) },
          ])
        : undefined,
    [t, list],
  );

  const titleOn = (channel: Channel) => {
    const row = rowByKey.get(itemKey(channel.ref));
    return row && onAir(getNowNext(row.index), now, offset, locked(channel)).cur?.title;
  };

  const drag = useRowDrag({
    land: (held, target, side) => {
      const from = rowByKey.get(held as ItemKey);
      const to = rowByKey.get(target as ItemKey);
      if (from && to) move(from, landingIndex(from.index, to.index, side));
    },
  });

  // ---- the channels ----------------------------------------------------------------
  const tileHeight = useScaledPx(TILE_HEIGHT);
  const lineHeight = useRowHeight(LINE_HEIGHT, LINE_SPACING);
  const look = ({ index, channel }: Row) => {
    const shut = locks.channelLocked(channel);
    const { cur, progress, left } = onAir(getNowNext(index), now, offset, locked(channel));
    const past = archiveText(tl, channel, kindOf(channel));
    const marks: ChannelMark[] = [];
    if (hearts.favorite(channel, paged.isFavorite(index))) marks.push({ icon: Heart, label: tl('favorite'), filled: true, testId: 'row-favorite' });
    if (past) marks.push({ icon: History, label: past, testId: 'row-archive' });
    if (shut) marks.push({ icon: Lock, label: tl('locked'), testId: 'row-locked' });
    const still = (p: EpgProgram): NowOn => ({ title: p.title, progress, minutesLeft: left, ...(p.icon ? { icon: p.icon } : {}) });
    return { now: cur ? still(cur) : !locksPending && (shut || !paged.guidePendingAt(index)) ? null : undefined, note: shut ? tl('locked') : undefined, marks, strip, twice, onOpen: () => play(channel, cur?.title) };
  };
  const sourceName = (id: string) => sourceById.get(id)?.name ?? (sources ? t('unknownSource') : undefined);
  const openMenu = (row: Row, pos: { x: number; y: number }) => setMenu({ pos, key: row.key });
  const shared = {
    rows,
    label: list?.name ?? t('title'),
    isFocusable: anyRow,
    zapKeys,
    onRange: paged.setVisibleRange,
    testId: 'list-channels',
    onRowKeyDown: (row: Row, e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      // A held Enter does not start the stream again on every repeat.
      if (!e.repeat) look(row).onOpen();
    },
  };

  const failed = paged.error ?? lists.error;
  const loading = paged.isLoading || !lists.data;
  let body;
  if (lists.isSuccess && !list)
    body = (
      <EmptyState
        icon={<ListVideo size={28} aria-hidden />}
        title={t('notFoundTitle')}
        description={t('notFoundHint')}
        action={
          <Link to={LISTS_PATH} className={buttonClass('primary')}>
            {t('openLists')}
          </Link>
        }
      />
    );
  else if (failed)
    body = (
      <ErrorState
        error={failed}
        title={t('itemsLoadFailed')}
        hint={t('localDataHint')}
        onRetry={() => {
          paged.retry();
          void lists.refetch();
        }}
      />
    );
  else if (loading) body = view === 'grid' ? <TilesSkeleton label={t('loadingChannels')} /> : <LinesSkeleton wide placed label={t('loadingChannels')} className="-mx-2 max-w-5xl" />;
  else if (channels.length === 0)
    body = (
      <EmptyState
        icon={<ListVideo size={28} aria-hidden />}
        title={t(unavailable.length > 0 ? 'allUnavailableTitle' : 'listEmptyTitle')}
        description={t('listEmptyHint')}
        action={
          <>
            <Button variant="primary" icon={<Plus aria-hidden size={16} />} onClick={() => openAddChannels(listId)} data-testid="list-empty-add">
              {t('addChannels')}
            </Button>
            {/* Live TV, where the hint above holds. Not `/`: that opens the screen left last, this one. */}
            <Link to={sources?.[0] ? `/s/${encodeURIComponent(sources[0].id)}/live` : '/dashboard'} className={buttonClass('secondary')} data-testid="list-browse-channels">
              {t('browseChannels')}
            </Link>
            <QualityFilterNote quality={quality} />
          </>
        }
      />
    );
  else if (rows.length === 0)
    body = (
      <EmptyState
        title={t('library:noMatchTitle')}
        description={t('library:noMatchSearch', { query: search })}
        action={
          <Button onClick={() => setSearch('')} data-testid="library-clear-search">
            {t('library:clearSearch')}
          </Button>
        }
      />
    );
  else if (view === 'grid')
    body = (
      <VirtualRows
        {...shared}
        columnWidth={TILE_WIDTH}
        rowHeight={() => tileHeight}
        // The tiles' own padding lines their pictures up with the page.
        className="-mx-2 w-auto"
        renderRow={(row) => (
          <ChannelTile
            entryKey={row.key}
            channel={row.channel.ref}
            snapshot={row.snapshot}
            {...look(row)}
            source={twins.has(row.key) ? sourceName(row.channel.ref.sourceId) : undefined}
            current={playing === row.key}
            busy={false}
            onMenu={(pos) => openMenu(row, pos)}
          />
        )}
      />
    );
  else
    body = (
      <VirtualRows
        {...shared}
        rowHeight={() => lineHeight}
        className="-mx-2 max-w-5xl"
        renderRow={(row) => (
          <EntryLine
            entryKey={row.key}
            entryRef={row.channel.ref}
            snapshot={row.snapshot}
            {...look(row)}
            number={row.channel.number}
            source={mixed ? sourceName(row.channel.ref.sourceId) : undefined}
            place={nf.format((placeByKey.get(row.key) ?? row.index) + 1)}
            current={playing === row.key}
            busy={false}
            {...(movable ? { drag: drag.handlers, held: drag.held === row.key, drop: drag.over?.key === row.key && drag.held !== row.key ? drag.over.side : null } : {})}
            onMenu={(pos) => openMenu(row, pos)}
            removeLabel={t('removeNamed', { name: nameOf(row.channel.name) })}
            onRemove={() => removeOne(entryByKey.get(row.key)!)}
          />
        )}
      />
    );

  const some = own ? channels.length > 0 : (list?.itemCount ?? 0) > 0;
  // The chip counts every channel of the list; the page says how many of them it cannot show.
  const missing =
    own &&
    channels.length > 0 &&
    unavailable.length > 0 &&
    t('countWithUnavailable', {
      channels: t('channelCount', { count: channels.length, formatted: nf.format(channels.length) }),
      unavailable: t('unavailableCount', { count: unavailable.length, formatted: nf.format(unavailable.length) }),
    });
  return (
    <LibraryPage
      title={t('title')}
      windowTitle={list?.name}
      lists={`${listId} ${search}`}
      data-testid="list-page"
      data-view={view}
      search={some || search !== '' ? { value: search, onChange: setSearch, placeholder: t('searchList') } : undefined}
      tools={!!lists.data?.length && <ListTabs lists={lists.data} openId={listId} onMenu={listMenu.openMenu} />}
      end={some && <ViewSwitch view={view} onView={setView} testId="list-view" />}
    >
      {list && !failed && (
        <ListHead
          list={list}
          facts={[missing, some && !phone && t(view === 'list' && mouse && channels.length > 1 ? 'reorderHint' : 'zapHint')]}
          sources={composition}
          watch={own && start ? { channel: nameOf(start.name), onPress: () => play(start, titleOn(start)) } : undefined}
          resume={resume ? { label: tl('idleCatchupAt', { title: resume.program.title, count: Math.max(1, Math.round(resume.positionSeconds / 60)) }), channel: nameOf(resume.channel.name), onPress: resumeCatchup } : undefined}
          onMenu={(pos) => listMenu.openMenu(pos, list)}
        />
      )}
      <div className={cn('min-w-0', paged.refreshing && 'opacity-60')} aria-busy={paged.refreshing || undefined}>
        {body}
      </div>
      {own && !failed && !search && unavailable.length > 0 && <DroppedChannels entries={unavailable} strip={strip} sourceName={(id) => (sourceById.size > 1 ? sourceName(id) : undefined)} onRemove={remove} />}
      <p className="sr-only" role="status" aria-live="polite">
        {said}
      </p>
      <ContextMenu
        pos={asked ? menu!.pos : null}
        items={channelItems}
        {...(asked ? { header: channelMenuHeader(asked.channel, displayChannelName(asked.channel.name, strip), askedOn?.title) } : {})}
        // Spoken as the page draws it, not as the provider writes it ("US| ").
        label={asked ? nameOf(asked.channel.name) : ''}
        onClose={closeMenu}
      />
      {listMenu.menu}
      <ProgramsSheet
        channel={programsOf}
        kind={programsOf ? kindOf(programsOf) : undefined}
        locked={!!programsOf && locked(programsOf)}
        now={now}
        guideHref={programsOf ? guideHref(programsOf) : ''}
        from={location.pathname}
        onClose={() => setProgramsOf(null)}
        onWatch={(c) => play(c)}
        onMapGuide={setMapping}
      />
      <EpgMappingDialog channel={mapping} onClose={() => setMapping(null)} />
    </LibraryPage>
  );
}
