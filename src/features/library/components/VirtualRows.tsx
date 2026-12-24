/**
 * A long list of lines that is part of the page: section headings, roving keyboard focus, and only
 * the rows near the window in the DOM. The page scrolls it, so there is one scrollbar.
 *
 * Up and Down go from row to row (headings are skipped), and past the first or the last one out of
 * the list. Right leads from a row to its buttons and on to the row beside it, Left back. Home, End,
 * PageUp and PageDown go further. Focus stays with a row that moves, and goes to the one that takes
 * its place when it is removed.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';

import { cn } from '@/ui/cn';
import { usePageScroll } from '@/ui/pageScroll';
import { useScaledPx } from '@/ui/scale';
import { useListVirtualizer } from '@/ui/virtualizer';

export interface RowBase {
  key: string;
  kind: string;
}

export interface RowRenderInfo {
  index: number;
  active: boolean;
  /**
   * The row holds the list's single Tab stop (roving focus). Rows pass this to
   * their action buttons so Tab from the row reaches them; buttons in other
   * rows stay out of the Tab order.
   */
  tabStop: boolean;
}

export interface VirtualRowsProps<R extends RowBase> {
  rows: readonly R[];
  /** Fixed height per row; rows are not measured. */
  rowHeight: (row: R) => number;
  renderRow: (row: R, info: RowRenderInfo) => ReactNode;
  isFocusable: (row: R) => boolean;
  /** Accessible name of the list. */
  label: string;
  /** Called for keys the list does not handle itself, on the focused row. */
  onRowKeyDown?: (row: R, e: ReactKeyboardEvent<HTMLDivElement>, index: number) => void;
  /**
   * Rows stand side by side while each keeps this width, in px at 100 % UI scale. One under the other
   * without it. A row that takes no focus (a heading) has the width to itself.
   */
  columnWidth?: number;
  /** PageUp and PageDown belong to the player (channel up and down). With Shift they go by a screenful all the same. */
  zapKeys?: boolean;
  /** Told which rows are in the DOM, by their places, when that changes: what is looked up for a row follows them. */
  onRange?: (first: number, last: number) => void;
  className?: string;
  testId?: string;
}

/** Between two columns. */
const COLUMN_GAP = 24;

/** Rows that stand side by side, by their places in the list: from `from` up to `to`. */
interface Line {
  key: string;
  from: number;
  to: number;
  size: number;
}

/**
 * The buttons and links of a row besides the one that opens it, which the row itself stands for. A tile's
 * menu button is no stop between two tiles: the menu key opens the same.
 */
const ROW_BUTTONS = ':is(button, a[href]):not(:disabled, [aria-hidden="true"], [data-action="open"], [data-card-menu])';

export function VirtualRows<R extends RowBase>({ rows, rowHeight, renderRow, isFocusable, label, onRowKeyDown, columnWidth, zapKeys, onRange, className, testId }: VirtualRowsProps<R>) {
  const listRef = useRef<HTMLDivElement>(null);
  const pageScroll = usePageScroll(listRef, true);
  const [activeKey, setActiveKey] = useState<string | undefined>(undefined);
  const least = useScaledPx(columnWidth ?? 0);
  const gap = useScaledPx(COLUMN_GAP, true);
  const [columns, setColumns] = useState(1);
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el || !least) return setColumns(1);
    const measure = () => setColumns(Math.max(1, Math.floor((el.clientWidth + gap) / (least + gap))));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [least, gap]);

  const lines: Line[] = [];
  rows.forEach((row, i) => {
    const last = lines[lines.length - 1];
    if (last && last.to - last.from < columns && isFocusable(row) && isFocusable(rows[last.from]!)) {
      last.to = i + 1;
      last.size = Math.max(last.size, rowHeight(row));
    } else lines.push({ key: row.key, from: i, to: i + 1, size: rowHeight(row) });
  });

  const virtualizer = useListVirtualizer({
    count: lines.length,
    getScrollElement: () => pageScroll.scroller(),
    scrollMargin: pageScroll.margin,
    estimateSize: (i) => lines[i]?.size ?? 0,
    getItemKey: (i) => lines[i]?.key ?? i,
    overscan: 6,
    // jsdom has no layout; render a first screenful so tests see rows.
    initialRect: { width: 1024, height: 800 },
  });

  // Recompute sizes when the row set changes shape.
  useEffect(() => {
    virtualizer.measure();
  }, [rows, columns, virtualizer]);

  const drawn = virtualizer.getVirtualItems();
  const firstDrawn = lines[drawn[0]?.index ?? 0]?.from ?? 0;
  const lastDrawn = Math.max(firstDrawn, (lines[drawn[drawn.length - 1]?.index ?? 0]?.to ?? 1) - 1);
  useEffect(() => onRange?.(firstDrawn, lastDrawn), [onRange, firstDrawn, lastDrawn]);

  const firstFocusable = rows.findIndex(isFocusable);
  const activeIndex = activeKey !== undefined ? rows.findIndex((r) => r.key === activeKey) : -1;
  const tabStop = activeIndex >= 0 && rows[activeIndex] && isFocusable(rows[activeIndex] as R) ? activeIndex : firstFocusable;

  // Where focus last sat in the list, to find the row again when the rows change.
  const lastFocus = useRef<{ key: string; index: number } | null>(null);
  const shownRows = useRef(rows);
  // What has focus in here just before the rows change: a row that moves is taken out of the page and
  // put back, which drops its focus.
  const focused = shownRows.current === rows ? null : document.activeElement;
  const held = focused instanceof HTMLElement && listRef.current?.contains(focused) ? focused : null;
  const byKeys = !!held?.matches(':focus-visible');

  const lineOf = (index: number) => lines.findIndex((l) => index >= l.from && index < l.to);

  const reveal = (index: number) => {
    const at = lineOf(index);
    const start = (i: number) => lines.slice(0, i).reduce((sum, l) => sum + l.size, 0);
    // A heading right above comes with its first row.
    const headed = at > 0 && !isFocusable(rows[lines[at - 1]!.from]!);
    pageScroll.reveal(start(headed ? at - 1 : at), start(at + 1));
  };

  const focusIndex = (index: number) => {
    const row = rows[index];
    if (!row) return;
    setActiveKey(row.key);
    reveal(index);
    const tryFocus = (attempt: number) => {
      const el = listRef.current?.querySelector<HTMLElement>(`[data-row-index="${index}"]`);
      if (el) el.focus({ preventScroll: true });
      else if (attempt < 4) requestAnimationFrame(() => tryFocus(attempt + 1));
    };
    requestAnimationFrame(() => tryFocus(0));
  };

  /** The nearest row that takes focus, from `from` on in a direction; -1 without one. */
  const nearest = useCallback(
    (from: number, dir: 1 | -1): number => {
      for (let i = from; i >= 0 && i < rows.length; i += dir) if (isFocusable(rows[i]!)) return i;
      return -1;
    },
    [rows, isFocusable],
  );

  /** The row `by` lines further, in the same column or the last one there; `index` itself at the end of the list. */
  const byLines = (index: number, by: number): number => {
    const at = lineOf(index);
    const column = index - lines[at]!.from;
    const dir = by < 0 ? -1 : 1;
    let to = index;
    for (let i = at + dir, left = Math.abs(by); i >= 0 && i < lines.length && left > 0; i += dir) {
      const line = lines[i]!;
      if (!isFocusable(rows[line.from]!)) continue;
      to = Math.min(line.from + column, line.to - 1);
      left -= 1;
    }
    return to;
  };

  // Before paint, so that the focus frame does not flicker while a row is moved with a held key.
  useLayoutEffect(() => {
    shownRows.current = rows;
    const last = lastFocus.current;
    const now = last && held ? rows.findIndex((r) => r.key === last.key) : -1;
    if (!last || !held || now < 0) return;
    if (document.activeElement === document.body && held.isConnected) held.focus({ preventScroll: true });
    if (byKeys && now !== last.index) reveal(now);
    last.index = now;
  }, [rows]);

  // A row that is gone (Delete, a remove button, a finished download) would drop focus to <body>.
  useEffect(() => {
    const last = lastFocus.current;
    if (!last || rows.some((r) => r.key === last.key)) return;
    const active = document.activeElement;
    const lost = active === null || active === document.body || !active.isConnected;
    lastFocus.current = null;
    // Focus already moved somewhere on purpose (a dialog, another control).
    if (!lost) return;
    // The row now at the same place, else the nearest one above it.
    const below = nearest(last.index, 1);
    const target = below >= 0 ? below : nearest(Math.min(last.index, rows.length) - 1, -1);
    if (target >= 0) focusIndex(target);
    // Runs when the row set changes; the helpers are recreated with it.
  }, [rows]);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>, index: number) => {
    const el = e.currentTarget;
    // What a menu or a dialog opened from the row hears reaches the row too, through its portal.
    if (e.defaultPrevented || !(e.target instanceof HTMLElement) || !el.contains(e.target)) return;
    const own = e.target === el;
    if (e.altKey || e.ctrlKey || e.metaKey) {
      // Modified keys belong to page shortcuts (Alt with an arrow moves a row).
      if (own) onRowKeyDown?.(rows[index]!, e, index);
      return;
    }
    const ahead = getComputedStyle(el).direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (!own && !e.target.matches('button, a')) return;
      const dir = e.key === ahead ? 1 : -1;
      const buttons = [...el.querySelectorAll<HTMLElement>(ROW_BUTTONS)];
      // One that is not shown (a button for a mouse, on a touch screen) takes no focus: on to the next.
      for (let i = own ? (dir > 0 ? 0 : -1) : buttons.indexOf(e.target) + dir; i >= 0 && i < buttons.length; i += dir) {
        buttons[i]!.focus();
        if (document.activeElement !== buttons[i]) continue;
        e.preventDefault();
        return;
      }
      if (!own && dir < 0) {
        e.preventDefault();
        el.focus();
        return;
      }
      const line = lines[lineOf(index)]!;
      const beside = index + dir;
      if (beside < line.from || beside >= line.to) return;
      e.preventDefault();
      focusIndex(beside);
      return;
    }
    if (zapKeys && !e.shiftKey && (e.key === 'PageDown' || e.key === 'PageUp')) return;
    // Other keys inside a row's own buttons stay with those buttons; Up and Down lead on from the row.
    if (!own && !((e.key === 'ArrowUp' || e.key === 'ArrowDown') && e.target.matches('button, a'))) return;
    const screenful = Math.max(1, Math.floor(pageScroll.page() / (lines[lineOf(index)]?.size || 64)) - 1);
    let next: number;
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        next = byLines(index, e.key === 'ArrowDown' ? 1 : -1);
        // At the end of the list the key is the page's: it leads to what stands above or below.
        if (next === index) return;
        break;
      case 'Home':
        next = firstFocusable;
        break;
      case 'End':
        next = nearest(rows.length - 1, -1);
        break;
      case 'PageDown':
      case 'PageUp':
        next = byLines(index, e.key === 'PageDown' ? screenful : -screenful);
        break;
      default:
        onRowKeyDown?.(rows[index]!, e, index);
        return;
    }
    e.preventDefault();
    if (next !== index) focusIndex(next);
  };

  return (
    <div
      ref={listRef}
      role="list"
      aria-label={label}
      data-testid={testId}
      data-columns={columns}
      data-skip-target=""
      className={cn('relative w-full', className)}
      style={{ height: virtualizer.getTotalSize() }}
      onBlur={(e) => {
        // Focus that leaves for another control is a deliberate move; forget the row.
        const next = e.relatedTarget;
        if (next instanceof Node && !e.currentTarget.contains(next)) lastFocus.current = null;
      }}
    >
      {drawn.flatMap((vi) => {
        const line = lines[vi.index];
        if (!line) return [];
        return rows.slice(line.from, line.to).map((row, column) => {
          const index = line.from + column;
          const focusable = isFocusable(row);
          const shared = focusable ? columns : 1;
          return (
            <div
              key={row.key}
              role="listitem"
              data-row-index={index}
              tabIndex={focusable ? (index === tabStop ? 0 : -1) : undefined}
              onFocus={
                focusable
                  ? () => {
                      setActiveKey(row.key);
                      lastFocus.current = { key: row.key, index };
                    }
                  : undefined
              }
              onKeyDown={focusable ? (e) => onKeyDown(e, index) : undefined}
              className="absolute top-0 rounded-[1.125rem]"
              style={{
                height: vi.size,
                width: `calc((100% - ${(shared - 1) * gap}px) / ${shared})`,
                insetInlineStart: `calc((100% + ${gap}px) / ${shared} * ${column})`,
                transform: `translateY(${vi.start - virtualizer.options.scrollMargin}px)`,
              }}
            >
              {renderRow(row, { index, active: index === activeIndex, tabStop: focusable && index === tabStop })}
            </div>
          );
        });
      })}
    </div>
  );
}
