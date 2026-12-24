import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';

import { ErrorState, PosterWidthContext, SectionHeader, ShelfArrows, Skeleton, cn, stepShelf, useOpenRow, useScaledPx, type OpenCards } from '@/ui';

import { goUp } from '../arrowFlow';
import { PHONE_QUERY } from '../navigation';
import { useMediaQuery } from '../useMediaQuery';
import { RailDeferContext, firstScreenCards, settleFirstScreen, useFirstScreenSettled } from './firstScreen';
import { readRailEmpty, writeRailEmpty } from './railEmpty';

/**
 * Which step buttons a rail shows. `scrollLeft` runs 0..max in LTR and
 * 0..-max in RTL, so `|scrollLeft|` is the distance from the inline start in
 * both directions: Back needs room behind the start, Forward room before the end.
 * `stepShelf` maps the two to the inline direction, so no RTL special case belongs here.
 */
export function dashRailButtons(scrollLeft: number, scrollWidth: number, clientWidth: number): { canPrev: boolean; canNext: boolean } {
  const pos = Math.abs(scrollLeft);
  const max = scrollWidth - clientWidth - 2;
  return { canPrev: pos > 2, canNext: pos < max };
}

/**
 * The step buttons of a rail at its start, from its cards alone (P2-HOME-1). Cards wider together
 * than the window cannot fit the track, which is never wider than the window, so that rail goes
 * forward; a shorter row may or may not fit, and shows no buttons until its track is read.
 */
export function dashRailButtonsFromCards(count: number, cardWidth: number, windowWidth: number): { canPrev: boolean; canNext: boolean } {
  return { canPrev: false, canNext: count * cardWidth > windowWidth + 2 };
}

export interface RailCardProps {
  tabIndex: number;
  'data-rail-card': '';
  /**
   * Not set by the rail: a card that looks something up adds its own callback ref here, and the
   * card components spread these props onto their root, so it gets the card's element
   * (useNearView in nearView.ts).
   */
  ref?: (el: HTMLElement | null) => void;
}

export interface DashboardRailProps<T> {
  id: string;
  title: string;
  items: readonly T[] | undefined;
  getKey: (item: T) => string;
  renderCard: (item: T, props: RailCardProps) => ReactNode;
  /**
   * Card width in px at 100 % UI scale and comfortable density (the rail scrolls
   * horizontally). The rail applies the active scale and density (C1).
   */
  cardWidth: number;
  /**
   * The width below sm. Defaults to about 70 % of `cardWidth`: a 168 px poster showed 1.7
   * cards on a 390 px phone, 120 px shows three and a peek of the fourth.
   */
  phoneCardWidth?: number;
  /** Placeholder card aspect while loading (width / height). */
  skeletonAspect: number;
  /** The cards are pictures alone (posters that open), so their placeholders have no caption lines. */
  bare?: boolean;
  /**
   * The card a poster opens into while the pointer or the keyboard rests on it. The card marks its
   * picture with `data-open-art`.
   */
  open?: OpenCards<T> | undefined;
  loading?: boolean;
  error?: unknown;
  /**
   * The rail's own query succeeded. Only then does an empty rail flag itself to skip its
   * skeleton next time; a failed, hidden-error or shared-error rail has no items but
   * proves nothing about emptiness.
   */
  loaded?: boolean;
  /** Next-step hint for `error`, when the rail knows its data is local. */
  errorHint?: string;
  onRetry?: () => void;
  seeAll?: { to: string; label?: string };
  /** Rendered next to the title (counts, badges). */
  meta?: ReactNode;
}

/**
 * The track's padding: room for the frame of a focused card, given back by its margin so the row
 * stands where its heading leaves it.
 */
const TRACK = '-my-1.5 flex py-1.5 px-(--page-gutter)';

/** One placeholder card, as tall as the cards it stands in for: their art, then their two caption lines. */
function SkeletonCard({ width, aspect, bare }: { width: number; aspect: number; bare: boolean }) {
  return (
    <div className="flex shrink-0 flex-col" style={{ width }} data-rail-skeleton-card="">
      <div className="skeleton-surface w-full rounded-lg motion-safe:animate-shimmer" style={{ aspectRatio: aspect }} />
      {!bare && (
        // The cards' caption lines (CAPTION_TITLE, CAPTION_META in cards.tsx).
        <>
          <div className="mt-3 flex h-5.5 items-center">
            <Skeleton className="h-3.5 w-4/5" />
          </div>
          <div className="flex h-5.5 items-center">
            <Skeleton className="h-3 w-1/2 opacity-70" />
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Moves focus to the card at `index` in the rail before/after `from` (ArrowUp/Down between rails).
 * Null next to a grid (Home's On now): what is straight above or below there is for arrowFlow.ts.
 */
function focusAdjacentRail(from: HTMLElement, dir: 1 | -1, index: number): boolean | null {
  const rails = Array.from(document.querySelectorAll<HTMLElement>('[data-dash-rail], [data-dash-grid]'));
  const i = rails.indexOf(from);
  for (let j = i + dir; j >= 0 && j < rails.length; j += dir) {
    const rail = rails[j]!;
    if (rail.dataset['dashGrid'] !== undefined) return null;
    const cards = rail.querySelectorAll<HTMLElement>('[data-rail-card]');
    if (cards.length === 0) continue;
    cards[Math.min(index, cards.length - 1)]!.focus();
    return true;
  }
  return false;
}

/** Focus that leaves a rail at an edge with no rail beyond it: the first match of `selector`, if any. */
function focusFirst(selector: string): boolean {
  const el = document.querySelector<HTMLElement>(selector);
  el?.focus();
  return !!el;
}

/** Above the first rail: the hero's main action (Watch or Play, else Details). */
const HERO_ACTION = '[data-hero] [data-hero-actions] :is(button:not(:disabled), a[href])';

interface RailCardSlotProps<T> {
  item: T;
  tabIndex: number;
  renderCard: (item: T, props: RailCardProps) => ReactNode;
}

/**
 * One card, rendered again only when its item, its Tab stop or the rail's `renderCard` changes
 * (P2-HOME-2). The rail's own state (its step buttons, which card holds the Tab stop) re-rendered
 * every card: the first scroll of a rail re-rendered all 24, and a move of focus as many.
 */
const RailCardSlot = memo(function RailCardSlot<T>({ item, tabIndex, renderCard }: RailCardSlotProps<T>) {
  return renderCard(item, { tabIndex, 'data-rail-card': '' });
}) as <T>(props: RailCardSlotProps<T>) => ReactNode;

/**
 * A row of cards that scrolls sideways. One Tab stop per row (roving tabindex); Left, Right, Home and
 * End move within it, Up and Down jump to the same position in the row above or below, and Up from
 * the first row goes to the hero's main button, or on a page without one to what stands above the row
 * (its tools), else to the bar. Empty rows render nothing.
 */
export function DashboardRail<T>({
  id,
  title,
  items,
  getKey,
  renderCard,
  cardWidth,
  phoneCardWidth,
  skeletonAspect,
  bare = false,
  open,
  loading,
  error,
  loaded = false,
  errorHint,
  onRetry,
  seeAll,
  meta,
}: DashboardRailProps<T>) {
  const { t } = useTranslation('shell');
  const phone = useMediaQuery(PHONE_QUERY);
  const width = useScaledPx(phone ? (phoneCardWidth ?? Math.round(cardWidth * 0.7)) : cardWidth, true);
  const sectionRef = useRef<HTMLElement>(null);
  const trackRef = useRef<HTMLUListElement>(null);
  const [focusIndex, setFocusIndex] = useState(0);
  const count = items?.length ?? 0;
  // The step buttons last read from the track, and the card count they were read for. Until the
  // track of a new count has been read, the rail shows the buttons its cards give, worked out once
  // per count (a later render, after a resize or a scale change, must not change them unread).
  const [read, setRead] = useState<{ canPrev: boolean; canNext: boolean; count: number }>();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fromCards = useMemo(() => dashRailButtonsFromCards(count, width, window.innerWidth), [count]);
  const { canPrev, canNext } = read?.count === count ? read : fromCards;
  // Until Home has painted once, only the cards that fit across the window, and none at all in a
  // rail below the window's foot, which shows its loading skeleton meanwhile (firstScreen.ts).
  const settled = useFirstScreenSettled(!error && count > 0);
  const deferred = useContext(RailDeferContext) && !settled;
  const drawn = settled ? count : deferred ? 0 : Math.min(count, firstScreenCards(width));
  const trackShown = !error && drawn > 0;
  // Whether the track sat at its inline start before the last render.
  const atStartRef = useRef(true);
  // The track element and item order the last commit showed.
  const shownRef = useRef<{ el: HTMLUListElement | null; order: string }>({ el: null, order: '' });
  const orderKey = items?.map(getKey).join('\u0000') ?? '';
  // The card that holds focus (on the card or on its menu button), by key and place in the rail.
  const focusedRef = useRef<{ key: string; index: number } | null>(null);
  const opening = useOpenRow(trackRef, {
    enabled: !!open && trackShown,
    resetKey: orderKey,
    onOpen: (index) => open?.onOpen?.(index === null ? null : (items?.[index] ?? null)),
  });

  // Scroll snapping (under a finger) keeps the previously snapped card snapped across layout
  // changes; when the items reorder (e.g. sources ranked once recents load) the
  // first card moves and the browser follows it to the end. A rail that was at
  // its start stays at its start.
  useLayoutEffect(() => {
    const el = trackRef.current;
    const shown = shownRef.current;
    shownRef.current = { el, order: orderKey };
    // Only the same track with new order can have moved. A track that just mounted (the
    // rail's first items, or back from its skeleton or error) sits at 0: reading scrollLeft
    // right after its DOM went in forced a layout of the whole page inside the commit, once
    // per rail on a cold Home (L2-sources-home-2).
    if (!el || el !== shown.el || orderKey === shown.order || !atStartRef.current) return;
    if (el.scrollLeft !== 0) el.scrollLeft = 0;
  });

  useEffect(() => {
    if (focusIndex >= count && count > 0) setFocusIndex(count - 1);
  }, [count, focusIndex]);

  // A card that goes while it holds focus (Remove or Mark watched from its menu, which hands focus
  // back to the card first) took focus to <body>, so the next Tab started again at the top of the
  // page. Focus goes to the card that took its place, or the one before it when it was the last;
  // when the rail goes with its last card, to the page's main region. Focus that moved on to
  // something else stays there.
  useLayoutEffect(() => {
    const was = focusedRef.current;
    if (!was || items?.some((item) => getKey(item) === was.key)) return;
    focusedRef.current = null;
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    const cards = trackRef.current?.querySelectorAll<HTMLElement>('[data-rail-card]');
    const next = cards && cards.length > 0 ? cards[Math.min(was.index, cards.length - 1)] : undefined;
    if (next) next.focus({ preventScroll: true });
    else document.getElementById('main')?.focus({ preventScroll: true });
    // Only a change of the rail's items can take a card away.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderKey]);

  const measure = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    const next = dashRailButtons(el.scrollLeft, el.scrollWidth, el.clientWidth);
    atStartRef.current = !next.canPrev;
    // A reading that matches what the rail shows keeps the state, so it renders nothing.
    setRead((prev) => {
      const shown = prev?.count === count ? prev : fromCards;
      return shown.canPrev === next.canPrev && shown.canNext === next.canNext ? prev : { ...next, count };
    });
  }, [count, fromCards]);

  // No synchronous first measure: reading scroll sizes right after the rail's DOM went in
  // forced a layout per rail on mount (most of a 100 ms task on a cold start). The
  // ResizeObserver's first callback comes after layout, so its reads are free. P2-HOME-1: it
  // used to set the buttons in a later render, which rendered every card of a rail that scrolls
  // a second time and laid the page out again; now the rail starts with the buttons its cards
  // give, and a reading that differs (a short row that overflows after all) goes on screen with
  // flushSync, before paint. Observed from a layout effect, so that first callback comes in the
  // frame this commit paints. A track that comes back (after an error) is observed anew.
  useLayoutEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    el.addEventListener('scroll', measure, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => flushSync(measure)) : null;
    ro?.observe(el);
    const raf = ro ? 0 : requestAnimationFrame(measure);
    return () => {
      el.removeEventListener('scroll', measure);
      ro?.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [measure, trackShown]);

  // A rail that came back empty last time skips its skeleton (it would most likely
  // just collapse again), so slow empty favorites don't flash and shift the page.
  const [wasEmpty] = useState(() => readRailEmpty(id));
  useEffect(() => {
    if (count > 0) writeRailEmpty(id, false);
    else if (loaded) writeRailEmpty(id, true);
  }, [id, loaded, count]);

  if (!error && count === 0 && (!loading || wasEmpty)) return null;

  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    // The whole row before a move: End, or a step past the last card drawn so far, needs it.
    if (!settled) flushSync(() => settleFirstScreen(true));
    const cards = Array.from(trackRef.current?.querySelectorAll<HTMLElement>('[data-rail-card]') ?? []);
    const cur = cards.indexOf(document.activeElement as HTMLElement);
    if (cur < 0) return;
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
    let next = -1;
    switch (e.key) {
      case 'ArrowRight':
        next = rtl ? cur - 1 : cur + 1;
        break;
      case 'ArrowLeft':
        next = rtl ? cur + 1 : cur - 1;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = cards.length - 1;
        break;
      case 'ArrowDown':
      case 'ArrowUp': {
        const up = e.key === 'ArrowUp';
        const moved = sectionRef.current && focusAdjacentRail(sectionRef.current, up ? -1 : 1, cur);
        if (moved === null || (moved === false && !up)) return;
        if (!moved && !focusFirst(HERO_ACTION)) goUp(cards[cur]!);
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
    const target = cards[Math.max(0, Math.min(cards.length - 1, next))];
    target?.focus();
    target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  const headingId = `rail-${id}-title`;
  // Wide pictures stand a little further apart than posters.
  const gap = skeletonAspect > 1 ? 'gap-4.5' : 'gap-4';

  return (
    <section
      ref={sectionRef}
      aria-labelledby={headingId}
      data-dash-rail={id}
      // The shell's skip link lands on the first rail's card in focus, past the hero (the first rail wins).
      data-skip-target=""
      data-testid={`dashboard-rail-${id}`}
      className="relative flex flex-col gap-2.5"
    >
      <SectionHeader
        id={headingId}
        title={title}
        meta={meta}
        seeAll={seeAll}
        className="px-(--page-gutter)"
        // For the mouse: the row has one Tab stop and the arrow keys.
        action={trackShown && <ShelfArrows mouseOnly back={canPrev} next={canNext} onStep={(dir) => trackRef.current && stepShelf(trackRef.current, dir)} />}
      />

      {error ? (
        // One grid cell holds an invisible skeleton card and the error, so the error box is
        // at least as tall as the skeleton it replaces; the row layout keeps it from being taller.
        <div className="mx-(--page-gutter) grid rounded-xl bg-surface" data-testid="dashboard-rail-error">
          <div aria-hidden className="invisible col-start-1 row-start-1" data-rail-error-spacer="">
            <SkeletonCard width={width} aspect={skeletonAspect} bare={bare} />
          </div>
          <ErrorState
            error={error}
            hint={errorHint}
            onRetry={onRetry}
            size="inline"
            className="col-start-1 row-start-1 flex-row flex-wrap justify-start gap-x-4 gap-y-2 px-5 py-4 text-start sm:flex-nowrap"
          />
        </div>
      ) : (loading && count === 0) || drawn === 0 ? (
        <div className={cn('overflow-hidden', TRACK, gap)} aria-busy="true" aria-label={t('loadingRail', { title })}>
          {Array.from({ length: 8 }, (_, i) => (
            <SkeletonCard key={i} width={width} aspect={skeletonAspect} bare={bare} />
          ))}
        </div>
      ) : (
        <ul
          ref={trackRef}
          onKeyDown={onKeyDown}
          onFocus={(e) => {
            opening.handlers.onFocus(e);
            const cards = Array.from(trackRef.current?.querySelectorAll<HTMLElement>('[data-rail-card]') ?? []);
            const i = cards.indexOf(e.target as HTMLElement);
            if (i >= 0 && i !== focusIndex) setFocusIndex(i);
            // The card, or its menu button: both sit in the card's list item.
            const li = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-rail-key]') : null;
            const track = trackRef.current;
            if (li && track?.contains(li)) focusedRef.current = { key: li.dataset['railKey']!, index: Array.prototype.indexOf.call(track.children, li) };
          }}
          onBlur={(e) => {
            opening.handlers.onBlur(e);
            // Focus left the rail (a menu it opened counts: the menu hands focus back on close).
            if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) focusedRef.current = null;
          }}
          onPointerMove={open && opening.handlers.onPointerMove}
          onPointerLeave={open && opening.handlers.onPointerLeave}
          aria-labelledby={headingId}
          className={cn(
            // The track bleeds to the window edge; its padding is the page gutter, so the first card
            // lines up with the heading and the page. Cards snap under a finger only: a mouse steps by
            // whole cards already, and a card that slides aside for an opening one would snap back.
            'scroll-px-(--page-gutter) overflow-x-auto overflow-y-visible scrollbar-none pointer-coarse:snap-x',
            TRACK,
            gap,
          )}
        >
          {/* The cards' artwork fills the card, so it loads at this width without measuring (SH-6). */}
          <PosterWidthContext.Provider value={width}>
            {(drawn < count ? items!.slice(0, drawn) : items!).map((item, i) => {
              const at = open && opening.at(i);
              return (
                <li key={getKey(item)} data-rail-key={getKey(item)} data-open-cell={open ? i : undefined} className="relative shrink-0 snap-start" style={{ width }}>
                  <RailCardSlot item={item} tabIndex={i === focusIndex ? 0 : -1} renderCard={renderCard} />
                  {at ? open.render(item, i, at) : null}
                </li>
              );
            })}
          </PosterWidthContext.Provider>
        </ul>
      )}
    </section>
  );
}
