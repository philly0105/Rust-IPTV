import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { UNSAFE_LocationContext } from 'react-router';

import { itemKey, sameRef, type ItemRef } from '@/api/types';
import { cn, useListVirtualizer, useOpenRow, usePageScroll } from '@/ui';

import type { PagedChannels } from '../hooks/usePagedChannels';
import { isSeparatorName, plainChannelName } from '../lib/channelName';
import { documentIsRtl } from '../lib/rtl';
import { onAir, type LiveShared } from './channelView';
import { CARD_GAP, CARD_LINE_GAP, CARD_OPENS, LINE_GAP, LINE_INSET, cardColumns, cardHeight, gutterPx, lineColumns, lineHeight, useSize, type LiveLayout } from './layout';
import { LiveCard, LiveCardSkeleton, OpenLiveCard, lendRoom } from './LiveCard';
import { LiveLine, LiveLineSkeleton, numberWidth } from './LiveLine';
import { rowIndexOf, useChannelPresses } from './useChannelPresses';
import { useListWidth } from './useListWidth';

export interface ChannelGridProps {
  /** Names the list: its cursor is kept under it for the session, and another list starts at its own. */
  id: string;
  label: string;
  paged: PagedChannels;
  shape: LiveLayout;
  live: LiveShared;
  /** Each line names its channel's group: the list mixes several. */
  groups?: boolean;
  /** The channel on air, and its number, which finds its line outside the pages read so far. */
  playingRef?: ItemRef | undefined;
  playingNumber?: number | undefined;
  /**
   * A live channel plays, so PageUp and PageDown are channel up and down (the playback shortcuts):
   * the list leaves them alone. With Shift they still page it.
   */
  zapKeys: boolean;
  /** The page's main list: the skip link and the arrow keys from the bar land on it. */
  main?: boolean;
  /** How many channels to expect before the first page is in. */
  expected?: number | undefined;
  /** Where the list begins in what scrolls, in px, for one drawn inside another virtual list. */
  margin?: number | undefined;
  className?: string;
}

interface ListPlace {
  active: number;
  /** The keyboard was on the list when it was left. */
  focused: boolean;
  /** The channel on air the cursor has gone to, so it is left alone where it was moved to since. */
  playing: string;
}

/** The cursor per list, for the session: Back finds the channel you were on. */
const places = new Map<string, ListPlace>();
const PLACES_MAX = 64;

function remember(id: string, patch: Partial<ListPlace>): void {
  const place = places.get(id) ?? { active: 0, focused: false, playing: '' };
  places.delete(id);
  places.set(id, { ...place, ...patch });
  if (places.size > PLACES_MAX) places.delete(places.keys().next().value!);
}

/** Tests: forget every cursor. */
export function resetChannelGridMemory(): void {
  places.clear();
}

/** Placeholder lines while the first page is on its way. */
const SKELETON_LINES = { cards: 3, list: 10 };

/**
 * `i`, or the nearest place from it in the direction `dir` (then back the other way) that is not a
 * provider's heading. One not read yet counts: the cursor can wait on it.
 */
export function playableFrom(paged: Pick<PagedChannels, 'getChannel'>, i: number, dir: 1 | -1, count: number): number {
  for (const d of [dir, -dir]) {
    for (let j = i; j >= 0 && j < count; j += d) {
      const ch = paged.getChannel(j);
      if (!ch || !isSeparatorName(ch.name)) return j;
    }
  }
  return i;
}

/**
 * The list takes the focus itself while the cursor's channel is still being read. Only then: the page's
 * arrow keys go to whatever can take it, and would stop at the list as a whole.
 */
function holdFocus(list: HTMLElement): void {
  list.tabIndex = -1;
  list.addEventListener('blur', () => list.removeAttribute('tabindex'), { once: true });
  list.focus({ preventScroll: true });
}

/**
 * One list of channels as part of the page: pictures or lines, in as many columns as fit, and only
 * what is on screen is drawn and asked for. One Tab stop, which the arrow keys move; at the list's
 * edges they go on to what is around it (shell/arrowFlow.ts).
 */
export function ChannelGrid(props: ChannelGridProps) {
  const { id, label, paged, shape, live, groups = false, playingRef, playingNumber, main = false, expected, margin, className } = props;
  const cards = shape === 'cards';
  // Outside a router (tests) there is no navigation type: treat it as a new visit.
  const navigationType = useContext(UNSAFE_LocationContext)?.navigationType;
  const latest = useRef(props);
  latest.current = props;
  const root = useRef<HTMLDivElement>(null);
  const size = useSize();

  // ---- sizes
  const [windowWidth] = useState(() => window.innerWidth);
  const inset = cards ? 0 : LINE_INSET * size.space;
  const width = useListWidth(root, windowWidth - 2 * gutterPx(windowWidth, size) + 2 * inset);
  const { columns, cell, next } = useMemo(() => {
    if (cards) return { ...cardColumns(width, size), next: false };
    return { ...lineColumns(width - 2 * inset, size), cell: 0 };
  }, [cards, width, inset, size]);
  const height = cards ? cardHeight(cell, size) : lineHeight(size);
  const lineGap = cards ? Math.round(CARD_LINE_GAP * size.space) : 0;
  const total = paged.total;
  const count = total ?? 0;
  const lines = Math.ceil(count / columns);

  const page = usePageScroll(root, margin === undefined);
  const virtualizer = useListVirtualizer({
    count: lines,
    getScrollElement: page.scroller,
    scrollMargin: margin ?? page.margin,
    inPage: true,
    estimateSize: () => height + lineGap,
    overscan: cards ? 2 : 6,
  });
  const measuredFor = useRef(height + lineGap);
  useLayoutEffect(() => {
    if (measuredFor.current === height + lineGap) return;
    measuredFor.current = height + lineGap;
    virtualizer.measure();
  }, [height, lineGap, virtualizer]);
  const shown = virtualizer.getVirtualItems();
  const first = (shown[0]?.index ?? 0) * columns;
  const last = Math.max(first, Math.min(count, ((shown[shown.length - 1]?.index ?? 0) + 1) * columns) - 1);
  const { setVisibleRange } = paged;
  useEffect(() => setVisibleRange(first, last), [first, last, setVisibleRange]);

  // ---- the cursor
  const [active, setActiveState] = useState(() => places.get(id)?.active ?? 0);
  // Held keys arrive faster than React draws: every handler reads the cursor here, so a burst of
  // arrows moves one step each instead of reading a stale one.
  const cursor = useRef(active);
  const setActive = useCallback((to: number) => {
    cursor.current = to;
    setActiveState(to);
  }, []);
  /** The place to focus once it is drawn. */
  const focusPending = useRef<number | null>(null);
  /** What in the list last had focus, to notice when it is drawn no more. */
  const lastFocused = useRef<HTMLElement | null>(null);

  const listId = useRef(id);
  useLayoutEffect(() => {
    if (listId.current === id) return;
    listId.current = id;
    focusPending.current = null;
    setActive(places.get(id)?.active ?? 0);
  }, [id, setActive]);
  // A list that shrank (channels removed, a refresh) keeps its cursor on a channel, and the focus with it.
  useEffect(() => {
    if (total === undefined || cursor.current <= total - 1) return;
    const end = Math.max(0, total - 1);
    if (focusPending.current !== null) focusPending.current = end;
    setActive(end);
  }, [total, setActive]);
  useEffect(() => remember(id, { active }), [id, active]);

  // Back to a list the keyboard was on: the list holds the focus until that channel is drawn again.
  useLayoutEffect(() => {
    const place = places.get(id);
    const list = root.current;
    if (!place?.focused || !list || navigationType !== 'POP') return;
    const focused = document.activeElement;
    const outlet = list.closest('main');
    // The bar outlives the change of page, but it is not where the user was.
    if (focused && focused !== document.body && focused !== outlet && outlet?.contains(focused)) return;
    holdFocus(list);
    focusPending.current = place.active;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Focus that goes to something else on the page has left the list. What is pressed in the bar leaves the
  // page, and Back finds the keyboard where it was on it.
  useEffect(() => {
    const outlet = root.current?.closest('main');
    if (!outlet) return;
    const onFocusIn = (e: FocusEvent) => {
      if (!(e.target instanceof Node && root.current?.contains(e.target))) remember(id, { focused: false });
    };
    outlet.addEventListener('focusin', onFocusIn);
    return () => outlet.removeEventListener('focusin', onFocusIn);
  }, [id]);

  const activeChannel = paged.getChannel(active);
  const onHeading = !!activeChannel && isSeparatorName(activeChannel.name);
  useEffect(() => {
    if (onHeading) setActive(playableFrom(latest.current.paged, cursor.current, 1, latest.current.paged.total ?? 0));
  }, [onHeading, setActive]);

  const buttonAt = (i: number) => root.current?.querySelector<HTMLButtonElement>(`button[data-row-index="${i}"]`) ?? null;
  // Focus never sits on something about to go: while the cursor's channel is off screen or still being
  // read the list holds it (and takes the keys), and hands it over as soon as the channel is drawn.
  useLayoutEffect(() => {
    const list = root.current;
    if (!list) return;
    const focused = document.activeElement;
    if (lastFocused.current && !lastFocused.current.isConnected && (focused === document.body || focused === null)) {
      lastFocused.current = null;
      focusPending.current = cursor.current;
      holdFocus(list);
    }
    const want = focusPending.current;
    if (want === null) return;
    if (!list.contains(document.activeElement)) {
      focusPending.current = null; // it went elsewhere meanwhile: leave it there
      return;
    }
    const el = buttonAt(want);
    if (el) {
      el.focus({ preventScroll: true });
      focusPending.current = null;
    }
  });

  const revealLine = useCallback(
    (index: number) => {
      const line = Math.floor(index / columns);
      const from = line * (height + lineGap);
      page.reveal(from, from + height + lineGap / 2);
    },
    [columns, height, lineGap, page],
  );
  const moveTo = useCallback(
    (to: number, dir: 1 | -1) => {
      if (count === 0) return;
      const next = playableFrom(latest.current.paged, Math.max(0, Math.min(count - 1, to)), dir, count);
      revealLine(next);
      const el = root.current?.querySelector<HTMLButtonElement>(`button[data-row-index="${next}"]`);
      if (el) {
        el.focus({ preventScroll: true });
        focusPending.current = null;
      } else {
        if (root.current) holdFocus(root.current);
        focusPending.current = next;
      }
      setActive(next);
    },
    [count, setActive, revealLine],
  );

  // ---- the channel on air
  // The cursor goes to it wherever it was started (a number, the remote, another page), so that is
  // where the keys carry on. The page only moves along when the list is what is being looked at.
  const playingKey = playingRef ? itemKey(playingRef) : '';
  useEffect(() => {
    if (!playingRef || places.get(id)?.playing === playingKey) return;
    const follow = (index: number) => {
      remember(id, { playing: playingKey });
      if (index === cursor.current) return;
      const list = root.current;
      const holds = !!list && list.contains(document.activeElement);
      const page = list?.closest<HTMLElement>('[data-shell-outlet]');
      const inView = !!list && !!page && page.scrollTop > 0 && list.getBoundingClientRect().top < page.getBoundingClientRect().top + 160;
      setActive(index);
      if (!holds && !inView) return;
      revealLine(index);
      if (holds) focusPending.current = index;
    };
    const hit = paged.loaded.find((l) => sameRef(l.channel.ref, playingRef));
    if (hit) {
      follow(hit.index);
      return;
    }
    if (!paged.locate || playingNumber === undefined || total === undefined) return;
    // Outside the pages read: found by its number, once per channel and list.
    remember(id, { playing: playingKey });
    void paged.locate(playingRef, playingNumber).then(
      (index) => {
        if (index !== undefined && latest.current.id === id && latest.current.playingRef && itemKey(latest.current.playingRef) === playingKey) follow(index);
      },
      () => undefined,
    );
  }, [playingKey, playingRef, playingNumber, id, total, paged, revealLine, setActive]);

  const nowNextOf = (index: number) => (live.locksPending ? undefined : paged.getNowNext(index));
  const presses = useChannelPresses(root, latest, setActive);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // The buttons of an opened card, and the one beside a line, have keys of their own.
    if (e.target instanceof Element && e.target.closest('[data-open-card]')) return;
    // The keys act on what has focus, however it got it (a screen reader's focus mode).
    const focused = rowIndexOf(e.target);
    if (focused === null && e.target !== e.currentTarget && (e.key === 'Enter' || e.key === ' ')) return;
    if (focused !== null && focused !== cursor.current) setActive(focused);
    const at = cursor.current;
    const screen = Math.max(1, Math.floor(page.page() / (height + lineGap)) - 1) * columns;
    switch (e.key) {
      case 'ArrowDown':
        // Off the last line: on to what is under the list.
        if (Math.floor(at / columns) >= lines - 1) return;
        moveTo(at + columns, 1);
        break;
      case 'ArrowUp':
        if (at < columns) return;
        moveTo(at - columns, -1);
        break;
      case 'ArrowLeft':
      case 'ArrowRight': {
        if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || columns === 1) return;
        const to = (e.key === 'ArrowRight') === documentIsRtl() ? at - 1 : at + 1;
        if (to < 0 || to >= count) return;
        moveTo(to, to > at ? 1 : -1);
        break;
      }
      case 'PageDown':
      case 'PageUp':
        if (props.zapKeys && !e.shiftKey) return;
        moveTo(e.key === 'PageDown' ? at + screen : at - screen, e.key === 'PageDown' ? 1 : -1);
        break;
      case 'Home':
        moveTo(0, 1);
        break;
      case 'End':
        moveTo(count - 1, -1);
        break;
      default:
        if (!presses.key(e, at)) return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  const opening = useOpenRow(root, {
    enabled: cards && count > 0,
    resetKey: `${id} ${shape} ${columns} ${count}`,
    widen: (card) => card.width * CARD_OPENS,
    onOpen: (index) => {
      const ch = index === null ? undefined : paged.getChannel(index);
      lendRoom(ch, ch && index !== null ? onAir(nowNextOf(index), live.now, live.offset, live.locked(ch)).cur : undefined);
    },
  });

  // The number column is as wide as the highest number seen, and starts from the count: channels
  // are mostly numbered from 1. It only grows, so scrolling back up moves no logo.
  const widest = useRef({ id, digits: 0 });
  if (widest.current.id !== id) widest.current = { id, digits: 0 };
  if (!cards) {
    if (count >= 1000 && !paged.refreshing) widest.current.digits = Math.max(widest.current.digits, String(count).length);
    for (const { channel } of paged.loaded) if (channel.number !== undefined && channel.number >= 1000) widest.current.digits = Math.max(widest.current.digits, String(channel.number).length);
  }

  const lineStyle: CSSProperties = {
    gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
    columnGap: (cards ? CARD_GAP : LINE_GAP) * size.space,
  };
  const style = { ...(cards ? undefined : { marginInline: -inset }), ...numberWidth(widest.current.digits) };

  if (total === undefined) {
    const placeholders = Math.min((expected ?? Infinity) || 1, SKELETON_LINES[shape] * columns);
    return (
      <div ref={root} aria-busy="true" aria-label={label} role="status" className={className} style={style}>
        <div className="grid" style={{ ...lineStyle, rowGap: lineGap }}>
          {Array.from({ length: placeholders }, (_, i) => (
            <div key={i} style={{ height }}>
              {cards ? <LiveCardSkeleton /> : <LiveLineSkeleton wide={next} />}
            </div>
          ))}
        </div>
      </div>
    );
  }

  const { t, language, separator, now, offset, strip } = live;
  return (
    <div
      ref={root}
      role="list"
      aria-label={label}
      aria-busy={paged.refreshing || undefined}
      data-testid="channel-list"
      data-skip-target={main ? '' : undefined}
      data-columns={columns}
      onKeyDown={onKeyDown}
      {...opening.handlers}
      onFocus={(e) => {
        lastFocused.current = e.target;
        const index = rowIndexOf(e.target);
        if (index !== null && index !== cursor.current && focusPending.current === null) setActive(index);
        remember(id, { focused: true });
        opening.handlers.onFocus(e);
      }}
      onBlur={(e) => {
        const to = e.relatedTarget;
        if (!(to instanceof Node && e.currentTarget.contains(to)) && e.target.isConnected) {
          // Left on purpose. What a new drawing takes away blurs inside React's commit, which sends no events.
          lastFocused.current = null;
        }
        opening.handlers.onBlur(e);
      }}
      style={style}
      className={cn('relative outline-none focus-visible:ring-0 motion-safe:transition-opacity', paged.refreshing && 'opacity-60', className)}
    >
      <div style={{ height: Math.max(0, virtualizer.getTotalSize() - lineGap), position: 'relative' }}>
        {shown.map((line) => {
          const start = line.index * columns;
          return (
            <div
              key={line.key}
              role="presentation"
              className="absolute inset-x-0 top-0 grid"
              style={{ ...lineStyle, height, transform: `translateY(${line.start - virtualizer.options.scrollMargin}px)` }}
            >
              {Array.from({ length: Math.min(columns, count - start) }, (_, j) => {
                const index = start + j;
                const channel = paged.getChannel(index);
                const nowNext = nowNextOf(index);
                const favorite = !!channel && live.favorite(channel, paged.isFavorite(index));
                const locked = !!channel && live.locked(channel);
                const shared = {
                  t,
                  language,
                  separator,
                  index,
                  channel,
                  nowNext,
                  favorite,
                  playing: !!channel && live.playing === itemKey(channel.ref),
                  locked,
                  tabbable: index === active,
                  now,
                  offset,
                  strip,
                  kind: channel && live.kind(channel),
                  group: groups ? channel?.categoryName && plainChannelName(channel.categoryName, false) : undefined,
                  guidePending: !nowNext && (live.locksPending || !!paged.guidePendingAt?.(index)),
                  guideDown: paged.guideUnavailable,
                  onActivate: presses.activate,
                  onFavorite: presses.onFavorite,
                  onMenu: presses.onMenu,
                };
                const open = cards ? opening.at(index) : undefined;
                return (
                  <div key={index} role="listitem" aria-setsize={count} aria-posinset={index + 1} data-open-cell={cards ? index : undefined} className="relative min-w-0">
                    {cards ? <LiveCard {...shared} width={cell} /> : <LiveLine {...shared} wide={next} hearts={!live.allFavorites} />}
                    {open && channel && !isSeparatorName(channel.name) && (
                      <OpenLiveCard
                        at={open}
                        t={t}
                        language={language}
                        index={index}
                        channel={channel}
                        nowNext={nowNext}
                        favorite={favorite}
                        locked={locked}
                        now={now}
                        offset={offset}
                        strip={strip}
                        onActivate={presses.activate}
                        onFavorite={presses.onFavorite}
                        onMenu={presses.onMenu}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
