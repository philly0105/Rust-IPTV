import { useQueryClient } from '@tanstack/react-query';
import { CalendarClock, ChevronDown, EyeOff, Heart, History, ListPlus, ListTree, Lock, PanelLeftClose, PanelLeftOpen, Radio as RadioIcon, Search, SlidersHorizontal, Tv, X } from 'lucide-react';
import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';

import { categoriesArgs } from '@/api/bootPrefetch';
import { invalidate, rpcKey, useRpcQuery } from '@/api/query';
import { rpc } from '@/api/transport';
import {
  itemKey,
  sameRef,
  type Category,
  type Channel,
  type ContentType,
  type EpgNowNext,
  type ItemKey,
  type ItemRef,
  type PlayerSource,
} from '@/api/types';

import { Button, buttonClass, cn, EmptyState, ErrorState, IconButton, SearchInput, useRowHeight, useToast, errorDescription } from '@/ui';
import { PlayerStage, useChannelZap, usePlayerStore } from '@/features/player';
import { canZap, isPendingZap } from '@/features/player/store';
import { catchupResumeFor } from '@/features/player/catchupResume';
import { hideZapBanner } from '@/features/player/zapBanner';
import { preloadChannelEditDialogs, useChannelEditShortcuts, useHiddenChannelCount } from '@/features/channeledit';
import { toggleFavoriteWithUndo } from '@/features/library/lib/favoriteToggle';
import { ListsSidebarSection, openAddGroupToList, useAddToListShortcut } from '@/features/lists';
import { requestPin } from '@/features/parental/gate';
import { useLockMenuItems } from '@/features/parental/lockMenu';
import { applyStatus, hidesContent, useParentalStatus } from '@/features/parental/status';
import { registerCommands, useShell, useShortcut } from '@/shell';
import { SearchEverythingLink } from '@/shell/SearchEverythingLink';
import { useVisibleSources } from '@/shell/useVisibleSources';
import { intlLocale } from '@/lib/intl';
import { channelMenuHeader, useChannelMenuItems } from '../hooks/useChannelMenuItems';
import { useDigitEntry } from '../hooks/useDigitEntry';
import { useDisplayPrefs } from '../hooks/useDisplayPrefs';
import { useFitsWidth } from '../hooks/useFitsWidth';
import { useSearchFit } from '../hooks/useSearchFit';
import { useLastChannel } from '../hooks/useLastChannel';
import { useListEngaged } from '../hooks/useListEngaged';
import { LIVE_VIEW_ID, liveViewOf, useLiveViewChannels } from '../hooks/useLiveViewChannels';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useNow } from '../hooks/useNow';
import { usePagedChannels } from '../hooks/usePagedChannels';
import { useParentalLocksState } from '../hooks/useParentalLocks';
import { STALKER_RIBBON_LIMIT } from '../hooks/useChannelPrograms';
import { usePortalEpg } from '../hooks/usePortalEpg';
import { useRemoteBridge } from '../hooks/useRemoteBridge';
import { useShortEpg, useShortEpgEnabled } from '../hooks/useShortEpg';
import { displayChannelName, plainChannelName } from '../lib/channelName';
import { groupRegions, readRegion } from '../lib/groupRegion';
import { nowNextFrom, preferNowNext } from '../lib/epgMerge';
import { canCatchUp, MINUTE } from '../lib/epgTime';
import { playCatchup, playChannel } from '../lib/playback';
import { needsFallback } from '../lib/shortEpg';
import { rememberGuideSource } from '../guide/lastSource';
import { CategorySidebar } from './CategorySidebar';
import { ChannelLogo, ChannelName } from './ChannelLogo';
import { ChannelList } from './ChannelList';
import { CHANNEL_ROW_HEIGHT, CHANNEL_ROW_SPACING, NUMBER_WIDTH, RowSkeleton } from './ChannelRow';
import { ContextMenu, type MenuEntry } from './ContextMenu';
import { DigitOsd, type ZapFeedback } from './DigitOsd';
import { EpgMappingDialog } from './EpgMappingDialog';
import { EpgRibbon, ribbonPlayback } from './EpgRibbon';
import { HiddenChannelsButton } from './HiddenChannelsButton';
import { LiveStageColumn } from './LiveStageColumn';
import { ManageCategoriesDialog } from './ManageCategoriesDialog';
import { QualityEmptyState, QualityFilterBar, QualityFilterButton, useLiveQuality } from './QualityFilterButton';
import { StageIdle } from './StageIdle';

const SIDEBAR_KEY = 'live.sidebarCollapsed';
/**
 * The page width, in rem, under which the groups leave their column for the drawer, whatever the
 * window's width. The stage is the point of the page: the column comes in only where the picture
 * keeps about 580 px beside it (79rem, 1185 px at 100 %: 225 px of groups, 32 % for the list).
 * At 66rem a 1280 or 1366 px laptop beside the expanded rail watched a 477 to 535 px picture
 * while the groups took the room; now they get the drawer and a 700 to 760 px picture, and the
 * column starts at a 1440 px window (about 1185 px beside the icon rail).
 */
export const GROUPS_COLUMN_MIN_REM = 79;
const EMPTY_REF: ItemRef = { sourceId: '', contentType: 'live', itemId: '' };
/**
 * Typing pauses this long before the list searches. `catalog.channels` answers a 20k list in
 * 5-17 ms, so the wait is almost all of the time to results: short, and the old rows stay up
 * meanwhile (keepPrevious), so typing never flashes a skeleton (L2-live-2).
 */
export const SEARCH_DEBOUNCE_MS = 90;

/** The index of the channel row `el` is in, if any. */
function rowIndexOf(el: EventTarget | null): number | null {
  const row = el instanceof Element ? el.closest<HTMLElement>('[data-testid="channel-list"] [data-row-index]') : null;
  const i = row ? Number(row.dataset.rowIndex) : NaN;
  return Number.isInteger(i) ? i : null;
}

/** The ref of `source` when it is a live channel or station of `sourceId`. */
function liveRefOn(source: PlayerSource | undefined, sourceId: string): ItemRef | undefined {
  const ref = source?.ref;
  return ref && ref.sourceId === sourceId && (ref.contentType === 'live' || ref.contentType === 'radio') ? ref : undefined;
}

/**
 * The groups the sidebar lists, taken from the `includeHidden` answer so the page asks once, not
 * twice for the same rows (L3-perf-desktop-7). It matches `catalog.categories` without
 * `includeHidden`: no hidden groups, and no groups that hidden channels left empty (C2). The core
 * marks those with `emptiedByEdits`, so a group the provider ships empty still shows. An older core
 * does not send the flag; then, while the source has hidden channels, every group with no channels
 * is left out.
 */
export function shownGroups(all: readonly Category[], channelsHidden: boolean): Category[] {
  return all.filter((c) => !c.hidden && !(c.emptiedByEdits ?? (channelsHidden && c.itemCount === 0)));
}

const MemoRibbon = memo(EpgRibbon);
const MemoStageColumn = memo(LiveStageColumn);
const MemoChannelList = memo(ChannelList);
const MemoListsSection = memo(ListsSidebarSection);
const MemoHiddenChannels = memo(HiddenChannelsButton);
const MemoSidebar = memo(CategorySidebar);
const MemoManageDialog = memo(ManageCategoriesDialog);
const MemoMappingDialog = memo(EpgMappingDialog);
const MemoContextMenu = memo(ContextMenu);

export function LivePage({ mode = 'live' }: { mode?: 'live' | 'radio' }) {
  const { t, i18n } = useTranslation('live');
  const fmt = useMemo(() => new Intl.NumberFormat(intlLocale(i18n.language)), [i18n.language]);
  const { toast } = useToast();
  const params = useParams();
  const [searchParams] = useSearchParams();
  const sourceId = params.sourceId ?? '';
  const isRadio = mode === 'radio';
  const routeCategory = (isRadio ? searchParams.get('category') : params.categoryId) ?? undefined;
  // LG-12: Favorites and Recently watched are pinned groups with their own ids in the route.
  const liveView = liveViewOf(routeCategory);
  const categoryId = liveView ? undefined : routeCategory;
  const contentType: ContentType = isRadio ? 'radio' : 'live';
  const now = useNow(30_000);
  const prefs = useDisplayPrefs();

  // ---- data ---------------------------------------------------------------
  const source = useRpcQuery('sources.get', { id: sourceId }, { enabled: !!sourceId });
  const settings = useRpcQuery('settings.get', undefined);
  const allCategories = useRpcQuery('catalog.categories', categoriesArgs(sourceId, contentType), { enabled: !!sourceId });
  // The query behind "Hidden channels  n" with the pinned views: no request of its own.
  const channelsHidden = (useHiddenChannelCount(sourceId) ?? 0) > 0;
  const groups = useMemo(
    () => (allCategories.data ? shownGroups(allCategories.data, channelsHidden) : undefined),
    [allCategories.data, channelsHidden],
  );
  const hiddenCount = useMemo(() => (allCategories.data ?? []).filter((c) => c.hidden).length, [allCategories.data]);
  const category = useMemo(() => groups?.find((c) => c.id === categoryId), [groups, categoryId]);
  // The group column's region pick (CategorySidebar keeps it): it narrows the groups only, so All
  // channels and its search say they still cover every region (live-03). Read again on each pick.
  const regionScope = `${sourceId}:${contentType}`;
  const [regionPicks, onRegionChange] = useReducer((n: number) => n + 1, 0);
  const region = useMemo(() => {
    const tag = readRegion(regionScope);
    return tag && groups && groupRegions(groups.map((c) => c.name)).some((r) => r.tag === tag) ? tag : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- regionPicks: a pick was stored
  }, [regionScope, groups, regionPicks]);

  const [search, setSearch] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  // Typing is debounced; Enter or clearing commits at once, so Enter lands in the new list, not the old one.
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const value = search.trim();
    const timer = setTimeout(() => setDebouncedSearch(value), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);
  const commitSearch = useCallback((raw: string) => setDebouncedSearch(raw.trim()), []);
  const clearSearch = useCallback(() => {
    setSearch('');
    setDebouncedSearch('');
  }, []);
  // A new list starts with an empty search, unless the user widened a search to All channels: the
  // query comes along in the route's state (live-11).
  const carriedSearch = (useLocation().state as { liveSearch?: string } | null)?.liveSearch;
  const carried = useRef(carriedSearch);
  carried.current = carriedSearch;
  useEffect(() => {
    const q = carried.current ?? '';
    setSearch(q);
    setDebouncedSearch(q);
  }, [sourceId, routeCategory]);
  // The rail's TV guide link opens the guide on the source browsed here (L4-live-2).
  useEffect(() => rememberGuideSource(sourceId), [sourceId]);
  /** Focus the list cursor once the committed search's rows are on screen. */
  const focusListPending = useRef(false);

  const kind = source.data?.kind;
  // guide: Xtream channels without XMLTV show the panel's short EPG.
  const shortEpgOn = useShortEpgEnabled(kind);
  const groupPaged = usePagedChannels({
    // A pinned view lists its own channels: the source's pages are not asked for.
    sourceId: liveView ? '' : sourceId,
    categoryId,
    search: debouncedSearch,
    radio: isRadio,
    now,
    stalkerEpg: kind === 'stalker',
    shortEpg: shortEpgOn,
    epgOffsetMinutes: prefs.epgOffsetMinutes,
  });
  const viewPaged = useLiveViewChannels(liveView, { sourceId, contentType, search: debouncedSearch, now, epgOffsetMinutes: prefs.epgOffsetMinutes });
  const latestPaged = viewPaged ?? groupPaged;
  // One object while nothing in it changed, so the memoized list is passed by when the page
  // re-renders for something else (a zap moving the player). The group pages' hook makes a new
  // object, and a new `retry`, on every render.
  const retryLatest = useRef(latestPaged.retry);
  retryLatest.current = latestPaged.retry;
  const retryPaged = useCallback(() => retryLatest.current(), []);
  const paged = useStableFields({ ...latestPaged, retry: retryPaged });
  // The loading skeleton matches the list's rows at the current scale and density.
  const rowHeight = useRowHeight(CHANNEL_ROW_HEIGHT, CHANNEL_ROW_SPACING);
  useEffect(() => {
    if (!focusListPending.current || paged.isLoading || paged.refreshing) return;
    focusListPending.current = false;
    document.querySelector<HTMLButtonElement>('[data-testid="channel-list"] [data-row-index][tabindex="0"]')?.focus();
  });

  // ---- playback -----------------------------------------------------------
  const playerSource = usePlayerStore((s) => s.source);
  // PageUp/PageDown are channel up/down while a live channel plays in the app (the playback shortcuts' rule).
  const zapKeys = usePlayerStore((s) => !!s.source && s.mode !== 'external' && canZap(s));
  const stageBusy = !!playerSource;
  // The list marks and follows every channel a zap passes: the row moves with each press.
  const playingRef = liveRefOn(playerSource, sourceId);
  // A zap burst puts up a placeholder per press and tunes only the channel it stops on. The playing
  // channel's details (catalog row, guide, ribbon) follow the settled source, so a burst of eight
  // presses fetches one channel's details, not eight (L3-live-7). Meanwhile the ribbon keeps what it showed.
  const [detailSource, setDetailSource] = useState(() => (isPendingZap(playerSource) ? undefined : playerSource));
  if (detailSource !== playerSource && !isPendingZap(playerSource)) setDetailSource(playerSource);
  const detailRef = liveRefOn(detailSource, sourceId);
  const playingItem = useRpcQuery('catalog.item', { ref: detailRef ?? EMPTY_REF }, { enabled: !!detailRef, staleTime: 5 * 60_000 });
  const playingChannel = detailRef ? (playingItem.data as Channel | undefined) : undefined;
  // The number finds the playing row outside the loaded pages; mid-burst the details are the previous channel's.
  const playingNumber = playingChannel && playingRef && sameRef(playingChannel.ref, playingRef) ? playingChannel.number : undefined;
  // A search of digits also finds the channel with that number (search-05): the idle stage says
  // "type its number", and a channel is often known by it. Shown above the list's matches.
  const searchNumber = /^\d{1,5}$/.test(debouncedSearch) ? Number(debouncedSearch) : 0;
  const numberHit = useRpcQuery(
    'catalog.channelByNumber',
    { sourceId, number: searchNumber, contentType },
    { enabled: !!sourceId && searchNumber > 0, staleTime: 60_000 },
  ).data;
  // ChannelList reports the cursor only once it settles, so a held arrow key doesn't fetch a
  // guide (and flash a skeleton) for every channel passed on the way. The report belongs to the
  // list it came from: once the list changes (search, group, source) or is replaced by a loading,
  // empty or error state, the old cursor channel no longer drives the ribbon.
  const listKey = `${contentType}|${sourceId}|${routeCategory ?? ''}|${debouncedSearch}`;
  const listShown = !paged.error && !paged.isLoading && paged.total !== 0;
  // The number's channel already leads the matches: a caption over that row says so, in place of
  // a card that repeated it (v-live-10).
  const firstRow = numberHit ? paged.getChannel(0) : undefined;
  const hitLeads = !!numberHit && !!firstRow && sameRef(firstRow.ref, numberHit.ref);
  // The card's number column is as wide as the list's: ChannelList widens it past 3 digits by the
  // count and the numbers it has shown.
  const hitDigits = useMemo(() => {
    if (!numberHit) return 0;
    let digits = (paged.total ?? 0) >= 1000 ? String(paged.total).length : 0;
    for (const { channel } of paged.loaded) digits = Math.max(digits, String(channel.number ?? '').length);
    return digits;
  }, [numberHit, paged.total, paged.loaded]);
  const [reported, setReported] = useState<{ key: string; channel: Channel | undefined }>({ key: '', channel: undefined });
  const listKeyRef = useRef(listKey);
  listKeyRef.current = listKey;
  const onActiveChange = useCallback((channel: Channel | undefined) => setReported({ key: listKeyRef.current, channel }), []);
  const activeChannel =
    listShown && reported.key === listKey && reported.channel?.ref.sourceId === sourceId ? reported.channel : undefined;
  // While nothing plays, the idle card and the ribbon under it describe one channel: the one last
  // watched, until the user moves into the list; from then on the list's cursor row.
  const [listEngaged, onListFocus] = useListEngaged(listKey);
  const cursorChannel = listEngaged ? activeChannel : undefined;
  // CB-AUTOPLAY-LAST without autoplay: the stage offers the channel last watched on this source.
  const last = useLastChannel({
    contentType,
    sourceId,
    accept: (r) => r.sourceId === sourceId,
    enabled: !!sourceId && !stageBusy,
    epgOffsetMinutes: prefs.epgOffsetMinutes,
  });
  const lastChannel = last?.channel;
  const idleChannel = stageBusy ? undefined : (cursorChannel ?? lastChannel);
  const ribbonChannel = playingChannel ?? idleChannel ?? activeChannel;
  // C3 `l`: add the focused row to a list.
  useAddToListShortcut(activeChannel, paged.getChannel);
  // C2 F2 / Shift+Delete: rename / hide the row that has focus when the key is pressed. It is read
  // then, not tracked from focus events: focus that a dialog hands back on close fires none
  // (L3-live-2), and nothing re-renders as focus moves (L2-perf-ui-8).
  const getChannel = paged.getChannel;
  const focusedRowChannel = useCallback(() => {
    const i = rowIndexOf(document.activeElement);
    return i === null ? undefined : getChannel(i);
  }, [getChannel]);
  useChannelEditShortcuts(listShown ? focusedRowChannel : undefined);
  // The rename and hidden-channels dialogs' code, fetched while the page idles: their first open
  // waited 330-360 ms on it with nothing on screen (L3-live-6).
  useEffect(() => {
    const warm = () => void preloadChannelEditDialogs();
    if (typeof requestIdleCallback === 'function') {
      const h = requestIdleCallback(warm, { timeout: 3000 });
      return () => cancelIdleCallback(h);
    }
    const h = setTimeout(warm, 1000);
    return () => clearTimeout(h);
  }, []);
  const watchingLive = !!detailSource?.isLive && !!ribbonChannel && sameRef(detailSource.ref, ribbonChannel.ref);
  const watchingArchive = !!detailSource && !detailSource.isLive && !!ribbonChannel && sameRef(detailSource.ref, ribbonChannel.ref);
  // The guide ribbon follows a tune in a background render: the click's own commit (row marked,
  // player up) paints first, and the ribbon's programmes come right after (L1-live-20).
  // The idle card's button starts the channel the ribbon describes: the ribbon leaves out its own.
  const stageOffersChannel = !!idleChannel && !!ribbonChannel && sameRef(idleChannel.ref, ribbonChannel.ref);
  // LG-01: the guide opens on this group, at the channel playing here (or the list's cursor). The
  // channel a zap settled on, like the ribbon: naming each channel a burst passes re-rendered the
  // ribbon and the header for every press, before the ribbon's own render for the new channel.
  const guideFocus = (detailRef ?? playingRef)?.itemId ?? activeChannel?.ref.itemId;
  const guideHref = isRadio
    ? guideLink(sourceId)
    : liveView === 'favorites'
      ? `${guideLink(sourceId, undefined, guideFocus)}&view=favorites`
      : guideLink(sourceId, categoryId, guideFocus);
  // What plays, as it concerns the ribbon's channel, handed over with the channel: the ribbon
  // followed the player itself, and re-rendered when the zap's stream started under the old
  // channel, just before its render for the new one. Kept while its fields stay the same.
  const ribbonPlay = useStableFields(ribbonPlayback(detailSource, ribbonChannel));
  // The guide link follows a zap with the ribbon, in its background render.
  const ribbon = useDeferredValue(
    useMemo(
      () => ({ channel: ribbonChannel, watchingLive, watchingArchive, stageOffersChannel, guideHref, playback: ribbonPlay }),
      [ribbonChannel, watchingLive, watchingArchive, stageOffersChannel, guideHref, ribbonPlay],
    ),
  );
  const offset = prefs.epgOffsetMinutes;
  const playingNowNext = useRpcQuery(
    'epg.nowNext',
    offset ? { refs: detailRef ? [detailRef] : [], offsetMinutes: offset } : { refs: detailRef ? [detailRef] : [] },
    { enabled: !!detailRef, staleTime: 60_000 },
  );
  // The ribbon's own request for the channel (its archive past aside), so a tune asks the portal
  // once, not once for now/next and again for the ribbon (LV-8).
  const playingPortalEpg = usePortalEpg(
    { ref: detailRef ?? EMPTY_REF, limit: STALKER_RIBBON_LIMIT },
    { enabled: !!detailRef && kind === 'stalker', staleTime: 60_000 },
  );
  const playingXmltv = playingNowNext.data ? Object.values(playingNowNext.data)[0] : undefined;
  // guide: the panel's short EPG once XMLTV answered without anything airing.
  const playingShortEpg = useShortEpg(detailRef, shortEpgOn && !!playingNowNext.data && needsFallback(playingXmltv));
  // Unshifted programmes: the one shown as airing is the one airing at `now - offset`.
  const currentNowNext = detailRef
    ? preferNowNext(
        kind === 'stalker' ? nowNextFrom(playingPortalEpg.data, now - offset * MINUTE) : undefined,
        preferNowNext(playingXmltv, nowNextFrom(playingShortEpg, now - offset * MINUTE)),
      )
    : undefined;

  useEffect(() => {
    // A pinned view zaps through the source; playing from Favorites then walks the favorites (below).
    // Recently watched only marks the context, so the mini player's Expand comes back to it.
    if (sourceId)
      usePlayerStore.setState({ zapContext: categoryId ? { sourceId, categoryId } : liveView === 'recent' ? { sourceId, view: 'recent' } : { sourceId } });
  }, [sourceId, categoryId, liveView]);

  const zap = useChannelZap();
  const queryClient = useQueryClient();

  const play = useCallback(
    (channel: Channel, nn?: EpgNowNext) => {
      // `kind` is the loaded source's: never pair it with a channel of another source (a ribbon or
      // row left over from before a source switch would be played as the wrong kind).
      if (!kind || source.data?.id !== channel.ref.sourceId) return;
      const name = displayChannelName(channel.name, prefs.stripCountryPrefix);
      // The row is what `catalog.item` answers for it: the playing channel's lookup above (and the
      // player's) finds it instead of asking the catalog again (XB2-12).
      const itemQuery = rpcKey('catalog.item', { ref: channel.ref });
      if (queryClient.getQueryData(itemQuery) === undefined) queryClient.setQueryData(itemQuery, channel);
      playChannel(channel, kind, nn?.now?.title, name)
        .then(() => {
          // LG-12: from Favorites, channel up and down walk the favorites in their order, as on the
          // Favorites page (library/lib/open.ts).
          if (liveView === 'favorites' && sameRef(usePlayerStore.getState().source?.ref, channel.ref)) {
            usePlayerStore.setState({ zapContext: { sourceId: channel.ref.sourceId, favorites: { sourceId: channel.ref.sourceId } } });
          }
        })
        .catch((err: unknown) =>
          toast({ title: t('playFailed', { name: plainChannelName(channel.name, prefs.stripCountryPrefix) }), description: errorDescription(err), variant: 'error' }),
        );
    },
    [kind, source.data?.id, prefs.stripCountryPrefix, t, toast, queryClient, liveView],
  );

  // ---- number entry -------------------------------------------------------
  const [osd, setOsd] = useState<ZapFeedback | null>(null);
  const osdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashOsd = useCallback((s: ZapFeedback, ms = 2000) => {
    if (osdTimer.current) clearTimeout(osdTimer.current);
    hideZapBanner();
    setOsd(s);
    osdTimer.current = setTimeout(() => setOsd(null), ms);
  }, []);
  useEffect(() => () => {
    if (osdTimer.current) clearTimeout(osdTimer.current);
  }, []);

  const selectNumber = useCallback(
    async (n: number) => {
      try {
        // The number belongs to the list on screen: radio numbers never zap to the live channel with that number.
        const ch = await rpc('catalog.channelByNumber', { sourceId, number: n, contentType: isRadio ? 'radio' : 'live' });
        if (ch) {
          // The zap banner (or the radio stage) names the channel it tuned to: the number readout just goes.
          if (osdTimer.current) clearTimeout(osdTimer.current);
          setOsd(null);
          play(ch);
        } else {
          flashOsd({ kind: 'missing', number: n });
        }
      } catch (err) {
        flashOsd({ kind: 'missing', number: n });
        toast({ title: t('zapFailed'), description: errorDescription(err), variant: 'error' });
      }
    },
    [sourceId, isRadio, flashOsd, play, t, toast],
  );
  // The highest channel number, asked once digits are typed: a number that no longer number can
  // extend commits at once instead of waiting out the pause (L2-live-7).
  const [digitsUsed, setDigitsUsed] = useState(false);
  const topNumber = useRpcQuery(
    'catalog.channels',
    { sourceId, radio: isRadio || undefined, query: { offset: 0, limit: 1, sort: 'number', dir: 'desc' } },
    { enabled: !!sourceId && digitsUsed, staleTime: 5 * 60_000 },
  );
  const maxNumber = topNumber.data ? (topNumber.data.items[0]?.number ?? 0) : undefined;
  // Digits typed hard on the heels of a number that committed early belong to it. Together they pass
  // the highest number, so the readout says no channel has it instead of starting a new number (L3-live-9).
  const digits = useDigitEntry((n) => void selectNumber(n), undefined, maxNumber, (n) => flashOsd({ kind: 'missing', number: n }));
  useEffect(() => {
    if (digits.buffer) {
      if (osdTimer.current) clearTimeout(osdTimer.current);
      // The readout owns the picture's top while you type; the zap that follows brings the banner back.
      hideZapBanner();
      setOsd({ kind: 'typing', digits: digits.buffer });
    }
  }, [digits.buffer]);

  // ---- sidebar ------------------------------------------------------------
  // The groups are a column beside the list only where the page has room for four columns; on a
  // narrower window, or a page under GROUPS_COLUMN_MIN_REM, they open as a drawer from the toolbar.
  const pageRef = useRef<HTMLDivElement>(null);
  const roomForGroups = useFitsWidth(pageRef, GROUPS_COLUMN_MIN_REM);
  // A window held upright stacks the stage over the list (responsive-01): the groups are a drawer.
  const portrait = useMediaQuery('(orientation: portrait)', false);
  const wide = useMediaQuery('(min-width: 1024px)') && !portrait && roomForGroups;
  // Below md the header has no room for its subtitle, so the group is named on the toolbar's
  // groups button instead (on a phone it showed nowhere but the search field's placeholder).
  const groupOnToolbar = !useMediaQuery('(min-width: 768px)');
  // A tablet held upright gets the phone's order, stage over list, with a full-width picture: beside
  // the list a 768 px portrait screen played a 396 px wide picture over 700 px of nothing (responsive-01).
  const stacked = portrait && !groupOnToolbar;
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const toggleSidebar = useCallback(() => {
    if (!wide) {
      setDrawerOpen((o) => !o);
      return;
    }
    setCollapsed((c) => {
      try {
        localStorage.setItem(SIDEBAR_KEY, c ? '0' : '1');
      } catch {
        // storage unavailable
      }
      return !c;
    });
  }, [wide]);
  useEffect(() => {
    if (wide) setDrawerOpen(false);
  }, [wide]);
  // The drawer is a modal dialog: focus moves in when it opens and back to where it came from when it closes.
  const drawerRef = useRef<HTMLElement>(null);
  const drawerReturn = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!drawerOpen) return;
    drawerReturn.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    drawerRef.current?.querySelector<HTMLElement>('input, a[href], button:not([disabled])')?.focus();
    return () => {
      const back = drawerReturn.current;
      drawerReturn.current = null;
      if (back?.isConnected) back.focus();
    };
  }, [drawerOpen]);
  const onDrawerKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    // mod+b opens the drawer, so it closes it too. The page's mod+b shortcut is silent here: the
    // drawer is a modal and its filter field holds the focus.
    const modB = e.key.toLowerCase() === 'b' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;
    if (e.key === 'Escape' || modB) {
      e.preventDefault();
      e.stopPropagation();
      setDrawerOpen(false);
      return;
    }
    if (e.key !== 'Tab') return;
    const items = [...(drawerRef.current?.querySelectorAll<HTMLElement>('input, a[href], button:not([disabled])') ?? [])];
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const [manageOpen, setManageOpen] = useState(false);
  const openManage = useCallback(() => setManageOpen(true), []);
  const closeManage = useCallback(() => setManageOpen(false), []);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  const [mapping, setMapping] = useState<Channel | null>(null);
  const closeMapping = useCallback(() => setMapping(null), []);
  // The two dialogs mount when they first open, and stay for their exits and later openings
  // (P2-LIVE-4). Closed, they still rendered with the page: the groups dialog's query observer and
  // virtual rows over every group took 6.7 ms of Live's cold open at a 4x CPU slowdown.
  const [manageUsed, setManageUsed] = useState(false);
  if (manageOpen && !manageUsed) setManageUsed(true);
  const [mappingUsed, setMappingUsed] = useState(false);
  if (mapping && !mappingUsed) setMappingUsed(true);
  const [menu, setMenu] = useState<{ pos: { x: number; y: number }; channel: Channel; favorite: boolean; nowTitle?: string } | null>(null);
  const [groupMenu, setGroupMenu] = useState<{ pos: { x: number; y: number }; category: Category } | null>(null);

  const shortcutArea = t('shortcutArea');
  useShortcut('mod+b', (e) => {
    e.preventDefault();
    toggleSidebar();
  }, { description: t('shortcutToggleSidebar'), area: shortcutArea });
  useShortcut('digit', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    setDigitsUsed(true);
    digits.push(e.key);
  }, { description: t('shortcutDigits'), area: shortcutArea });

  useEffect(
    () =>
      registerCommands([
        { id: 'live.toggleSidebar', title: t('shortcutToggleSidebar'), group: shortcutArea, shortcut: 'mod+b', run: toggleSidebar },
        { id: 'live.manageGroups', title: t('manageCategories'), group: shortcutArea, keywords: ['hide', 'categories'], run: () => setManageOpen(true) },
      ]),
    [t, shortcutArea, toggleSidebar],
  );

  // ---- header -------------------------------------------------------------
  const shell = useShell();
  // The section names the page, as Movies, Series and the TV guide do: the rail and the tab bar
  // light Live TV (or Radio) here, and the title is there from the first frame instead of waiting
  // for the source to load.
  const title = isRadio ? t('radio') : t('liveTv');
  // The source is named only when there are others to tell it from (as vod's useShowSourceName).
  const sourceName = (useVisibleSources().data?.length ?? 0) > 1 ? source.data?.name : undefined;
  const recentLabel = isRadio ? t('recentStationsGroup') : t('recentGroup');
  const groupName = liveView === 'favorites' ? t('favoritesGroup') : liveView === 'recent' ? recentLabel : category?.name;
  // The phone's groups button names the group being browsed, All channels included.
  const groupLabel = groupName ?? (isRadio ? t('allStations') : t('allChannels'));
  // The group in plain text (the header, the search field's placeholder, the empty search), as the
  // groups column draws it: "SPORTS (US)" for "US| SPORTS".
  const groupText = category ? plainChannelName(category.name, false) : undefined;
  // The count always says what it counts ("106 channels"); All channels is the page with no group,
  // so it shows the count alone rather than "All channels · 106 channels". An empty list says so in
  // its own empty state, so "0 stations" over "No radio stations in this source" is left out.
  const countText = paged.total ? t(isRadio ? 'stationCount' : 'channelCount', { count: paged.total, formatted: fmt.format(paged.total) }) : '';
  // The scope under the section, once: the source (with several), the group and the count. The
  // list no longer repeats them over its rows.
  const scopeName = category && groupName === category.name ? groupText : groupName;
  const scope = scopeName && countText ? t('groupWithCount', { group: scopeName, count: countText }) : scopeName || countText;
  const headerSubtitle = sourceName && scope ? t('groupWithCount', { group: sourceName, count: scope }) : sourceName || scope;
  // A source without radio (normal, not broken: the rail leaves Radio out for it) opened at its
  // Radio address: one page-level empty state instead of three columns that contradict each other.
  const noRadio = isRadio && !!source.data && (source.data.radioCount ?? 0) === 0 && paged.total === 0 && !debouncedSearch && !routeCategory;
  // The ribbon's (deferred) copy: the header's link moves with the ribbon, not in a zap's own commit.
  const headerGuideHref = noRadio ? '' : ribbon.guideHref;
  // On a phone while a channel plays, the header's "Live TV" only repeats the tab bar under it: it
  // steps aside for one more row of channels, and its TV guide button moves onto the list's toolbar.
  const phone = useMediaQuery('(max-width: 639px)');
  const headerAside = phone && stageBusy && !isRadio;
  const toolbarGuideHref = headerAside ? headerGuideHref : '';
  useEffect(() => {
    shell.setHeader({
      title,
      // The count is what a narrow header keeps; the source and group truncate before it (v-live-15).
      ...(headerSubtitle ? { subtitle: headerSubtitle, subtitleEnd: countText || undefined } : {}),
      stepAside: headerAside,
      actions: !headerGuideHref ? undefined : (
        <Link
          to={headerGuideHref}
          aria-label={t('openGuide')}
          // The kit's small ghost button, like every other page's header actions (a hand-built muted
          // link read as a caption beside them). On a phone it is the icon alone, in an icon
          // button's square, quieter tone and 44 px touch target.
          className={buttonClass(
            'ghost',
            'sm',
            'max-sm:w-8 max-sm:px-0 max-sm:text-fg-muted max-sm:hover:text-fg max-sm:pointer-coarse:min-w-[calc(44rem/15)]',
          )}
        >
          <CalendarClock className="size-4" aria-hidden />
          {/* Icon only on a phone, so the label does not squeeze the page title. */}
          <span className="max-sm:sr-only">{t('openGuide')}</span>
        </Link>
      ),
    });
  }, [title, headerSubtitle, countText, headerGuideHref, headerAside, i18n.language]);
  useEffect(() => () => shell.setHeader({ title: '' }), []);

  // ---- remote control -----------------------------------------------------
  const selectRef = useCallback(
    async (ref: ItemRef) => {
      try {
        const ch = (await rpc('catalog.item', { ref })) as Channel;
        play(ch);
      } catch {
        // unknown id: ignore
      }
    },
    [play],
  );
  useRemoteBridge({
    sourceId,
    sourceName: source.data?.name,
    up: zap.up,
    down: zap.down,
    selectNumber: (n) => void selectNumber(n),
    selectRef: (r) => void selectRef(r),
    current: playingChannel,
    currentName: playingChannel ? displayChannelName(playingChannel.name, prefs.stripCountryPrefix) : undefined,
    currentNowNext,
  });

  // ---- favorites & menu -----------------------------------------------------
  // The heart flips at once; the core's answer (or a failure) settles it. One toggle per channel is
  // in flight at a time, so a double click cannot add and remove in a race.
  const [favOverrides, setFavOverrides] = useState<ReadonlyMap<ItemKey, boolean>>(() => new Map());
  const favInFlight = useRef(new Set<ItemKey>());
  const setOverride = useCallback((key: ItemKey, value: boolean | undefined) => {
    setFavOverrides((prev) => {
      const next = new Map(prev);
      if (value === undefined) next.delete(key);
      else next.set(key, value);
      return next;
    });
  }, []);
  const toggleFavorite = useCallback(
    async (channel: Channel, wasFavorite: boolean) => {
      const key = itemKey(channel.ref);
      if (favInFlight.current.has(key)) return;
      favInFlight.current.add(key);
      setOverride(key, !wasFavorite);
      try {
        // As toasts name a channel: the place tag after the name ("CBS HD (US)").
        const name = plainChannelName(channel.name, prefs.stripCountryPrefix);
        // The toast names the channel; a removal carries Undo, which restores its place.
        await toggleFavoriteWithUndo(
          channel.ref,
          { title: channel.name, subtitle: channel.categoryName, posterUrl: channel.logoUrl, contentType: channel.ref.contentType },
          name,
          wasFavorite,
        );
      } finally {
        favInFlight.current.delete(key);
        // The refetched `favorites.contains` is the truth from here on.
        setOverride(key, undefined);
      }
    },
    [prefs.stripCountryPrefix, setOverride],
  );
  const onToggleFavorite = useCallback((c: Channel, fav: boolean) => void toggleFavorite(c, fav), [toggleFavorite]);
  // The menu's header says what is on: the row's own now/next, read when the menu opens.
  const pagedRef = useRef(paged);
  pagedRef.current = paged;
  const onContextMenu = useCallback((pos: { x: number; y: number }, channel: Channel, favorite: boolean) => {
    const p = pagedRef.current;
    const at = p.loaded.find((l) => sameRef(l.channel.ref, channel.ref))?.index;
    setMenu({ pos, channel, favorite, nowTitle: at === undefined ? undefined : p.getNowNext(at)?.now?.title });
  }, []);
  const closeMenu = useCallback(() => setMenu(null), []);

  const navigate = useNavigate();
  const hrefForCategoryRef = useRef((cid?: string) => cid ?? '');
  const menuChannel = menu?.channel ?? null;
  // LG-13: the menu every channel row has (Live, lists, the guide), in three sections.
  const menuItems = useChannelMenuItems(menuChannel, {
    source: source.data,
    favorite: menu?.favorite,
    onPlay: play,
    onToggleFavorite: onToggleFavorite,
    onMapGuide: setMapping,
    editHints: true,
    // The page's clock, not the hook's default (a new time on every render made new items, and the
    // closed menu rendered again on every page render).
    now,
  });
  const groupLockItems = useLockMenuItems(
    groupMenu
      ? { sourceId, contentType, kind: 'category', targetId: groupMenu.category.id, name: groupMenu.category.name }
      : null,
  );
  // Ask mode: what will ask for the PIN carries a lock in the groups and the list (C2).
  const { locks, pending: locksPending } = useParentalLocksState(sourceId, contentType);
  // A locked channel's programme stays back until the PIN, in the menu as in its row (C2), and
  // every channel's does while the lock state loads.
  const menuHeader = menu
    ? channelMenuHeader(
        menu.channel,
        displayChannelName(menu.channel.name, prefs.stripCountryPrefix),
        locksPending || locks.channelLocked(menu.channel) ? undefined : menu.nowTitle,
      )
    : undefined;
  const closeGroupMenu = useCallback(() => setGroupMenu(null), []);
  const openGroupMenu = useCallback((pos: { x: number; y: number }, category: Category) => setGroupMenu({ pos, category }), []);
  // live-10: a junk group goes from its own menu, as a channel does, with Undo. The hidden set is
  // read from the cache when the write goes out, so an Undo keeps groups hidden since.
  const hiddenGroupIds = useCallback(() => {
    const all = queryClient.getQueryData<Category[]>(rpcKey('catalog.categories', categoriesArgs(sourceId, contentType))) ?? [];
    return all.filter((c) => c.hidden).map((c) => c.id);
  }, [queryClient, sourceId, contentType]);
  const hideGroup = useCallback(
    async (c: Category) => {
      try {
        await rpc('catalog.setCategoriesHidden', { sourceId, contentType, hiddenIds: [...new Set([...hiddenGroupIds(), c.id])] });
        await invalidate('catalog.');
      } catch (err) {
        toast({ title: t('groupsSaveFailed'), description: errorDescription(err), variant: 'error' });
        return;
      }
      if (routeCategory === c.id) void navigate(hrefForCategoryRef.current(undefined));
      toast({
        title: t('groupHidden', { group: c.name }),
        variant: 'success',
        action: {
          label: t('undoSwitch'),
          onClick: () =>
            void rpc('catalog.setCategoriesHidden', { sourceId, contentType, hiddenIds: hiddenGroupIds().filter((id) => id !== c.id) })
              .then(() => invalidate('catalog.'))
              .catch((err: unknown) => toast({ title: t('groupsSaveFailed'), description: errorDescription(err), variant: 'error' })),
        },
      });
    },
    [sourceId, contentType, hiddenGroupIds, routeCategory, navigate, t, toast],
  );
  // LG-13: every group has a menu: add the whole group to a list, open it in the guide, and (C2) lock it.
  const groupMenuItems: MenuEntry[] = useMemo(() => {
    if (!groupMenu) return [];
    const c = groupMenu.category;
    return [
      {
        id: 'group-add-to-list',
        label: t('addGroupToList'),
        icon: <ListPlus className="size-4" />,
        disabled: c.itemCount === 0,
        onSelect: () => openAddGroupToList({ sourceId, contentType, categoryId: c.id, name: c.name, count: c.itemCount }),
      },
      ...(isRadio
        ? []
        : [{ id: 'group-guide', label: t('openGroupInGuide'), icon: <CalendarClock className="size-4" />, onSelect: () => void navigate(guideLink(sourceId, c.id)) }]),
      { id: 'sep-hide', type: 'separator' as const },
      { id: 'group-hide', label: t('hideGroup'), icon: <EyeOff className="size-4" />, onSelect: () => void hideGroup(c) },
      { id: 'group-manage', label: t('manageCategoriesEllipsis'), icon: <SlidersHorizontal className="size-4" />, onSelect: openManage },
      { id: 'sep-lock', type: 'separator' as const },
      ...groupLockItems,
    ];
  }, [groupMenu, groupLockItems, sourceId, contentType, isRadio, navigate, t, hideGroup, openManage]);

  // LG-12: Favorites and Recently watched sit above All channels (one array, so the memoised sidebar stays put).
  const pinnedViews = useMemo(
    () => [
      { id: LIVE_VIEW_ID.favorites, label: t('favoritesGroup'), icon: <Heart size={14} /> },
      { id: LIVE_VIEW_ID.recent, label: recentLabel, icon: <History size={14} /> },
    ],
    [t, recentLabel],
  );

  // walkthrough-09: Hidden channels sits with the pinned views, not under the last of 900 groups.
  const hiddenChannelsRow = useCallback((height: number) => <MemoHiddenChannels sourceId={sourceId} height={height} />, [sourceId]);

  const hrefForCategory = useCallback(
    (cid?: string) =>
      isRadio
        ? `/s/${encodeURIComponent(sourceId)}/radio${cid ? `?category=${encodeURIComponent(cid)}` : ''}`
        : `/s/${encodeURIComponent(sourceId)}/live${cid ? `/${encodeURIComponent(cid)}` : ''}`,
    [isRadio, sourceId],
  );
  hrefForCategoryRef.current = hrefForCategory;
  // A channel's name typed into the groups filter (w-walkthrough-07): the query goes to the channel
  // search of All channels, and the field takes focus so it can be refined there.
  const searchChannelsFor = useCallback(
    (q: string) => {
      closeDrawer();
      if (routeCategory !== undefined) navigate(hrefForCategory(undefined), { state: { liveSearch: q } });
      else {
        setSearch(q);
        setDebouncedSearch(q);
      }
      requestAnimationFrame(() => document.querySelector<HTMLInputElement>('[data-page-search]')?.focus());
    },
    [closeDrawer, routeCategory, navigate, hrefForCategory],
  );
  const refetchCategories = allCategories.refetch;
  const retryCategories = useCallback(() => void refetchCategories(), [refetchCategories]);
  const onPlayLive = useCallback((c: Channel) => play(c), [play]);

  // Parental Hide mode can leave a source's list empty: say so, and offer the PIN, rather than
  // pointing at Sources as if the source were broken (L2-settings-4).
  const parentalStatus = useParentalStatus().data;
  const parentalHiding = !!parentalStatus && hidesContent(parentalStatus);
  const sourceCount = source.data ? (isRadio ? (source.data.radioCount ?? 0) : source.data.channelCount) : 0;
  // The quality filter (TV only) can empty a group, a pinned view or the whole list: say so, and
  // offer every quality again, rather than "no channels" or "refresh the source".
  const quality = useLiveQuality();
  const qualityFiltering = !isRadio && quality.filtering;
  const unlockParental = useCallback(() => {
    void requestPin({
      title: t('parentalUnlockTitle'),
      description: t('parentalUnlockBody'),
      confirmLabel: t('parentalUnlock'),
      submit: async (pin) => {
        applyStatus(await rpc('parental.unlock', { pin }));
      },
    });
  }, [t]);

  // ---- idle stage ---------------------------------------------------------
  const selectRefPlay = useCallback((ref: ItemRef) => void selectRef(ref), [selectRef]);
  const loadedRows = paged.loaded;
  // The cursor row's now/next, when the card follows the cursor (Live only: Radio has no ribbon).
  const cursorIndex = cursorChannel && !isRadio ? loadedRows.find((l) => sameRef(l.channel.ref, cursorChannel.ref))?.index : undefined;
  const cursorNowNext = cursorIndex === undefined ? undefined : paged.getNowNext(cursorIndex);
  const idleCard =
    !isRadio && cursorChannel
      ? { channel: cursorChannel, nowNext: cursorNowNext }
      : lastChannel
        ? { channel: lastChannel, nowNext: last?.nowNext }
        : undefined;
  const savedCatchup = !isRadio && !cursorChannel ? catchupResumeFor(lastChannel?.ref) : null;
  const resumeCatchup = savedCatchup && lastChannel && canCatchUp(savedCatchup.program, lastChannel, kind, now) ? savedCatchup : null;
  const onResume = (channel: Channel) => {
    if (!resumeCatchup || !kind || !sameRef(channel.ref, resumeCatchup.ref)) return onPlayLive(channel);
    const name = displayChannelName(channel.name, prefs.stripCountryPrefix);
    void playCatchup(channel, kind, resumeCatchup.program, Date.now(), name, resumeCatchup.positionSeconds)
      .catch((err: unknown) => toast({ title: t('catchupFailed'), description: errorDescription(err), variant: 'error' }));
  };
  const idle = (
    <StageIdle
      kind={isRadio ? 'radio' : 'live'}
      last={idleCard}
      resumeProgram={resumeCatchup?.program && { title: resumeCatchup.program.title, positionSeconds: resumeCatchup.positionSeconds }}
      highlighted={!isRadio && !!cursorChannel}
      locked={locks.channelLocked(idleCard?.channel)}
      locksPending={locksPending}
      pending={!!last?.pending}
      now={now}
      stripPrefix={prefs.stripCountryPrefix}
      epgOffsetMinutes={prefs.epgOffsetMinutes}
      onResume={onResume}
      // Radio's stage has room below Resume: the other stations played lately, one press each.
      // Not the list's first stations when nothing was played: they repeated the list beside it.
      recent={isRadio ? last?.others : undefined}
      onPlayRef={selectRefPlay}
    />
  );

  // The stage column's parts, made once per change: a zap re-renders the page (the list marks the
  // row each press lands on), and new elements here re-rendered the column, its stage and the
  // ribbon with it. The ribbon follows the deferred copy (above), in its own background render.
  const stageLabel = t('stage');
  const digitOsd = useMemo(() => <DigitOsd state={osd} />, [osd]);
  const ribbonSourceKind = ribbon.channel && source.data?.id === ribbon.channel.ref.sourceId ? kind : undefined;
  const ribbonElement = useMemo(
    () => (
      <MemoRibbon
        channel={ribbon.channel}
        sourceKind={ribbonSourceKind}
        watchingLive={ribbon.watchingLive}
        watchingArchive={ribbon.watchingArchive}
        stageOffersChannel={ribbon.stageOffersChannel}
        onPlayLive={onPlayLive}
        onMapEpg={setMapping}
        guideHref={ribbon.guideHref}
        guideInHeader
        playback={ribbon.playback}
        details
        compact={stacked}
      />
    ),
    [ribbon, ribbonSourceKind, onPlayLive, stacked],
  );

  // The list's toolbar, made once per change: a zap re-renders the page, and the groups button,
  // the search field and the quality filter (tooltips and icons included) rendered again with it.
  const sidebarVisible = wide && !collapsed;
  // On a narrow page the groups button beside the field names the group, so the field says only
  // "Search" and leaves the button room for a long name ("UK| ENTERTAINMENT").
  const searchPlaceholder = groupOnToolbar
    ? t('common:search')
    : category
      ? t('searchInGroup', { group: groupText })
      : t(isRadio ? 'searchStations' : 'searchChannels');
  // A placeholder cut beside the key caps gets their room instead.
  const searchFit = useSearchFit(searchRef, searchPlaceholder);

  const toolbar = useMemo(
    () => (
      // On a phone the groups button's icon and the quality button sit on the page gutter, under
      // the title's edge, not 8 px from the screen's.
      <div
        className="flex items-center gap-1 border-b border-divider px-2 py-2 max-sm:ps-[calc(var(--page-gutter)-0.5rem)] max-sm:pe-(--page-gutter)"
        style={searchFit.textWidth ? ({ '--search-text': `${searchFit.textWidth}px` } as CSSProperties) : undefined}
      >
        {groupOnToolbar ? (
          // The group being browsed, as the button that changes it: one press opens the groups.
          <Button
            variant="ghost"
            size="sm"
            className="max-w-[55%] min-w-0 shrink gap-1.5 px-2"
            // A long group name shrinks the label, never the icon.
            icon={<ListTree className="size-4 shrink-0" />}
            aria-expanded={drawerOpen}
            aria-haspopup="dialog"
            onClick={toggleSidebar}
            data-testid="live-groups-toggle"
          >
            <span className="sr-only">{`${t('groups')}: `}</span>
            {category && groupLabel === category.name ? (
              // The group as the sidebar draws it: its place's tag after the name, quiet (w-realdata-13).
              <ChannelName name={groupLabel} className="min-w-0 truncate" />
            ) : (
              <span dir="auto" className="truncate">
                {groupLabel}
              </span>
            )}
            <ChevronDown aria-hidden className="size-4 shrink-0 text-fg-muted" />
          </Button>
        ) : (
          <IconButton
            size="sm"
            label={sidebarVisible || drawerOpen ? t('hideGroups') : t('showGroupsPanel')}
            aria-expanded={sidebarVisible || drawerOpen}
            // A panel toggle, as the rail's own collapse button: it opens or closes the column beside it.
            icon={sidebarVisible || drawerOpen ? <PanelLeftClose className="size-4 rtl:-scale-x-100" /> : <PanelLeftOpen className="size-4 rtl:-scale-x-100" />}
            onClick={toggleSidebar}
            data-testid="live-groups-toggle"
          />
        )}
        <SearchInput
          size="sm"
          // Beside the group's name the field keeps room for its whole "Search" in any language
          // (its icon, the text, and the clear button's room on touch); a long name is what gives
          // way on a narrow phone.
          className={
            groupOnToolbar
              ? 'min-w-[calc(var(--search-text,3.5rem)+4.5rem+2px)] flex-1 pointer-coarse:min-w-[calc(var(--search-text,3.5rem)+5.25rem+2px)]'
              : 'min-w-0 flex-1'
          }
          value={search}
          // Clearing (the clear button) commits at once, like Escape.
          onChange={(v) => (v === '' ? clearSearch() : setSearch(v))}
          onKeyDown={(e) => {
            // The number's channel leads when a search of digits found one (search-05).
            const toList = () =>
              (
                document.querySelector<HTMLButtonElement>('[data-testid="live-number-hit"]') ??
                document.querySelector<HTMLButtonElement>('[data-testid="channel-list"] [data-row-index][tabindex="0"]')
              )?.focus();
            if (e.key === 'ArrowDown' || (e.key === 'Enter' && !e.nativeEvent.isComposing)) {
              e.preventDefault();
              if (search.trim() !== debouncedSearch) {
                // The typed query has not reached the list yet: run it now, focus its first row when it lands.
                commitSearch(search);
                focusListPending.current = true;
              } else toList();
            } else if (e.key === 'Escape') {
              // First Escape clears the query, the second hands focus back to the list.
              e.preventDefault();
              e.stopPropagation();
              if (search) clearSearch();
              else toList();
            }
          }}
          ref={searchRef}
          // Ctrl+F and "/" land here (the shell's page-search rule), and the field shows the key.
          data-page-search=""
          shortcut={searchFit.caps ? 'mod+f' : undefined}
          placeholder={searchPlaceholder}
          // Still too long without the caps (a long group's name), it ends in an ellipsis.
          style={{ textOverflow: 'ellipsis' }}
          label={t(isRadio ? 'searchStations' : 'searchChannels')}
        />
        {/* Radio has no picture: its stations are never filtered by quality. */}
        {isRadio ? null : <QualityFilterButton min={quality.min} hideUntagged={quality.hideUntagged} onChange={quality.update} />}
        {/* The header's TV guide button, while the header steps aside for a playing channel on a phone.
            Under 400 px it squeezed the groups button and the search field to a few letters: there
            the opened ribbon's guide link (and the tab bar's TV guide) are the way. */}
        {toolbarGuideHref ? (
          <Link
            to={toolbarGuideHref}
            aria-label={t('openGuide')}
            className={buttonClass('ghost', 'sm', 'w-8 shrink-0 px-0 text-fg-muted hover:text-fg pointer-coarse:min-w-[calc(44rem/15)] max-[399px]:hidden')}
            data-testid="live-toolbar-guide"
          >
            <CalendarClock className="size-4" aria-hidden />
          </Link>
        ) : null}
      </div>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- searchRef and focusListPending are refs
    [groupOnToolbar, groupLabel, drawerOpen, sidebarVisible, toggleSidebar, search, debouncedSearch, commitSearch, clearSearch, category, searchPlaceholder, searchFit, isRadio, quality.min, quality.hideUntagged, quality.update, toolbarGuideHref, t],
  );

  // ---- render -------------------------------------------------------------
  // The shell header title is a <p>; the page owns its single h1 (same text as the header title).
  const heading = <h1 className="sr-only">{title}</h1>;
  if (source.error) {
    return (
      <div className="flex h-full items-center justify-center">
        {heading}
        <ErrorState error={source.error} title={t('channelsLoadFailed')} onRetry={() => void source.refetch()} />
      </div>
    );
  }

  const hrefFor = hrefForCategory;
  if (noRadio && !parentalHiding) {
    return (
      <div className="flex h-full items-center justify-center" data-testid="radio-page">
        {heading}
        <EmptyState
          icon={<RadioIcon className="size-6" />}
          title={t('noStations')}
          action={
            <Link to={`/s/${encodeURIComponent(sourceId)}/live`} className={buttonClass('secondary', 'sm')}>
              {t('liveTv')}
            </Link>
          }
        />
      </div>
    );
  }

  // Run 2: the Lists group above the groups (C3); the source's hidden channels are with the pinned views (C2).
  // Lists hold TV channels: Radio leaves them out.
  const sidebar = (
    <>
      {isRadio ? null : <MemoListsSection onNavigate={closeDrawer} />}
      <div className="flex min-h-0 flex-1 flex-col">
        <MemoSidebar
          categories={groups}
          hiddenCount={hiddenCount}
          isLoading={allCategories.isLoading}
          error={allCategories.error}
          onRetry={retryCategories}
          activeId={routeCategory}
          hrefFor={hrefFor}
          pinned={pinnedViews}
          onManage={openManage}
          onNavigate={closeDrawer}
          totalLabel={isRadio ? t('allStations') : t('allChannels')}
          hideLoneGroup={isRadio}
          regionScope={regionScope}
          onRegionChange={onRegionChange}
          inDrawer={!wide}
          onGroupMenu={openGroupMenu}
          isLocked={locks.categoryLocked}
          afterPinned={hiddenChannelsRow}
          onSearchChannels={searchChannelsFor}
          stations={isRadio}
        />
      </div>
    </>
  );

  const listEmpty = paged.total === 0;
  /** The list's own empty state already says the quality filter emptied it. */
  let qualityEmpty = false;
  let listBody;
  if (paged.error) {
    listBody = <ErrorState error={paged.error} title={t('channelsLoadFailed')} onRetry={paged.retry} />;
  } else if (paged.isLoading) {
    listBody = (
      <div className="min-h-0 flex-1 overflow-hidden" role="status" aria-busy="true" aria-label={t('loadingChannels')} data-testid="channel-list-loading">
        {Array.from({ length: 12 }, (_, i) => (
          <div key={i} style={{ height: rowHeight }}>
            <RowSkeleton pulse />
          </div>
        ))}
      </div>
    );
  } else if (listEmpty && debouncedSearch && numberHit) {
    // The number's channel above is the answer: no "No channels match" under it.
    listBody = <div className="flex-1" />;
  } else if (listEmpty && debouncedSearch) {
    listBody = (
      <EmptyState
        icon={<Search className="size-6" />}
        title={t(isRadio ? 'noStationSearchResults' : 'noSearchResults', { query: debouncedSearch })}
        description={category ? t('noSearchResultsInGroup', { group: groupText }) : undefined}
        action={
          category ? (
            // The channel is usually in another of the many groups: one press takes the query there.
            <>
              <Link to={hrefFor(undefined)} state={{ liveSearch: debouncedSearch }} className={buttonClass('primary', 'sm')} data-testid="live-search-all">
                {t(isRadio ? 'searchAllStations' : 'searchAllChannels')}
              </Link>
              <Button size="sm" onClick={clearSearch}>
                {t('clearSearch')}
              </Button>
            </>
          ) : (
            // Not in this source's channels: the search of everything also looks in the others and the guide.
            <>
              <SearchEverythingLink query={debouncedSearch} size="sm" />
              <Button size="sm" onClick={clearSearch}>
                {t('clearSearch')}
              </Button>
            </>
          )
        }
      />
    );
  } else if (listEmpty && qualityFiltering && (liveView || categoryId || sourceCount > 0)) {
    qualityEmpty = true;
    listBody = <QualityEmptyState quality={quality} />;
  } else if (listEmpty && liveView) {
    listBody = (
      <EmptyState
        icon={liveView === 'favorites' ? <Heart className="size-6" /> : <History className="size-6" />}
        title={liveView === 'favorites' ? t(isRadio ? 'favoritesEmptyStations' : 'favoritesEmpty') : t(isRadio ? 'recentEmptyStations' : 'recentEmpty')}
        description={liveView === 'favorites' ? t('favoritesEmptyHint') : t(isRadio ? 'recentEmptyHintStations' : 'recentEmptyHint')}
        action={
          <Link to={hrefFor(undefined)} className={buttonClass('secondary', 'sm')}>
            {isRadio ? t('allStations') : t('allChannels')}
          </Link>
        }
      />
    );
  } else if (listEmpty && categoryId && groups && !category) {
    // A stale link (the group was hidden or the provider dropped it): say so, not "no channels".
    listBody = (
      <EmptyState
        icon={<ListTree className="size-6" />}
        title={t('groupGone')}
        description={t('groupGoneHint')}
        action={
          <>
            <Link to={hrefFor(undefined)} className={buttonClass('primary', 'sm')}>
              {isRadio ? t('allStations') : t('allChannels')}
            </Link>
            <Button size="sm" onClick={openManage}>
              {t('manageCategoriesEllipsis')}
            </Button>
          </>
        }
      />
    );
  } else if (listEmpty && categoryId) {
    listBody = (
      <EmptyState
        icon={<ListTree className="size-6" />}
        title={t('emptyGroup')}
        action={
          <Link
            to={hrefFor(undefined)}
            className={buttonClass('secondary', 'sm')}
          >
            {isRadio ? t('allStations') : t('allChannels')}
          </Link>
        }
      />
    );
  } else if (listEmpty && hiddenCount > 0) {
    listBody = (
      <EmptyState
        icon={<ListTree className="size-6" />}
        title={t('allGroupsHidden')}
        action={
          <Button size="sm" onClick={openManage}>
            {t('showGroups')}
          </Button>
        }
      />
    );
  } else if (listEmpty && parentalHiding && (sourceCount > 0 || (allCategories.data?.length ?? 0) > 0)) {
    listBody = (
      <EmptyState
        icon={<Lock className="size-6" />}
        title={t(isRadio ? 'parentalHiddenStations' : 'parentalHiddenChannels')}
        description={t('parentalHiddenHint')}
        action={
          <Button size="sm" icon={<Lock className="size-3.5" />} onClick={unlockParental} data-testid="live-parental-unlock">
            {t('parentalUnlock')}
          </Button>
        }
      />
    );
  } else if (listEmpty) {
    listBody = (
      <EmptyState
        icon={isRadio ? <RadioIcon className="size-6" /> : <Tv className="size-6" />}
        title={isRadio ? t('noStations') : t('noChannels')}
        description={t('noChannelsHint')}
        action={
          <Link to="/sources" className={buttonClass('primary', 'sm')}>
            {t('openSources')}
          </Link>
        }
      />
    );
  } else {
    listBody = (
      <MemoChannelList
        paged={paged}
        resetKey={listKey}
        playingRef={playingRef}
        playingNumber={playingNumber}
        zapKeys={zapKeys}
        openOnDoubleClick={settings.data?.openStreamOnDoubleClick ?? false}
        now={now}
        compact={false}
        station={isRadio}
        sourceKind={kind}
        onPlay={play}
        onToggleFavorite={onToggleFavorite}
        onContextMenu={onContextMenu}
        favoriteOverrides={favOverrides}
        onActiveChange={onActiveChange}
        locks={locks}
        locksPending={locksPending}
        showGroup={!!debouncedSearch && !categoryId && !liveView}
        leadCaption={hitLeads ? t('channelNumberHit', { number: searchNumber }) : undefined}
        groupId={categoryId}
        hideFavoriteMark={liveView === 'favorites'}
      />
    );
  }

  return (
    <div ref={pageRef} className="relative flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-bg md:landscape:flex-row" data-testid={isRadio ? 'radio-page' : 'live-page'}>
      {heading}
      {/* groups: a column where the page has room for it, else a drawer */}
      {sidebarVisible ? (
        // 225 px, growing with a wide window (288 px at 1920) so provider suffixes ("ᴿᴬᵂ ⁶⁰ᶠᵖˢ")
        // that tell groups apart stay in view; it only shows where the stage already has room.
        <aside className="flex w-[clamp(15rem,15vw,19rem)] shrink-0 flex-col border-e border-divider bg-surface">{sidebar}</aside>
      ) : null}
      {!wide && drawerOpen ? (
        <>
          <div className="fixed inset-0 z-40 bg-scrim" aria-hidden onClick={() => setDrawerOpen(false)} />
          <aside
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label={t('groups')}
            data-testid="groups-drawer"
            onKeyDown={onDrawerKeyDown}
            className="fixed inset-y-0 start-0 z-50 flex w-72 max-w-[85vw] flex-col border-e border-edge bg-surface pb-[env(safe-area-inset-bottom)] shadow-2"
          >
            {/* A title and a way out, as every other drawer has (the scrim and Escape were the only ones). */}
            <div className="flex shrink-0 items-center gap-2 border-b border-divider ps-4 pe-2 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2">
              <h2 className="min-w-0 flex-1 truncate text-title-sm text-fg">{t('groups')}</h2>
              <IconButton size="sm" label={t('close')} icon={<X className="size-4" />} onClick={closeDrawer} data-testid="groups-drawer-close" />
            </div>
            {sidebar}
          </aside>
        </>
      ) : null}

      {/*
        channel list: beside the stage from 768 px, under it on a phone. Its width is a share of
        the page, not of the window: by the window (34vw) the list sat at its 400 px cap on a
        1280 px window, where the rail and the groups column already take a third of it, and left
        the stage about 390 px (a 220 px tall picture). 300 px at the least, so a touch row keeps
        its name beside the menu button.
      */}
      <section
        aria-label={isRadio ? t('stations') : t('channels')}
        className="flex min-h-0 w-full flex-1 flex-col border-divider bg-surface md:landscape:w-[clamp(300px,32%,400px)] md:landscape:min-w-60 md:landscape:flex-initial md:landscape:border-e min-[150rem]:landscape:w-[clamp(300px,24%,560px)]"
        onFocus={onListFocus}
      >
        {/* A phone's header has no room for its subtitle: with several sources the list names the
            one browsed, and its count, as Movies does on a phone (realdata-13). */}
        {groupOnToolbar && sourceName ? (
          <p dir="auto" className="truncate px-(--page-gutter) pt-2 text-caption text-fg-muted" data-testid="live-source-line">
            {countText ? t('groupWithCount', { group: sourceName, count: countText }) : sourceName}
          </p>
        ) : null}
        {toolbar}
        {region && !categoryId && !liveView ? (
          <p className="border-b border-divider bg-surface-2 px-3 py-1.5 text-caption text-fg-muted" data-testid="live-region-note">
            {t('regionNotApplied', { region })}
          </p>
        ) : null}
        {qualityFiltering && !qualityEmpty ? <QualityFilterBar quality={quality} /> : null}
        {numberHit && searchNumber && !paged.error && !hitLeads ? (
          <button
            type="button"
            onClick={() => play(numberHit)}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowDown') return;
              e.preventDefault();
              document.querySelector<HTMLButtonElement>('[data-testid="channel-list"] [data-row-index][tabindex="0"]')?.focus();
            }}
            data-testid="live-number-hit"
            // The list's own columns (number, 40 px logo, name), so it reads as a channel row (v-live-10).
            style={hitDigits > 3 ? ({ '--num-w': `${hitDigits}ch` } as CSSProperties) : undefined}
            className="flex w-full min-w-0 shrink-0 items-center gap-3 border-b border-divider py-2 ps-2.5 pe-3 text-start outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset"
          >
            <span className={cn('shrink-0 text-end font-numeric text-sm text-fg-subtle tabular-nums', NUMBER_WIDTH)}>{numberHit.number ?? searchNumber}</span>
            <ChannelLogo src={numberHit.logoUrl} name={displayChannelName(numberHit.name, prefs.stripCountryPrefix)} size={40} sourceId={numberHit.ref.sourceId} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-caption text-fg-subtle">{t('channelNumberHit', { number: searchNumber })}</span>
              <ChannelName name={numberHit.name} strip={prefs.stripCountryPrefix} title={numberHit.name} className="truncate text-body-sm font-medium text-fg" />
            </span>
          </button>
        ) : null}
        {/* The count is in the header; screen readers hear it change as a search narrows the list. */}
        <p className="sr-only" aria-live="polite">
          {countText}
        </p>
        {listBody}
      </section>

      {isRadio ? (
        <section aria-label={t('stage')} className="order-first flex min-w-0 shrink-0 flex-col md:portrait:h-2/5 md:landscape:order-none md:landscape:min-w-[min(300px,40%)] md:landscape:flex-1">
          <RadioStage idle={idle} />
          <DigitOsd state={osd} />
        </section>
      ) : (
        <MemoStageColumn
          label={stageLabel}
          busy={stageBusy}
          // The stage shows the idle card only while nothing plays (PlayerStage), so a zap passes
          // the column by instead of building the card it does not show.
          idle={stageBusy ? null : idle}
          overlay={digitOsd}
          stageTestId="live-stage"
          ribbonOnPhone={stageBusy}
          stacked={stacked}
          ribbon={ribbonElement}
        />
      )}

      <MemoContextMenu
        pos={menu?.pos ?? null}
        items={menuItems}
        header={menuHeader}
        // Spoken: the name as the row draws it, not the provider's "US| " (w-a11y-03).
        label={plainChannelName(menu?.channel.name, prefs.stripCountryPrefix)}
        onClose={closeMenu}
      />
      <MemoContextMenu pos={groupMenu?.pos ?? null} items={groupMenuItems} label={groupMenu ? plainChannelName(groupMenu.category.name, false) : ''} onClose={closeGroupMenu} />
      {manageUsed ? <MemoManageDialog open={manageOpen} onClose={closeManage} sourceId={sourceId} contentType={contentType} /> : null}
      {mappingUsed ? <MemoMappingDialog channel={mapping} onClose={closeMapping} /> : null}
    </div>
  );
}

/** Radio's stage: the station's player while one plays, else the shared idle stage. */
function RadioStage({ idle }: { idle: ReactNode }) {
  const playingRadio = usePlayerStore((st) => !!st.source?.isRadio);
  return (
    <div className="relative flex min-h-14 flex-1 flex-col bg-black max-md:min-h-0 md:min-h-0" data-testid="radio-stage">
      {playingRadio ? (
        // The running player moves into this slot (the dock draws the station's stage view and owns
        // the audio), so the page shows one player, not this one plus the floating mini dock. On a
        // phone the slot is 14rem: under 420 px tall the station's view lays out in two rows (the
        // artwork beside the name, the controls under them; RadioPlayer SHORT_STAGE_PX), which fit
        // in it and leave the station list the rest of the screen.
        <PlayerStage className="min-h-56 flex-1 md:min-h-0" />
      ) : (
        <div className="relative flex-1 max-md:h-14 max-md:border-b max-md:border-divider max-md:bg-surface-2">{idle}</div>
      )}
    </div>
  );
}

/** `value`, or the object returned last time when every field is the same (`Object.is`). */
function useStableFields<T extends object>(value: T): T {
  const last = useRef(value);
  const prev = last.current;
  const keys = Object.keys(value) as (keyof T)[];
  if (prev !== value && (keys.length !== Object.keys(prev).length || keys.some((k) => !Object.is(prev[k], value[k])))) last.current = value;
  return last.current;
}

/** The guide's address for a source, opened on a group at a channel's row (LG-01). */
export function guideLink(sourceId: string, categoryId?: string, focusItemId?: string): string {
  const q = new URLSearchParams({ source: sourceId });
  if (categoryId) q.set('category', categoryId);
  if (focusItemId) q.set('focus', focusItemId);
  return `/epg?${q.toString()}`;
}
