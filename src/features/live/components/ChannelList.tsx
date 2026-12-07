import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { UNSAFE_LocationContext } from 'react-router';

import { itemKey, sameRef, type Channel, type EpgNowNext, type ItemKey, type ItemRef, type SourceKind } from '@/api/types';
import { listSeparator } from '@/lib/intl';
import { TEXT_LINK, cn, useListVirtualizer, useRowHeight } from '@/ui';

import { useDisplayPrefs } from '../hooks/useDisplayPrefs';
import type { ParentalLocks } from '../hooks/useParentalLocks';
import { isSeparatorName } from '../lib/channelName';
import { documentIsRtl } from '../lib/rtl';
import type { PagedChannels } from '../hooks/usePagedChannels';
import { CHANNEL_ROW_HEIGHT, CHANNEL_ROW_SPACING, ListChannelRow, RowCaption } from './ChannelRow';

export interface ChannelListProps {
  paged: PagedChannels;
  /** Changes whenever the list identity changes (category, search); scrolls back to the top. */
  resetKey: string;
  playingRef?: ItemRef;
  /** The playing channel's number: finds its row when it is outside the loaded pages. */
  playingNumber?: number;
  openOnDoubleClick: boolean;
  now: number;
  compact?: boolean;
  /** Radio stations: see `ChannelRow.station`. */
  station?: boolean;
  sourceKind?: SourceKind;
  /** Initial-height hint for tests and SSR-less environments. */
  initialHeight?: number;
  onPlay(channel: Channel, nowNext: EpgNowNext | undefined): void;
  onToggleFavorite(channel: Channel, favorite: boolean): void;
  /** `favorite` is the star state shown on the row, so the menu can say "Add" or "Remove". */
  onContextMenu(pos: { x: number; y: number }, channel: Channel, favorite: boolean): void;
  /** Optimistic star states (a toggle in flight) that win over the loaded `favorites.contains`. */
  favoriteOverrides?: ReadonlyMap<ItemKey, boolean>;
  /** Reports the channel under the keyboard cursor, once it has rested for ACTIVE_SETTLE_MS. */
  onActiveChange?(channel: Channel | undefined): void;
  /** Parental Ask mode: channels that ask for the PIN (rows show a lock and keep programmes back). */
  locks?: ParentalLocks;
  /** The lock state is still loading (`useParentalLocksState().pending`): rows keep their programmes back, unmarked, until it is in. */
  locksPending?: boolean;
  /**
   * A live channel plays, so PageUp and PageDown are channel up and down (the playback shortcuts):
   * the list leaves them alone. Shift+PageUp and Shift+PageDown still page the list.
   */
  zapKeys?: boolean;
  /** See `ChannelRow.showGroup`: a search across every group. */
  showGroup?: boolean;
  /** A caption over the first row: a number typed found the channel that leads the matches (v-live-10). */
  leadCaption?: string;
  /** See `ChannelRow.groupId`: the group the list is open on. */
  groupId?: string;
  /** See `ChannelRow.hideFavoriteMark`: the Favorites view. */
  hideFavoriteMark?: boolean;
}

interface ListPlace {
  active: number;
  scrollTop: number;
  /** The channel playing (`playingKey`) while the list was last on screen. */
  playing?: string;
}

/** Cursor and scroll offset per list key, kept for the session (bounded, oldest dropped first). */
const listMemory = new Map<string, ListPlace>();
const LIST_MEMORY_LIMIT = 64;
/** The band over a run of search results from one group, at 100 %: a caption line and its air. */
const GROUP_CAPTION_HEIGHT = 26;
const GROUP_CAPTION_SPACING = 8;
/** The cursor has to rest this long before the parent (guide ribbon) follows it. */
export const ACTIVE_SETTLE_MS = 200;

function remember(key: string, patch: Partial<ListPlace>): void {
  const prev = listMemory.get(key) ?? { active: 0, scrollTop: 0 };
  listMemory.delete(key);
  listMemory.set(key, { ...prev, ...patch });
  if (listMemory.size > LIST_MEMORY_LIMIT) {
    const oldest = listMemory.keys().next().value;
    if (oldest !== undefined) listMemory.delete(oldest);
  }
}

/** The group column's tab stop, which the inline-start arrow moves to from a row (CategorySidebar). */
const GROUP_TAB_STOP = '[data-testid="group-nav"] [data-cat-index][tabindex="0"]';

/** The index of the row `el` is in, if any. */
function rowIndexOf(el: EventTarget | null): number | null {
  const row = el instanceof Element ? el.closest<HTMLElement>('[data-row-index]') : null;
  const i = row ? Number(row.dataset.rowIndex) : NaN;
  return Number.isInteger(i) ? i : null;
}

/**
 * `i`, or the nearest row from it in the direction `dir` (then back the other way) that is not a
 * provider's heading. A row not loaded yet counts as playable: the cursor can wait on it.
 */
function playableFrom(paged: PagedChannels, i: number, dir: 1 | -1, count: number): number {
  for (const d of [dir, -dir]) {
    for (let j = i; j >= 0 && j < count; j += d) {
      const ch = paged.getChannel(j);
      if (!ch || !isSeparatorName(ch.name)) return j;
    }
  }
  return i;
}

/** Tests: forget every remembered list position. */
export function resetChannelListMemory(): void {
  listMemory.clear();
}

export function ChannelList(props: ChannelListProps) {
  const { t, i18n } = useTranslation('live');
  const separator = listSeparator(i18n.language);
  const { paged, resetKey, playingRef, playingNumber, now } = props;
  // Outside a router (tests) there is no navigation type: treat it as a push.
  const navigationType = useContext(UNSAFE_LocationContext)?.navigationType;
  const scrollRef = useRef<HTMLDivElement>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  // Coming back to a list (route change, category round trip) restores where you were.
  const [active, setActiveState] = useState(() => listMemory.get(resetKey)?.active ?? 0);
  // Key repeat on a big list delivers keydowns faster than React renders: every handler reads the
  // cursor from this ref, so a burst of ArrowDowns moves one row each instead of re-reading a stale `active`.
  const activeRef = useRef(active);
  const setActive = useCallback((next: number | ((a: number) => number)) => {
    const value = typeof next === 'function' ? next(activeRef.current) : next;
    activeRef.current = value;
    setActiveState(value);
  }, []);
  /** Row index to focus once it is rendered (after keyboard moves and zaps). */
  const focusPending = useRef<number | null>(null);
  const count = paged.total ?? 0;
  const prefs = useDisplayPrefs();
  const { favoriteOverrides } = props;
  const isFavorite = useCallback(
    (i: number): boolean => {
      const ch = paged.getChannel(i);
      const o = ch ? favoriteOverrides?.get(itemKey(ch.ref)) : undefined;
      return o ?? paged.isFavorite(i);
    },
    [paged, favoriteOverrides],
  );

  // A remembered cursor can point past the end once the list shrank (channels removed, refresh):
  // clamp it once the total is known so one row keeps tabIndex 0 and Enter still plays.
  const knownTotal = paged.total;
  useEffect(() => {
    if (knownTotal === undefined) return;
    setActive((a) => Math.max(0, Math.min(a, knownTotal - 1)));
  }, [knownTotal]);

  // Rows follow the UI scale, and compact density tightens their padding and gaps.
  const rowHeight = useRowHeight(CHANNEL_ROW_HEIGHT, CHANNEL_ROW_SPACING);
  // A search across groups names the group once over each run of its results, in a caption band
  // above the run's first row (v-live-02): on every row it left a few letters of group and title.
  const captionHeight = useRowHeight(GROUP_CAPTION_HEIGHT, GROUP_CAPTION_SPACING);
  const groupCaption = (i: number): string | undefined => {
    const { paged: p, showGroup, leadCaption } = propsRef.current;
    const ch = p.getChannel(i);
    const group = showGroup && ch?.categoryName && !isSeparatorName(ch.name) ? ch.categoryName : undefined;
    if (i === 0 && leadCaption) return group ? `${leadCaption} · ${group}` : leadCaption;
    if (!group) return undefined;
    if (i === 0) return group;
    const prev = p.getChannel(i - 1);
    // Not loaded yet: no band until it is known, then the sizes are measured again.
    return prev && prev.categoryName !== group ? group : undefined;
  };
  const virtualizer = useListVirtualizer({
    count,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => rowHeight + (groupCaption(i) ? captionHeight : 0),
    overscan: 10,
    // Without a hint, the window's size (P2-LIVE-1): the list's own comes after the first layout,
    // and an 800 px guess rendered the rows again before a taller window's first paint.
    initialRect: props.initialHeight === undefined ? undefined : { width: 360, height: props.initialHeight },
    // First paint already shows the remembered rows: no flash of the top of the list.
    initialOffset: () => listMemory.get(resetKey)?.scrollTop ?? 0,
  });
  // A new scale or density: drop the cached row sizes so every row takes the new height.
  const measuredHeight = useRef(rowHeight);
  useLayoutEffect(() => {
    if (measuredHeight.current === rowHeight) return;
    measuredHeight.current = rowHeight;
    virtualizer.measure();
  }, [rowHeight, virtualizer]);
  // New results in a search across groups: their caption bands change the sizes.
  const captionsFor = props.showGroup ? paged.loaded : null;
  const captionsMeasured = useRef({ captionsFor, lead: props.leadCaption });
  useLayoutEffect(() => {
    const m = captionsMeasured.current;
    if (m.captionsFor === captionsFor && m.lead === props.leadCaption) return;
    captionsMeasured.current = { captionsFor, lead: props.leadCaption };
    virtualizer.measure();
  }, [captionsFor, props.leadCaption, virtualizer]);
  const items = virtualizer.getVirtualItems();
  const first = items[0]?.index ?? 0;
  const last = items[items.length - 1]?.index ?? 0;

  const { setVisibleRange } = paged;
  useEffect(() => {
    setVisibleRange(first, last);
  }, [first, last, setVisibleRange]);

  // New list: back to where that list was left, else the top.
  const mounted = useRef(false);
  useLayoutEffect(() => {
    const saved = listMemory.get(resetKey);
    if (!mounted.current) {
      mounted.current = true;
      // initialOffset positioned the virtualizer; make the element agree with it.
      if (saved && scrollRef.current) scrollRef.current.scrollTop = saved.scrollTop;
      // Back to a list you left (Back, a round trip through another page): keyboard focus returns to
      // the row you were on, unless something else already holds it. The list holds it until the row renders.
      // On Back, the shell's navigation (a sidebar link that opened the other page) does not count
      // as holding it: that link survives the route change but is not where the user was.
      const focused = document.activeElement;
      const main = scrollRef.current?.closest('main');
      const free = focused === null || focused === document.body || (!!main && focused === main);
      const inShell = !!main && !!focused && !main.contains(focused);
      if (saved && scrollRef.current && (free || (inShell && navigationType === 'POP'))) {
        scrollRef.current.focus({ preventScroll: true });
        focusPending.current = saved.active;
      }
      return;
    }
    // The old list's pending scroll read lands under the old list, before the new offset is set.
    flushScroll();
    setActive(saved?.active ?? 0);
    if (scrollRef.current) scrollRef.current.scrollTop = saved?.scrollTop ?? 0;
    virtualizer.scrollToOffset(saved?.scrollTop ?? 0);
  }, [resetKey]);

  // Remember the cursor per list.
  useEffect(() => {
    remember(resetKey, { active });
  }, [resetKey, active]);
  // One scrollTop read per frame, not per scroll event (a fling fires several between frames).
  // A read still pending when the list changes or unmounts is taken at once, under its own list.
  const scrollFrame = useRef(0);
  const scrollKey = useRef(resetKey);
  const flushScroll = useCallback(() => {
    if (!scrollFrame.current) return;
    cancelAnimationFrame(scrollFrame.current);
    scrollFrame.current = 0;
    if (scrollRef.current) remember(scrollKey.current, { scrollTop: scrollRef.current.scrollTop });
  }, []);
  useLayoutEffect(() => flushScroll, [flushScroll]);
  const onScroll = () => {
    if (scrollFrame.current) return;
    scrollKey.current = resetKey;
    scrollFrame.current = requestAnimationFrame(() => {
      scrollFrame.current = 0;
      if (scrollRef.current) remember(scrollKey.current, { scrollTop: scrollRef.current.scrollTop });
    });
  };

  // The cursor follows the playing channel (zap, number entry, remote) once its row is loaded.
  const playingKey = playingRef ? `${playingRef.sourceId}|${playingRef.contentType}|${playingRef.itemId}` : '';
  // A remembered cursor wins on mount while the same channel plays as when the list was left; with
  // none, or once another channel started elsewhere (the mini player's Expand, Watch on Sports),
  // the playing channel's row is picked up.
  const followKey = useRef(listMemory.has(resetKey) && listMemory.get(resetKey)?.playing === playingKey ? '' : playingKey);
  const seenPlayingKey = useRef(playingKey);
  useEffect(() => {
    remember(resetKey, { playing: playingKey });
  }, [resetKey, playingKey]);
  /** `playingKey|number|list` of the lookup under way for a channel outside the loaded pages. */
  const locating = useRef('');
  const follow = (index: number, align: 'auto' | 'center') => {
    followKey.current = '';
    if (index === activeRef.current) return;
    setActive(index);
    virtualizer.scrollToIndex(index, { align });
    // Keep keyboard focus on the list when it was there.
    if (scrollRef.current?.contains(document.activeElement)) focusPending.current = index;
  };
  // A list that opens with the playing channel's row loaded is on that row when it first paints
  // (P2-LIVE-5). The mount commit no longer renders twice (P2-LIVE-1), so the effect below can run
  // after the paint: from there the list painted its top, then jumped to the row.
  useLayoutEffect(() => {
    if (!followKey.current || !playingRef) return;
    const hit = paged.loaded.find((l) => sameRef(l.channel.ref, playingRef));
    if (hit) follow(hit.index, 'auto');
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (seenPlayingKey.current !== playingKey) {
      seenPlayingKey.current = playingKey;
      followKey.current = playingKey;
    }
    if (!followKey.current || !playingRef) return;
    const hit = paged.loaded.find((l) => sameRef(l.channel.ref, playingRef));
    if (hit) {
      follow(hit.index, 'auto');
      return;
    }
    // Tuned outside the loaded pages (a number typed, a zap from elsewhere): find its row, jump
    // there and let the pages around it load. Once per channel and list.
    const lookup = `${playingKey}|${playingNumber ?? ''}|${resetKey}`;
    if (!paged.locate || playingNumber === undefined || locating.current === lookup) return;
    locating.current = lookup;
    const want = playingKey;
    const list = resetKey;
    void paged.locate(playingRef, playingNumber).then(
      (index) => {
        if (index === undefined || followKey.current !== want || propsRef.current.resetKey !== list) return;
        follow(index, 'center');
      },
      () => undefined,
    );
  }, [playingKey, playingNumber, paged.loaded, resetKey]);

  // The parent hears about the cursor once it settles. Telling it on every key (from an effect)
  // left a parent render queued behind each keystroke of a fast repeat, so no commit ever ended
  // idle and React stopped the chain as an update loop (#185).
  const activeChannel = paged.getChannel(active);
  // The cursor never rests on a provider's heading (a list that opens on one, a reload).
  const activeIsHeading = !!activeChannel && isSeparatorName(activeChannel.name);
  useEffect(() => {
    if (activeIsHeading) setActive((a) => playableFrom(propsRef.current.paged, a, 1, propsRef.current.paged.total ?? 0));
  }, [activeIsHeading, setActive]);
  const { onActiveChange } = props;

  // The number column takes the widest number this list has shown (ChannelRow): it only grows
  // while the list stays, so scrolling back to low numbers does not move every logo again.
  // It starts as wide as the list's count: channels are numbered 1 to N, so All channels with
  // 30,132 takes 5ch from the first frame instead of moving every name past 9,999 (v-live-09).
  const widest = useRef({ key: resetKey, digits: 0 });
  if (widest.current.key !== resetKey) widest.current = { key: resetKey, digits: 0 };
  // Not the count the previous list leaves while this one loads (a search of "12" took 5ch from All channels).
  if (count >= 1000 && !paged.refreshing) widest.current.digits = Math.max(widest.current.digits, String(count).length);
  for (const l of paged.loaded) {
    const n = l.channel.number;
    if (n !== undefined && n >= 1000) widest.current.digits = Math.max(widest.current.digits, String(n).length);
  }
  const numberDigits = widest.current.digits;
  useEffect(() => {
    if (!onActiveChange) return;
    const id = window.setTimeout(() => onActiveChange(activeChannel), ACTIVE_SETTLE_MS);
    return () => window.clearTimeout(id);
    // resetKey: a new list restarts the wait, so an old list's pending report never lands on it.
  }, [activeChannel, onActiveChange, resetKey]);

  /** The focusable button of row `i`: only there while the row is rendered and its channel is loaded. */
  const rowButton = (i: number) => scrollRef.current?.querySelector<HTMLButtonElement>(`button[data-row-index="${i}"]`) ?? null;
  /** The element in the list that last had focus, to notice when a re-render removes it. */
  const lastFocused = useRef<HTMLElement | null>(null);

  // Keyboard focus never sits on something that is about to disappear: while the cursor's row is
  // off screen or still loading, the list itself holds focus (and takes the keys), and focus moves
  // to the row as soon as it renders. A focused row removed by a reload hands focus to the list too.
  useLayoutEffect(() => {
    const list = scrollRef.current;
    if (!list) return;
    const focused = document.activeElement;
    if (lastFocused.current && !lastFocused.current.isConnected && (focused === document.body || focused === null)) {
      lastFocused.current = null;
      focusPending.current = activeRef.current;
      list.focus({ preventScroll: true });
    }
    const i = focusPending.current;
    if (i === null) return;
    if (!list.contains(document.activeElement)) {
      focusPending.current = null; // focus went elsewhere meanwhile: leave it there
      return;
    }
    const el = rowButton(i);
    if (el) {
      el.focus({ preventScroll: true });
      focusPending.current = null;
    }
  });

  const moveTo = useCallback(
    (i: number, dir: 1 | -1 = 1) => {
      if (count === 0) return;
      const next = playableFrom(paged, Math.max(0, Math.min(count - 1, i)), dir, count);
      followKey.current = '';
      // In the event handler, not in a commit: the virtualizer answers the scroll from its own listener.
      virtualizer.scrollToIndex(next, { align: 'auto' });
      const el = scrollRef.current?.querySelector<HTMLButtonElement>(`button[data-row-index="${next}"]`);
      if (el) {
        el.focus({ preventScroll: true });
        focusPending.current = null;
      } else {
        scrollRef.current?.focus({ preventScroll: true });
        focusPending.current = next;
      }
      setActive(next);
    },
    [count, setActive, virtualizer, paged],
  );

  const activate = useCallback(
    (index: number, how: 'click' | 'double' | 'key') => {
      setActive(index);
      const p = propsRef.current.paged;
      const ch = p.getChannel(index);
      if (!ch || isSeparatorName(ch.name)) return;
      const plays = how === 'key' || how === 'double' || (how === 'click' && !propsRef.current.openOnDoubleClick);
      if (plays) propsRef.current.onPlay(ch, p.getNowNext(index));
    },
    [],
  );

  const openMenuAtCursor = () => {
    const at = activeRef.current;
    const ch = paged.getChannel(at);
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-row-index="${at}"]`);
    if (ch && el) {
      const r = el.getBoundingClientRect();
      // Anchor near the row's inline start, which is its right edge in RTL.
      props.onContextMenu({ x: documentIsRtl() ? r.right - 48 : r.left + 48, y: r.bottom - 8 }, ch, isFavorite(at));
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Ctrl+S, Alt+Enter and friends belong to the app and the browser, not to the row.
    const bare = !e.ctrlKey && !e.metaKey && !e.altKey;
    // The keys act on the row that has focus. Focus can land on a row without the list's own
    // handlers (a screen reader's focus mode, the scroll memory's restore): the cursor follows it.
    const focusedRow = rowIndexOf(e.target);
    if (focusedRow !== null && focusedRow !== activeRef.current) setActive(focusedRow);
    const active = activeRef.current;
    const page = Math.max(1, Math.floor((scrollRef.current?.clientHeight ?? 640) / rowHeight) - 1);
    switch (e.key) {
      case 'ArrowDown':
        moveTo(active + 1, 1);
        break;
      case 'ArrowUp':
        moveTo(active - 1, -1);
        break;
      case 'ArrowLeft':
      case 'ArrowRight': {
        // Toward the inline start: over to the group column (a remote has arrows and OK, no Tab).
        // The other way stays with the player's seek keys.
        if (!bare || e.shiftKey || e.key !== (documentIsRtl() ? 'ArrowRight' : 'ArrowLeft')) return;
        const group = document.querySelector<HTMLElement>(GROUP_TAB_STOP);
        if (!group) return;
        group.focus();
        break;
      }
      case 'PageDown':
      case 'PageUp':
        // While a live channel plays these zap (the `?` overlay's channel up and down): let the key
        // through to the playback shortcuts. Arrows keep moving the cursor, Shift pages the list.
        if (props.zapKeys && !e.shiftKey) return;
        moveTo(e.key === 'PageDown' ? active + page : active - page, e.key === 'PageDown' ? 1 : -1);
        break;
      case 'Home':
        moveTo(0, 1);
        break;
      case 'End':
        moveTo(count - 1, -1);
        break;
      case 'Enter':
        if (!bare) return;
        // A held Enter must not restart the stream on every key repeat.
        if (!e.repeat) activate(active, 'key');
        break;
      case 's':
      case 'S': {
        if (!bare) return;
        const ch = paged.getChannel(active);
        if (ch && !e.repeat) props.onToggleFavorite(ch, isFavorite(active));
        break;
      }
      case 'ContextMenu':
        openMenuAtCursor();
        break;
      default:
        if (e.key === 'F10' && e.shiftKey) {
          openMenuAtCursor();
          break;
        }
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  const isFavoriteRef = useRef(isFavorite);
  isFavoriteRef.current = isFavorite;
  const onRowContext = useCallback(
    (e: MouseEvent, channel: Channel, index: number) => {
      e.preventDefault();
      setActive(index);
      // Focus the row, so Escape in the menu hands focus back to it (not to the search box or body).
      (e.currentTarget as HTMLElement).querySelector<HTMLButtonElement>('button[data-row-index]')?.focus({ preventScroll: true });
      propsRef.current.onContextMenu({ x: e.clientX, y: e.clientY }, channel, isFavoriteRef.current(index));
    },
    [],
  );
  // The ⋮ button and a long press (LG-04): the same menu, at the button or the finger.
  const onRowMenuAt = useCallback(
    (at: { x: number; y: number }, channel: Channel, index: number) => {
      setActive(index);
      propsRef.current.onContextMenu(at, channel, isFavoriteRef.current(index));
    },
    [],
  );

  return (
    <>
      {paged.guideUnavailable ? <GuideUnavailableNotice onRetry={paged.retryGuide} /> : null}
      <div
        ref={scrollRef}
        role="list"
        aria-label={t('channelList')}
        data-testid="channel-list"
        // The shell's skip link lands on the list's current row, past the toolbar.
        data-skip-target=""
        aria-busy={paged.refreshing || undefined}
        // Focusable from script only: it holds focus while the cursor's row is still loading.
        tabIndex={-1}
        onKeyDown={onKeyDown}
        onScroll={onScroll}
        onFocus={(e) => {
          lastFocused.current = e.target as HTMLElement;
        }}
        onBlur={(e) => {
          // Focus left the list on purpose (a click elsewhere, Tab): a zap that later scrolls the old
          // row away must not pull focus back in, where PageUp/PageDown would stop zapping. A row
          // removed by a re-render blurs inside React's commit, which dispatches no events.
          const to = e.relatedTarget;
          if (!(to instanceof Node && e.currentTarget.contains(to)) && (e.target as HTMLElement).isConnected) lastFocused.current = null;
        }}
        // `group/list`: the cursor row is marked only while the list has focus (ChannelRow).
        // Wide enough for the source's longest channel number (ChannelRow's number column).
        style={numberDigits > 3 ? ({ '--num-w': `${numberDigits}ch` } as CSSProperties) : undefined}
        className={`group/list relative min-h-0 flex-1 overflow-y-auto overscroll-contain outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset transition-opacity motion-reduce:transition-none ${
          paged.refreshing ? 'opacity-60' : ''
        }`}
      >
        <div style={{ height: virtualizer.getTotalSize(), position: 'relative', width: '100%' }}>
          {items.map((v) => {
            const ch = paged.getChannel(v.index);
            const caption = v.size > rowHeight ? groupCaption(v.index) : undefined;
            return (
              <div
                key={v.key}
                role="listitem"
                aria-setsize={count}
                aria-posinset={v.index + 1}
                data-index={v.index}
                style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: v.size, paddingTop: caption ? v.size - rowHeight : undefined, transform: `translateY(${v.start}px)` }}
              >
                {/* Above the run's first row, in the room its item has over a row; the row keeps its
                    place in the tree, so focus stays when the band arrives. The row's own name
                    carries the group for screen readers. */}
                {caption ? (
                  <RowCaption aria-hidden label={caption} compact={props.compact} station={props.station} className="absolute inset-x-0 top-0 pb-1" style={{ height: v.size - rowHeight }} data-testid="group-caption" />
                ) : null}
                <ListChannelRow
                  t={t}
                  separator={separator}
                  language={i18n.language}
                  index={v.index}
                  channel={ch}
                  nowNext={props.locksPending ? undefined : paged.getNowNext(v.index)}
                  favorite={isFavorite(v.index)}
                  playing={!!ch && sameRef(ch.ref, playingRef)}
                  active={v.index === active}
                  compact={props.compact}
                  station={props.station}
                  now={now}
                  sourceKind={props.sourceKind}
                  stripPrefix={prefs.stripCountryPrefix}
                  epgOffsetMinutes={prefs.epgOffsetMinutes}
                  guideUnavailable={paged.guideUnavailable}
                  locked={props.locks?.channelLocked(ch) ?? false}
                  showGroup={props.showGroup}
                  groupId={props.groupId}
                  hideFavoriteMark={props.hideFavoriteMark}
                  onActivate={activate}
                  onToggleFavorite={props.onToggleFavorite}
                  onContextMenu={onRowContext}
                  onMenuAt={onRowMenuAt}
                />
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}

/** One line above a list or grid whose Stalker guide timed out; the queue retries on its own. */
export function GuideUnavailableNotice({ onRetry }: { onRetry(): void }) {
  const { t } = useTranslation('live');
  return (
    <div role="status" data-testid="guide-unavailable" className="flex items-center gap-2 border-b border-divider bg-surface-2 px-3 py-1.5 text-xs text-fg-muted">
      <span className="min-w-0 flex-1">{t('portalGuideUnavailable')}</span>
      <button
        type="button"
        onClick={onRetry}
        className={cn(TEXT_LINK, 'shrink-0')}
      >
        {t('retry')}
      </button>
    </div>
  );
}
