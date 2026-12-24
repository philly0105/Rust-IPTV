import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';

import { MyListKey, useMyListKeyFocus, type MyListTarget } from '../hooks/useMyListKey';
import { menuPosition } from '../hooks/usePosterMenu';
import { useLongPress } from '@/features/live/hooks/useLongPress';
import { useKeepFocus } from '@/shell/dashboard/keepFocus';
import { useRailCardWidth } from '../hooks/useRailCardWidth';
import { handleGridKeyDown } from '../lib/gridNav';
import { PosterWidthContext, SectionHeader, ShelfArrows, cn, stepShelf, useOpenRow, type OpenCards } from '@/ui';
import { GridMyListProvider, PosterCardSkeleton } from './PosterCard';

/**
 * Slack for the edge checks. No less than the rail's inline padding (6 px), so a snap that settles on
 * the first card's edge still counts as the start.
 */
export const RAIL_EDGE_TOLERANCE = 7;

/**
 * Whether the rail sits at its inline start / end. Uses `|scrollLeft|` so it
 * holds in RTL, where `scrollLeft` runs from 0 to `-(scrollWidth - clientWidth)`.
 */
export function railEdges(scrollLeft: number, clientWidth: number, scrollWidth: number): { start: boolean; end: boolean } {
  const pos = Math.abs(scrollLeft);
  return { start: pos <= RAIL_EDGE_TOLERANCE, end: pos + clientWidth >= scrollWidth - RAIL_EDGE_TOLERANCE };
}

/**
 * The edges of a rail at its start, from its cards alone (P2-RAILS-1). Cards wider together than
 * the window cannot fit the track, which is never wider than the window, so that rail scrolls;
 * a shorter row may or may not fit, and reads as both ends (no step buttons) until it is measured.
 */
export function railEdgesFromCards(count: number, cardWidth: number, windowWidth: number): { start: boolean; end: boolean } {
  return { start: true, end: count * cardWidth <= windowWidth + RAIL_EDGE_TOLERANCE };
}

/** What a rail hands each card: pass `tabIndex` to the card's link (one Tab stop per rail). */
export interface RailCardProps {
  tabIndex: number;
}

export interface PosterRailProps<T> {
  title: ReactNode;
  items: readonly T[];
  render: (item: T, index: number, rail: RailCardProps) => ReactNode;
  loading?: boolean;
  /** Shown instead of the rail when there are no items and not loading. Omit to hide the rail. */
  empty?: ReactNode;
  action?: ReactNode;
  /** A muted number after the title (a category's title count), formatted by the caller. */
  count?: ReactNode;
  /** "See all" on the heading row: the grid this rail is a slice of. */
  seeAll?: { to: string; label?: ReactNode } | undefined;
  /** Card width in px. Defaults to the cover-size setting at the UI scale (useRailCardWidth). */
  cardWidth?: number;
  /**
   * The track runs out to the page edge through the page gutter (it sits inside `Page`), so the
   * last visible card is cut by the window, not by a hard edge inside the content (VL-page-rhythm).
   */
  bleed?: boolean;
  className?: string;
  /** The title a card saves to My List: S on a focused card toggles it (its corner button is out of the Tab order). */
  myList?: ((item: T) => MyListTarget | undefined) | undefined;
  /**
   * Opens a card's menu (right click, the menu key, a long press), as a category grid's posters do;
   * without it the browser's own link menu shows.
   */
  menu?: ((item: T, index: number, pos: { x: number; y: number }) => void) | undefined;
  /**
   * The card a poster opens into while the pointer or the keyboard rests on it (`useOpenTitles`). The
   * poster marks its picture with `data-open-art`.
   */
  open?: OpenCards<T> | undefined;
  /** The cards carry a name under the poster (`PosterCard`'s `caption`), so their placeholders do. */
  captions?: boolean;
}

/**
 * Horizontal rail of fixed-width cards (capped lists: recently added,
 * similar, known for). The rail is one Tab stop (roving tabindex): Tab lands
 * on the card you were last on, arrow keys move between cards, and S saves
 * the focused card to My List when the rail has `myList`.
 */
export function PosterRail<T>({
  title,
  items,
  render,
  loading,
  empty,
  action,
  count,
  seeAll,
  cardWidth: fixedWidth,
  bleed,
  className,
  myList,
  menu,
  open,
  captions,
}: PosterRailProps<T>) {
  const headingId = useId();
  const autoWidth = useRailCardWidth();
  const cardWidth = fixedWidth ?? autoWidth;
  const scroller = useRef<HTMLDivElement>(null);
  // The edges last read from the track, and the list they were read for. Until the observer has
  // read a new list, the rail shows the edges its cards give, worked out once per list: a reading
  // that matches them is not stored, so a later render (after a resize) must not change them.
  const [read, setRead] = useState<{ start: boolean; end: boolean; cardCount: number; loading: boolean }>();
  const cardCount = items.length;
  const isLoading = !!loading;
  const fromCards = useMemo(() => railEdgesFromCards(cardCount, cardWidth, window.innerWidth), [cardCount, cardWidth]);
  const edges = read?.cardCount === cardCount && read.loading === isLoading ? read : fromCards;
  // The card holding the rail's Tab stop: the last one focused, clamped when the list shrinks.
  const [current, setCurrent] = useState(0);
  const tabStop = Math.max(0, Math.min(current, items.length - 1));
  const myListFocus = useMyListKeyFocus();
  // A card that goes (Remove in its menu) leaves the focus to the one that moves up into its place;
  // after the last one that is the card before it, and after the only one the page.
  const keepFocus = useKeepFocus(() => [...(scroller.current?.querySelectorAll<HTMLElement>('[data-grid-index]') ?? [])].at(-1));
  const opening = useOpenRow(scroller, {
    enabled: !!open && !loading,
    resetKey: items,
    onOpen: (index) => open?.onOpen?.(index === null ? null : (items[index] ?? null)),
  });
  const onCardFocus = (e: FocusEvent<HTMLDivElement>) => {
    myListFocus.onFocus();
    keepFocus.onFocus(e);
    opening.handlers.onFocus(e);
    const cell = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-grid-index]') : null;
    const index = Number(cell?.dataset['gridIndex']);
    if (cell && Number.isInteger(index) && index !== current) setCurrent(index);
  };

  /** Opens the menu of the card `card`; false when it holds no title. */
  const openMenuOn = (card: HTMLElement, pos: { x: number; y: number }): boolean => {
    const index = Number(card.dataset['gridIndex']);
    const item = Number.isInteger(index) ? items[index] : undefined;
    if (!menu || item === undefined) return false;
    menu(item, index, pos);
    return true;
  };
  // iOS fires no contextmenu on a long press of a link (it shows its own preview): a timer does.
  const longPress = useLongPress((x, y) => {
    const card = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-grid-index]');
    if (card && scroller.current?.contains(card)) openMenuOn(card, { x, y });
  });

  const fromCardsEnd = fromCards.end;
  const updateEdges = useCallback(() => {
    const el = scroller.current;
    // Skeletons only: a rail without cards has no step buttons whatever its track holds, and a
    // reading (8 skeletons overflow a laptop's track) would only re-render it before paint.
    if (!el || cardCount === 0) return;
    const next = railEdges(el.scrollLeft, el.clientWidth, el.scrollWidth);
    // A reading that matches what the rail shows keeps the state, so it renders nothing.
    setRead((prev) => {
      const shown = prev?.cardCount === cardCount && prev.loading === isLoading ? prev : { start: true, end: fromCardsEnd };
      return shown.start === next.start && shown.end === next.end ? prev : { ...next, cardCount, loading: isLoading };
    });
  }, [cardCount, isLoading, fromCardsEnd]);

  // P2-RAILS-1: read from an observer, not in the commit. Its first callback comes after the
  // browser's own layout, so the reads force none (in the commit they forced the new page's layout,
  // 100 ms at a 4x slowdown on the landing), and still before paint: flushSync puts a change on
  // screen in that frame, so step buttons never flash in or out. A new list gets a new observer,
  // whose first callback reads it again. Observed from a layout effect, so that callback is in the
  // frame this commit paints.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (typeof ResizeObserver === 'undefined') {
      updateEdges();
      return;
    }
    const ro = new ResizeObserver(() => flushSync(updateEdges));
    ro.observe(el);
    return () => ro.disconnect();
  }, [updateEdges, items.length, loading]);

  if (!loading && items.length === 0 && !empty) return null;
  const scrolls = items.length > 0 && !(edges.start && edges.end);

  const rail = (
    <section aria-labelledby={headingId} className={cn('min-w-0', className)}>
      {myList && (
        <MyListKey
          enabled={myListFocus.focused}
          targetAt={(i) => {
            const item = items[i];
            return item === undefined ? undefined : myList(item);
          }}
        />
      )}
      <SectionHeader
        id={headingId}
        title={title}
        count={count}
        seeAll={seeAll}
        className="mb-2.5"
        action={
          action || scrolls ? (
            <>
              {action}
              {scrolls && <ShelfArrows back={!edges.start} next={!edges.end} onStep={(dir) => scroller.current && stepShelf(scroller.current, dir)} />}
            </>
          ) : undefined
        }
      />
      {!loading && items.length === 0 ? (
        empty
      ) : (
        <div
          ref={scroller}
          role="list"
          onScroll={updateEdges}
          onFocus={onCardFocus}
          onBlur={(e) => {
            myListFocus.onBlur(e);
            keepFocus.onBlur(e);
            opening.handlers.onBlur(e);
          }}
          onPointerLeave={opening.handlers.onPointerLeave}
          onKeyDown={(e) => handleGridKeyDown(e, { orientation: 'horizontal', count: items.length })}
          onContextMenu={
            menu
              ? (e) => {
                  const card = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-grid-index]') : null;
                  if (card && openMenuOn(card, menuPosition(e, card))) e.preventDefault();
                }
              : undefined
          }
          {...(menu ? longPress : {})}
          onPointerMove={(e) => {
            opening.handlers.onPointerMove(e);
            if (menu) longPress.onPointerMove(e);
          }}
          // Skeletons have nothing to focus, so the loading row clips instead of scrolling (axe scrollable-region-focusable).
          className={cn(
            // Room for the frame of a focused card. Cards snap under a finger only: a mouse steps by whole
            // cards already, and a card that slides aside for an opening one would be snapped back.
            '-my-1.5 flex gap-4 py-1.5 pointer-coarse:snap-x',
            // Bleeding through the gutter, the first card still snaps to the content edge (scroll padding = gutter).
            bleed ? '-mx-(--page-gutter) scroll-px-(--page-gutter) px-(--page-gutter)' : '-mx-1.5 scroll-px-1.5 px-1.5',
            loading ? 'overflow-x-hidden' : 'overflow-x-auto scrollbar-none',
            // A long press opens the poster's menu: no link preview or text selection on touch.
            menu && 'pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]',
          )}
        >
          {/* The posters fill the card, so they load at its width without measuring (SH-6). */}
          <PosterWidthContext.Provider value={cardWidth}>
            {loading
              ? Array.from({ length: 8 }, (_, i) => (
                  <div key={i} className="shrink-0" style={{ width: cardWidth }}>
                    <PosterCardSkeleton caption={captions} />
                  </div>
                ))
              : items.map((item, i) => (
                  <div key={i} role="listitem" data-open-cell={open ? i : undefined} className="relative shrink-0 snap-start" style={{ width: cardWidth }}>
                    {render(item, i, { tabIndex: i === tabStop ? 0 : -1 })}
                    {open && opening.at(i) ? open.render(item, i, opening.at(i)!) : null}
                  </div>
                ))}
          </PosterWidthContext.Provider>
        </div>
      )}
    </section>
  );
  // A rail of savable titles shares one My List subscription, like a grid (VD-1), and its cards
  // know which titles are saved, so they draw the small saved chip instead of a standing toggle.
  return myList ? <GridMyListProvider>{rail}</GridMyListProvider> : rail;
}
