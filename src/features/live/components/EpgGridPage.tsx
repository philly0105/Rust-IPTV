import { hashKey, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { CalendarClock, Tv } from 'lucide-react';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigationType, useSearchParams } from 'react-router';

import { guideCategoriesArgs, nowNextArgs, setGuideGridPrefetch } from '@/api/bootPrefetch';
import { queryClient as appQueryClient, rpcKey, useRpcQuery } from '@/api/query';
import { rpc, rpcRaw } from '@/api/transport';
import { itemKey, type Channel, type EpgProgram, type GuideSearchHit, type ItemKey, type ItemRef, type Settings, type SourceKind } from '@/api/types';

import { Button, cn, EmptyState, ErrorState, Skeleton, useListVirtualizer, useRowHeight, useScaledPx, useToast, useUiScale, errorDescription } from '@/ui';
import { useShortcut } from '@/shell';
import { leaveUp } from '@/shell/arrowFlow';
import { usePlayerStore } from '@/features/player';
import { toggleFavoriteWithUndo } from '@/features/library/lib/favoriteToggle';
import { useDigitEntry } from '../hooks/useDigitEntry';
import { displayPrefsOf, useDisplayPrefs } from '../hooks/useDisplayPrefs';
import { useNow } from '../hooks/useNow';
import { usePagedChannels } from '../hooks/usePagedChannels';
import { refreshNowNext } from '../hooks/refreshNowNext';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useStalkerPreviews } from '../hooks/useStalkerPreviews';
import { useXtreamGridPrograms } from '../hooks/useXtreamGridPrograms';
import { useShortEpgEnabled, useShortEpgPreviews } from '../hooks/useShortEpg';
import { displayChannelName, isSeparatorName, plainChannelName } from '../lib/channelName';
import { mergePrograms } from '../lib/epgMerge';
import { hasGuideGap } from '../lib/guideCoverage';
import { hasProgramInRange, programsInRange } from '../lib/guideProgramIndex';
import { markFromProvider } from '../lib/shortEpg';
import {
  HOUR,
  MAX_LOOKBACK_HOURS,
  MINUTE,
  addLocalDays,
  canCatchUp,
  floorLocal,
  formatClock,
  ms,
  parseWindowAt,
  programIndexAt,
  programWhen,
  shiftPrograms,
} from '../lib/epgTime';
import { playCatchup, playChannel } from '../lib/playback';
import { inlineStart, scrollLeftFor, scrollStart, timeStep, useIsRtl } from '../lib/rtl';
import { DigitOsd, type ZapFeedback } from './DigitOsd';
import { QualityEmptyState, useLiveQuality } from './QualityFilterButton';
import { EpgMappingDialog } from './EpgMappingDialog';
// recording:
import { usePrefetchSchedule, useScheduleIndex } from '@/features/recording';
// parental: what Hide mode closes over while it is on show.
import { useLockedAway } from '@/features/parental/useLockedAway';
// sources: the state every page shows until a source exists.
import { NoSourcesState, useNoSourcesAdding } from '@/features/sources/components/NoSourcesState';
// guide (Run 2 C5): jump to a date and time, guide search.
import { GuideSearch } from '../guide/GuideSearchPanel';
import { JumpToDialog } from '../guide/JumpToDialog';
import { defaultGuideSource, rememberGuideSource } from '../guide/lastSource';
import { findChannelIndex, groupForHit } from '../guide/search';
import { isGuideHitState } from '../guide/programmeSearch';
import { GuideDetails, type ProgrammeRef } from '../guide/GuideDetails';
import { GuideNotices } from '../guide/GuideNotices';
import { GuideQuickAction, type QuickActionHandle } from '../guide/GuideQuickAction';
import { CELL_GAP_PX, createStickyTitleManager, updateGuideClock, GuideRow, GUIDE_MOVING_ATTR, THUMB_ROWS, type GuideRowHandlers, type GuideRowLabels } from '../guide/GuideRow';
import { GuideRowMenu, ProgrammeLinkDialog, type GuideMenuRequest, type ProgrammeLink } from '../guide/GuideRowMenu';
import { GuideRuler } from '../guide/GuideRuler';
import { GuideMore, GuideTools, GuideWindowAnnouncer, GuideWindowContext } from '../guide/GuideTools';
import { GuideTop } from '../guide/GuideTop';
import { leftTopChoice, takeLeftTime, useKeepTime, useKeepTopChoice } from '../guide/topMemory';
import { createGuideHydrator } from '../guide/hydration';
import { attachGuideDragPan } from '../guide/dragPan';
import {
  currentJump,
  defaultStart,
  GRID_DATA_BEFORE,
  GRID_DATA_STEP,
  GRID_EXTEND,
  GRID_FOOT,
  GRID_HEADER,
  GRID_LOGO,
  GRID_ROW,
  GRID_ROW_SPACING,
  GRID_SLOT_MIN,
  GRID_TRACK_AFTER,
  GRID_TRACK_BEFORE,
  GRID_WINDOW,
  gridWindowFor,
  GUIDE_PHONE_PX,
  guideColumn,
  guideDataLength,
  guideDataStart,
  guideJumps,
  guideStep,
  liveViewAt,
  nearestSlot,
  nowScroll,
  slotLabels,
  topKept,
  visibleGuideTime,
  type Span,
} from '../guide/layout';
import { nextGuideRenderWindow } from '../guide/renderWindow';
import { createGuideWheelScroller, guideWheelMotionAllowed, isWheelStep } from '../guide/wheelScroll';
import { GENRES, genreOf, storedGenreFilter, storeGenreFilter, type Genre } from '../guide/genre';
import { useStable } from '../guide/useStable';
import { clampGuideZoom, GUIDE_ZOOM_DEFAULT, GUIDE_ZOOM_SLOT_PX, storedGuideZoom, storeGuideZoom } from '../guide/zoom';
import { parseGuideView, useGuideViewChannels } from '../guide/viewChannels';
import { fetchProgramDescription } from '../guide/programDescription';
import { subjectKey, useSettledSubject, type GuideSubject } from '../guide/subject';
import { useTopFrame } from '../guide/useTopFrame';

export const GRID_CHUNK = 40;
/** How long a window's guide answer counts as fresh (also for the windows prefetched beside it). */
const GRID_STALE_MS = 5 * 60_000;
/** Keep adjacent programme slices ready for a return scroll. */
const GRID_CACHE_MS = 15 * 60_000;
/** Keep toolbar updates off the browser's scroll frames. Data-window crossings still publish at once. */
const GRID_VIEWPORT_PUBLISH_MS = 100;
/** Delay optional buffer replacement until a horizontal gesture settles. */
export const GRID_HORIZONTAL_IDLE_MS = 180;
/** Portal programmes per row: enough to fill the 6 h window from now. */
const STALKER_GRID_LIMIT = 12;

/**
 * `stalker.epg` arguments for the archive channels of a grid window: `from` (the window start)
 * while the window reaches into the archived past, and only the airing programme when the whole
 * window is over (the past comes from the day tables, not the short EPG `limit` caps).
 */
export function stalkerArchiveQuery(start: number, end: number, now: number, limit = STALKER_GRID_LIMIT): { from?: number; limit: number } {
  const inArchive = start < now && end > now - MAX_LOOKBACK_HOURS * HOUR;
  return { from: inArchive ? start : undefined, limit: end <= now ? 1 : limit };
}

/** Portal programmes per row for a window: 12 for 6 h, more for a longer window. */
export function stalkerGridLimit(windowMs: number): number {
  return Math.max(STALKER_GRID_LIMIT, Math.ceil((STALKER_GRID_LIMIT * windowMs) / GRID_WINDOW));
}

/** The guide page's width at its last measurement: a later visit lays out (and asks for its window) at that width from the first render. */
let lastGuideWidth = 0;

/**
 * Width of the element the callback ref is attached to, kept current by a ResizeObserver, and
 * whether it has been measured yet (seeded from the last guide visit's width).
 */
function useElementWidth(): [(el: HTMLElement | null) => void, number, boolean] {
  const [state, setState] = useState(() => ({ width: lastGuideWidth, measured: false }));
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: HTMLElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el) return;
    const set = (width: number) => {
      if (width > 0) lastGuideWidth = width;
      setState((s) => (s.measured && s.width === width ? s : { width, measured: true }));
    };
    set(el.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return;
    observer.current = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w !== undefined) set(w);
    });
    observer.current.observe(el);
  }, []);
  return [ref, state.width, state.measured];
}

/** Ctrl+scroll zooms at most one step this often (a trackpad pinch sends a burst of wheel events). */
export const WHEEL_ZOOM_MS = 150;
/** A physical wheel can report lines or pages instead of pixels. */
function wheelDeltaPx(delta: number, mode: number, pagePx: number): number {
  if (mode === WheelEvent.DOM_DELTA_LINE) return delta * 40;
  if (mode === WheelEvent.DOM_DELTA_PAGE) return delta * pagePx;
  return delta;
}
/**
 * The quick action needs this much of its cell on screen, in rows, or it would lie over the title; more
 * beside a picture, and on a programme that is over, which few come back to.
 */
const QUICK_ROWS = 2.9;
const QUICK_ROWS_THUMB = 4.4;
const QUICK_ROWS_PAST = 4.2;

/** How long a channel row stays highlighted after a guide search hit moved the grid to it. */
export const HIGHLIGHT_MS = 3000;

/** A search hit the grid is moving to: its channel's row is looked up once the list is loaded. */
interface Reveal {
  key: ItemKey;
  ref: ItemRef;
  /** The hit's channel number: `paged.locate` finds the row in a few reads with it (LV-2). */
  number: number | undefined;
  /** Display time of the hit's start; the keyboard cursor lands on it. */
  time: number;
  channelName: string;
  /** The group the list must show before the lookup (undefined: all channels). */
  categoryId: string | undefined;
  /** Opening on the playing channel (LG-01): no toast when it is not in the list. */
  quiet?: boolean;
  /** A programme picked in the palette or on the Search page: a phone opens its details once its cell is on screen. */
  open?: boolean;
}

/**
 * How long scrolling must pause before the URL follows the browser's native position.
 */
export const GRID_URL_SETTLE_MS = 400;
/**
 * Guide chunks are fetched once the visible chunk holds still this long (L2-perf-desktop-6): a
 * fling past twenty chunks asks for the one it stops on, not every chunk on the way. A chunk
 * that is already cached, or the first change after a pause, shows at once.
 */
export const GRID_CHUNK_SETTLE_MS = 120;
/**
 * No scroll event for this long and the scroll has stopped: the chunks it stopped on are fetched
 * then, not GRID_CHUNK_SETTLE_MS after the last chunk change (L3-live-guide-x1). A fling sends an
 * event every frame or wheel step, well inside this.
 */
export const GRID_SCROLL_IDLE_MS = 50;
/**
 * Slower than this (px/ms) a chunk stays on screen at least twice GRID_CHUNK_SETTLE_MS, so the
 * chunk a slowing scroll reaches is fetched at once (L3-live-guide-x1).
 */
export const GRID_SLOW_PX_PER_MS = (GRID_CHUNK * GRID_ROW) / (2 * GRID_CHUNK_SETTLE_MS);

/**
 * How much longer a chunk change waits before its chunks are fetched (L3-live-guide-x1). None for
 * the first change after a pause (`quiet`) or a scroll slower than GRID_SLOW_PX_PER_MS; otherwise
 * until the scroll has been idle GRID_SCROLL_IDLE_MS or the chunk has held GRID_CHUNK_SETTLE_MS,
 * whichever comes first.
 */
export function chunkSettleWait(quiet: boolean, pxPerMs: number, idleMs: number, heldMs: number): number {
  if (quiet || pxPerMs < GRID_SLOW_PX_PER_MS) return 0;
  return Math.max(0, Math.min(GRID_SCROLL_IDLE_MS - idleMs, GRID_CHUNK_SETTLE_MS - heldMs));
}

export interface ChunkPair {
  a: number;
  b: number;
}

/**
 * The chunks the two grid queries ask for. Each slot shows its visible chunk at once when that
 * chunk is cached, whatever the other's state (L3-live-guide-x1); one that is not keeps the
 * settled chunk until the settle, so a fling does not ask for every chunk it passes.
 */
export function shownChunks(view: ChunkPair, settled: ChunkPair, all: boolean, cached: (chunk: number) => boolean): ChunkPair {
  return {
    a: all || cached(view.a) ? view.a : settled.a,
    b: all || cached(view.b) ? view.b : settled.b,
  };
}
/** Rows of programme lists kept per channel before the cache starts over. */
const PROGRAMS_CACHE_MAX = 2000;
const NO_PROGRAMS: EpgProgram[] = [];
const NO_REFS: ItemRef[] = [];
/** The args of a disabled `catalog.item` query (nothing playing). */
const NO_REF: ItemRef = { sourceId: '', contentType: 'live', itemId: '' };

/**
 * How far past now the provider's short guide reaches: it holds the airing programme and the next
 * few (SHORT_EPG_LIMIT), so a window that starts later than this cannot be filled by it
 * (L3-guide-library-4).
 */
export const SHORT_EPG_REACH_MS = 6 * HOUR;
/**
 * The short-guide fallback asks for the visible rows once they hold still this long, so key
 * repeat or a fling asks for the rows it stops on, not every row it passes (L3-perf-ui-5).
 */
export const SHORT_EPG_SETTLE_MS = 200;

/** True when the Xtream short guide can fill anything in the window `[start, end)` at `now`. */
export function shortEpgReaches(start: number, end: number, now: number): boolean {
  return end > now && start < now + SHORT_EPG_REACH_MS;
}

/**
 * The args of every grid query and prefetch, so their keys match. The cells never show a
 * description, so the grid goes without (about half of every answer, L3-serve-ui-6); the
 * selected programme's detail asks epg.programs for it.
 */
export function gridArgs(refs: ItemRef[], from: string, to: string) {
  return { refs, from, to, withDescription: false };
}

/** Each refs array's grid key hash, with the window it was for. */
const gridHashes = new WeakMap<readonly ItemRef[], { from: string; to: string; hash: string }>();

/**
 * TanStack's own hash of a {@link gridArgs} key, so prefetches and readers share the entry, worked
 * out once per refs array and window (P2-GUIDE-6). The page renders on every scroll frame and
 * looks its chunks up four times in each render: hashing 40 refs per lookup showed in a fling's profile.
 */
function gridKeyHash(key: QueryKey): string {
  const args = key[1] as Partial<ReturnType<typeof gridArgs>> | null | undefined;
  if (args?.refs?.length === 0) return 'epg.grid:empty';
  if (!args?.refs || args.from === undefined || args.to === undefined) return hashKey(key);
  const hit = gridHashes.get(args.refs);
  if (hit && hit.from === args.from && hit.to === args.to) return hit.hash;
  const hash = hashKey(key);
  gridHashes.set(args.refs, { from: args.from, to: args.to, hash });
  return hash;
}

const refSignatures = new WeakMap<readonly ItemRef[], string>();
/**
 * A chunk's refs as one string, made once per refs array. While a fast scroll outruns its slice,
 * each render compares the chunks on screen with every cached grid answer's refs; building the
 * string for each cached answer anew (40 item keys each) was the largest part of the page's own
 * render during a scrollbar drag.
 */
export function refsSignature(refs: readonly ItemRef[]): string {
  let sig = refSignatures.get(refs);
  if (sig === undefined) {
    sig = refs.map(itemKey).join('|');
    refSignatures.set(refs, sig);
  }
  return sig;
}

const refKeySets = new WeakMap<readonly ItemRef[], ReadonlySet<ItemKey>>();
/** The item keys of a chunk's refs, made once per refs array. */
function refKeys(refs: readonly ItemRef[]): ReadonlySet<ItemKey> {
  let keys = refKeySets.get(refs);
  if (!keys) {
    keys = new Set(refs.map(itemKey));
    refKeySets.set(refs, keys);
  }
  return keys;
}

/** The length of the window the guide last laid out this session (0 until one was): it follows the page width. */
let lastWindowMs = 0;
/** The time scale and track width of that layout: where a guide opened on now will land. */
let lastTrack = { pxPerMin: 0, view: 0 };

/**
 * The first chunk's `epg.grid` for a guide about to open at `params` on these rows (its first
 * channel page), with the arguments the page will ask with once laid out, if it lays out as wide
 * as last time. The boot and navigation prefetch call it (`setGuideGridPrefetch`), so on a return
 * to the guide the grid loads with the channels instead of after the page has rendered and
 * measured itself.
 */
function prefetchFirstChunk(refs: ItemRef[], params: URLSearchParams, settings: Settings | undefined): void {
  if (lastWindowMs <= 0) return;
  const start = guideDataStart(parseWindowAt(params.get('at')) ?? liveViewAt(Date.now(), lastTrack.pxPerMin, lastTrack.view));
  const offsetMs = displayPrefsOf(settings).epgOffsetMinutes * MINUTE;
  const args = gridArgs(refs.slice(0, GRID_CHUNK), new Date(start - offsetMs).toISOString(), new Date(start + lastWindowMs - offsetMs).toISOString());
  void appQueryClient.prefetchQuery({ queryKey: rpcKey('epg.grid', args), queryFn: () => rpcRaw('epg.grid', args), staleTime: GRID_STALE_MS });
}
setGuideGridPrefetch(prefetchFirstChunk);

/**
 * react-i18next's `useTranslation(ns)` defaults its options to a new `{}`, which re-creates its
 * store subscription on every render; the page renders on each change of the visible rows.
 */
const I18N_OPTIONS = {};

/** Multi-channel guide: virtualized channel rows x 30-minute columns over a window of at least 6 h that fills the page width. */
export function EpgGridPage() {
  const { t, i18n } = useTranslation('live', I18N_OPTIONS);
  const { t: tg } = useTranslation('guide', I18N_OPTIONS);
  const { toast } = useToast();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigationType = useNavigationType();
  const now = useNow(30_000);
  const prefs = useDisplayPrefs();
  // Phones: a column of logos alone, so the track shows more than one slot beside it.
  const compact = !useMediaQuery(`(min-width: ${GUIDE_PHONE_PX}px)`);
  // LG-18: the column, the rows and the ruler follow the UI scale (and compact density tightens
  // the rows), like Live's list.
  const rowH = useRowHeight(GRID_ROW, GRID_ROW_SPACING);
  const headerH = useScaledPx(GRID_HEADER);
  const logoSize = useScaledPx(GRID_LOGO);
  const foot = useScaledPx(GRID_FOOT);
  const rem = 15 * useUiScale();
  const rtl = useIsRtl();
  // The time scale: the zoom step's px per 30-minute slot (the tools' menu, Ctrl+scroll).
  const [zoom, setZoom] = useState(storedGuideZoom);
  const slotPx = useScaledPx(GUIDE_ZOOM_SLOT_PX[zoom] ?? GUIDE_ZOOM_SLOT_PX[GUIDE_ZOOM_DEFAULT]);
  const pxPerMin = slotPx / GRID_SLOT_MIN;
  const queryClient = useQueryClient();
  const [prefetchVersion, setPrefetchVersion] = useState(0);
  // Reminders, recordings, rules and recording support load with the page (L2-guide-library-15).
  const schedule = useScheduleIndex();
  usePrefetchSchedule();

  const sources = useRpcQuery('sources.list', undefined);
  // The no-source state stays while its add dialog is open: the new source is listed before its
  // import runs, and the grid taking over then would close the dialog mid-import.
  const adding = useNoSourcesAdding();
  // LG-11: the guide is for live channels; a source with only films and series is not offered.
  // (An older core or a test without counts keeps every source.)
  const liveSources = useMemo(() => sources.data?.filter((s) => s.channelCount !== 0), [sources.data]);
  const sourceId = params.get('source') ?? defaultGuideSource(liveSources) ?? '';
  useEffect(() => rememberGuideSource(sourceId), [sourceId]);
  const categoryId = params.get('category') ?? undefined;
  // Favorites or a custom list instead of a group (`view`); its channels of this source only.
  const viewParam = params.get('view');
  const view = useMemo(() => parseGuideView(viewParam), [viewParam]);
  const lists = useRpcQuery('lists.list', undefined, { staleTime: 60_000 });
  const source = sources.data?.find((s) => s.id === sourceId);
  const kind: SourceKind | undefined = source?.kind;
  const categories = useRpcQuery('catalog.categories', guideCategoriesArgs(sourceId), { enabled: !!sourceId });

  // ---- the window ----------------------------------------------------------
  // The browser owns the visible time through scrollLeft. Explicit jumps add a URL history entry;
  // scrolling updates the URL only after it settles. Without `at` the guide opens at now and
  // follows it until the user moves the viewport.
  const atParam = parseWindowAt(params.get('at'));
  const [winAt, setWinAt] = useState(atParam);
  const [nowStart, setNowStart] = useState(() => defaultStart(Date.now()));
  // This anchor changes only for an explicit jump outside the canvas. URL updates from scrolling
  // and guide data responses cannot move the native track underneath an ongoing gesture.
  const [trackBase, setTrackBase] = useState(atParam ?? nowStart);
  /** Where the user had moved the page this one took the place of. */
  const [leftTime] = useState(takeLeftTime);
  const [requestedView, setRequestedView] = useState<{ id: number; time: number; live: boolean } | null>(() => (leftTime === null ? null : { id: 1, time: leftTime, live: false }));
  const requestId = useRef(leftTime === null ? 0 : 1);
  const viewAtRef = useRef(atParam ?? nowStart);
  const manualView = useRef(leftTime !== null);
  const navigationAt = useRef(atParam ?? nowStart);
  // A URL change that is not the echo of a write (back, forward, a link) moves the window.
  const [urlSeen, setUrlSeen] = useState(atParam);
  const urlOwner = useRef(Math.random().toString(36).slice(2));
  if (atParam !== urlSeen) {
    // The router may commit replaces out of order. Navigation state identifies writes made by
    // this page; POP still restores the time even when it returns to one of our own entries.
    const ownWrite = navigationType !== 'POP' &&
      (location.state as { guideUrlOwner?: string } | null)?.guideUrlOwner === urlOwner.current;
    setUrlSeen(atParam);
    if (!ownWrite) {
      const target = atParam ?? defaultStart(Date.now());
      setWinAt(atParam);
      manualView.current = false;
      navigationAt.current = target;
      if (target < trackBase - GRID_TRACK_BEFORE + 6 * HOUR || target > trackBase + GRID_TRACK_AFTER - 6 * HOUR) setTrackBase(target);
      setRequestedView({ id: ++requestId.current, time: target, live: atParam === null });
    }
  }
  const baseStart = winAt ?? nowStart;
  const [measurePage, pageWidth, pageMeasured] = useElementWidth();
  // It begins with the page's margin, which follows the window.
  const channelCol = guideColumn(pageWidth || window.innerWidth, rem, compact);
  const baseWindowMs = gridWindowFor(pageWidth, channelCol, slotPx);
  const start = trackBase - GRID_TRACK_BEFORE;
  const end = trackBase + GRID_TRACK_AFTER;
  const [shownTime, setShownTime] = useState<Span>([baseStart, baseStart + baseWindowMs]);
  const [renderWindow, setRenderWindow] = useState(() => nextGuideRenderWindow(baseStart, baseStart + baseWindowMs));
  const renderWindowRef = useRef(renderWindow);
  const renderWindowGeometry = useRef<{ width: number; pxPerMin: number; channelCol: number } | null>(null);
  // Every row, slot and marker uses one fixed position on the native horizontal track.
  // Data may change while scrolling, but neither the track width nor its origin changes.
  const origin = start;
  const trackWidth = ((end - start) / MINUTE) * pxPerMin;
  // A rolling 24-hour programme slice extends at least six hours beyond each viewport edge.
  // It advances only every six hours, and never changes the native track's geometry.
  const viewportMs = ((Math.max(0, pageWidth - channelCol) / pxPerMin) * MINUTE);
  const dataWindowMs = guideDataLength(viewportMs);
  useEffect(() => {
    if (!pageMeasured) return;
    lastWindowMs = dataWindowMs;
    lastTrack = { pxPerMin, view: pageWidth - channelCol };
  }, [pageMeasured, dataWindowMs, pxPerMin, pageWidth, channelCol]);
  // Until the first layout scrolls a guide opened on now to now, ask for the data around where it
  // will land, not around the default start half an hour earlier: right after a 6-hour block line
  // those are different blocks, and the page would ask once for each.
  const viewPlaced = useRef(false);
  const openingAt = winAt === null && !viewPlaced.current ? liveViewAt(now, pxPerMin, pageWidth - channelCol) : null;
  const wantedDataStart = guideDataStart(openingAt ?? shownTime[0]);
  const wantedDataEnd = wantedDataStart + dataWindowMs;
  const horizontalScrolling = useRef(false);
  const [bufferStart, setBufferStart] = useState(wantedDataStart);
  const dataStart = openingAt === null ? bufferStart : wantedDataStart;
  const dataEnd = dataStart + dataWindowMs;
  useEffect(() => {
    if (wantedDataStart === dataStart) return;
    // Replenish with six hours of lead time. New offscreen chunks share a frame budget;
    // waiting until the last hour would force them all to mount when fast scrolling arrives.
    if (!horizontalScrolling.current || shownTime[0] < dataStart + GRID_DATA_BEFORE || shownTime[1] > dataEnd - GRID_DATA_BEFORE) {
      setBufferStart(wantedDataStart);
    }
  }, [shownTime, wantedDataStart, dataStart, dataEnd]);

  // A view pages nothing from the source: the source's own list stays idle meanwhile.
  const sourcePaged = usePagedChannels({ sourceId: view ? '' : sourceId, categoryId, withExtras: false });
  const viewPaged = useGuideViewChannels(view, sourceId, prefs.epgOffsetMinutes);
  const paged = viewPaged ?? sourcePaged;
  const count = paged.total ?? 0;
  // The Live TV quality filter applies here too; a guide it empties says so (Live sets it).
  const quality = useLiveQuality();

  // ---- what plays, the genre filter --------------------------------------------
  // Subscribe to the source itself: switching catch-up programmes on one channel must update its cell.
  const playingSource = usePlayerStore((s) => s.source);
  // Not in another app, and not an error: its picture can have the window.
  const playsHere = usePlayerStore((s) => s.mode !== 'external' && s.status !== 'error');
  const playingRef = playingSource?.ref;
  const playingKey = playingRef && playingRef.contentType === 'live' ? itemKey(playingRef) : null;
  // Its catalog row says whether a group on screen holds it and gives "Go to playing" its number,
  // so the row is found in a few page reads (a view knows its entries itself).
  const playingHere = !!playingKey && playingRef?.sourceId === sourceId;
  const playingItem = useRpcQuery('catalog.item', { ref: playingRef ?? NO_REF }, { enabled: playingHere && !view, staleTime: 5 * 60_000 });
  const playingChannel = playingHere && playingItem.data && 'isRadio' in playingItem.data ? (playingItem.data as Channel) : undefined;
  // CB-GUIDE-GENRE: the genre the cells are filtered to, remembered between visits.
  const [genreFilter, setGenreFilterState] = useState<Genre | null>(storedGenreFilter);
  // What the filter did, for screen readers: the cells only dim, which they do not see. The count
  // is of the window's programmes in the rows whose guide is in.
  const [genreNote, setGenreNote] = useState('');
  // A filter that matched nothing in the window it was chosen in says so on screen too: many
  // guides tag no genres, and a grid of faint cells looked like a broken filter. Kept with that
  // window, so it goes once the view moves.
  const [genreEmpty, setGenreEmpty] = useState<{ genre: Genre; at: Span } | null>(null);
  const setGenreFilter = useStable((g: Genre | null) => {
    storeGenreFilter(g);
    setGenreFilterState(g);
    if (!g) {
      setGenreNote(tg('genreFilterOff'));
      return;
    }
    // Only rows in memory can have programmes: walking every row of a 50k-channel guide probed
    // the query cache for each one outside the loaded pages, about 150 ms inside the click.
    let matching = 0;
    for (const { index } of paged.loaded) {
      for (const p of windowPrograms(index)) {
        if (ms(p.start) < shownTime[1] && ms(p.end) > shownTime[0] && genreOf(p.category) === g) matching++;
      }
    }
    setGenreNote(tg('genreFilterOn', { genre: tg(`genre_${g}`), count: matching }));
    setGenreEmpty(matching === 0 ? { genre: g, at: shownTime } : null);
  });
  const genreHint = genreEmpty && genreEmpty.genre === genreFilter && genreEmpty.at === shownTime
    ? tg('genreNoneInView', { genre: tg(`genre_${genreEmpty.genre}`) })
    : undefined;
  // The cells name their genre (CB-GUIDE-GENRE), so a filtered guide reads as it looks.
  const genreNames = useMemo(() => Object.fromEntries(GENRES.map((g) => [g, tg(`genre_${g}`)])) as Record<Genre, string>, [tg]);
  // What every render of the grid shows, translated once (a t() call is not free, and the page
  // renders on each change of the visible rows).
  const title = useMemo(() => t('guide'), [t]);
  const rowLabels = useMemo<GuideRowLabels>(
    () => ({
      onNow: t('onNow'),
      archive: t('archive'),
      playingNow: t('playingNow'),
      playing: t('sports:playing'),
      noGuideShort: t('noGuideShort'),
      playChannel: (name) => t('playChannel', { name }),
    }),
    [t],
  );
  // ---- virtual rows + chunked grid data --------------------------------------
  const scroller = useRef<HTMLDivElement>(null);
  const virtualizer = useListVirtualizer({
    count,
    getScrollElement: () => scroller.current,
    estimateSize: () => rowH,
    overscan: 6,
    scrollPaddingStart: headerH,
    initialRect: { width: 1200, height: 720 },
  });
  // A new scale or density: drop the cached row sizes so every row takes the new height.
  const measuredRow = useRef(rowH);
  useLayoutEffect(() => {
    if (measuredRow.current === rowH) return;
    measuredRow.current = rowH;
    virtualizer.measure();
  }, [rowH, virtualizer]);
  const vItems = virtualizer.getVirtualItems();
  const first = vItems[0]?.index ?? 0;
  const last = vItems[vItems.length - 1]?.index ?? 0;
  const { setVisibleRange } = paged;
  useEffect(() => setVisibleRange(first, last), [first, last, setVisibleRange]);

  // `[start, end)` is display time. Programmes are shown `epgOffsetMinutes` later than the guide
  // says, so the guide is asked for the window moved back by the offset, then shifted for display.
  const offsetMs = prefs.epgOffsetMinutes * MINUTE;
  const fromIso = new Date(dataStart - offsetMs).toISOString();
  const toIso = new Date(dataEnd - offsetMs).toISOString();

  // A view (favorites, a list) knows each row's ref before its channel arrives: its chunk is
  // asked once with every ref, not again as each batch of `catalog.item` answers lands. A chunk's
  // refs stay the same array while its rows hold the same refs, so its keys hash once, and a
  // render reads them once: during a fling every row outside the observed pages looks its page up
  // in the query cache, hashing that page's key, on each read (P2-GUIDE-6).
  const chunkRefsSeen = useRef(new Map<number, ItemRef[]>());
  const chunkRefsRead = new Map<number, ItemRef[]>();
  const chunkRefs = (c: number) => {
    const read = chunkRefsRead.get(c);
    if (read) return read;
    const refs: ItemRef[] = [];
    for (let i = c * GRID_CHUNK; i < Math.min(count, (c + 1) * GRID_CHUNK); i++) {
      const ref = paged.refAt ? paged.refAt(i) : paged.getChannel(i)?.ref;
      if (ref) refs.push(ref);
    }
    const seen = chunkRefsSeen.current.get(c);
    const out = seen && seen.length === refs.length && seen.every((r, i) => r === refs[i]) ? seen : refs;
    chunkRefsSeen.current.set(c, out);
    chunkRefsRead.set(c, out);
    return out;
  };
  const chunkCached = (c: number) => {
    const refs = chunkRefs(c);
    return refs.length > 0 && queryClient.getQueryCache().get(gridKeyHash(rpcKey('epg.grid', gridArgs(refs, fromIso, toIso))))?.state.data !== undefined;
  };
  // The chunks on screen, and the ones asked for: those follow once the visible chunk settles.
  const viewA = Math.floor(first / GRID_CHUNK);
  const viewB = Math.floor(last / GRID_CHUNK);
  const listKey = `${sourceId}|${categoryId ?? ''}|${viewParam ?? ''}`;
  const [settled, setSettled] = useState({ key: listKey, a: viewA, b: viewB });
  const atRest = settled.key === listKey && settled.a === viewA && settled.b === viewB;
  const { a: chunkA, b: chunkB } = shownChunks({ a: viewA, b: viewB }, settled, atRest || settled.key !== listKey, chunkCached);
  const lastChunkMove = useRef(0);
  /** The last vertical scroll event: when, where, and how fast (px/ms) since the one before. */
  const vScroll = useRef({ t: Number.NEGATIVE_INFINITY, y: 0, v: Number.POSITIVE_INFINITY });
  const verticalIdleTimer = useRef(0);
  const [verticalIdleVersion, setVerticalIdleVersion] = useState(0);
  useEffect(() => () => window.clearTimeout(verticalIdleTimer.current), []);
  useEffect(() => {
    if (atRest) return;
    const t0 = performance.now();
    const quiet = t0 - lastChunkMove.current > GRID_CHUNK_SETTLE_MS;
    lastChunkMove.current = t0;
    let id = 0;
    const check = () => {
      const t = performance.now();
      const wait = chunkSettleWait(quiet, vScroll.current.v, t - vScroll.current.t, t - t0);
      if (wait > 0) id = window.setTimeout(check, wait);
      else setSettled({ key: listKey, a: viewA, b: viewB });
    };
    check();
    return () => window.clearTimeout(id);
  }, [listKey, viewA, viewB, atRest]);

  const refsA = chunkRefs(chunkA);
  const refsB = chunkB !== chunkA ? chunkRefs(chunkB) : NO_REFS;
  // The previous answer stays while the next chunk or window loads (keepPrevious): rows it
  // covers keep their programmes and the no-guide notice does not blink. Rows it does not
  // cover show as loading (see `programsFor`). Nothing is asked before the page is measured: the
  // first measurement sets the window's length (L2-perf-desktop-12).
  const gridA = useRpcQuery('epg.grid', gridArgs(refsA, fromIso, toIso), { enabled: pageMeasured && refsA.length > 0, staleTime: GRID_STALE_MS, gcTime: GRID_CACHE_MS, keepPrevious: true, queryKeyHashFn: gridKeyHash });
  const gridB = useRpcQuery('epg.grid', gridArgs(refsB, fromIso, toIso), { enabled: pageMeasured && refsB.length > 0, staleTime: GRID_STALE_MS, gcTime: GRID_CACHE_MS, keepPrevious: true, queryKeyHashFn: gridKeyHash });
  const keysA = refKeys(refsA);
  const keysB = refKeys(refsB);

  // At rest, the chunks above and below are fetched ahead, so the next rows arrive drawn.
  const prefetchChunk = useStable((c: number) => {
    if (c < 0 || c * GRID_CHUNK >= count) return;
    const refs = chunkRefs(c);
    // A chunk whose channels are not all loaded yet would be asked again once they are.
    if (refs.length < Math.min(GRID_CHUNK, count - c * GRID_CHUNK)) return;
    const args = gridArgs(refs, fromIso, toIso);
    void queryClient.prefetchQuery({ queryKey: rpcKey('epg.grid', args), queryFn: () => rpcRaw('epg.grid', args), staleTime: GRID_STALE_MS, gcTime: GRID_CACHE_MS });
  });
  const gridsLoaded = !!gridA.data && !gridA.isPlaceholderData && (refsB.length === 0 || (!!gridB.data && !gridB.isPlaceholderData));
  useEffect(() => {
    if (!atRest || !gridsLoaded) return;
    const id = window.setTimeout(() => {
      prefetchChunk(chunkB + 1);
      prefetchChunk(chunkA - 1);
    }, GRID_CHUNK_SETTLE_MS);
    return () => window.clearTimeout(id);
  }, [atRest, gridsLoaded, chunkA, chunkB, fromIso, toIso, prefetchChunk]);

  // Per-channel provider requests follow the visible rows once they hold still: a fling would
  // otherwise queue calls for rows it has already passed (LV-4).
  const rowsShown = vItems.length > 0;
  const [shortRows, setShortRows] = useState({ first, last, shown: rowsShown });
  useEffect(() => {
    if (shortRows.first === first && shortRows.last === last && shortRows.shown === rowsShown) return;
    // The first rows on screen ask at once; later moves wait for the rows to hold still.
    if (!shortRows.shown) return setShortRows({ first, last, shown: rowsShown });
    const id = window.setTimeout(() => setShortRows({ first, last, shown: rowsShown }), SHORT_EPG_SETTLE_MS);
    return () => window.clearTimeout(id);
  }, [first, last, rowsShown, shortRows]);

  // Stalker: the portal's own guide for the visible rows, laid over the XMLTV grid. Archive
  // channels also get the archived past of the window (`from`), so earlier rows and catch-up
  // work without XMLTV; the others keep the plain airing-onwards answer.
  const isStalker = kind === 'stalker';
  const { getChannel } = paged;
  const [plainRefs, archiveRefs] = useMemo(() => {
    const plain: ItemRef[] = [];
    const archive: ItemRef[] = [];
    if (!isStalker) return [plain, archive];
    for (let i = shortRows.first; i <= shortRows.last; i++) {
      const ch = getChannel(i);
      if (ch) (ch.archive?.enabled ? archive : plain).push(ch.ref);
    }
    return [plain, archive];
  }, [isStalker, shortRows, getChannel]);
  const portalLimit = stalkerGridLimit(dataEnd - dataStart);
  const archiveQuery = stalkerArchiveQuery(dataStart - offsetMs, dataEnd - offsetMs, now, portalLimit);
  const plainPortal = useStalkerPreviews(sourceId, isStalker, plainRefs, now, portalLimit);
  const archivePortal = useStalkerPreviews(sourceId, isStalker, archiveRefs, now, archiveQuery.limit, archiveQuery.from);
  // guide: Xtream short-EPG fallback for visible rows the XMLTV guide leaves empty, while the
  // window reaches now or the next few hours (the provider's short guide starts at the airing
  // programme and holds a handful after it: a window days ahead asks nothing, L3-guide-library-4).
  const shortEpgOn = useShortEpgEnabled(kind) && shortEpgReaches(dataStart, dataEnd, now);

  // The window each grid answer is for: its own once it has one, else (a placeholder standing in
  // while the next one loads) the last one this page showed.
  const spanA = useRef<Span | null>(null);
  const spanB = useRef<Span | null>(null);
  const spanOf = (q: typeof gridA, seen: { current: Span | null }): Span | null => {
    if (!q.data) return null;
    if (!q.isPlaceholderData && (seen.current?.[0] !== dataStart || seen.current[1] !== dataEnd)) seen.current = [dataStart, dataEnd];
    return seen.current;
  };
  const answers = [
    { q: gridA, keys: keysA, span: spanOf(gridA, spanA) },
    { q: gridB, keys: keysB, span: spanOf(gridB, spanB) },
  ] as const;
  // A fast fling may outrun the exact six-hour slice while its RPC is still pending. Any
  // cached slice for these exact channel chunks that covers the visible viewport can supply
  // the cells meanwhile. The cache search runs once per render, not once per row.
  const outerShift = dataWindowMs - GRID_DATA_STEP;
  const shownSignatures = new Set([refsA, refsB].filter((refs) => refs.length > 0).map(refsSignature));
  const cachedAnswers = (gridsLoaded ? [] : queryClient.getQueriesData<Record<ItemKey, EpgProgram[]>>({ queryKey: ['epg.grid'] }))
    .flatMap(([key, data]) => {
      const args = key[1] as ReturnType<typeof gridArgs> | undefined;
      if (!data || !args || !shownSignatures.has(refsSignature(args.refs)) || args.withDescription !== false) return [];
      const span = [Date.parse(args.from) + offsetMs, Date.parse(args.to) + offsetMs] as Span;
      // Different EPG offsets can leave answers for the same refs in the cache. Only a slice
      // aligned with this view's six-hour grid belongs to its current offset.
      return span[1] - span[0] === dataWindowMs && (span[0] - dataStart) % GRID_DATA_STEP === 0 &&
        span[0] <= shownTime[0] && span[1] >= shownTime[1] ? [{ data, span }] : [];
    })
    .sort((a, b) => Math.abs(a.span[0] - dataStart) - Math.abs(b.span[0] - dataStart));
  // A fast scroll can land before its full 40-channel / 24-hour answer is ready. Ask only for
  // the rows actually on screen and the nearby hours, so those tiles do not wait behind the
  // full slice. The short idle delay avoids issuing a request for every position in a fling.
  const visibleTop = virtualizer.scrollOffset ?? 0;
  // The virtualizer already observes this size. Reading clientHeight during React renders can
  // force layout of newly mounted rows in the middle of a vertical scroll.
  const visibleBottom = visibleTop + (virtualizer.scrollRect?.height || 720);
  const visibleRefs = vItems
    .filter((v) => v.start + v.size >= visibleTop && v.start <= visibleBottom)
    .map((v) => paged.getChannel(v.index)?.ref)
    .filter((ref): ref is ItemRef => !!ref);
  const missingVisible = visibleRefs.some((ref) => {
    const k = itemKey(ref);
    const current = answers.some(({ q, span }) =>
      !!q.data && !!span && span[0] <= shownTime[0] && span[1] >= shownTime[1] && Object.prototype.hasOwnProperty.call(q.data, k));
    return !current && !cachedAnswers.some(({ data }) => Object.prototype.hasOwnProperty.call(data, k));
  });
  const quickStart = Math.floor(shownTime[0] / GRID_EXTEND) * GRID_EXTEND - GRID_EXTEND;
  const quickEnd = Math.ceil(shownTime[1] / GRID_EXTEND) * GRID_EXTEND + GRID_EXTEND;
  const quickKey = `${listKey}|${quickStart}|${quickEnd}|${visibleRefs.map(itemKey).join('|')}`;
  const [quickRequest, setQuickRequest] = useState<{ key: string; start: number; end: number; refs: ItemRef[] } | null>(null);
  useEffect(() => {
    if (!pageMeasured || !missingVisible || visibleRefs.length === 0) return;
    const id = window.setTimeout(() => setQuickRequest({ key: quickKey, start: quickStart, end: quickEnd, refs: visibleRefs }), GRID_SCROLL_IDLE_MS);
    return () => window.clearTimeout(id);
  }, [pageMeasured, quickKey, missingVisible]); // eslint-disable-line react-hooks/exhaustive-deps
  const quickCurrent = quickRequest?.key === quickKey;
  const quickArgs = gridArgs(
    quickRequest?.refs ?? [],
    new Date((quickRequest?.start ?? quickStart) - offsetMs).toISOString(),
    new Date((quickRequest?.end ?? quickEnd) - offsetMs).toISOString(),
  );
  const quickGrid = useRpcQuery('epg.grid', quickArgs, {
    enabled: pageMeasured && quickCurrent && missingVisible,
    staleTime: GRID_STALE_MS,
    gcTime: GRID_CACHE_MS,
    keepPrevious: true,
    queryKeyHashFn: gridKeyHash,
  });
  // A small move can change the request's bucket or visible row set while its previous answer
  // still covers the screen. Retain that answer, with its actual query span, until replaced.
  const quickSpan = useRef<Span | null>(null);
  if (quickGrid.data && !quickGrid.isPlaceholderData) quickSpan.current = [Date.parse(quickArgs.from), Date.parse(quickArgs.to)];
  /**
   * A row's XMLTV programmes, and whether they are the answer for the window on screen (`fresh`).
   * While that answer loads, the row keeps what an answer for an overlapping window said (the
   * window before a move, or the placeholder standing in): the same arrays, so a memoised row
   * holds still through a window move. undefined while loading, [] when the guide has none.
   */
  const gridEntry = (k: ItemKey): { list: EpgProgram[] | undefined; fresh: boolean } => {
    for (const { q, keys, span } of answers) {
      if (!q.data || !span || !(span[0] < shownTime[1] && span[1] > shownTime[0])) continue;
      const list = q.data[k];
      const own = !q.isPlaceholderData;
      if (own && span[0] === dataStart && span[1] === dataEnd && (list || keys.has(k))) return { list: list ?? NO_PROGRAMS, fresh: true };
    }
    // A rolling query's previous answer often still covers the entire screen. Keep its
    // existing tiles until the replacement arrives, instead of switching to a distant
    // prefetched slice and rebuilding the row twice for one navigation.
    for (const { q, span } of answers) {
      if (q.data && span && span[0] <= shownTime[0] && span[1] >= shownTime[1] && Object.prototype.hasOwnProperty.call(q.data, k)) {
        return { list: q.data[k] ?? NO_PROGRAMS, fresh: false };
      }
    }
    for (const { data } of cachedAnswers) {
      if (Object.prototype.hasOwnProperty.call(data, k)) return { list: data[k] ?? NO_PROGRAMS, fresh: true };
    }
    if (quickGrid.data && quickSpan.current && quickSpan.current[0] + offsetMs <= shownTime[0] && quickSpan.current[1] + offsetMs >= shownTime[1] &&
        Object.prototype.hasOwnProperty.call(quickGrid.data, k)) {
      return { list: quickGrid.data[k] ?? NO_PROGRAMS, fresh: false };
    }
    for (const { q, keys, span } of answers) {
      if (!q.data || !span || !(span[0] < shownTime[1] && span[1] > shownTime[0])) continue;
      if (q.data[k]) return { list: q.data[k], fresh: false };
      if (!q.isPlaceholderData && keys.has(k)) return { list: NO_PROGRAMS, fresh: false };
    }
    return { list: undefined, fresh: false };
  };
  const gridList = (k: ItemKey): EpgProgram[] | undefined => gridEntry(k).list;
  const shortRefs = useMemo(() => {
    const out: ItemRef[] = [];
    if (!shortEpgOn) return out;
    for (let i = shortRows.first; i <= shortRows.last; i++) {
      const ch = getChannel(i);
      if (!ch) continue;
      const list = gridList(itemKey(ch.ref));
      if (list && list.length === 0) out.push(ch.ref);
    }
    return out;
    // gridList reads gridA/gridB, listed by their answers, and the window.
  }, [shortEpgOn, shortRows, getChannel, gridA.data, gridB.data, gridA.isPlaceholderData, gridB.isPlaceholderData, quickGrid.data, shownTime, dataStart, dataEnd, prefetchVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const shortFor = useShortEpgPreviews(sourceId, shortEpgOn, shortRefs, now);
  const hasShortData = shortRefs.some((r) => (shortFor(r)?.length ?? 0) > 0);
  // Xtream's simple data table can reach days before the bulk XMLTV download. Warm visible rows
  // when XMLTV has a gap within the six-hour scroll buffer, before a horizontal move exposes it.
  // A vertical fling still drops queued offscreen calls; at most two are in flight.
  const xtreamOn = kind === 'xtream';
  const xtreamRefs = useMemo(() => {
    const out: ItemRef[] = [];
    if (!xtreamOn || !pageMeasured || dataStart !== wantedDataStart || dataEnd !== wantedDataEnd ||
        shortRows.first !== first || shortRows.last !== last) return out;
    const probeStart = Math.max(dataStart, shownTime[0] - GRID_DATA_BEFORE) - offsetMs;
    const probeEnd = Math.min(dataEnd, shownTime[1] + GRID_DATA_BEFORE) - offsetMs;
    // This endpoint is the archive table; a future-only window gains nothing from it.
    if (probeStart >= now) return out;
    for (let i = shortRows.first; i <= shortRows.last; i++) {
      const ch = getChannel(i);
      if (!ch) continue;
      const entry = gridEntry(itemKey(ch.ref));
      if (entry.fresh && hasGuideGap(entry.list ?? NO_PROGRAMS, probeStart, probeEnd)) out.push(ch.ref);
    }
    return out;
    // gridEntry reads the two grid answers and their windows.
  }, [xtreamOn, pageMeasured, dataStart, dataEnd, wantedDataStart, wantedDataEnd, shortRows, first, last, shownTime, offsetMs, now, getChannel,
    gridA.data, gridB.data, gridA.isPlaceholderData, gridB.isPlaceholderData, prefetchVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const xtreamFor = useXtreamGridPrograms(sourceId, xtreamOn, xtreamRefs, now);
  const hasXtreamData = xtreamRefs.some((ref) => {
    const programs = xtreamFor(ref);
    return !!programs && hasProgramInRange(programs, shownTime[0] - offsetMs, shownTime[1] - offsetMs);
  });
  // Each row's display list is kept while its sources are the same objects, so a memoised row
  // sees the same array from render to render (L2-perf-ui-1).
  const programsCache = useRef(new Map<ItemKey, { list?: EpgProgram[]; portal?: EpgProgram[]; xtream?: EpgProgram[]; short?: readonly EpgProgram[]; offset: number; start: number; end: number; out: EpgProgram[] | undefined }>());
  const programsFor = (ch: Channel | undefined): EpgProgram[] | undefined => {
    if (!ch) return undefined;
    const k = itemKey(ch.ref);
    const list = gridList(k);
    const portal = isStalker ? (ch.archive?.enabled ? archivePortal : plainPortal).get(ch.ref) : undefined;
    const xtream = xtreamFor(ch.ref);
    // guide: an empty XMLTV row takes the provider's short guide.
    const short = !(portal && portal.length > 0) && shortEpgOn && list?.length === 0 ? shortFor(ch.ref) : undefined;
    const offset = prefs.epgOffsetMinutes;
    const tableStart = xtream?.length ? dataStart : 0;
    const tableEnd = xtream?.length ? dataEnd : 0;
    const cache = programsCache.current;
    const hit = cache.get(k);
    if (hit && hit.list === list && hit.portal === portal && hit.xtream === xtream && hit.short === short && hit.offset === offset && hit.start === tableStart && hit.end === tableEnd) return hit.out;
    let out: EpgProgram[] | undefined;
    // The portal's programmes are the provider's guide (no series rules, no guide search).
    if (portal && portal.length > 0) out = shiftPrograms(mergePrograms(markFromProvider(portal), list ?? []), offset);
    else if (xtream && xtream.length > 0) {
      // The table may contain weeks of listings. Select only the rolling data window;
      // programme groups prepare its new edges without changing the native track.
      const provider = markFromProvider(programsInRange(xtream, dataStart - offsetMs, dataEnd - offsetMs));
      out = shiftPrograms(mergePrograms(list ?? [], short?.length ? mergePrograms(provider, short) : provider), offset);
    }
    else if (short && short.length > 0) out = shiftPrograms([...short], offset);
    else if (list) out = list.length === 0 ? NO_PROGRAMS : shiftPrograms([...list].sort((a, b) => ms(a.start) - ms(b.start)), offset);
    if (cache.size >= PROGRAMS_CACHE_MAX) cache.clear();
    cache.set(k, { list, portal, xtream, short, offset, start: tableStart, end: tableEnd, out });
    return out;
  };
  const gridError = gridA.error ?? gridB.error;
  /**
   * A row's programmes for drawing. Once the guide's request failed, a row with nothing else to
   * show (no provider table on its way) is an empty row, not a skeleton that never resolves.
   */
  const rowPrograms = (ch: Channel | undefined): EpgProgram[] | undefined =>
    programsFor(ch) ?? (gridError && ch && (!xtreamOn || xtreamFor(ch.ref) !== undefined) ? NO_PROGRAMS : undefined);
  const retryGrid = () => {
    if (gridA.error) void gridA.refetch();
    if (gridB.error) void gridB.refetch();
  };
  // Guides hold programmes, yet none of these channels matched one: the way out is matching a
  // channel to its guide channel, not adding another XMLTV address.
  const guides = useRpcQuery('epg.sources', undefined, { staleTime: 60_000 });
  const guidesLoaded = !!guides.data?.some((g) => g.enabled && g.programCount > 0);
  // A moved window can briefly hold the previous empty XMLTV answer while its new one loads.
  // Xtream also has per-channel table/short-guide work in flight. Neither is proof that the
  // visible time is empty until every row and requested provider answer has settled.
  const xtreamGuideSettled = !xtreamOn || (
    pageMeasured && dataStart === wantedDataStart && dataEnd === wantedDataEnd &&
    shortRows.first === first && shortRows.last === last &&
    vItems.every((v) => {
      const ch = getChannel(v.index);
      return !!ch && gridEntry(itemKey(ch.ref)).fresh;
    }) &&
    xtreamRefs.every((ref) => xtreamFor(ref) !== undefined) &&
    shortRefs.every((ref) => shortFor(ref) !== undefined)
  );
  const noEpgAnywhere =
    !isStalker &&
    gridsLoaded &&
    xtreamGuideSettled &&
    !hasShortData && // guide
    !hasXtreamData &&
    !!gridA.data && Object.values(gridA.data).every((l) => l.length === 0) && (!gridB.data || Object.values(gridB.data).every((l) => l.length === 0));

  // ---- navigation ---------------------------------------------------------
  // Clicks and key repeat can outrun renders: each move starts from here, not from a stale render.
  const startRef = useRef(start);
  startRef.current = start;
  /** The URL the next write starts from: the router's, or the last one written ahead of it. */
  const latestParams = useRef(params);
  const seenParams = useRef(params);
  if (seenParams.current !== params) {
    seenParams.current = params;
    latestParams.current = params;
  }
  const urlTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(urlTimer.current), []);
  /** Writes the URL (a new history entry, or `replace`); `at` is the window start it now holds. */
  const writeUrl = (edit: (p: URLSearchParams) => void, at: number | null, replace: boolean) => {
    window.clearTimeout(urlTimer.current);
    const next = new URLSearchParams(latestParams.current);
    edit(next);
    if (at === null) next.delete('at');
    else next.set('at', String(at));
    latestParams.current = next;
    setParams(next, { replace, state: { guideUrlOwner: urlOwner.current } });
  };
  /** Explicit navigation can re-centre the fixed canvas, but a wheel gesture never does. */
  const requestView = (time: number, live: boolean) => {
    const recenter = time < start + 6 * HOUR || time > end - 6 * HOUR;
    const root = scroller.current;
    // An existing native canvas can move in the input handler. Waiting for a React commit
    // made the scroll compete with router updates and programme-buffer replacement.
    if (!recenter && root && laidRoot.current === root && laidTrack.current === trackBase && laidPx.current === pxPerMin && laidRtl.current === rtl) {
      const target = live ? time + nowScroll(now, time, pxPerMin, (viewWidth.current || pageWidth) - channelCol) / pxPerMin * MINUTE : time;
      if (live) navigationAt.current = target;
      moveViewTo(target, root, false, true);
    } else {
      if (recenter) setTrackBase(time);
      setRequestedView({ id: ++requestId.current, time, live });
    }
  };
  /** Counts explicit jumps (Now, a day or step, Jump to, a search hit): only those announce the window. */
  const [jumpSeq, setJumpSeq] = useState(0);
  /** Moves the window to `at` (floored to its slot), with a new history entry. `category: null` also shows all channels. */
  const goTo = useStable((at: number, opts: { category?: null } = {}) => {
    const slot = floorLocal(at, GRID_SLOT_MIN);
    setJumpSeq((n) => n + 1);
    startRef.current = slot - GRID_TRACK_BEFORE;
    navigationAt.current = slot;
    setWinAt(slot);
    requestView(slot, false);
    writeUrl((p) => {
      if (opts.category === null) {
        p.delete('category');
        p.delete('view');
        p.delete('focus');
      }
    }, slot, false);
  });
  /** Keep the URL near the visible time without making router renders part of a wheel gesture. */
  const settleScrollUrl = (time: number) => {
    // The scroll position, and so the time, has fractions on a scaled screen; the address takes none.
    const slot = floorLocal(Math.round(time), GRID_SLOT_MIN);
    navigationAt.current = time;
    window.clearTimeout(urlTimer.current);
    const base = latestParams.current.toString();
    urlTimer.current = window.setTimeout(() => {
      if (latestParams.current.toString() === base) writeUrl(() => undefined, slot, true);
    }, GRID_URL_SETTLE_MS);
  };
  /** Earlier or later by most of what is on screen, onto a slot line. */
  const step = useStable((dir: 1 | -1) => goTo(nearestSlot(navigationAt.current + dir * guideStep(viewportMs))));
  // A calendar day, not 24 h: across a DST change the window keeps its wall-clock time.
  const shiftDay = useStable((days: 1 | -1) => goTo(nearestSlot(addLocalDays(navigationAt.current, days))));
  const toNow = useStable(() => {
    const s = defaultStart(Date.now());
    setJumpSeq((n) => n + 1);
    manualView.current = false;
    setNowStart(s);
    startRef.current = s - GRID_TRACK_BEFORE;
    navigationAt.current = s;
    setWinAt(null);
    requestView(s, true);
    window.clearTimeout(urlTimer.current);
    if (latestParams.current.has('at')) writeUrl(() => undefined, null, false);
  });
  // Back to an entry without `at` (or a link without it): the window follows now again.
  const followsNow = winAt === null && !manualView.current;
  useKeepTime(() => (manualView.current || winAt !== null ? viewAtRef.current : null));
  useEffect(() => {
    if (followsNow) setNowStart(defaultStart(Date.now()));
  }, [followsNow]);
  const setQuery = useStable((key: string, value: string | undefined) => {
    writeUrl(
      (p) => {
        if (value) p.set(key, value);
        else p.delete(key);
        // `focus` (LG-01) opened the guide at a channel of the list it came with: another source,
        // group or view starts at its top, and must not jump back to that channel (or to a channel
        // of another source with the same id).
        p.delete('focus');
        if (key === 'source') p.delete('category');
        // A group and a view replace each other; a view stays on another source.
        if (key === 'category') p.delete('view');
        if (key === 'view') p.delete('category');
      },
      manualView.current ? floorLocal(viewAtRef.current, GRID_SLOT_MIN) : winAt === null ? null : floorLocal(navigationAt.current, GRID_SLOT_MIN),
      true,
    );
  });

  // ---- keyboard cursor ------------------------------------------------------
  const [cursor, setCursor] = useState<{ row: number; time: number }>({ row: 0, time: now });
  const focusPending = useRef(false);
  /** On a phone the cell the pending focus lands on also opens its details (a programme picked elsewhere). */
  const openPending = useRef(false);
  const windowPrograms = (row: number) => (programsFor(paged.getChannel(row)) ?? []).filter((p) => ms(p.end) > dataStart && ms(p.start) < dataEnd);
  const cursorProgram = (row: number, time: number) => {
    const inWindow = windowPrograms(row);
    const i = programIndexAt(inWindow, time);
    return i >= 0 ? inWindow[i] : undefined;
  };
  /**
   * True once the row's guide answer for the window on screen is in. Until then the row shows the
   * previous window's programmes (or none), and a cell picked from those would be the wrong one:
   * the cell the cursor just left, or the channel cell (L3-guide-library-1, L3-guide-library-3).
   */
  const rowReady = (row: number) => {
    const ch = paged.getChannel(row);
    // A guide that failed is not coming: the row is as ready as it gets (its channel cell takes the cursor).
    return !!ch && dataStart === wantedDataStart && dataEnd === wantedDataEnd && (gridEntry(itemKey(ch.ref)).fresh || !!gridError);
  };

  /**
   * `row`, or the nearest row from it in the direction `dir` (then back the other way) that is not
   * a provider's heading: those rows hold no cell to land on. A row not loaded yet counts.
   */
  const cursorRowFrom = (row: number, dir: 1 | -1) => {
    for (const d of [dir, -dir]) {
      for (let j = row; j >= 0 && j < count; j += d) {
        const ch = paged.getChannel(j);
        if (!ch || !isSeparatorName(ch.name)) return j;
      }
    }
    return row;
  };
  // A heading under the cursor (the first row of many providers' lists, or one a list change put
  // there) hands it to the channel below, so the grid keeps a cell to tab to.
  const cursorOnHeading = !!paged.getChannel(cursor.row) && isSeparatorName(paged.getChannel(cursor.row)!.name);
  useEffect(() => {
    if (cursorOnHeading) setCursor((c) => ({ ...c, row: cursorRowFrom(c.row, 1) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursorOnHeading]);

  // Key repeat can outrun renders: keys read the cursor from here, not from a stale render.
  const cursorRef = useRef(cursor);
  cursorRef.current = cursor;
  /** The element in the grid that last had focus, to notice when a re-render removes it. */
  const lastFocused = useRef<HTMLElement | null>(null);
  /** The cell the cursor is on; null while its row's guide for this window is still loading. */
  const cursorElement = (row: number, time: number) => {
    const p = cursorProgram(row, time);
    // A programme already in the overlapping cached slice remains valid while the next slice
    // loads. Only an absent programme needs to wait for the new answer.
    if (!p && !rowReady(row)) return null;
    const sel = p ? `[data-cell-row="${row}"][data-start="${p.start}"]` : `[data-channel-row="${row}"]`;
    return scroller.current?.querySelector<HTMLElement>(sel) ?? null;
  };

  // The browser owns horizontal scrolling. This canvas never changes width during a gesture,
  // and scroll events only observe its position for the toolbar and rolling guide queries.
  const gridMounted = !paged.error && !paged.isLoading && !!sourceId && count > 0;
  const [stickyTitlesManager] = useState(createStickyTitleManager);
  const stickyTitles = useRef(stickyTitlesManager);
  const clockPosition = ((now - origin) / MINUTE) * pxPerMin;
  const clockPositionRef = useRef(clockPosition);
  clockPositionRef.current = clockPosition;
  useLayoutEffect(() => {
    if (scroller.current) updateGuideClock(scroller.current, clockPosition);
  }, [clockPosition, gridMounted]);
  const [hydration] = useState(createGuideHydrator);
  const wheelScroller = useRef(createGuideWheelScroller());
  const viewWidth = useRef(0);
  const scrollX = useRef(0);
  const observedScrollX = useRef(0);
  const nativeScrollSnapshot = useRef<{ root: HTMLElement; x: number; y: number } | null>(null);
  const scrollFrame = useRef(0);
  const viewportPublishAt = useRef(0);
  const viewportTimer = useRef(0);
  const horizontalIdleTimer = useRef(0);
  const programmaticX = useRef<number | null>(null);
  const laidRoot = useRef<HTMLElement | null>(null);
  const laidTrack = useRef(trackBase);
  const laidPx = useRef(pxPerMin);
  const laidRtl = useRef(rtl);
  const laidRequest = useRef(0);
  const laidWidth = useRef(false);
  const publishHydrationViewport = useStable((root: HTMLElement, x: number, width: number, knownY?: number) => {
    const y = knownY ?? root.scrollTop;
    const height = virtualizer.scrollRect?.height || 720;
    // Until the track has a measured width, assume a typical one, as the height does, so the
    // first screen renders at once instead of one offscreen group per frame.
    const trackView = width > channelCol ? width - channelCol : 1280;
    hydration.setViewport({
      left: x,
      right: x + trackView,
      firstRow: Math.max(0, Math.floor(y / rowH)),
      lastRow: Math.min(count - 1, Math.floor((y + height - headerH - 1) / rowH)),
    });
  });
  useLayoutEffect(() => {
    const root = scroller.current;
    if (root) publishHydrationViewport(root, scrollX.current, viewWidth.current || pageWidth);
  }, [gridMounted, virtualizer.scrollRect?.height, rowH, headerH, count, publishHydrationViewport, pageWidth]);
  const publishViewport = useStable((root: HTMLElement, immediate = false, fromFrame = false, known?: { x: number; y: number }) => {
    const width = viewWidth.current || root.clientWidth || pageWidth;
    viewWidth.current = width;
    const max = Math.max(0, channelCol + trackWidth - width);
    // Native scroll events already read both offsets before changing any styles. Reuse that
    // snapshot through the animation frame rather than forcing layout after our own writes.
    // Idle and resize callers omit it to observe native motion whose event has not arrived.
    const x = Math.min(max, known?.x ?? scrollStart(root, rtl));
    const y = known?.y ?? root.scrollTop;
    nativeScrollSnapshot.current = { root, x, y };
    scrollX.current = x;
    publishHydrationViewport(root, x, width, y);
    const time = start + x / pxPerMin * MINUTE;
    viewAtRef.current = time;
    root.dataset.viewAt = String(time);
    const visibleMs = width > channelCol ? (width - channelCol) / pxPerMin * MINUTE : baseWindowMs;
    // Replace the initial planning span on measurement, and recenter after a resize or zoom.
    // Ordinary scrolls reuse the same window until they enter its guard band.
    const geometry = renderWindowGeometry.current;
    const sameGeometry = geometry?.width === width && geometry.pxPerMin === pxPerMin && geometry.channelCol === channelCol;
    const nextRenderWindow = nextGuideRenderWindow(time, time + visibleMs,
      sameGeometry ? renderWindowRef.current : undefined);
    if (width > channelCol && !sameGeometry) renderWindowGeometry.current = { width, pxPerMin, channelCol };
    if (nextRenderWindow !== renderWindowRef.current) {
      renderWindowRef.current = nextRenderWindow;
      setRenderWindow(nextRenderWindow);
    }
    const publish = () => {
      const visibleWidth = width > channelCol ? width : channelCol + baseWindowMs / MINUTE * pxPerMin;
      const next = visibleGuideTime(start, x, visibleWidth, channelCol, pxPerMin, end);
      stickyTitles.current.update(x);
      const crossing = guideDataStart(next[0]) !== guideDataStart(shownTime[0]);
      const elapsed = performance.now() - viewportPublishAt.current;
      if (immediate || crossing || elapsed >= GRID_VIEWPORT_PUBLISH_MS) {
        window.clearTimeout(viewportTimer.current);
        viewportTimer.current = 0;
        viewportPublishAt.current = performance.now();
        setShownTime((prev) => prev[0] === next[0] && prev[1] === next[1] ? prev : next);
      } else if (!viewportTimer.current) {
        viewportTimer.current = window.setTimeout(() => {
          viewportTimer.current = 0;
          const latest = nativeScrollSnapshot.current;
          publishViewport(root, true, false, latest?.root === root ? latest : undefined);
        }, GRID_VIEWPORT_PUBLISH_MS - elapsed);
      }
    };
    if (immediate) {
      cancelAnimationFrame(scrollFrame.current);
      scrollFrame.current = 0;
      publish();
    } else if (fromFrame) {
      publish();
    } else if (!scrollFrame.current) {
      scrollFrame.current = requestAnimationFrame(() => {
        scrollFrame.current = 0;
        const latest = nativeScrollSnapshot.current;
        publishViewport(root, false, true, latest?.root === root ? latest : undefined);
      });
    }
    return { x, time };
  });
  /**
   * The pinned channel column is native-sticky only while the grid moves sideways (see
   * `createStickyTitleManager`). The attribute's only dependents are the pinned cells.
   */
  const setPinsMoving = useStable((next: boolean) => {
    const root = scroller.current;
    if (!root || next === stickyTitles.current.moving) return;
    stickyTitles.current.setMoving(next, scrollX.current);
    if (next) root.setAttribute(GUIDE_MOVING_ATTR, '');
    else root.removeAttribute(GUIDE_MOVING_ATTR);
  });
  /** Presses that may scroll sideways on the compositor (touch, the horizontal scrollbar). */
  const heldPointers = useRef(new Set<number>());
  const quickAction = useRef<QuickActionHandle>(null);
  /** Offers the quick action of the cell under the pointer again: none is offered while the grid moves. */
  const hoverAgain = useRef<(() => void) | null>(null);
  const observeHorizontalInput = useStable((markGesture: boolean = true) => {
    // Mark continuous motion for diagnostics. CSS sticky keeps clipped titles in place.
    // This marker has no CSS dependents: ancestor hover rules made every tile restyle here.
    if (markGesture && scroller.current && scroller.current.dataset.guideScrolling === undefined) scroller.current.dataset.guideScrolling = '';
    horizontalScrolling.current = true;
    setPinsMoving(true);
    quickAction.current?.hide(true);
    window.clearTimeout(horizontalIdleTimer.current);
    horizontalIdleTimer.current = window.setTimeout(() => {
      // Read the final native offset even if its scroll event has not yet been delivered.
      if (scroller.current) publishViewport(scroller.current, true);
      horizontalScrolling.current = false;
      if (scroller.current) delete scroller.current.dataset.guideScrolling;
      if (heldPointers.current.size === 0) setPinsMoving(false);
      setBufferStart(guideDataStart(viewAtRef.current));
      hoverAgain.current?.();
    }, GRID_HORIZONTAL_IDLE_MS);
  });
  useEffect(() => () => {
    cancelAnimationFrame(scrollFrame.current);
    window.clearTimeout(viewportTimer.current);
    window.clearTimeout(horizontalIdleTimer.current);
    hydration.reset();
  }, []);
  useLayoutEffect(() => {
    const root = scroller.current;
    if (!root || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      // The grid's client width can also change when a channel filter removes its scrollbar.
      const width = root.clientWidth || pageWidth;
      if (width === viewWidth.current) return;
      viewWidth.current = width;
      publishViewport(root, true);
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, [gridMounted, pageWidth, publishViewport]);
  const moveViewTo = useStable((time: number, root: HTMLElement, updateUrl = true, deferBuffer = false) => {
    if (!Number.isFinite(time)) return;
    const y = root.scrollTop;
    const width = viewWidth.current || root.clientWidth || pageWidth;
    viewWidth.current = width;
    const max = Math.max(0, channelCol + trackWidth - width);
    const x = Math.max(0, Math.min(max, (time - start) / MINUTE * pxPerMin));
    wheelScroller.current.cancel(root);
    // A button jump moves the native viewport immediately. The buffer effect and shared
    // hydration queue prepare its surrounding hours without replacing overlapping tiles.
    // Update sticky title eligibility immediately for jumps, or once per frame for gestures.
    if (deferBuffer) observeHorizontalInput(false);
    else {
      window.clearTimeout(horizontalIdleTimer.current);
      horizontalScrolling.current = false;
      delete root.dataset.guideScrolling;
      setBufferStart(guideDataStart(time));
    }
    programmaticX.current = x;
    observedScrollX.current = x;
    root.scrollLeft = scrollLeftFor(x, rtl);
    publishViewport(root, true, false, { x, y });
    // An instant jump places the pins itself, before this frame paints.
    if (!deferBuffer && heldPointers.current.size === 0) setPinsMoving(false);
    if (updateUrl) {
      manualView.current = true;
      settleScrollUrl(viewAtRef.current);
    }
  });
  useLayoutEffect(() => {
    const root = scroller.current;
    if (!root) {
      laidRoot.current = null;
      return;
    }
    viewWidth.current = root.clientWidth || pageWidth;
    viewPlaced.current = true;
    const first = laidRoot.current !== root;
    const trackChanged = laidTrack.current !== trackBase;
    const scaleChanged = laidPx.current !== pxPerMin || laidRtl.current !== rtl;
    const jump = requestedView && requestedView.id !== laidRequest.current ? requestedView : null;
    const firstWidth = !laidWidth.current && root.clientWidth > 0;
    laidRoot.current = root;
    laidTrack.current = trackBase;
    laidPx.current = pxPerMin;
    laidRtl.current = rtl;
    if (jump) laidRequest.current = jump.id;
    if (root.clientWidth > 0) laidWidth.current = true;
    if (jump) {
      const time = jump.live
        ? jump.time + nowScroll(now, jump.time, pxPerMin, root.clientWidth - channelCol) / pxPerMin * MINUTE
        : jump.time;
      // Now shows what is on now, not the window's start: the steps go from there.
      if (jump.live) navigationAt.current = time;
      moveViewTo(time, root, false, true);
    } else if (first && viewAtRef.current === baseStart && winAt === null) {
      // The first live view places now inside the track; later remounts keep their last time.
      const time = liveViewAt(now, pxPerMin, root.clientWidth - channelCol);
      navigationAt.current = time;
      moveViewTo(time, root, false);
    } else if (first || trackChanged || scaleChanged || firstWidth) {
      // Zoom, direction and a deliberate re-centre preserve the time at the viewport edge.
      moveViewTo(viewAtRef.current, root, false);
    }
  }, [trackBase, requestedView, gridMounted, pageWidth, channelCol, pxPerMin, rtl]);

  // ---- the top gives way to the grid ------------------------------------------
  const topRef = useRef<HTMLElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const { tall, raised, follow, reset } = useTopFrame(topRef, sheetRef);
  /** How much of the top the grid gains, px. Observed, so a scroll event measures nothing. */
  const topGain = useRef(0);
  useLayoutEffect(() => {
    const el = topRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const kept = topKept(compact) * rem;
    const observer = new ResizeObserver((entries) => {
      const height = entries[0]?.contentRect.height ?? 0;
      if (height > kept + 1) topGain.current = height - kept;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [rem, compact]);
  // Another list starts at its first row; one that is gone or still loading has none.
  useLayoutEffect(() => {
    if (!gridMounted) reset();
  }, [gridMounted, reset]);

  // ---- zoom -----------------------------------------------------------------
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const zoomBy = useStable((delta: number) => {
    const next = clampGuideZoom(zoomRef.current + delta);
    if (next === zoomRef.current) return;
    zoomRef.current = next;
    storeGuideZoom(next);
    setZoom(next);
  });
  const lastWheelZoom = useRef(Number.NEGATIVE_INFINITY);
  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        wheelScroller.current.cancel(root);
        if (e.deltaY === 0) return;
        e.preventDefault();
        const at = performance.now();
        if (at - lastWheelZoom.current >= WHEEL_ZOOM_MS) {
          lastWheelZoom.current = at;
          zoomBy(e.deltaY < 0 ? 1 : -1);
        }
      } else {
        if (e.deltaX !== 0 || (e.shiftKey && e.deltaY !== 0)) {
          observeHorizontalInput();
          // User scrolling takes precedence over a pending keyboard focus reveal, even if a
          // guide answer renders before the browser delivers its next scroll event.
          manualView.current = true;
          focusPending.current = false;
        }
        // Some systems have already put Shift-wheel on deltaX; others leave it on deltaY.
        // Larger wheel steps need motion between events, not one instantaneous jump per notch.
        const raw = e.deltaX || e.deltaY;
        const step = isWheelStep(raw, e.deltaMode);
        if (e.shiftKey && raw !== 0 && (e.deltaX === 0 || step)) {
          e.preventDefault();
          const page = e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? (viewWidth.current || root.clientWidth || pageWidth) : 0;
          const delta = wheelDeltaPx(raw, e.deltaMode, page);
          const max = Math.max(0, channelCol + trackWidth - (viewWidth.current || root.clientWidth || pageWidth));
          wheelScroller.current.move(root, delta, max, rtl, step && guideWheelMotionAllowed());
        } else {
          // Trackpad/native wheel input takes over immediately from any unfinished wheel step.
          wheelScroller.current.cancel(root);
        }
      }
    };
    const cancelWheel = () => wheelScroller.current.cancel(root);
    // A touch pan and a horizontal scrollbar drag move on the compositor before the page hears
    // of them, so the pins turn sticky on the press (and stay so until the motion settles).
    const held = heldPointers.current;
    let release = 0;
    const onPointerDown = (e: PointerEvent) => {
      cancelWheel();
      if (e.pointerType !== 'touch' && (e.target !== root || e.clientY - root.getBoundingClientRect().top < root.clientHeight)) return;
      held.add(e.pointerId);
      window.clearTimeout(release);
      setPinsMoving(true);
    };
    const onPointerEnd = (e: PointerEvent) => {
      if (!held.delete(e.pointerId) || held.size > 0) return;
      // A sideways scroll the press started keeps the pins sticky until its own idle timer.
      window.clearTimeout(release);
      release = window.setTimeout(() => {
        if (held.size === 0 && !horizontalScrolling.current) setPinsMoving(false);
      }, GRID_HORIZONTAL_IDLE_MS);
    };
    const settleWheel = () => wheelScroller.current.settled(root);
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) cancelWheel();
    };
    root.addEventListener('wheel', onWheel, { passive: false });
    root.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointerup', onPointerEnd, { passive: true });
    window.addEventListener('pointercancel', onPointerEnd, { passive: true });
    root.addEventListener('touchstart', cancelWheel, { passive: true });
    root.addEventListener('keydown', onKey);
    root.addEventListener('scrollend', settleWheel);
    return () => {
      root.removeEventListener('wheel', onWheel);
      root.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerEnd);
      window.removeEventListener('pointercancel', onPointerEnd);
      held.clear();
      window.clearTimeout(release);
      root.removeEventListener('touchstart', cancelWheel);
      root.removeEventListener('keydown', onKey);
      root.removeEventListener('scrollend', settleWheel);
      cancelWheel();
    };
  }, [gridMounted, zoomBy, rtl, observeHorizontalInput, setPinsMoving, channelCol, trackWidth, pageWidth]);
  useEffect(() => {
    const root = scroller.current;
    if (root) return attachGuideDragPan(root);
  }, [gridMounted]);

  /** Put a time measured from the fixed track origin at the visible edge. */
  const scrollTrackTo = (root: HTMLElement, x: number) => {
    moveViewTo(start + x / pxPerMin * MINUTE, root);
  };

  // Focus never sits on a cell that is about to unmount: while the cursor's row is off screen or
  // still loading, the grid itself holds focus (and takes the keys); the cell gets it once rendered.
  useLayoutEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const focused = document.activeElement;
    if (lastFocused.current && !lastFocused.current.isConnected && (focused === document.body || focused === null)) {
      lastFocused.current = null;
      // A rolling data slice may remove the focused programme after a native wheel gesture.
      // Keep keyboard focus on the grid without revealing that old programme again.
      if (!manualView.current) focusPending.current = true;
      root.focus({ preventScroll: true });
    }
    // Off screen or not there yet, the cursor's cell takes no Tab: then the grid does, and hands it on (enterGrid).
    const way = cursorElement(cursor.row, cursor.time) ? -1 : 0;
    if (root.tabIndex !== way) root.tabIndex = way;
    if (!focusPending.current) return;
    if (!root.contains(document.activeElement)) {
      focusPending.current = false; // focus went elsewhere meanwhile: leave it there
      openPending.current = false;
      return;
    }
    // The window a move asked for is not on screen yet: its cell does not exist, and a cell of
    // the old window would take focus by mistake. Stay pending until it renders, and until the
    // row's guide for it is in (cursorElement is null until then): the grid holds focus meanwhile,
    // not the cell the cursor left (L3-guide-library-1).
    const el = startRef.current === start ? cursorElement(cursor.row, cursor.time) : null;
    if (!el) {
      if (document.activeElement !== root) root.focus({ preventScroll: true });
      return;
    }
    el.focus({ preventScroll: true });
    focusPending.current = false;
    // Bring the cell into the visible track, worked out from its times rather than measured
    // (L2-guide-library-3): the sticky channel column covers the track's inline start.
    const p = cursorProgram(cursor.row, cursor.time);
    if (!p) return;
    // A programme picked in the palette or on the Search page is what the top of the page is about
    // now (its cell has focus); a phone shows it as a press on its cell would.
    const picked = paged.getChannel(cursor.row);
    if (openPending.current && picked && compact) setDetails({ channel: picked, program: p });
    openPending.current = false;
    const left = ((ms(p.start) - start) / MINUTE) * pxPerMin;
    const right = ((ms(p.end) - start) / MINUTE) * pxPerMin;
    const x = ((viewAtRef.current - start) / MINUTE) * pxPerMin;
    const view = (viewWidth.current || root.clientWidth) - channelCol;
    if (left < x) scrollTrackTo(root, left - 8);
    else if (right > x + view) scrollTrackTo(root, x + Math.min(right - x - view + 8, left - x));
  });

  // ---- what the top is about ---------------------------------------------------
  /** Chosen by a press, the keyboard or a search; `live`: it was on then, so what is on next follows it. */
  const [picked, setPicked] = useState<(GuideSubject & { live: boolean }) | null>(null);
  /** Until something is chosen: the first row on screen with something on. Kept while its list is up. */
  const [lead, setLead] = useState<{ list: string; channel: Channel; row: number } | null>(null);
  useKeepTopChoice(listKey, { picked, lead });
  /** Of the page this one took the place of, until its list is known. */
  const [leftTop, setLeftTop] = useState(leftTopChoice);
  const choose = useStable((channel: Channel, program: EpgProgram | undefined) =>
    setPicked((was) => {
      const live = !program || programWhen(program, now) === 'now';
      return was && was.program?.start === program?.start && itemKey(was.channel.ref) === itemKey(channel.ref) ? was : { channel, program, live };
    }),
  );
  const onAir = (channel: Channel) => programsFor(channel)?.find((p) => programWhen(p, now) === 'now');
  const playingRowChannel = playingHere && playingSource?.isLive ? (paged.loaded.find((l) => itemKey(l.channel.ref) === playingKey)?.channel ?? playingChannel) : undefined;
  if (leftTop?.list === listKey) {
    setLeftTop(null);
    setPicked(leftTop.picked);
    setLead(leftTop.lead);
  } else if (pageMeasured && gridMounted && !picked && !playingRowChannel && lead?.list !== listKey) {
    // Once every row on screen has its guide, or as soon as one above the rest has something on.
    let found: { channel: Channel; row: number } | null = null;
    let firstChannel: { channel: Channel; row: number } | null = null;
    let waiting = vItems.length === 0;
    for (const { index } of vItems) {
      const channel = paged.getChannel(index);
      if (channel && isSeparatorName(channel.name)) continue;
      const programs = rowPrograms(channel);
      // A guide that failed keeps nobody from watching: then it is the first channel.
      if (!channel || (!programs && !gridError)) {
        waiting = true;
        break;
      }
      firstChannel ??= { channel, row: index };
      if (programs?.some((p) => programWhen(p, now) === 'now')) {
        found = { channel, row: index };
        break;
      }
    }
    const next = found ?? (waiting ? null : firstChannel);
    if (next) {
      setLead({ list: listKey, ...next });
      setLeftTop(null);
    }
  }
  // The first Tab into the grid lands on what the top shows.
  const cursorMoved = useRef(false);
  const leadRow = lead?.list === listKey ? lead.row : undefined;
  useEffect(() => {
    if (leadRow !== undefined && !cursorMoved.current) setCursor((c) => (c.row === leadRow ? c : { ...c, row: leadRow }));
  }, [leadRow]);
  const own = picked && picked.channel.ref.sourceId === sourceId ? picked : null;
  const about = own?.channel ?? playingRowChannel ?? (lead?.list === listKey ? lead.channel : undefined);
  // Hide mode has closed over it. The next one is found once the rows are those that are left.
  const aboutHidden = useLockedAway(about?.ref);
  if (aboutHidden && (picked || lead) && !paged.loaded.some((l) => itemKey(l.channel.ref) === itemKey(about!.ref))) {
    setPicked(null);
    setLead(null);
  }
  const aboutChannel = aboutHidden ? undefined : about;
  // What was on when it was chosen gives way to what is on now.
  const rolls = !own || (own.live && (!own.program || programWhen(own.program, now) !== 'now'));
  const aboutKey = aboutChannel && itemKey(aboutChannel.ref);
  /** What the top last had as on now: other hours on screen have no word of it. */
  const lastOn = useRef<{ key: ItemKey; program: EpgProgram } | null>(null);
  const inGrid = aboutChannel && rolls ? onAir(aboutChannel) : undefined;
  if (inGrid && aboutKey) lastOn.current = { key: aboutKey, program: inGrid };
  const held = lastOn.current?.key === aboutKey ? lastOn.current?.program : undefined;
  const on = inGrid ?? (held && programWhen(held, now) === 'now' ? held : undefined);
  // The app's own now-and-next has what the grid's answers do not: a channel whose row is not on screen
  // (the one that plays, further down), and what is on now while the grid shows another day.
  const gridTells = !!aboutKey && gridsLoaded && gridEntry(aboutKey).fresh && now >= dataStart && now < dataEnd;
  const askNow = !!aboutChannel && rolls && !on && !gridTells && gridMounted && !gridError;
  const nowNext = useRpcQuery('epg.nowNext', nowNextArgs(aboutChannel ? [aboutChannel.ref] : NO_REFS, prefs.epgOffsetMinutes), { enabled: askNow, staleTime: 60_000 });
  const told = askNow && aboutKey ? nowNext.data?.[aboutKey]?.now : undefined;
  const toldNow = useMemo(() => told && shiftPrograms([told], prefs.epgOffsetMinutes)[0], [told, prefs.epgOffsetMinutes]);
  const toldOver = !!toldNow && programWhen(toldNow, now) === 'past';
  useEffect(() => {
    if (toldOver) refreshNowNext(queryClient, now);
  }, [toldOver, queryClient, now]);
  const subject = useMemo((): GuideSubject | null => {
    if (!aboutChannel) return null;
    if (!rolls) return { channel: aboutChannel, program: own?.program };
    if (on || !askNow) return { channel: aboutChannel, program: on };
    // Until it is known what follows, the top keeps what has just ended.
    if (!nowNext.data && !nowNext.error) return held ? { channel: aboutChannel, program: held } : null;
    return { channel: aboutChannel, program: toldNow };
  }, [aboutChannel, own, rolls, on, held, askNow, nowNext.data, nowNext.error, toldNow]);
  const shownSubject = useSettledSubject(subject, offsetMs);
  const subjectChannel = subject && itemKey(subject.channel.ref);
  /** The programme whose details are open. */
  const [details, setDetails] = useState<ProgrammeRef | null>(null);
  const closeDetails = useCallback(() => setDetails(null), []);
  const detailsHidden = useLockedAway(details?.channel.ref);
  const openDetails = useCallback((channel: Channel, program: EpgProgram) => setDetails({ channel, program }), []);

  // ---- channel row menu (C2: rename and hide from the guide, plus the Live page's other entries) ----
  const [rowMenu, setRowMenu] = useState<GuideMenuRequest | null>(null);
  /** A programme link the clipboard refused, offered to copy from a field (see useProgrammeActions). */
  const [programmeLink, setProgrammeLink] = useState<ProgrammeLink | null>(null);
  const closeProgrammeLink = useCallback(() => setProgrammeLink(null), []);
  const offerProgrammeLink = useCallback((url: string, programme: EpgProgram) => setProgrammeLink({ url, programme }), []);
  const closeRowMenu = useCallback(() => setRowMenu(null), []);
  // "Match guide channel" from the row menu and the no-match notice, as on the Live page.
  const [mapping, setMapping] = useState<Channel | null>(null);
  const closeMapping = useCallback(() => setMapping(null), []);
  // As on Live: the menu shows the new state at once (reopened before the core answers, it says
  // "Remove from favorites" already), and one toggle per channel is in flight at a time, so two
  // quick presses cannot add and remove in a race.
  const [favOverrides, setFavOverrides] = useState<ReadonlyMap<ItemKey, boolean>>(() => new Map());
  const favInFlight = useRef(new Set<ItemKey>());
  const setFavOverride = (key: ItemKey, value: boolean | undefined) =>
    setFavOverrides((prev) => {
      const next = new Map(prev);
      if (value === undefined) next.delete(key);
      else next.set(key, value);
      return next;
    });
  const toggleFavorite = useStable(async (channel: Channel, wasFavorite: boolean) => {
    const key = itemKey(channel.ref);
    if (favInFlight.current.has(key)) return;
    favInFlight.current.add(key);
    setFavOverride(key, !wasFavorite);
    const name = plainChannelName(channel.name, prefs.stripCountryPrefix);
    try {
      // The toast names the channel; a removal carries Undo, which restores its place.
      const now = await toggleFavoriteWithUndo(
        channel.ref,
        { title: channel.name, subtitle: channel.categoryName, posterUrl: channel.logoUrl, contentType: channel.ref.contentType },
        name,
        wasFavorite,
      );
      // The menu's own question, answered: closed, it is not refetched, and a reopen would show
      // the old state until the refetch landed.
      if (now !== undefined) queryClient.setQueryData(rpcKey('favorites.contains', { refs: [channel.ref] }), now ? [channel.ref] : []);
    } finally {
      favInFlight.current.delete(key);
      // The refetched `favorites.contains` is the truth from here on.
      setFavOverride(key, undefined);
    }
  });
  /** The keyboard's way in: the menu of the cursor's programme and channel, anchored at the channel's cell. */
  const openRowMenuAt = (row: number, time: number) => {
    const ch = paged.getChannel(row);
    const cell = scroller.current?.querySelector<HTMLElement>(`[data-channel-row="${row}"]`);
    if (!ch || !cell) return;
    const r = cell.getBoundingClientRect();
    // Near the cell's inline start, which is its right edge in RTL.
    setRowMenu({ pos: { x: rtl ? r.right - 48 : r.left + 48, y: r.bottom - 8 }, channel: ch, programme: cursorProgram(row, time) });
  };

  /**
   * The grid itself has been entered, by an arrow key from the tools or by Tab. The focus goes to the
   * cursor's cell, and where that has been scrolled away to what is on in the first row on screen.
   */
  const enterGrid = (root: HTMLElement) => {
    let { row, time } = cursorRef.current;
    const p = cursorProgram(row, time);
    const [viewStart, viewEnd] = shownTime;
    const top = root.scrollTop;
    const inRows = (row + 1) * rowH > top && row * rowH < top + root.clientHeight - headerH;
    if (!inRows || (p && (ms(p.end) <= viewStart || ms(p.start) >= viewEnd))) {
      row = cursorRowFrom(Math.min(count - 1, Math.ceil(top / rowH)), 1);
      time = now >= viewStart && now < viewEnd ? now : viewStart + MINUTE;
      cursorRef.current = { row, time };
    }
    virtualizer.scrollToIndex(row, { align: 'auto' });
    const cell = cursorElement(row, time);
    if (cell) cell.focus({ preventScroll: true });
    else focusPending.current = true;
    setCursor({ row, time });
  };
  const onGridKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (count === 0 || details) return;
    // A key pressed before the picked programme's cell arrived moves on from it: no detail opens.
    openPending.current = false;
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault();
      openRowMenuAt(cursorRef.current.row, cursorRef.current.time);
      return;
    }
    let { row, time } = cursorRef.current;
    const cur = cursorProgram(row, time);
    // Arrow keys follow the screen, so in RTL ArrowLeft moves later in time.
    const step = timeStep(e.key, rtl);
    const key = step > 0 ? 'later' : step < 0 ? 'earlier' : e.key;
    // The row's guide for this window is still loading and nothing shown holds the cursor's time
    // (it just crossed the queried slice): which programme comes next is not known yet, and a
    // guess would skip one. The press waits for the answer instead (L3-guide-library-1). A guide
    // that failed answers nothing: the keys then step by slot as before.
    if (step !== 0 && !gridError && !rowReady(row) && !(cur && ms(cur.start) <= time && time < ms(cur.end)) && paged.getChannel(row)) {
      e.preventDefault();
      return;
    }
    switch (key) {
      case 'ArrowDown':
        row = Math.min(count - 1, row + 1);
        break;
      case 'ArrowUp':
        row = Math.max(0, row - 1);
        break;
      case 'PageDown':
        row = Math.min(count - 1, row + 8);
        break;
      case 'PageUp':
        row = Math.max(0, row - 8);
        break;
      // The focus effect brings the next or previous programme into view.
      case 'later': {
        const nextT = cur ? ms(cur.end) : time + GRID_SLOT_MIN * MINUTE;
        time = nextT;
        break;
      }
      case 'earlier': {
        const prevT = cur ? ms(cur.start) - 1 : time - GRID_SLOT_MIN * MINUTE;
        time = prevT;
        break;
      }
      case 'Home':
        // Home: back to now on this row; Ctrl+Home also goes to the first channel.
        if (e.ctrlKey || e.metaKey) row = 0;
        toNow();
        time = Date.now();
        break;
      case 'End': {
        // End: the last programme of this row in the visible time range.
        if (e.ctrlKey || e.metaKey) row = count - 1;
        const last = windowPrograms(row).filter((p) => ms(p.start) < shownTime[1] && ms(p.end) > shownTime[0]).at(-1);
        time = last ? Math.max(ms(last.start), shownTime[0]) : shownTime[1] - 1;
        break;
      }
      default:
        return;
    }
    // Up and down pass over provider headings.
    const from = cursorRef.current.row;
    if (row !== from) row = cursorRowFrom(row, row > from ? 1 : -1);
    // From the first channel up, to the tools over the cell; from the last one down, the key is the page's.
    if (key === 'ArrowUp' && row === from) return leaveUp({ preventDefault: () => e.preventDefault(), currentTarget: e.target });
    if (key === 'ArrowDown' && row === from) return;
    e.preventDefault();
    cursorMoved.current = true;
    cursorRef.current = { row, time };
    focusPending.current = true;
    virtualizer.scrollToIndex(row, { align: 'auto' });
    // A keyboard target beyond the mounted time window has no cell for the focus effect to
    // measure. Move the viewport first so that the target mounts in the same update.
    if ((time < renderWindowRef.current[0] || time >= renderWindowRef.current[1] ||
      time < dataStart || time >= dataEnd) && scroller.current) {
      const view = (viewWidth.current || scroller.current.clientWidth) - channelCol;
      scrollTrackTo(scroller.current, ((time - start) / MINUTE) * pxPerMin - Math.max(0, view / 3));
    }
    // A row that isn't rendered yet (or still loading) has no cell to take focus: the grid holds it.
    if (!cursorElement(row, time)) scroller.current?.focus({ preventScroll: true });
    setCursor({ row, time });
    // Fetch beside the current slice before the next press crosses it.
    const shown = windowPrograms(row);
    const at = programIndexAt(shown, time);
    if (at >= 0 && at >= shown.length - 2) prefetchWindow(GRID_DATA_STEP);
    if (at >= 0 && at <= 1) prefetchWindow(-GRID_DATA_STEP);
  };

  /** Fill the query cache without changing the displayed slice or rebuilding programme rows. */
  const prefetchSlice = useStable((s: number) => {
    const e = s + dataWindowMs;
    if (!pageMeasured || (s === dataStart && e === dataEnd)) return;
    const from = new Date(s - offsetMs).toISOString();
    const to = new Date(e - offsetMs).toISOString();
    for (const refs of [refsA, refsB]) {
      if (refs.length === 0) continue;
      const args = gridArgs(refs, from, to);
      void queryClient.prefetchQuery({ queryKey: rpcKey('epg.grid', args), queryFn: () => rpcRaw('epg.grid', args), staleTime: GRID_STALE_MS, gcTime: GRID_CACHE_MS })
        .then(() => setPrefetchVersion((v) => v + 1));
    }
  });
  /** Keyboard moves can request a slice before their destination becomes visible. */
  const prefetchWindow = useStable((delta: number) => prefetchSlice(guideDataStart(shownTime[0] + delta)));
  const prefetchRefsKey = useMemo(() => [...refsA, ...refsB].map(itemKey).join('|'), [refsA, refsB]);
  const horizontalPrefetchTimer = useRef(0);
  // The displayed answer takes priority. One outer slice per direction covers a long fling,
  // with only six hours of overlap instead of repeatedly fetching nearly identical 24h slices.
  useEffect(() => {
    if (!atRest || !gridsLoaded || dataStart !== wantedDataStart || dataEnd !== wantedDataEnd) return;
    // Vertical flings change the channel chunks repeatedly. Wait until those rows have held
    // still before warming distant times for them; otherwise each passed chunk costs two RPCs.
    const verticalIdleMs = performance.now() - vScroll.current.t;
    const delay = Math.max(500, 1000 - verticalIdleMs);
    const id = window.setTimeout(() => {
      horizontalPrefetchTimer.current = 0;
      prefetchSlice(dataStart - outerShift);
      prefetchSlice(dataStart + outerShift);
    }, delay);
    horizontalPrefetchTimer.current = id;
    return () => {
      window.clearTimeout(id);
      if (horizontalPrefetchTimer.current === id) horizontalPrefetchTimer.current = 0;
    };
  }, [atRest, gridsLoaded, dataStart, dataEnd, wantedDataStart, wantedDataEnd, outerShift, prefetchRefsKey, prefetchSlice, verticalIdleVersion]);
  // Both axes scroll natively. Only the vertical axis changes which channel rows are mounted.
  const onGridScroll = (el: HTMLDivElement) => {
    const nativeX = scrollStart(el, rtl);
    const y = el.scrollTop;
    // Width is observed at layout/resize, never measured in the wheel or scroll hot path.
    const x = Math.min(Math.max(0, channelCol + trackWidth - (viewWidth.current || pageWidth)), nativeX);
    nativeScrollSnapshot.current = { root: el, x, y };
    // Idle and resize observations can precede delivery of a scroll event. Track delivered
    // events separately so that those observations cannot make a gesture look idle.
    if (x !== observedScrollX.current) {
      observedScrollX.current = x;
      const programmatic = programmaticX.current !== null && Math.abs(x - programmaticX.current) < 1;
      programmaticX.current = null;
      if (!programmatic) observeHorizontalInput();
      publishViewport(el, false, false, { x, y });
      if (!programmatic) {
        manualView.current = true;
        focusPending.current = false;
        settleScrollUrl(start + x / pxPerMin * MINUTE);
      }
    }
    const vs = vScroll.current;
    if (y !== vs.y) {
      publishHydrationViewport(el, x, viewWidth.current || pageWidth, y);
      window.clearTimeout(horizontalPrefetchTimer.current);
      horizontalPrefetchTimer.current = 0;
      window.clearTimeout(verticalIdleTimer.current);
      verticalIdleTimer.current = window.setTimeout(() => setVerticalIdleVersion((v) => v + 1), 600);
      const t = performance.now();
      vs.v = Math.abs(y - vs.y) / Math.max(1, t - vs.t);
      vs.t = t;
      vs.y = y;
      follow(y, headerH + virtualizer.getTotalSize() + foot - (virtualizer.scrollRect?.height ?? 0) - topGain.current, rowH);
    }
  };

  // ---- guide search and jump (Run 2 C5) ----------------------------------------
  const [jumpOpen, setJumpOpen] = useState(false);
  // The dialog reads the window's start only as it opens: closed, it gets a fixed value, so a
  // scroll or a drag does not re-render it on every frame.
  const [jumpIdleStart] = useState(() => shownTime[0]);
  // How far the guide reaches, so the dialog can dim the days it has nothing for: as it opens, the
  // next fourteen days of a few rows on screen that have programmes (no descriptions). Rows with
  // only the provider's short guide count for nothing, and with none the days are not dimmed.
  const [extent, setExtent] = useState<{ refs: ItemRef[]; from: string; to: string } | null>(null);
  useEffect(() => {
    if (!jumpOpen) return;
    const refs: ItemRef[] = [];
    for (const v of vItems) {
      const ch = paged.getChannel(v.index);
      if (ch && (programsFor(ch)?.length ?? 0) > 0) refs.push(ch.ref);
      if (refs.length >= 8) break;
    }
    const from = Date.now() - offsetMs;
    setExtent(refs.length > 0 ? { refs, from: new Date(from).toISOString(), to: new Date(from + GRID_TRACK_AFTER).toISOString() } : null);
  }, [jumpOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  const extentGrid = useRpcQuery('epg.grid', gridArgs(extent?.refs ?? NO_REFS, extent?.from ?? '', extent?.to ?? ''), {
    enabled: jumpOpen && !!extent,
    staleTime: GRID_STALE_MS,
    // Hashed once per refs array like the grid's own keys: the page renders on every scroll frame.
    queryKeyHashFn: gridKeyHash,
  });
  const guideEnd = useMemo(() => {
    let end = 0;
    for (const list of Object.values(extentGrid.data ?? {})) for (const p of list) end = Math.max(end, ms(p.end));
    return end > 0 ? end + offsetMs : undefined;
  }, [extentGrid.data, offsetMs]);
  // The tools' day label reads the visible span from context (GuideWindowContext), so the rest of the
  // row (the scope, the days, buttons) does not re-render on every scroll frame.
  const guideWindow = useMemo(() => ({ start: shownTime[0], end: shownTime[1] }), [shownTime]);
  const openJump = useCallback(() => setJumpOpen(true), []);
  const closeJump = useCallback(() => setJumpOpen(false), []);
  // The guide's search field: in the row of tools, or in a phone's header (GuideSearch).
  const searchRef = useRef<HTMLInputElement>(null);
  const [searchSlot, setSearchSlot] = useState<HTMLElement | null>(null);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [highlight, setHighlight] = useState<ItemKey | null>(null);
  // Shortcut descriptions, translated once rather than on every render.
  const shortcutText = useMemo(
    () => ({ area: tg('shortcutArea'), jump: tg('jumpTitle'), digits: tg('shortcutDigits') }),
    [tg],
  );
  const guideArea = shortcutText.area;
  useShortcut(
    't',
    (e) => {
      e.preventDefault();
      setJumpOpen(true);
    },
    { description: shortcutText.jump, area: guideArea },
  );

  /** A search hit (display time): move the window to its start, in a group that holds the channel. */
  const selectHit = useStable((hit: GuideSearchHit) => {
    const time = ms(hit.program.start);
    // A view (favorites, a list) may leave the channel out: the hit opens in all channels.
    const group = view ? undefined : groupForHit(categoryId, hit);
    goTo(time, { category: group === categoryId && !view ? undefined : null });
    setHighlight(null);
    setReveal({ key: itemKey(hit.ref), ref: hit.ref, number: hit.channelNumber, time, channelName: plainChannelName(hit.channelName, prefs.stripCountryPrefix), categoryId: group });
  });

  // A programme opened from the global search or the palette (`guideHitLink`): the URL already
  // holds its source and window, and its row is found like a hit of the search panel. Once per
  // history entry, so a re-render does not move the cursor back to it.
  const handledHit = useRef<string | null>(null);
  useEffect(() => {
    if (!isGuideHitState(location.state) || handledHit.current === location.key) return;
    handledHit.current = location.key;
    const hit = location.state.guideHit;
    if (hit.ref.sourceId !== sourceId) return;
    setHighlight(null);
    setReveal({ key: itemKey(hit.ref), ref: hit.ref, number: hit.channelNumber, time: ms(hit.program.start), channelName: plainChannelName(hit.channelName, prefs.stripCountryPrefix), categoryId, open: true });
  }, [location.key]); // eslint-disable-line react-hooks/exhaustive-deps

  // LG-01: Live's guide link names the channel playing there (`focus`): the guide opens at its row,
  // on now, once per link. Its number lets the paged list find the row in a few reads. Picking
  // another source, group or view takes `focus` out of the address (setQuery).
  // A link is its source and channel, and it counts as handled once the channel is found: a lookup
  // cut short (the address changed under it, or React ran the effect twice) or failed is made again
  // when the address changes. An address without `focus` ends the link, so a later link to the same
  // channel opens there too.
  const focusParam = params.get('focus');
  const handledFocus = useRef<string | null>(null);
  useEffect(() => {
    if (!focusParam) {
      handledFocus.current = null;
      return;
    }
    if (!sourceId) return;
    const link = `${sourceId}|${focusParam}`;
    if (handledFocus.current === link) return;
    const ref: ItemRef = { sourceId, contentType: 'live', itemId: focusParam };
    let cancelled = false;
    rpc('catalog.item', { ref })
      .then((item) => {
        if (cancelled) return;
        handledFocus.current = link;
        if (!item || !('isRadio' in item)) return;
        const ch = item as Channel;
        setReveal({ key: itemKey(ref), ref, number: ch.number, time: Date.now(), channelName: plainChannelName(ch.name, prefs.stripCountryPrefix), categoryId, quiet: true });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [focusParam, sourceId, categoryId, viewParam]); // eslint-disable-line react-hooks/exhaustive-deps

  // LG-01: a typed channel number moves the cursor to that channel's row, at the cursor's time, as
  // number keys tune on Live. A channel outside the group or view on screen opens in all channels.
  const [osd, setOsd] = useState<ZapFeedback | null>(null);
  const osdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (osdTimer.current) clearTimeout(osdTimer.current);
  }, []);
  const jumpToNumber = useStable(async (n: number) => {
    if (osdTimer.current) clearTimeout(osdTimer.current);
    setOsd(null);
    const missing = () => {
      setOsd({ kind: 'missing', number: n });
      osdTimer.current = setTimeout(() => setOsd(null), 2000);
    };
    try {
      const ch = await rpc('catalog.channelByNumber', { sourceId, number: n, contentType: 'live' });
      if (!ch) return missing();
      const time = cursorRef.current.time ?? Date.now();
      const key = itemKey(ch.ref);
      // A view knows every entry, not only the rows fetched near the screen (favorite #50 is in it).
      const inView = view ? paged.indexOf?.(ch.ref) !== undefined : !categoryId || ch.categoryId === categoryId;
      if (!inView) goTo(time, { category: null });
      setHighlight(null);
      setReveal({ key, ref: ch.ref, number: ch.number, time, channelName: plainChannelName(ch.name, prefs.stripCountryPrefix), categoryId: inView ? categoryId : undefined });
    } catch {
      missing();
    }
  });
  /** A channel the search panel found: its row, at the cursor's time, as a typed number moves there. */
  const selectChannel = useStable((ch: Channel) => {
    const time = cursorRef.current.time ?? Date.now();
    const inView = view ? paged.indexOf?.(ch.ref) !== undefined : !categoryId || ch.categoryId === categoryId;
    if (!inView) goTo(time, { category: null });
    setHighlight(null);
    setReveal({ key: itemKey(ch.ref), ref: ch.ref, number: ch.number, time, channelName: plainChannelName(ch.name, prefs.stripCountryPrefix), categoryId: inView ? categoryId : undefined });
  });
  const digits = useDigitEntry((n) => void jumpToNumber(n));
  useEffect(() => {
    if (!digits.buffer) return;
    if (osdTimer.current) clearTimeout(osdTimer.current);
    setOsd({ kind: 'typing', digits: digits.buffer });
  }, [digits.buffer]);
  useShortcut(
    'digit',
    (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || !sourceId) return;
      digits.push(e.key);
    },
    { description: shortcutText.digits, area: guideArea },
  );

  // Once the list the hit needs is on screen, find the channel's row, scroll to it, put the
  // keyboard cursor on the programme and highlight the row for a moment.
  const listReady = !!sourceId && !paged.isLoading && !paged.refreshing && !paged.error;
  useEffect(() => {
    if (!reveal || !listReady || (!view && categoryId !== reveal.categoryId)) return;
    let cancelled = false;
    const known = paged.loaded.find((l) => itemKey(l.channel.ref) === reveal.key)?.index;
    if (view) {
      // A view (favorites, a list) knows all its entries: the channel is in it or not. Favorites
      // fetch their channels near the rows on screen only, so the row comes from the entry list.
      setReveal(null);
      const index = known ?? paged.indexOf?.(reveal.ref);
      if (index === undefined) return;
      virtualizer.scrollToIndex(index, { align: 'center' });
      cursorMoved.current = true;
      cursorRef.current = { row: index, time: reveal.time };
      setCursor({ row: index, time: reveal.time });
      focusPending.current = true;
      openPending.current = !!reveal.open;
      scroller.current?.focus({ preventScroll: true });
      return;
    }
    // LV-2: the channel number narrows the search to a few page reads; the sequential scan (to the
    // end of the list) is left for a list whose numbers are missing or out of order.
    const scan = () =>
      findChannelIndex((offset, limit) => rpc('catalog.channels', { sourceId, categoryId, query: { offset, limit } }), reveal.key, () => cancelled);
    const lookup =
      known !== undefined
        ? Promise.resolve(known)
        : (paged.locate?.(reveal.ref, reveal.number) ?? Promise.resolve(undefined)).then((index) => (index !== undefined ? index : cancelled ? null : scan()));
    lookup
      .then((index) => {
        if (cancelled) return;
        setReveal(null);
        if (index === null || index === undefined) {
          if (!reveal.quiet) toast({ title: tg('hitNotFound', { channel: reveal.channelName }) });
          return;
        }
        virtualizer.scrollToIndex(index, { align: 'center' });
        cursorMoved.current = true;
        cursorRef.current = { row: index, time: reveal.time };
        setCursor({ row: index, time: reveal.time });
        focusPending.current = true;
        openPending.current = !!reveal.open;
        scroller.current?.focus({ preventScroll: true });
        setHighlight(reveal.key);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setReveal(null);
        if (!reveal.quiet) toast({ title: tg('hitNotFound', { channel: reveal.channelName }), description: errorDescription(err), variant: 'error' });
      });
    return () => {
      cancelled = true;
    };
    // `paged.loaded` is read once the list is ready; later page loads must not start another lookup.
  }, [reveal, listReady, sourceId, categoryId, view]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!highlight) return;
    const id = setTimeout(() => setHighlight(null), HIGHLIGHT_MS);
    return () => clearTimeout(id);
  }, [highlight]);

  // ---- actions --------------------------------------------------------------
  // `kind` is the selected source's; rows kept on screen from the previous source while the new
  // one loads must not be played as this kind.
  const ownKind = (channel: Channel) => (channel.ref.sourceId === source?.id ? kind : undefined);
  const playLive = useStable((channel: Channel) => {
    const kind = ownKind(channel);
    if (!kind) return;
    playChannel(channel, kind, undefined, displayChannelName(channel.name, prefs.stripCountryPrefix)).catch((err: unknown) =>
      toast({ title: t('playFailed', { name: plainChannelName(channel.name, prefs.stripCountryPrefix) }), description: errorDescription(err), variant: 'error' }),
    );
  });
  /** Watch on an airing search hit: the hit carries what playback needs of the channel. */
  const watchHit = useStable((hit: GuideSearchHit) =>
    playLive({
      ref: hit.ref,
      name: hit.channelName,
      number: hit.channelNumber,
      logoUrl: hit.logoUrl,
      categoryId: hit.categoryId ?? '',
      categoryName: '',
      isRadio: hit.ref.contentType === 'radio',
    }),
  );
  const playArchive = (channel: Channel, program: EpgProgram, from?: number) => {
    const kind = ownKind(channel);
    if (!kind) return;
    playCatchup(channel, kind, program, undefined, displayChannelName(channel.name, prefs.stripCountryPrefix), from).catch((err: unknown) =>
      toast({ title: t('catchupFailed'), description: errorDescription(err), variant: 'error' }),
    );
  };
  /** The archive's button: Start over for what is on now, Watch for what has ended. */
  const catchup = useStable((channel: Channel, program: EpgProgram) => playArchive(channel, program, programWhen(program, now) === 'now' ? 0 : undefined));
  /** What plays is this programme (or its channel, live): its picture is the moving one. */
  const playingAs = ({ channel, program }: GuideSubject, at = now): 'live' | 'archive' | null => {
    if (!playingSource || !playsHere || playingKey !== itemKey(channel.ref)) return null;
    if (playingSource.isLive) return !program || programWhen(program, at) === 'now' ? 'live' : null;
    return program && playingSource.catchupProgramStart === program.start ? 'archive' : null;
  };
  /** The chosen programme pressed again: watch it, live or from the archive; one that can only be waited for shows its details. */
  const activate = useStable((channel: Channel, program?: EpgProgram) => {
    // What plays already only goes on and gets the window (the player sees to that), also when it is
    // the archive of what is on now.
    if (program && playingAs({ channel, program }) === 'archive') return playArchive(channel, program);
    const when = program ? programWhen(program, now) : 'now';
    if (when === 'now') playLive(channel);
    else if (program && when === 'past' && canCatchUp(program, channel, ownKind(channel), now)) playArchive(channel, program);
    else if (program) openDetails(channel, program);
  });

  // What the memoised rows do: one stable object, each entry reading the latest render.
  /** The pointer is down on a cell: the focus that brings chooses nothing yet, the click will. A drag starts so too. */
  const aimed = useRef(false);
  useEffect(() => {
    const release = () => {
      if (!aimed.current) return;
      aimed.current = false;
      // Once the click is through.
      window.setTimeout(() => quickAction.current?.hold(false), 0);
    };
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    return () => {
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
    };
  }, []);
  const aimCell = useStable((channel: Channel, program: EpgProgram) => {
    aimed.current = true;
    quickAction.current?.hold(true);
    void fetchProgramDescription(queryClient, channel.ref, program, offsetMs);
  });
  const putCursor = (row: number, program: EpgProgram | undefined) => {
    cursorMoved.current = true;
    setCursor((c) => (c.row === row && (!program || (c.time >= ms(program.start) && c.time < ms(program.end))) ? c : { row, time: program ? ms(program.start) : c.time }));
  };
  const focusCell = useStable((row: number, channel: Channel, program: EpgProgram | undefined) => {
    putCursor(row, program);
    if (!aimed.current) choose(channel, program);
  });
  const pressCell = useStable((row: number, channel: Channel, program: EpgProgram | undefined, again: boolean) => {
    putCursor(row, program);
    choose(channel, program);
    // A phone has the room for the choice at the top, and for what to do about it in a sheet.
    if (compact && program) openDetails(channel, program);
    else if (again) activate(channel, program);
  });
  const rowMenuAt = useStable((channel: Channel, x: number, y: number, programme?: EpgProgram) => setRowMenu({ pos: { x, y }, channel, programme }));
  const topMenuAt = useStable(({ channel, program }: GuideSubject, pos: { x: number; y: number }) => setRowMenu({ pos, channel, programme: program }));
  const trackTitles = useCallback((row: HTMLElement) => {
    updateGuideClock(row, clockPositionRef.current);
    return stickyTitles.current.register(row, scrollX.current);
  }, []);
  const pinCell = useCallback((cell: HTMLElement) => stickyTitles.current.pin(cell), []);
  const hovers = useMediaQuery('(hover: hover)');
  const hoverCell = useStable((row: number, channel: Channel, program: EpgProgram | undefined, cell?: HTMLElement) => {
    if (!hovers) return;
    hoverAgain.current = program && cell ? () => void (cell.matches(':hover') && hoverCell(row, channel, program, cell)) : null;
    if (!program || !cell || horizontalScrolling.current) return quickAction.current?.hide();
    // Where the cell is cut or ends, worked out from its times: a sweep across the grid measures nothing.
    const at = (time: number) => ((time - start) / MINUTE) * pxPerMin;
    const when = programWhen(program, now);
    // The words of what is on mostly start at the now line.
    const from = Math.max(at(when === 'now' ? now : ms(program.start)), scrollX.current);
    const to = Math.min(at(ms(program.end)) - CELL_GAP_PX, scrollX.current + (viewWidth.current || pageWidth) - channelCol);
    const room = (to - from) / rowH;
    if (room < (when === 'past' ? QUICK_ROWS_PAST : program.icon && room > THUMB_ROWS ? QUICK_ROWS_THUMB : QUICK_ROWS)) return quickAction.current?.hide();
    quickAction.current?.show({ channel, program, cell, archive: canCatchUp(program, channel, ownKind(channel), now), top: headerH + row * rowH, end: channelCol + to });
  });
  const rowHandlers = useMemo<GuideRowHandlers>(
    () => ({ play: playLive, press: pressCell, focusCell, menu: rowMenuAt, trackTitles, pin: pinCell, aim: aimCell, hover: hoverCell, hydration }),
    [playLive, pressCell, focusCell, rowMenuAt, trackTitles, pinCell, aimCell, hoverCell, hydration],
  );

  // ---- render ---------------------------------------------------------------
  // Give the ruler the same six-hour buffers as the programme slice. Keeping days of sticky
  // labels offscreen still adds compositor work, even after programme titles are ordinary text.
  // Local half hours preserve ticks in time zones whose offset includes fractional hours.
  const rulerStart = Math.max(start, floorLocal(dataStart, GRID_SLOT_MIN));
  const rulerEnd = Math.min(end, floorLocal(dataEnd, GRID_SLOT_MIN) + GRID_SLOT_MIN * MINUTE);
  const slots = useMemo(() => {
    const out: number[] = [];
    for (let s = rulerStart; s < rulerEnd; s += GRID_SLOT_MIN * MINUTE) out.push(s);
    return out;
  }, [rulerStart, rulerEnd]);
  const labels = useMemo(() => slotLabels(slots, i18n.language), [slots, i18n.language]);
  const nowInWindow = now >= start && now < end;
  const nowInViewport = now >= shownTime[0] && now < shownTime[1];
  const nowX = ((now - start) / MINUTE) * pxPerMin;
  // The ruler's time tag: formatted once per clock tick, not on every scroll render.
  const nowLabel = useMemo(() => (nowInWindow ? formatClock(now, i18n.language) : undefined), [nowInWindow, now, i18n.language]);

  // Which of the days is on screen: a word, so a scroll frame does not re-render the row of tools.
  const jump = useMemo(() => currentJump(guideJumps(now), shownTime, now), [shownTime, now]);
  // LG-01: "Go to playing" while the playing channel's row is in this list but off screen. Only
  // then: offered for a channel of another group, a press read every page of this one for nothing.
  const playingRow = playingKey ? (paged.loaded.find((l) => itemKey(l.channel.ref) === playingKey)?.index ?? (playingRef ? paged.indexOf?.(playingRef) : undefined)) : undefined;
  const playingOnScreen = playingRow !== undefined && playingRow >= first && playingRow <= last;
  const playingInList = playingHere && (view ? playingRow !== undefined : !!playingChannel && (!categoryId || playingChannel.categoryId === categoryId));
  const goToPlaying =
    playingKey && playingRef && playingInList && !playingOnScreen
      ? () => {
          setReveal({ key: playingKey, ref: playingRef, number: playingChannel?.number, time: Date.now(), channelName: '', categoryId, quiet: true });
          if (playingRow !== undefined) virtualizer.scrollToIndex(playingRow, { align: 'center' });
        }
      : undefined;
  const goToPlayingStable = useStable(() => goToPlaying?.());
  // On a phone these are header actions, so the row of tools keeps its room for the days.
  const rareTools = { zoom, onZoom: zoomBy, genre: genreFilter, onGenre: setGenreFilter, onShiftDay: shiftDay, onOpenJump: openJump, onGoToPlaying: goToPlaying ? goToPlayingStable : undefined };
  const phoneActions = useMemo(
    () => (compact ? <GuideMore {...rareTools} /> : undefined),
    [compact, ...Object.values(rareTools)], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // There is nothing to draw a guide of: the shell's own head has the title.
  const none = !!sources.error || (!!sources.data && sources.data.length === 0) || adding;
  // The page owns its single h1; what is drawn at its top is a programme. GuideSearch sets the shell's
  // header, and a phone's search in it.
  const heading = (
    <>
      <h1 className="sr-only">{title}</h1>
      <GuideSearch
        title={title}
        bare={!none}
        inputRef={searchRef}
        inHeader={compact}
        slot={searchSlot}
        sourceId={sourceId}
        disabled={!sourceId}
        field={!none}
        actions={phoneActions}
        placeKey={raised}
        offsetMinutes={prefs.epgOffsetMinutes}
        now={now}
        stripCountryPrefix={prefs.stripCountryPrefix}
        onSelect={selectHit}
        onSelectChannel={selectChannel}
        onWatch={watchHit}
      />
    </>
  );
  // The cursor's programme: its row's list is the same array until its guide answer changes.
  const cursorRowPrograms = programsFor(paged.getChannel(cursor.row));
  const cursorProg = useMemo(() => {
    const inWindow = (cursorRowPrograms ?? []).filter((p) => ms(p.end) > dataStart && ms(p.start) < dataEnd);
    const i = programIndexAt(inWindow, cursor.time);
    return i >= 0 ? inWindow[i] : undefined;
  }, [cursorRowPrograms, cursor.time, dataStart, dataEnd]);
  if (sources.error) {
    return (
      <>
        {heading}
        <ErrorState error={sources.error} title={t('guideGridLoadFailed')} onRetry={() => void sources.refetch()} />
      </>
    );
  }
  if (none) {
    return (
      <>
        {heading}
        <NoSourcesState icon={<CalendarClock />} title={t('guideNoSources')} description={t('guideNoSourcesHint')} stay />
      </>
    );
  }

  const cursorStart = cursorProg?.start ?? '';
  const lang = i18n.language;
  // The guide failed and not one row on screen has a programme to show.
  const windowFailed = !!gridError && pageMeasured && vItems.length > 0 && vItems.every((v) => rowPrograms(paged.getChannel(v.index))?.length === 0);
  const gridRetrying = (!!gridA.error && gridA.isFetching) || (!!gridB.error && gridB.isFetching);
  const topPending = !shownSubject && !paged.error && (paged.isLoading || !sourceId || count > 0);
  // What has just ended stays at the top until what follows it is known and drawn. For the top it is still
  // on until then, or its picture would be off to the corner and back at every programme's end.
  const topEnds = rolls && shownSubject?.program && itemKey(shownSubject.channel.ref) === aboutKey ? ms(shownSubject.program.end) : undefined;
  const topNow = topEnds === undefined ? now : Math.min(now, topEnds - 1);
  const sourceOf = (channel: Channel) => (channel.ref.sourceId === source?.id ? source : undefined);

  return (
    // data-guide-search-bounds (SEARCH_BOUNDS_ATTR): the search panel stays inside the page.
    <div
      ref={measurePage}
      data-testid="epg-grid-page"
      data-guide-search-bounds=""
      className={cn(
        'relative isolate -mt-(--top-bar) flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden',
        // With nothing on to show, the top is only the page's title.
        shownSubject || topPending ? '[--guide-top:clamp(18.5rem,46vh,34rem)] max-sm:[--guide-top:21.5rem]' : '[--guide-top:12.5rem] max-sm:[--guide-top:9.5rem]',
      )}
      style={{ '--guide-top-tall': `${topKept(compact)}rem` } as CSSProperties}
    >
      {heading}
      <span role="status" className="sr-only" data-testid="guide-genre-note">
        {genreNote}
      </span>
      <GuideTop
        ref={topRef}
        subject={shownSubject}
        pending={topPending}
        playing={shownSubject && playingAs(shownSubject, topNow)}
        source={shownSubject ? sourceOf(shownSubject.channel) : undefined}
        now={topNow}
        tall={tall}
        offsetMs={offsetMs}
        favoriteOverride={shownSubject ? favOverrides.get(itemKey(shownSubject.channel.ref)) : undefined}
        onWatch={playLive}
        onCatchup={catchup}
        onToggleFavorite={toggleFavorite}
        onMore={topMenuAt}
      />
      <div
        ref={sheetRef}
        data-testid="guide-sheet"
        className={cn(
          'absolute inset-x-0 bottom-0 z-1 flex flex-col overflow-hidden rounded-t-sheet bg-deep/90 shadow-[inset_0_1px_0_var(--color-edge)] room-wash',
          raised ? 'top-(--guide-top-tall)' : 'top-(--guide-top)',
        )}
      >
        <GuideWindowContext.Provider value={guideWindow}>
          <GuideTools
            {...rareTools}
            sources={liveSources && source && !liveSources.includes(source) ? [...liveSources, source] : liveSources}
            sourceId={sourceId}
            categories={categories.data}
            categoryId={categoryId}
            view={view}
            lists={lists.data}
            withGuideView={guidesLoaded}
            phone={compact}
            jump={jump}
            now={now}
            onQuery={setQuery}
            onJump={goTo}
            onNow={toNow}
            onStep={step}
            searchSlot={setSearchSlot}
          />
          <GuideWindowAnnouncer seq={jumpSeq} lang={lang} />
        </GuideWindowContext.Provider>

        {paged.error ? (
          <ErrorState error={paged.error} title={t('guideGridLoadFailed')} onRetry={paged.retry} />
        ) : paged.isLoading || !sourceId ? (
          <div className="min-h-0 flex-1 overflow-hidden" style={{ paddingTop: headerH }} role="status" aria-busy="true" aria-label={t('loadingGuide')}>
            {Array.from({ length: 12 }, (_, i) => (
              <div key={i} className="flex items-center" style={{ height: rowH }}>
                <span className="flex shrink-0 items-center gap-3 ps-(--page-gutter) pe-3" style={{ width: channelCol }}>
                  <Skeleton className="size-10 shrink-0 rounded-md" />
                  {compact ? null : <Skeleton className="h-3.5 flex-1" />}
                </span>
                <Skeleton className="h-[calc(100%-0.375rem)] flex-1 rounded-md" />
              </div>
            ))}
          </div>
        ) : count === 0 && quality.filtering && source?.channelCount !== 0 ? (
          <QualityEmptyState quality={quality} />
        ) : count === 0 && view ? (
          <EmptyState
            icon={<Tv />}
            title={tg(view.kind === 'favorites' ? 'viewFavoritesEmpty' : view.kind === 'list' ? 'viewListEmpty' : 'viewWithGuideEmpty')}
            description={tg(view.kind === 'withGuide' ? 'viewWithGuideHint' : 'viewEmptyHint')}
            action={<Button onClick={() => setQuery('view', undefined)}>{t('allChannels')}</Button>}
          />
        ) : count === 0 && source?.channelCount === 0 ? (
          // LG-11: a source with films and series only: say so, and offer one that has channels.
          <EmptyState
            icon={<Tv />}
            title={tg('noLiveChannels')}
            description={tg('noLiveChannelsHint')}
            action={
              liveSources?.[0] ? (
                <Button variant="primary" onClick={() => setQuery('source', liveSources[0]!.id)}>
                  {tg('openSourceGuide', { name: liveSources[0].name })}
                </Button>
              ) : undefined
            }
          />
        ) : count === 0 ? (
          <EmptyState icon={<Tv />} title={t('noChannels')} description={t('noChannelsHint')} />
        ) : (
          <div className="relative isolate flex min-h-0 flex-1 flex-col">
            {/* LG-01: the number being typed, over the grid's top end. */}
            <DigitOsd state={osd} />
            <div
              ref={scroller}
              data-owns-scroll-left=""
              role="grid"
              aria-label={title}
              aria-rowcount={count + 1}
              // It holds the focus while the cursor's row is still loading, and is the way in while that
              // row is off screen (an effect sets which).
              tabIndex={-1}
              onKeyDown={onGridKey}
              onScroll={(e) => onGridScroll(e.currentTarget)}
              onFocus={(e) => {
                lastFocused.current = e.target as HTMLElement;
                const from = e.relatedTarget;
                if (e.target === e.currentTarget && from && !e.currentTarget.contains(from) && !focusPending.current) enterGrid(e.currentTarget);
              }}
              data-testid="epg-grid"
              // The shell's skip link lands on the grid's current cell, past the tools.
              data-skip-target=""
              data-view-at={viewAtRef.current}
              // Its own outline would lie under the rows: the frame after it shows the focus.
              className="peer relative min-h-0 flex-1 cursor-grab overflow-auto overscroll-x-none overscroll-y-contain outline-transparent focus-visible:shadow-none"
              style={{ overflowAnchor: 'none' }}
            >
              <div
                // Sized from its style, so a row added or removed by a scroll is laid out in here
                // without the page's flex layout around the grid running again (P2-GUIDE-3).
                className="[contain:size_layout]"
                style={
                  {
                    width: channelCol + trackWidth,
                    height: headerH + virtualizer.getTotalSize() + foot,
                    position: 'relative',
                    '--grid-total-width': `${channelCol + trackWidth}px`,
                    '--grid-track-width': `${trackWidth}px`,
                  } as CSSProperties
                }
              >
                <GuideRuler
                  height={headerH}
                  slots={slots}
                  labels={labels}
                  start={start}
                  channelCol={channelCol}
                  trackWidth={trackWidth}
                  slotPx={slotPx}
                  corner={(liveSources?.length ?? 0) > 1 ? source?.name : undefined}
                  nowLabel={nowLabel}
                  nowX={nowX}
                  rtl={rtl}
                  trackTitles={trackTitles}
                  pin={pinCell}
                />

                {/* The rows wait for the page's width, measured as this commit attaches the page
                    (useElementWidth) and rendered before the first paint: the window's length follows
                    the width, so rows rendered before it were laid out twice, inside the measurement's
                    forced layout and again at the width it found (P2-GUIDE-2). */}
                {pageMeasured && vItems.map((v) => {
                  const ch = paged.getChannel(v.index);
                  const programs = rowPrograms(ch);
                  const k = ch ? itemKey(ch.ref) : null;
                  const playing = k !== null && playingKey === k;
                  const playingProgramStart = playing
                    ? playingSource?.isLive
                      ? programs?.find((p) => ms(p.start) <= now && now < ms(p.end))?.start
                      : playingSource?.catchupProgramStart
                    : undefined;
                  return (
                    <GuideRow
                      key={v.key}
                      index={v.index}
                      top={headerH + v.start}
                      height={rowH}
                      channel={ch}
                      programs={programs}
                      origin={origin}
                      renderWindow={renderWindow}
                      now={now}
                      pxPerMin={pxPerMin}
                      channelCol={channelCol}
                      logoSize={logoSize}
                      compact={compact}
                      rtl={rtl}
                      kind={kind}
                      highlighted={k !== null && highlight === k}
                      playing={playing}
                      playingProgramStart={playingProgramStart}
                      genreFilter={genreFilter}
                      genreNames={genreNames}
                      labels={rowLabels}
                      cursorStart={v.index === cursor.row ? cursorStart : null}
                      chosenStart={k !== null && k === subjectChannel ? (subject?.program?.start ?? '') : null}
                      lang={lang}
                      stripCountryPrefix={prefs.stripCountryPrefix}
                      schedule={schedule}
                      handlers={rowHandlers}
                    />
                  );
                })}

                {nowInWindow ? (
                  // Over the cells, whose words keep clear of it, and under the channel column (z-10)
                  // and the ruler (z-20), where its head is the time tag (LG-18).
                  <div
                    aria-hidden
                    data-testid="epg-now-line"
                    className="pointer-events-none absolute z-[2] w-0.5 bg-fg"
                    style={{ ...inlineStart(channelCol + nowX - 1, rtl), top: headerH, height: virtualizer.getTotalSize() }}
                  />
                ) : null}
                <GuideQuickAction ref={quickAction} height={rowH} now={now} rtl={rtl} chosen={subject && subjectKey(subject)} onWatch={activate} onCatchup={catchup} />
              </div>
            </div>
            {/* The grid itself holds focus while the cursor's row loads. A frame around it, but only
                after 150 ms: the brief holds of a time step (16-98 ms) would flash it. */}
            <span
              aria-hidden
              data-testid="epg-grid-focus"
              className="pointer-events-none absolute inset-1 z-40 rounded-lg opacity-0 shadow-[inset_0_0_0_0.1875rem_var(--color-focus)] transition-opacity duration-0 peer-focus-visible:opacity-100 peer-focus-visible:delay-150"
            />
            <GuideNotices
              sourceId={sourceId}
              failed={gridError ? { all: windowFailed, error: gridError, retrying: gridRetrying, retry: retryGrid } : null}
              empty={noEpgAnywhere}
              atNow={nowInViewport}
              guidesLoaded={guidesLoaded}
              portalDown={
                plainPortal.unavailable || archivePortal.unavailable
                  ? {
                      retry() {
                        plainPortal.retry();
                        archivePortal.retry();
                      },
                    }
                  : null
              }
              genreHint={genreHint}
              onAllGenres={() => setGenreFilter(null)}
              // The cursor row's channel (the first one until the keys moved it).
              onMatch={() => setMapping(paged.getChannel(cursor.row) ?? paged.getChannel(first) ?? null)}
              onNow={toNow}
            />
          </div>
        )}
      </div>

      <MemoJumpToDialog open={jumpOpen} onClose={closeJump} start={jumpOpen ? shownTime[0] : jumpIdleStart} now={now} guideEnd={jumpOpen ? guideEnd : undefined} onJump={goTo} onNow={toNow} />
      <GuideDetails
        programme={detailsHidden ? null : details}
        source={details ? sourceOf(details.channel) : undefined}
        now={now}
        onWatch={playLive}
        onCatchup={catchup}
        onProgrammeLink={offerProgrammeLink}
        onClose={closeDetails}
      />
      {rowMenu ? (
        <GuideRowMenu
          menu={rowMenu}
          source={sourceOf(rowMenu.channel)}
          nowTitle={onAir(rowMenu.channel)?.title}
          favoriteOverride={favOverrides.get(itemKey(rowMenu.channel.ref))}
          now={now}
          onProgrammeLink={offerProgrammeLink}
          onPlay={playLive}
          onDetails={openDetails}
          onMapGuide={setMapping}
          onToggleFavorite={toggleFavorite}
          onClose={closeRowMenu}
        />
      ) : null}
      <MemoMappingDialog channel={mapping} onClose={closeMapping} />
      <ProgrammeLinkDialog link={programmeLink} onClose={closeProgrammeLink} />
    </div>
  );
}

const MemoJumpToDialog = memo(JumpToDialog);
const MemoMappingDialog = memo(EpgMappingDialog);
