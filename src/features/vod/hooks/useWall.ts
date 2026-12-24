import { useRef, useState, type FocusEvent, type HTMLAttributes, type MouseEvent, type ReactElement, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';

import type { ItemRef, SeriesItem, SourceKind, VodItem } from '@/api/types';
import { useLongPress } from '@/features/live/hooks/useLongPress';
import { useMyListToggle } from '@/features/mylist/hooks/useMyListToggle';
import { useShortcut } from '@/shell';

import { myListTarget } from '../components/PosterCard';
import { usePosterMenu } from './usePosterMenu';
import { useToggleWatched } from './useWatched';

type Title = VodItem | SeriesItem;

export interface WallOptions {
  sourceKind: SourceKind | undefined;
  /** Saved positions by `resumeKey`: a started movie's menu says Resume. */
  resume: ReadonlyMap<string, number>;
  /** The title at a place of the grid, once the page knows it. */
  itemAt(index: number): Title | undefined;
  openTitle(ref: ItemRef, index: number): void;
  /** There are titles on show. */
  shown: boolean;
}

export interface Wall {
  /** For the element around the grid: right clicks, long presses and focus changes bubble there from its options. */
  box: Pick<HTMLAttributes<HTMLDivElement>, 'onContextMenu' | 'onFocus' | 'onBlur'> & ReturnType<typeof useLongPress> & { ref: RefObject<HTMLDivElement | null> };
  /** The grid has focus, so the title under its cursor is the one the keys mean. */
  focused: boolean;
  listbox(): HTMLElement | null;
  openMenu(item: Title, index: number, pos: { x: number; y: number }): void;
  /** The open menu, for the end of the page. */
  menu: ReactElement | null;
}

/**
 * What a wall of posters does with a title besides opening it. S saves the one under the cursor to My
 * List, W marks it watched, and its menu, the same as on Movies and Series, opens with a right click, a
 * long press, Shift+F10 or the menu key.
 */
export function useWall({ sourceKind, resume, itemAt, openTitle, shown }: WallOptions): Wall {
  const { t } = useTranslation('vod');
  const ref = useRef<HTMLDivElement>(null);
  // The keys act on the title under the grid's cursor, so they are bound only while the listbox has
  // focus: bound all the time, S would take the player's screenshot key on the page.
  const [focused, setFocused] = useState(false);
  const enabled = shown && focused;
  const listbox = () => ref.current?.querySelector<HTMLElement>('[role="listbox"]') ?? null;
  /** The cell the cursor rests on, with its title, while the grid has focus. */
  const atCursor = (): { cell: HTMLElement; index: number; item: Title } | undefined => {
    const box = listbox();
    if (!box || document.activeElement !== box) return undefined;
    const cell = document.getElementById(box.getAttribute('aria-activedescendant') ?? '');
    const index = Number(cell?.dataset.index);
    const item = cell && Number.isInteger(index) ? itemAt(index) : undefined;
    return cell && item ? { cell, index, item } : undefined;
  };
  const toggleMyList = useMyListToggle();
  useShortcut(
    's',
    () => {
      const at = atCursor();
      if (!at) return;
      const { itemRef, snapshot } = myListTarget(at.item);
      void toggleMyList(itemRef, snapshot);
    },
    { description: t('shortcutMyList'), area: 'Vod', enabled },
  );
  const toggleWatched = useToggleWatched();
  useShortcut(
    'w',
    () => {
      const at = atCursor();
      if (at) void toggleWatched(at.item.ref);
    },
    { description: t('shortcutWatched'), area: 'Vod', enabled },
  );

  const posterMenu = usePosterMenu({ sourceKind, resume, openDetails: openTitle });
  const openMenu = (item: Title, index: number, pos: { x: number; y: number }) =>
    posterMenu.open({ ref: item.ref, name: item.titleBase || item.title, title: item.title, year: item.year, posterUrl: item.posterUrl, categoryId: item.categoryId }, index, pos);
  const openMenuOn = (cell: HTMLElement | null | undefined, pos: { x: number; y: number }): boolean => {
    const index = Number(cell?.dataset.index);
    const item = cell && ref.current?.contains(cell) && Number.isInteger(index) ? itemAt(index) : undefined;
    if (item) openMenu(item, index, pos);
    return !!item;
  };
  // iOS fires no contextmenu on a long press: a timer opens the menu there (Android gets both, to the same effect).
  const longPress = useLongPress((x, y) => void openMenuOn(document.elementFromPoint(x, y)?.closest<HTMLElement>('[role="option"]'), { x, y }));
  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    if (openMenuOn((e.target as HTMLElement).closest<HTMLElement>('[role="option"]'), { x: e.clientX, y: e.clientY })) e.preventDefault();
  };
  const openCursorMenu = () => {
    const at = atCursor();
    if (!at) return;
    const r = at.cell.getBoundingClientRect();
    openMenu(at.item, at.index, { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 120) });
  };
  useShortcut('shift+f10', openCursorMenu, { description: t('shortcutPosterMenu'), area: 'Vod', enabled });
  useShortcut('contextmenu', openCursorMenu, { description: t('shortcutPosterMenu'), area: 'Vod', enabled });

  return {
    box: {
      ref,
      ...longPress,
      onContextMenu,
      onFocus: (e: FocusEvent<HTMLDivElement>) => setFocused(e.target.getAttribute('role') === 'listbox'),
      onBlur: (e: FocusEvent<HTMLDivElement>) => {
        if (e.target.getAttribute('role') === 'listbox') setFocused(false);
      },
    },
    focused,
    listbox,
    openMenu,
    menu: posterMenu.element,
  };
}
