import { useCallback, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useLocation, useNavigationType } from 'react-router';

import { itemKey, type SourceKind } from '@/api/types';
import { useLongPress } from '@/features/live/hooks/useLongPress';
import type { LockedLookup } from '@/features/parental/useLocked';
import { useOpenTitles, type OpenTitleItem } from '@/features/vod/components/OpenTitle';
import { GridMyListProvider, PosterCard } from '@/features/vod/components/PosterCard';
import { useCoverWidth } from '@/features/vod/hooks/useCoverWidth';
import { menuPosition } from '@/features/vod/hooks/usePosterMenu';
import { detailHref } from '@/features/vod/lib/search';
import { leaveUp } from '@/shell/arrowFlow';
import { useSettings } from '@/shell/useSettings';
import { cn } from '@/ui/cn';
import { VirtualGrid } from '@/ui/VirtualGrid';

/** What a title's poster shows besides its picture. */
export interface TitleLook {
  watched?: boolean | undefined;
  /** 0..1 of it watched. */
  progress?: number | undefined;
  /** What tells it from another copy of the same title ("Northwind"), on it and in its name. */
  tag?: string | undefined;
  /** What its name says besides ("Show", its source). */
  meta?: string | undefined;
  /** A change to it is on its way. */
  busy?: boolean | undefined;
}

export interface TitleGridProps<T> {
  items: readonly T[];
  keyOf: (item: T) => string;
  /** What is known of a title, for its poster and the card it opens into. */
  titleOf: (item: T) => OpenTitleItem;
  /** The kind of its source, for Play; undefined for one that is gone. */
  kindOf: (item: T) => SourceKind | undefined;
  lookOf: (item: T) => TitleLook;
  /** What asks for the PIN: marked, and it does not open in place. Nor does what may (undefined). */
  locked: LockedLookup;
  label: string;
  testId: string;
  onOpen: (item: T) => void;
  /** The page's menu for a title: a right click, a long press. The page binds the keys (entryAtFocus). */
  onMenu: (item: T, pos: { x: number; y: number }) => void;
}

/** The title opened last from a list, by the list's entry in the history: Back has the cursor on it again. */
const opened = new Map<string, string>();
const MAX_OPENED = 50;

/**
 * Saved titles as posters that scroll with the page. Each opens in place under the pointer or the
 * keyboard's cursor, which the arrow keys move; a press opens the title's page.
 */
export function TitleGrid<T>({ items, keyOf, titleOf, kindOf, lookOf, locked, label, testId, onOpen, onMenu }: TitleGridProps<T>) {
  const box = useRef<HTMLDivElement>(null);
  const width = useCoverWidth(useSettings().data?.coverSize);
  const [focused, setFocused] = useState(false);
  const { key: visit } = useLocation();
  const back = useNavigationType() === 'POP';
  const [initial] = useState(() => (back ? items.findIndex((item) => keyOf(item) === opened.get(visit)) : -1));

  const remember = (item: T) => {
    opened.delete(visit);
    opened.set(visit, keyOf(item));
    if (opened.size > MAX_OPENED) opened.delete(opened.keys().next().value!);
  };

  const latest = useRef({ items, onMenu });
  latest.current = { items, onMenu };
  const menu = useCallback((item: T, _index: number, pos: { x: number; y: number }) => latest.current.onMenu(item, pos), []);
  const open = useOpenTitles<T>({ title: titleOf, sourceKind: kindOf, onOpen: remember, menu });

  /** The poster an element is in, and its title. */
  const posterOf = (el: Element | null | undefined) => {
    const cell = el?.closest<HTMLElement>('[role="option"]');
    const item = cell && box.current?.contains(cell) ? items[Number(cell.dataset['index'])] : undefined;
    return cell && item !== undefined ? { cell, item } : undefined;
  };
  // iOS fires no contextmenu on a long press.
  const longPress = useLongPress((x, y) => {
    const at = posterOf(document.elementFromPoint(x, y));
    if (at) onMenu(at.item, { x, y });
  });

  const render = (item: T, index: number, { active }: { active: boolean }): ReactNode => {
    const { ref, title, year, posterUrl } = titleOf(item);
    const { watched, progress, tag, meta, busy } = lookOf(item);
    const shut = locked(itemKey(ref));
    return (
      <div data-entry-key={keyOf(item)} data-content-type={ref.contentType} className={cn('motion-safe:transition-opacity', busy && 'opacity-50')}>
        <PosterCard
          index={index}
          title={title}
          href={detailHref(ref) ?? '#'}
          {...(posterUrl ? { posterUrl } : {})}
          {...(year ? { year } : {})}
          meta={meta}
          sourceId={ref.sourceId}
          watched={watched}
          locked={shut}
          opens={shut !== undefined}
          {...(progress === undefined ? {} : { progress })}
          {...(tag
            ? {
                badge: <span className={cn('min-w-0 truncate rounded-control bg-glass-strong px-2.5 py-1 text-caption font-medium text-on-glass', watched && 'me-7')}>{tag}</span>,
                badgeLabel: tag,
              }
            : {})}
          active={active && focused}
          interactive={false}
        />
      </div>
    );
  };

  return (
    <GridMyListProvider>
      <div
        ref={box}
        data-skip-target=""
        // A long press opens the title's menu: no link preview or text selection on touch.
        className="pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]"
        onContextMenu={(e: MouseEvent<HTMLDivElement>) => {
          const at = posterOf(e.target as Element);
          if (!at) return;
          e.preventDefault();
          onMenu(at.item, menuPosition(e, at.cell));
        }}
        onFocus={(e) => setFocused(e.target.getAttribute('role') === 'listbox')}
        onBlur={(e) => {
          if (e.target.getAttribute('role') === 'listbox') setFocused(false);
        }}
        {...longPress}
      >
        <VirtualGrid<T>
          items={items}
          minColumnWidth={width}
          aspect="poster"
          captionHeight={0}
          postersFillCells
          scroll="page"
          open={open}
          label={label}
          testId={testId}
          {...(initial >= 0 ? { initialActiveIndex: initial } : {})}
          getKey={keyOf}
          render={render}
          onSelect={(item) => {
            remember(item);
            onOpen(item);
          }}
          onLeaveTop={leaveUp}
        />
      </div>
    </GridMyListProvider>
  );
}
