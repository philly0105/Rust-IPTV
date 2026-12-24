import { useListVirtualizer } from './virtualizer';
import { memo, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import { cn } from './cn';
import { OpenLayer } from './OpenCard';
import { useOpenRow, type OpenCards } from './openRow';
import { usePageScroll } from './pageScroll';
import { PosterCellWidthContext } from './Poster';
import { scalePx, useDensity, useUiScale } from './scale';
import type { VirtualItemState } from './VirtualList';

export type GridAspect = number | 'poster' | 'wide' | 'square';

export function aspectRatio(aspect: GridAspect): number {
  if (typeof aspect === 'number') return aspect > 0 ? aspect : 2 / 3;
  return aspect === 'poster' ? 2 / 3 : aspect === 'wide' ? 16 / 9 : 1;
}

/** True when `el` shows keyboard focus; engines without `:focus-visible` count every focus as keyboard focus. */
function focusVisible(el: Element): boolean {
  try {
    return el.matches(':focus-visible');
  } catch {
    return true;
  }
}

/** Column count and cell width for a container width. */
export function gridLayout(width: number, minColumnWidth: number, gap: number): { columns: number; cellWidth: number } {
  const columns = Math.max(1, Math.floor((width + gap) / (minColumnWidth + gap)));
  const cellWidth = columns > 0 ? (width - gap * (columns - 1)) / columns : width;
  return { columns, cellWidth: Math.max(0, cellWidth) };
}

interface GridSlotProps {
  item: unknown;
  index: number;
  id: string;
  active: boolean;
  selected: boolean;
  setSize: number;
  opens: boolean;
  render: (item: unknown, index: number, state: VirtualItemState) => ReactNode;
  onPick: (index: number) => void;
  onPress: (index: number) => void;
}

/**
 * One cell. Memoised with primitive props and a stable click handler, so a scroll that only
 * moves the window re-renders the rows that enter it, not every cell already on screen.
 */
const GridSlot = memo(function GridSlot({ item, index, id, active, selected, setSize, opens, render, onPick, onPress }: GridSlotProps) {
  return (
    <div
      id={id}
      role="option"
      aria-selected={active || selected}
      aria-posinset={index + 1}
      aria-setsize={setSize}
      data-index={index}
      data-active={active || undefined}
      data-open-cell={opens ? index : undefined}
      className="min-w-0"
      // The cursor follows a press (any button, before the grid takes focus) and a context menu,
      // so the menu and the keyboard shortcuts act on the title under the pointer (L3-visual-1).
      onPointerDown={() => onPress(index)}
      onContextMenu={() => onPress(index)}
      onClick={() => onPick(index)}
    >
      {render(item, index, { active, selected })}
    </div>
  );
});

export interface VirtualGridProps<T> {
  items: readonly T[];
  /**
   * Minimum cell width in px; columns are derived from the container width.
   * Like `gap` and `captionHeight`, given at 100 % UI scale and comfortable
   * density: the grid applies the active scale (and density, for width and gap).
   */
  minColumnWidth: number;
  /** Artwork aspect (width / height) or a named aspect. */
  aspect: GridAspect;
  render: (item: T, index: number, state: VirtualItemState) => ReactNode;
  onEndReached?: () => void;
  /** Rows before the end that trigger `onEndReached`. Default 2. */
  endThresholdRows?: number;
  /** Fixed extra height per cell below the artwork (title, meta). Default 52. */
  captionHeight?: number;
  gap?: number;
  /**
   * Space above the first row, inside the scroller (scaled like `gap`): the first row's hover lift
   * and focus glow have room, and scrolled rows run up to the scroller's top edge.
   */
  paddingStart?: number;
  overscan?: number;
  className?: string;
  onSelect?: (item: T, index: number) => void;
  getKey?: (item: T, index: number) => string | number;
  label?: string;
  selectedIndex?: number;
  footer?: ReactNode;
  initialRect?: { width: number; height: number };
  testId?: string;
  /**
   * Keyboard cursor on first mount (e.g. the title that was open before going
   * back). Read once; does not scroll (restore the scroll offset separately).
   */
  initialActiveIndex?: number;
  /**
   * For a grid that stays mounted while its items are replaced (a new sort or filter): when this
   * changes, the keyboard cursor goes back to the first title if the grid has keyboard focus, and
   * to none otherwise, so it never points at whatever title now holds the old index.
   */
  resetKey?: string | number;
  /**
   * Each cell's artwork is as wide as the cell (poster cards): their Posters load at the column
   * width instead of measuring their frames as they mount (P2-GRID-1).
   */
  postersFillCells?: boolean;
  /**
   * What scrolls: the grid's own box, which its parent sizes (the default), or the page, with the
   * grid as tall as its titles.
   */
  scroll?: 'self' | 'page';
  /**
   * With `scroll="page"`: the card a cell opens into while the pointer or the keyboard's cursor rests
   * on it (`useOpenRow`; the cell marks its picture with `data-open-art`). It is drawn beside the
   * listbox, so it can hold buttons.
   */
  open?: OpenCards<T> | undefined;
  /** Up from the first row, for a page with something above the grid. */
  onLeaveTop?: ((e: KeyboardEvent<HTMLElement>) => void) | undefined;
}

/**
 * Virtualized responsive grid (rows virtualized). Focusable container with
 * aria-activedescendant; arrows move by cell / row, PageUp/Down by viewport,
 * Home/End, Enter selects. With `getKey` the cursor stays with its title while
 * the list changes around it; when the title goes, it is on the one that took
 * its place.
 */
export function VirtualGrid<T>({
  items,
  minColumnWidth: baseMinColumnWidth,
  aspect,
  render,
  onEndReached,
  endThresholdRows = 2,
  captionHeight: baseCaptionHeight = 52,
  gap: baseGap = 16,
  paddingStart: basePaddingStart = 0,
  overscan = 3,
  className,
  onSelect,
  getKey,
  label,
  selectedIndex,
  footer,
  initialRect = { width: 960, height: 720 },
  testId,
  initialActiveIndex,
  resetKey,
  postersFillCells,
  scroll = 'self',
  open,
  onLeaveTop,
}: VirtualGridProps<T>) {
  const paged = scroll === 'page';
  const uiScale = useUiScale();
  const density = useDensity();
  const minColumnWidth = scalePx(baseMinColumnWidth, uiScale, density, true);
  const gap = scalePx(baseGap, uiScale, density, true);
  const paddingStart = scalePx(basePaddingStart, uiScale, density, true);
  // The caption holds text, which density does not shrink.
  const captionHeight = scalePx(baseCaptionHeight, uiScale, density);
  const parentRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const pageScroll = usePageScroll(parentRef, paged);
  const baseId = useId();
  const [width, setWidth] = useState(initialRect.width);
  // The cells mount once the grid has read its own width (a layout effect, before the first
  // paint), not at the initialRect guess: a poster keeps the column width it mounted with
  // (P2-GRID-1), and the read lays out no cells.
  const [measured, setMeasured] = useState(false);
  const [active, setActive] = useState(() =>
    initialActiveIndex !== undefined && initialActiveIndex >= 0 && initialActiveIndex < items.length ? initialActiveIndex : -1,
  );

  useLayoutEffect(() => {
    const el = parentRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      if (w > 0) setWidth(w);
    };
    measure();
    setMeasured(true);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { columns, cellWidth } = gridLayout(width, minColumnWidth, gap);
  const rowHeight = Math.round(cellWidth / aspectRatio(aspect) + captionHeight);
  const rowCount = Math.ceil(items.length / columns);

  const virtualizer = useListVirtualizer({
    count: rowCount,
    getScrollElement: () => (paged ? pageScroll.scroller() : parentRef.current),
    scrollMargin: paged ? pageScroll.margin : 0,
    inPage: paged,
    estimateSize: () => rowHeight + gap,
    paddingStart,
    // The keyboard cursor scrolled to the first row shows the space above it too.
    scrollPaddingStart: paddingStart,
    overscan,
    initialRect,
  });

  useEffect(() => {
    virtualizer.measure();
    // remeasure when geometry changes
  }, [rowHeight, gap, columns, paddingStart]);

  const rows = virtualizer.getVirtualItems();
  const lastRow = rows.length > 0 ? rows[rows.length - 1]!.index : -1;
  const firedFor = useRef(-1);
  useEffect(() => {
    if (!onEndReached || items.length === 0) return;
    if (lastRow >= rowCount - 1 - endThresholdRows && firedFor.current !== items.length) {
      firedFor.current = items.length;
      onEndReached();
    }
  }, [lastRow, rowCount, endThresholdRows, items.length, onEndReached]);

  useEffect(() => setActive((at) => Math.min(at, items.length - 1)), [items.length]);

  // The cursor opens cards only while the keyboard moves it: a press leaves it where it was made.
  const [byKeys, setByKeys] = useState(false);
  const keyAt = (list: readonly T[], index: number) => (list[index] === undefined ? undefined : getKey ? getKey(list[index], index) : index);
  const opening = useOpenRow(rootRef, {
    enabled: paged && !!open,
    resetKey: open ? `${columns} ${resetKey ?? ''}` : undefined,
    itemAt: (index) => keyAt(items, index),
    cursor: byKeys && active >= 0 ? active : null,
    onOpen: (index) => open?.onOpen?.(index === null ? null : (items[index] ?? null)),
  });

  const reveal = (index: number) => {
    const row = Math.floor(index / columns);
    if (paged) {
      const from = paddingStart + row * (rowHeight + gap);
      // The first row brings what is above the grid with it.
      pageScroll.reveal(row === 0 ? Math.min(0, from) : from, from + rowHeight + gap / 2);
    } else virtualizer.scrollToIndex(row, { align: 'auto' });
  };
  const moveTo = (i: number) => {
    if (items.length === 0) return;
    const next = Math.max(0, Math.min(items.length - 1, i));
    setActive(next);
    setByKeys(true);
    reveal(next);
  };

  // Before paint, so the ring never shows on the old index for a frame (L3-ui-data-x1).
  const shownResetKey = useRef(resetKey);
  const shownItems = useRef(items);
  useLayoutEffect(() => {
    const was = shownItems.current;
    shownItems.current = items;
    if (shownResetKey.current !== resetKey) {
      shownResetKey.current = resetKey;
      const el = parentRef.current;
      const keyboard = !!el && document.activeElement === el && focusVisible(el);
      setActive(keyboard && items.length > 0 ? 0 : -1);
      return;
    }
    const key = was === items || !getKey ? undefined : keyAt(was, active);
    if (key === undefined || keyAt(items, active) === key) return;
    const at = items.findIndex((item, i) => getKey!(item, i) === key);
    if (at < 0) return;
    setActive(at);
    if (byKeys) reveal(at);
  }, [items, resetKey]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // A page's own shortcuts (Alt with an arrow moves a title of My List).
    if (e.target !== e.currentTarget || e.altKey || e.ctrlKey || e.metaKey) return;
    const cur = active < 0 ? 0 : active;
    const shown = paged ? pageScroll.page() : (parentRef.current?.clientHeight ?? rowHeight * 3);
    const visibleRows = Math.max(1, Math.floor(shown / (rowHeight + gap)));
    // Grid columns mirror in RTL, so the horizontal arrows swap meaning there.
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
    switch (e.key) {
      case rtl ? 'ArrowLeft' : 'ArrowRight':
        moveTo(active < 0 ? 0 : cur + 1);
        break;
      case rtl ? 'ArrowRight' : 'ArrowLeft':
        moveTo(cur - 1);
        break;
      case 'ArrowDown':
        moveTo(active < 0 ? 0 : cur + columns);
        break;
      case 'ArrowUp':
        if (onLeaveTop && cur < columns) {
          onLeaveTop(e);
          if (e.defaultPrevented) e.stopPropagation();
          return;
        }
        moveTo(cur - columns);
        break;
      case 'PageDown':
        moveTo(cur + columns * visibleRows);
        break;
      case 'PageUp':
        moveTo(cur - columns * visibleRows);
        break;
      case 'Home':
        moveTo(0);
        break;
      case 'End':
        moveTo(items.length - 1);
        break;
      case 'Enter':
        if (active >= 0 && items[active] !== undefined) onSelect?.(items[active]!, active);
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  const cellId = (i: number) => `${baseId}-cell-${i}`;
  // The latest items and onSelect for the cells' shared, stable click handler.
  const latest = useRef({ items, onSelect });
  latest.current = { items, onSelect };
  const onPick = useCallback((index: number) => {
    const { items: list, onSelect: select } = latest.current;
    setActive(index);
    if (index < list.length) select?.(list[index]!, index);
  }, []);
  const onPress = useCallback((index: number) => {
    setActive(index);
    setByKeys(false);
  }, []);
  const renderCell = render as GridSlotProps['render'];
  // Rounded as the frame's clientWidth is, so a poster asks for the size it measured before. A box
  // with one identity: posters read it as their pictures mount, so a new width re-renders none of
  // them (P2-GRID-1).
  const posterWidth = useRef(0);
  posterWidth.current = Math.round(cellWidth);

  const listbox = (
    <div
      ref={parentRef}
      role="listbox"
      aria-label={label}
      aria-orientation="horizontal"
      tabIndex={0}
      aria-activedescendant={active >= 0 && active < items.length ? cellId(active) : undefined}
      onKeyDown={onKeyDown}
      onFocus={(e) => {
        // Keyboard focus (Tab, or a key that moved focus here) starts the cursor on the first
        // title. A pointer press puts it on the pressed title instead (GridSlot), so a press
        // between cards or a click never paints the ring on card 0.
        if (e.target !== e.currentTarget || items.length === 0 || !focusVisible(e.currentTarget)) return;
        if (active < 0) setActive(0);
        setByKeys(true);
      }}
      data-testid={testId}
      data-columns={columns}
      className={paged ? 'relative outline-none' : cn('relative h-full overflow-y-auto overscroll-contain', className)}
    >
      <div style={{ height: virtualizer.getTotalSize(), position: 'relative', width: '100%' }}>
        <PosterCellWidthContext.Provider value={postersFillCells ? posterWidth : undefined}>
          {(measured ? rows : []).map((row) => {
            const start = row.index * columns;
            const cells = items.slice(start, start + columns);
            return (
              <div
                key={row.key}
                role="presentation"
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  height: rowHeight,
                  transform: `translateY(${row.start - virtualizer.options.scrollMargin}px)`,
                  display: 'grid',
                  gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                  columnGap: gap,
                }}
              >
                {cells.map((item, j) => {
                  const index = start + j;
                  return (
                    <GridSlot
                      key={getKey ? getKey(item, index) : index}
                      item={item}
                      index={index}
                      id={cellId(index)}
                      active={index === active}
                      selected={index === selectedIndex}
                      setSize={items.length}
                      opens={paged && !!open}
                      render={renderCell}
                      onPick={onPick}
                      onPress={onPress}
                    />
                  );
                })}
              </div>
            );
          })}
        </PosterCellWidthContext.Provider>
      </div>
      {footer}
    </div>
  );
  if (!paged) return listbox;
  return (
    <div
      ref={rootRef}
      className={cn('relative', className)}
      {...opening.handlers}
      onBlur={(e) => {
        opening.handlers.onBlur(e);
        if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setByKeys(false);
      }}
    >
      {listbox}
      {open && (
        <OpenLayer
          row={opening}
          render={(at) => {
            const item = items[at.box.index];
            return item === undefined ? null : open.render(item, at.box.index, at);
          }}
        />
      )}
    </div>
  );
}
