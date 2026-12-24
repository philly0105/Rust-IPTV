import { useQueryClient } from '@tanstack/react-query';
import { Radio } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useNavigationType, useParams, useSearchParams } from 'react-router';

import { categoriesArgs, channelPageArgs } from '@/api/bootPrefetch';
import { rpcKey, useRpcQuery } from '@/api/query';
import { rpc } from '@/api/transport';
import { itemKey, sameRef, type Category, type Channel, type ContentType, type EpgNowNext, type EpgProgram, type ItemRef, type PlayerSource, type Source } from '@/api/types';
import { preloadChannelEditDialogs, useChannelEditShortcuts, useHiddenChannelCount } from '@/features/channeledit';
import { useAddToListShortcut } from '@/features/lists';
import { useLists } from '@/features/lists/hooks/useLists';
import { hidesContent, useParentalStatus } from '@/features/parental/status';
import { useLockedAway } from '@/features/parental/useLockedAway';
import { useChannelZap, usePlayerStore } from '@/features/player';
import { catchupResumeFor } from '@/features/player/catchupResume';
import { canZap, isPendingZap, type ZapContext } from '@/features/player/store';
import { useRecordDialogs } from '@/features/recording';
import { intlLocale, listSeparator, numberFormat } from '@/lib/intl';
import { registerCommands, useShellHeader, useShortcut } from '@/shell';
import { useVisibleSources } from '@/shell/useVisibleSources';
import { EmptyState, ErrorState, buttonClass, cn, errorDescription, motionOff, useToast } from '@/ui';

import { rememberGuideSource } from '../guide/lastSource';
import { useDisplayPrefs } from '../hooks/useDisplayPrefs';
import { LIVE_VIEW_ID, liveViewOf } from '../hooks/useLiveViewChannels';
import { useNow } from '../hooks/useNow';
import { useParentalLocksState } from '../hooks/useParentalLocks';
import { useRemoteBridge } from '../hooks/useRemoteBridge';
import { useShortEpgEnabled } from '../hooks/useShortEpg';
import { useStalkerPreviews } from '../hooks/useStalkerPreviews';
import { displayChannelName, plainChannelName } from '../lib/channelName';
import { canCatchUp } from '../lib/epgTime';
import { filterByName } from '../lib/groupFilter';
import { groupRegions, readRegion, regionLabel, writeRegion } from '../lib/groupRegion';
import { playCatchup, playChannel } from '../lib/playback';
import { channelAt, type LiveShared } from '../page/channelView';
import { EmptyList, type EmptyReason } from '../page/EmptyList';
import { FindView, type FindPlace } from '../page/FindView';
import { GroupView } from '../page/GroupView';
import { readLayout, writeLayout, type LiveLayout } from '../page/layout';
import { LiveBlocks, LiveBlocksSkeleton, type GroupReading } from '../page/LiveBlocks';
import { LiveHero, LiveHeroSkeleton } from '../page/LiveHero';
import { listIdOf, LiveTools } from '../page/LiveTools';
import { ListView } from '../page/ListView';
import { ProgramsSheet } from '../page/ProgramsSheet';
import { useChannelNow } from '../page/useChannelNow';
import { useFavoriteToggles } from '../page/useFavoriteToggles';
import { useFind } from '../page/useFind';
import { useGroupVisibility } from '../page/useGroupVisibility';
import { useHeroChannel } from '../page/useHeroChannel';
import { useLiveMenus } from '../page/useLiveMenus';
import { useNumberZap } from '../page/useNumberZap';
import { DigitOsd } from './DigitOsd';
import { EpgMappingDialog } from './EpgMappingDialog';
import { ManageCategoriesDialog } from './ManageCategoriesDialog';
import { PageNote } from './PageNote';
import { QualityFilterBar, useLiveQuality } from './QualityFilterButton';

const NO_REF: ItemRef = { sourceId: '', contentType: 'live', itemId: '' };
const NO_REFS: readonly ItemRef[] = [];
const NO_GROUPS: readonly Category[] = [];
const NO_LISTS: readonly never[] = [];

/** What of the player's concerns this page: a live channel or station of `sourceId`, or of the open list. */
function liveRefOn(source: PlayerSource | undefined, sourceId: string, ofList: boolean): ItemRef | undefined {
  const ref = source?.ref;
  return ref && (ofList || ref.sourceId === sourceId) && (ref.contentType === 'live' || ref.contentType === 'radio') ? ref : undefined;
}

/**
 * The groups the page shows, taken from the `includeHidden` answer so it asks once, not twice for
 * the same rows. It matches `catalog.categories` without `includeHidden`: no hidden groups, and no
 * groups that hidden channels left empty. The core marks those with `emptiedByEdits`, so a group
 * the provider ships empty still shows. An older core does not send the flag; then, while the
 * source has hidden channels, every group with no channels is left out.
 */
export function shownGroups(all: readonly Category[], channelsHidden: boolean): Category[] {
  return all.filter((c) => !c.hidden && !(c.emptiedByEdits ?? (channelsHidden && c.itemCount === 0)));
}

/** The guide's address for a source, opened on a group at a channel's row. */
export function guideLink(sourceId: string, categoryId?: string, focusItemId?: string): string {
  const q = new URLSearchParams({ source: sourceId });
  if (categoryId) q.set('category', categoryId);
  if (focusItemId) q.set('focus', focusItemId);
  return `/epg?${q.toString()}`;
}

/** Live TV, and with `mode="radio"` the source's stations: one channel at the top, and all of them under it. */
export function LivePage({ mode = 'live' }: { mode?: 'live' | 'radio' }) {
  const { t, i18n } = useTranslation('live');
  const { language } = i18n;
  const { toast } = useToast();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const location = useLocation();
  const params = useParams();
  const [searchParams] = useSearchParams();
  const sourceId = params.sourceId ?? '';
  const radio = mode === 'radio';
  const contentType: ContentType = radio ? 'radio' : 'live';
  // A group's id, or one of the page's own views or the user's lists under an id of their own.
  const opened = (radio ? searchParams.get('category') : params.categoryId) ?? undefined;
  const view = liveViewOf(opened);
  const listId = radio ? undefined : listIdOf(opened);
  const groupId = view || listId !== undefined ? undefined : opened;
  const now = useNow(30_000);
  const { stripCountryPrefix: strip, epgOffsetMinutes: offset } = useDisplayPrefs();
  const [layout, setLayout] = useState(readLayout);
  const onLayout = useCallback((next: LiveLayout) => {
    writeLayout(next);
    setLayout(next);
  }, []);

  // ---- the source and its groups ---------------------------------------------
  const source = useRpcQuery('sources.get', { id: sourceId }, { enabled: !!sourceId });
  const settings = useRpcQuery('settings.get', undefined);
  const sources = useVisibleSources().data;
  // A list's channels come from any source; this page's own one may be left out of the visible ones.
  const own = source.data;
  const sourceOf = useCallback((id: string): Source | undefined => (own?.id === id ? own : sources?.find((s) => s.id === id)), [own, sources]);
  const kind = own?.id === sourceId ? own.kind : undefined;
  const allGroups = useRpcQuery('catalog.categories', categoriesArgs(sourceId, contentType), { enabled: !!sourceId });
  const channelsHidden = (useHiddenChannelCount(sourceId) ?? 0) > 0;
  const groups = useMemo(() => (allGroups.data ? shownGroups(allGroups.data, channelsHidden) : undefined), [allGroups.data, channelsHidden]);
  const group = useMemo(() => allGroups.data?.find((c) => c.id === groupId), [allGroups.data, groupId]);
  const lists = useLists();
  const visibility = useGroupVisibility(sourceId, contentType);
  // The region picked in the Groups panel narrows the groups everywhere on the page.
  const regionScope = `${sourceId}:${contentType}`;
  const [picks, picked] = useReducer((n: number) => n + 1, 0);
  const regions = useMemo(() => groupRegions((groups ?? NO_GROUPS).map((c) => c.name)), [groups]);
  const region = useMemo(() => {
    const tag = readRegion(regionScope);
    return tag && regions.some((r) => r.tag === tag) ? tag : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- picks: one was stored
  }, [regionScope, regions, picks]);
  const onRegion = useCallback(
    (tag: string | null) => {
      writeRegion(regionScope, tag);
      picked();
    },
    [regionScope],
  );
  const inRegion = useMemo(() => (groups ? filterByName(groups, (c) => c.name, '', region, (c) => c.id === groupId) : undefined), [groups, region, groupId]);
  const filled = useMemo(() => inRegion?.filter((c) => c.itemCount > 0), [inRegion]);
  // The bar's Guide opens on the source browsed here.
  useEffect(() => rememberGuideSource(sourceId), [sourceId]);

  const hrefFor = useCallback(
    (id?: string) => {
      const page = `/s/${encodeURIComponent(sourceId)}/${radio ? 'radio' : 'live'}`;
      if (!id) return page;
      return radio ? `${page}?category=${encodeURIComponent(id)}` : `${page}/${encodeURIComponent(id)}`;
    },
    [radio, sourceId],
  );
  const find = useFind(`${sourceId}|${opened ?? ''}`, (location.state as { liveSearch?: string } | null)?.liveSearch);

  // ---- what plays ------------------------------------------------------------
  const playerSource = usePlayerStore((s) => s.source);
  const ofList = usePlayerStore((s) => listId !== undefined && s.zapContext?.listId === listId);
  // PageUp and PageDown are channel up and down while a live channel plays in the app.
  const zapKeys = usePlayerStore((s) => !!s.source && s.mode !== 'external' && canZap(s));
  const playingRef = liveRefOn(playerSource, sourceId, ofList);
  const playingKey = playingRef ? itemKey(playingRef) : null;
  // The marks follow every channel a zap passes; what is asked about one follows the channel it
  // stops on, so eight quick presses ask for one channel's details, not eight.
  const [settled, setSettled] = useState(() => (isPendingZap(playerSource) ? undefined : playerSource));
  if (settled !== playerSource && !isPendingZap(playerSource)) setSettled(playerSource);
  const settledRef = liveRefOn(settled, sourceId, ofList);
  const settledItem = useRpcQuery('catalog.item', { ref: settledRef ?? NO_REF }, { enabled: !!settledRef, staleTime: 5 * 60_000 });
  const playingChannel = settledRef ? (settledItem.data as Channel | undefined) : undefined;
  const playingNumber = playingChannel && playingRef && sameRef(playingChannel.ref, playingRef) ? playingChannel.number : undefined;

  const queryClient = useQueryClient();
  const play = useCallback(
    (channel: Channel, nowNext?: EpgNowNext, order?: Partial<ZapContext>) => {
      // By the channel's own source: one left on screen from the source before would play as the wrong kind.
      const from = sourceOf(channel.ref.sourceId);
      if (!from) return;
      // The row is what the catalog answers for it: the player and this page find it instead of asking again.
      const row = rpcKey('catalog.item', { ref: channel.ref });
      if (channel.categoryId && queryClient.getQueryData(row) === undefined) queryClient.setQueryData(row, channel);
      playChannel(channel, from.kind, nowNext?.now?.title, displayChannelName(channel.name, strip))
        .then(() => {
          if (order && sameRef(usePlayerStore.getState().source?.ref, channel.ref)) usePlayerStore.setState({ zapContext: { sourceId: channel.ref.sourceId, ...order } });
        })
        .catch((err: unknown) => toast({ title: t('playFailed', { name: plainChannelName(channel.name, strip) }), description: errorDescription(err), variant: 'error' }));
    },
    [sourceOf, strip, t, toast, queryClient],
  );
  // From the favorites and from a list, channel up and down walk those, in their order.
  const playFavorite = useCallback((channel: Channel, nowNext?: EpgNowNext) => play(channel, nowNext, { favorites: { sourceId: channel.ref.sourceId } }), [play]);
  const playListed = useCallback((channel: Channel, nowNext?: EpgNowNext) => play(channel, nowNext, { listId }), [play, listId]);
  const playPlain = useCallback((channel: Channel) => play(channel), [play]);
  useEffect(() => {
    if (!sourceId) return;
    const { zapContext } = usePlayerStore.getState();
    // Back on the favorites or the list it was started from: the order stands.
    if (listId !== undefined ? zapContext?.listId === listId : view === 'favorites' && zapContext?.favorites) return;
    // Recently watched only says where the player's way back leads: its own order changes with every play.
    usePlayerStore.setState({ zapContext: { sourceId, ...(groupId ? { categoryId: groupId } : view === 'recent' ? { view: 'recent' } : undefined) } });
  }, [sourceId, groupId, view, listId]);

  const number = useNumberZap({ sourceId, radio, play: playPlain });

  // ---- the channel at the top ------------------------------------------------
  const { locks, pending: locksPending } = useParentalLocksState(sourceId, contentType);
  const top = useHeroChannel({ sourceId, contentType, playing: settledRef, groups, now, epgOffsetMinutes: offset });
  const topRef = top.channel?.ref;
  const topKind = topRef && sourceOf(topRef.sourceId)?.kind;
  const topNow = useChannelNow(topRef, { kind: topKind, now, offsetMinutes: offset });
  // The first time, its words wait for what is on: a name that turns into a title a moment later reads as two channels.
  const topReady = useRef(false);
  if (topNow.known && !locksPending) topReady.current = true;
  const playingTop = !!settled && sameRef(settled.ref, topRef);
  // What is on the playing channel, told to a phone that is its remote.
  const playingNow = playingTop ? topNow.nowNext : undefined;
  const topArchive = useMemo(() => {
    if (!settled || settled.isLive || !playingTop) return undefined;
    const { catchupProgramStart: start, durationSeconds, catchupProgramSeconds, subtitle, title } = settled;
    // An archive that plays on into what followed has no length of its own, but the programme has.
    const seconds = durationSeconds ?? catchupProgramSeconds;
    const program: EpgProgram | undefined =
      start && seconds ? { channelId: '', start, end: new Date(Date.parse(start) + seconds * 1000).toISOString(), title: subtitle ?? title } : undefined;
    return { title: subtitle ?? title, program };
  }, [settled, playingTop]);
  const saved = !radio && !playingTop && top.channel ? catchupResumeFor(top.channel.ref) : null;
  const resume = saved && top.channel && canCatchUp(saved.program, top.channel, topKind, now) ? saved : null;

  // ---- favorites and menus -----------------------------------------------------
  const hearts = useFavoriteToggles(strip);
  const topFavorite = useRpcQuery('favorites.contains', { refs: topRef ? [topRef] : [] }, { enabled: !!topRef });
  const recording = useRecordDialogs(now);
  const [programsOf, setProgramsOf] = useState<Channel | null>(null);
  const programsHidden = useLockedAway(programsOf?.ref);
  const [mapping, setMapping] = useState<Channel | null>(null);
  const [managing, setManaging] = useState(false);
  const openManage = useCallback(() => setManaging(true), []);
  const guideHref = useCallback((id: string | undefined, channel?: Channel) => guideLink(channel?.ref.sourceId ?? sourceId, id, channel?.ref.itemId), [sourceId]);
  const onHideGroup = useCallback(
    async (of: Category) => {
      if ((await visibility.hide(of)) && of.id === groupId) void navigate(hrefFor(), { state: { keepScroll: true } });
    },
    [visibility, groupId, navigate, hrefFor],
  );
  const { openChannel, openGroup, openList, menus } = useLiveMenus({
    sourceId,
    contentType,
    sourceOf,
    now,
    offset,
    strip,
    locked: (channel) => locksPending || locks.channelLocked(channel),
    play: playPlain,
    toggleFavorite: hearts.toggle,
    onPrograms: setProgramsOf,
    onMapGuide: setMapping,
    recording,
    guideHref,
    onHideGroup: (of) => void onHideGroup(of),
    onManage: openManage,
  });

  // ---- what every list on the page shares --------------------------------------
  const live = useMemo(
    (): LiveShared => ({
      t,
      language,
      separator: listSeparator(language),
      now,
      offset,
      strip,
      playing: playingKey,
      openOnDoubleClick: settings.data?.openStreamOnDoubleClick ?? false,
      locksPending,
      locked: (channel) => locks.channelLocked(channel),
      kind: (channel) => sourceOf(channel.ref.sourceId)?.kind,
      favorite: hearts.favorite,
      play,
      toggleFavorite: hearts.toggle,
      openMenu: openChannel,
    }),
    [t, language, now, offset, strip, playingKey, settings.data?.openStreamOnDoubleClick, locksPending, locks, sourceOf, hearts, play, openChannel],
  );
  const liveFavorites = useMemo((): LiveShared => ({ ...live, allFavorites: true, play: playFavorite }), [live, playFavorite]);
  const favorites = useMemo(() => ({ id: LIVE_VIEW_ID.favorites, title: t('favoritesGroup'), live: liveFavorites }), [t, liveFavorites]);
  const shortEpg = useShortEpgEnabled(kind);
  // Asks for nothing itself: it hears whether the portal answers the lists, and asks again for all of them.
  const portal = useStalkerPreviews(sourceId, kind === 'stalker', NO_REFS, now);
  const reading = useMemo((): GroupReading => ({ sourceId, radio, now, epgOffsetMinutes: offset, stalkerEpg: kind === 'stalker', shortEpg }), [sourceId, radio, now, offset, kind, shortEpg]);
  const format = numberFormat(intlLocale(language));
  const countLabel = useCallback((count: number) => t(radio ? 'stationCount' : 'channelCount', { count, formatted: format.format(count) }), [t, radio, format]);
  const seeAllLabel = useCallback((count: number) => t('seeAllCount', { total: format.format(count) }), [t, format]);
  const onGroupMenu = useMemo(() => group && ((pos: { x: number; y: number }) => openGroup(pos, group)), [group, openGroup]);
  const quality = useLiveQuality();
  const filtering = !radio && quality.filtering;
  const qualityNote = useMemo(() => (filtering ? <QualityFilterBar quality={quality} /> : null), [filtering, quality]);
  const emptyList = useCallback(
    (reason: EmptyReason) => <EmptyList reason={reason} sourceId={sourceId} radio={radio} allHref={hrefFor()} quality={quality} onManage={openManage} />,
    [sourceId, radio, hrefFor, quality, openManage],
  );
  const shared = { layout, live: view === 'favorites' ? liveFavorites : live, playingRef, playingNumber, zapKeys };

  // ---- the page's keys and commands --------------------------------------------
  const [panelOpen, setPanelOpen] = useState(false);
  const closePanel = useCallback(() => setPanelOpen(false), []);
  const togglePanel = useCallback(() => setPanelOpen((open) => !open), []);
  const area = t('shortcutArea');
  useShortcut(
    'mod+b',
    (e) => {
      e.preventDefault();
      togglePanel();
    },
    { description: t('shortcutToggleSidebar'), area },
  );
  useShortcut(
    'digit',
    (e) => {
      if (!e.ctrlKey && !e.metaKey && !e.altKey) number.digit(e.key);
    },
    { description: t('shortcutDigits'), area },
  );
  useEffect(
    () =>
      registerCommands([
        { id: 'live.toggleSidebar', title: t('shortcutToggleSidebar'), group: area, shortcut: 'mod+b', run: togglePanel },
        { id: 'live.manageGroups', title: t('manageCategories'), group: area, keywords: ['hide', 'categories'], run: openManage },
      ]),
    [t, area, togglePanel, openManage],
  );
  // `l`, F2 and Shift+Delete act on the channel the keyboard is on. It is read when the key is
  // pressed: focus that a closing dialog hands back sends no event to track.
  const focusedChannel = useCallback(() => channelAt(document.activeElement)?.channel, []);
  useAddToListShortcut(undefined, focusedChannel);
  useChannelEditShortcuts(focusedChannel);
  // Their dialogs' code, fetched while the page rests, so the first one opens at once.
  useEffect(() => {
    const warm = () => void preloadChannelEditDialogs();
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(warm, { timeout: 3000 });
      return () => cancelIdleCallback(id);
    }
    const id = setTimeout(warm, 1000);
    return () => clearTimeout(id);
  }, []);

  const zap = useChannelZap();
  useRemoteBridge({
    sourceId,
    sourceName: own?.name,
    up: zap.up,
    down: zap.down,
    selectNumber: number.select,
    selectRef: (ref) => void rpc('catalog.item', { ref }).then((item) => play(item as Channel), () => undefined),
    current: playingChannel,
    currentName: playingChannel ? displayChannelName(playingChannel.name, strip) : undefined,
    currentNowNext: playingNow,
  });

  // ---- searching ----------------------------------------------------------------
  const { words } = find;
  const typedNumber = /^\d{1,5}$/.test(words) ? Number(words) : 0;
  const byNumber = useRpcQuery('catalog.channelByNumber', { sourceId, number: typedNumber, contentType }, { enabled: !!sourceId && typedNumber > 0, staleTime: 60_000 });
  const numbered = byNumber.data ?? undefined;
  // The first words typed wait for their channels, a moment, with the ones that were there: no placeholders flash by.
  const [finding, setFinding] = useState(!!words);
  const firstHits = useRpcQuery('catalog.channels', channelPageArgs({ sourceId, radio, search: words }, 0), { enabled: !!sourceId && !!words && !finding });
  if (finding ? !words : words && !firstHits.isPending && !(typedNumber > 0 && byNumber.isPending)) setFinding(!finding);
  const found = finding ? words : '';
  const [narrowed, setNarrowed] = useState(false);
  if (!words && narrowed) setNarrowed(false);
  const place = useMemo((): FindPlace | null => {
    if (view) return { label: t(view === 'favorites' ? 'favoritesGroup' : radio ? 'recentStationsGroup' : 'recentGroup'), groupId: undefined, view };
    return group ? { label: plainChannelName(group.name, false), groupId: group.id, view: undefined } : null;
  }, [view, group, radio, t]);
  const listArea = useRef<HTMLDivElement>(null);
  /** The words typed are on their way to the list: the keyboard goes to it when they arrive. */
  const toList = useRef(false);
  const focusList = useCallback(() => listArea.current?.querySelector<HTMLElement>('[data-testid="channel-list"] [data-row-index][tabindex="0"]')?.focus(), []);
  const leaveField = useCallback(() => {
    if (find.commit() || find.words !== found) toList.current = true;
    else focusList();
  }, [find, found, focusList]);
  const typeWords = useCallback(
    (value: string) => {
      toList.current = false;
      find.type(value);
    },
    [find],
  );
  // Groups typed into the panel's field that are channels: the page's own field takes the words.
  const searchChannels = useCallback(
    (q: string) => {
      setPanelOpen(false);
      find.put(q);
      find.field.current?.focus();
    },
    [find],
  );

  // What is in the list changes under tools that are held at the top: it starts right under them.
  const showing = `${sourceId}|${opened ?? ''}|${found}`;
  const showed = useRef(showing);
  useLayoutEffect(() => {
    if (showed.current === showing) return;
    showed.current = showing;
    const list = listArea.current;
    if (navigationType !== 'POP' && list?.parentElement?.querySelector(':scope > [data-page-tools][data-stuck]')) list.scrollIntoView({ block: 'start' });
  }, [showing, navigationType]);

  const makeRoom = useCallback(() => {
    const smooth = !motionOff();
    listArea.current?.scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'auto' });
    return smooth;
  }, []);

  // ---- the page -------------------------------------------------------------------
  const title = radio ? t('radio') : t('liveTv');
  const noRadio = radio && !!own && (own.radioCount ?? 0) === 0 && groups?.length === 0 && !found && !opened;
  const failed = !!source.error && !own;
  const hasTop = !failed && !noRadio && (!!top.channel || top.pending);
  useShellHeader({ title, bare: hasTop }, [title, hasTop]);
  const parental = useParentalStatus().data;
  const locksHide = !!parental && hidesContent(parental);
  const heading = <h1 className="sr-only">{title}</h1>;
  if (failed) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        {heading}
        <ErrorState error={source.error} title={t('channelsLoadFailed')} onRetry={() => void source.refetch()} />
      </div>
    );
  }
  if (noRadio && !locksHide) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center" data-testid="radio-page">
        {heading}
        <EmptyState
          icon={<Radio size={24} />}
          title={t('noStations')}
          action={
            <Link to={`/s/${encodeURIComponent(sourceId)}/live`} className={buttonClass('primary')}>
              {t('liveTv')}
            </Link>
          }
        />
      </div>
    );
  }

  const sourceCount = own ? (radio ? (own.radioCount ?? 0) : own.channelCount) : 0;
  const emptySource = (): EmptyReason => {
    if (filtering && sourceCount > 0) return 'quality';
    if (allGroups.data?.some((c) => c.hidden)) return 'allHidden';
    return locksHide && (sourceCount > 0 || !!allGroups.data?.length) ? 'locked' : 'source';
  };

  let body;
  // Whether the quality filter is named over what follows: one list does it itself, once it is known not to be empty.
  let noted = filtering;
  if (found) {
    body = <FindView {...shared} live={live} reading={reading} words={found} numbered={numbered} place={place} onlyHere={narrowed} onOnlyHere={setNarrowed} countLabel={countLabel} onClear={find.clear} toList={toList} />;
  } else if (listId !== undefined) {
    noted = false;
    body = (
      <ListView
        {...shared}
        listId={listId}
        list={lists.data?.find((l) => l.id === listId)}
        pending={lists.isPending}
        epgOffsetMinutes={offset}
        allHref={hrefFor()}
        quality={quality}
        playListed={playListed}
        countLabel={countLabel}
        note={qualityNote}
        onListMenu={openList}
      />
    );
  } else if (view || groupId) {
    noted = false;
    const gone = !!groupId && !!groups && !groups.some((c) => c.id === groupId);
    body = (
      <GroupView
        {...shared}
        reading={reading}
        view={view}
        groupId={groupId}
        title={place?.label && view ? place.label : (group?.name ?? '')}
        provided={!view}
        locked={!!groupId && locks.categoryLocked(groupId)}
        expected={group?.itemCount}
        countLabel={countLabel}
        onMenu={onGroupMenu}
        note={qualityNote}
        emptyFor={filtering ? 'quality' : (view ?? (gone ? 'groupGone' : 'group'))}
        emptyList={emptyList}
      />
    );
  } else if (allGroups.error && !groups) {
    body = <ErrorState error={allGroups.error} title={t('groupsLoadFailed')} onRetry={() => void allGroups.refetch()} />;
  } else if (!filled) {
    body = <LiveBlocksSkeleton layout={layout} />;
  } else if (filled.length === 0) {
    noted = false;
    body = emptyList(emptySource());
  } else if (filled.length === 1 && !region) {
    // One group is all there is: its channels are the page's.
    noted = false;
    body = (
      <GroupView
        {...shared}
        reading={reading}
        view={undefined}
        groupId={undefined}
        title={t(radio ? 'allStations' : 'allChannels')}
        expected={filled[0]!.itemCount}
        countLabel={countLabel}
        note={qualityNote}
        emptyFor={emptySource()}
        emptyList={emptyList}
      />
    );
  } else {
    body = (
      <LiveBlocks
        {...shared}
        reading={reading}
        groups={filled}
        favorites={favorites}
        hrefFor={hrefFor}
        seeAllLabel={seeAllLabel}
        countLabel={countLabel}
        onGroupMenu={openGroup}
        groupLocked={locks.categoryLocked}
      />
    );
  }

  // Named where its groups are what is on show.
  const onlyRegion = opened || found ? null : region;
  const topLocked = !!top.channel && (locks.channelLocked(top.channel) || locksPending);
  const topFavored = !!top.channel && hearts.favorite(top.channel, (topFavorite.data?.length ?? 0) > 0);
  return (
    <div className="relative isolate flex flex-col pb-16" data-testid={radio ? 'radio-page' : 'live-page'}>
      {heading}
      {top.channel && topReady.current ? (
        <LiveHero
          channel={top.channel}
          kind={topKind}
          on={locksPending ? { nowNext: undefined, pending: true } : topNow}
          archive={topLocked ? topArchive && { title: plainChannelName(top.channel.name, strip), program: undefined } : topArchive}
          resume={
            resume
              ? topLocked
                ? { title: undefined, label: t('resumeChannel', { name: plainChannelName(top.channel.name, strip) }) }
                : { title: resume.program.title, label: t('idleCatchupAt', { title: resume.program.title, count: Math.max(1, Math.round(resume.positionSeconds / 60)) }) }
              : undefined
          }
          favorite={topFavored}
          locked={topLocked && !locksPending}
          now={now}
          offset={offset}
          strip={strip}
          recording={recording}
          onWatch={() => play(top.channel!, topLocked ? undefined : topNow.nowNext)}
          onCatchUp={(program) => startCatchUp(program, 0)}
          onResume={() => resume && startCatchUp(resume.program, resume.positionSeconds)}
          onFavorite={() => hearts.toggle(top.channel!, topFavored)}
          onPrograms={() => setProgramsOf(top.channel!)}
          onMenu={(pos) => openChannel(pos, { channel: top.channel!, nowNext: topNow.nowNext, favorite: topFavored })}
        />
      ) : (
        hasTop && <LiveHeroSkeleton radio={radio} />
      )}
      <LiveTools
        radio={radio}
        sourceId={sourceId}
        sources={sources ?? NO_LISTS}
        source={own}
        // One group is all channels under another name: it has a chip only while it is the one open.
        groups={(groups?.length === 1 && groups[0]!.id !== opened ? undefined : inRegion) ?? NO_GROUPS}
        lists={radio ? NO_LISTS : (lists.data ?? NO_LISTS)}
        activeId={opened}
        searching={!!found}
        hrefFor={hrefFor}
        onChoose={find.clear}
        find={{ value: find.typed, ref: find.field, onChange: typeWords, onLeave: leaveField }}
        quality={quality}
        layout={layout}
        onLayout={onLayout}
        onListMenu={openList}
        panel={{
          open: panelOpen,
          onClose: closePanel,
          onToggle: togglePanel,
          sourceId,
          radio,
          groups: allGroups.data,
          error: allGroups.error,
          onRetry: () => void allGroups.refetch(),
          activeId: opened,
          hrefFor,
          isHidden: visibility.isHidden,
          onShow: visibility.show,
          isLocked: locks.categoryLocked,
          onMenu: openGroup,
          onManage: openManage,
          regions,
          region,
          onRegion,
          onSearchChannels: searchChannels,
          onMakeRoom: makeRoom,
        }}
      />
      {/* While the tools hold at the top, or are brought there for the panel, the page stays long enough
          for them to: a short group does not pull the hero back in. Scrolled to, it starts just under them:
          the 12px the scroller keeps clear besides (Tools) would let go of them. */}
      <div
        ref={listArea}
        aria-busy={words !== found || undefined}
        className={cn('min-w-0 -scroll-mt-[14px] motion-safe:transition-opacity [[data-stuck]~&]:min-h-[calc(100dvh-10rem)]', panelOpen && 'sm:min-h-[calc(100dvh-10rem)]', words !== found && 'opacity-60')}
      >
        {(onlyRegion || noted || portal.unavailable) && (
          <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 px-(--page-gutter) pt-3">
            {onlyRegion && (
              <PageNote testId="live-region-note" action={t('regionShowAll')} onAction={() => onRegion(null)}>
                {t('regionOnly', { region: regionLabel(onlyRegion, intlLocale(language)) })}
              </PageNote>
            )}
            {noted && qualityNote}
            {portal.unavailable && (
              <PageNote role="status" testId="guide-unavailable" action={t('retry')} onAction={portal.retry}>
                {t('portalGuideUnavailable')}
              </PageNote>
            )}
          </div>
        )}
        {body}
      </div>

      <DigitOsd state={number.readout} />
      <ProgramsSheet
        // Until the lock list is in it can neither name programmes nor say that the channel is locked.
        channel={locksPending || programsHidden ? null : programsOf}
        kind={programsOf ? sourceOf(programsOf.ref.sourceId)?.kind : undefined}
        locked={!!programsOf && locks.channelLocked(programsOf)}
        now={now}
        guideHref={programsOf ? guideHref(programsOf.categoryId || undefined, programsOf) : ''}
        from={location.pathname + location.search}
        onClose={() => setProgramsOf(null)}
        onWatch={play}
        onMapGuide={setMapping}
      />
      {menus}
      {recording.dialogs}
      <OnceOpen open={managing}>
        <ManageCategoriesDialog open={managing} onClose={() => setManaging(false)} sourceId={sourceId} contentType={contentType} />
      </OnceOpen>
      <OnceOpen open={mapping !== null}>
        <EpgMappingDialog channel={mapping} onClose={() => setMapping(null)} />
      </OnceOpen>
    </div>
  );

  function startCatchUp(program: EpgProgram, positionSeconds?: number): void {
    const channel = top.channel;
    if (!channel || !topKind) return;
    playCatchup(channel, topKind, program, Date.now(), displayChannelName(channel.name, strip), positionSeconds).catch((err: unknown) =>
      toast({ title: t('catchupFailed'), description: errorDescription(err), variant: 'error' }),
    );
  }
}

/** A dialog's place: empty until it first opens, and kept from then on for its way out. */
function OnceOpen({ open, children }: { open: boolean; children: ReactNode }) {
  const [used, setUsed] = useState(false);
  if (open && !used) setUsed(true);
  return used || open ? children : null;
}
