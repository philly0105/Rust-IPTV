import { useTranslation } from 'react-i18next';

import type { ItemRef, ItemSnapshot } from '@/api/types';
import { useShortcut } from '@/shell/shortcuts';

import { entryAtFocus, menuAtFocus } from '../lib/entryFocus';
import { addEntryToList } from '../lib/entryMenu';

/**
 * The keys of a page of saved entries, on the one the keyboard is at, be it a tile, a poster or a line:
 * Delete takes it off the page, Shift+F10 and the menu key open its menu, L puts a channel on a list.
 */
export function useEntryKeys<T extends { ref: ItemRef; snapshot: ItemSnapshot }>({
  area,
  find,
  remove,
  removeText,
  menu,
}: {
  /** The page's name, for the overview of the shortcuts. */
  area: string;
  find: (key: string) => T | undefined;
  remove: (entry: T) => void;
  removeText: string;
  menu: (entry: T, pos: { x: number; y: number }) => void;
}): { focused: () => T | undefined } {
  const { t } = useTranslation('library');
  const focused = () => {
    const key = entryAtFocus();
    return key === undefined ? undefined : find(key);
  };
  const when = () => focused() !== undefined;
  const openMenu = () => {
    const entry = focused();
    const pos = menuAtFocus();
    if (entry && pos) menu(entry, pos);
  };
  useShortcut('delete', () => remove(focused()!), { description: removeText, area, when });
  useShortcut('shift+f10', openMenu, { description: t('vod:shortcutPosterMenu'), area, when });
  useShortcut('contextmenu', openMenu, { description: t('vod:shortcutPosterMenu'), area, when });
  useShortcut('l', () => addEntryToList(focused()!.ref, focused()!.snapshot), {
    description: t('lists:shortcutAddToList'),
    area,
    when: () => /live|radio/.test(focused()?.ref.contentType ?? ''),
  });
  return { focused };
}
