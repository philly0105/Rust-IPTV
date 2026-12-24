import { useTranslation } from 'react-i18next';

import { useShortcut } from '@/shell/shortcuts';

import { entryAtFocus, menuAtFocus } from '../lib/entryFocus';

/** Shift+F10 and the menu key open the menu of what the keyboard is at. `has`: which of the page's entries have one. */
export function useMenuKeys({ area, has, open }: { /** The page's name, for the overview of the shortcuts. */ area: string; has: (key: string) => boolean; open: (key: string, pos: { x: number; y: number }) => void }): void {
  const { t } = useTranslation('vod');
  const focused = () => {
    const key = entryAtFocus();
    return key !== undefined && has(key) ? key : undefined;
  };
  const press = () => {
    const key = focused();
    const pos = menuAtFocus();
    if (key !== undefined && pos) open(key, pos);
  };
  const options = { description: t('shortcutPosterMenu'), area, when: () => focused() !== undefined };
  useShortcut('shift+f10', press, options);
  useShortcut('contextmenu', press, options);
}
