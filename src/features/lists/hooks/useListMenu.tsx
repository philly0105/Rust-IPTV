import { ArrowLeft, ArrowRight, House, ListVideo, Pencil, Trash2 } from 'lucide-react';
import { useCallback, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { CustomList } from '@/api/types';

import { ContextMenu, type MenuEntry } from '../deps';
import { move } from '../lib/cache';
import { openManageLists, openRenameList } from '../store';
import { useListActions } from './useListActions';

const ICON = 'size-4';

/** What is done to a list as a whole: from its chip, and from the button beside its name. `menu` goes at the end of the page. */
export function useListMenu({ lists, onRemoved }: { lists: readonly CustomList[]; onRemoved: (list: CustomList) => void }): {
  openMenu: (pos: { x: number; y: number }, list: CustomList) => void;
  menu: ReactNode;
} {
  const { t } = useTranslation('lists');
  const actions = useListActions();
  const [asked, setAsked] = useState<{ pos: { x: number; y: number }; id: string } | null>(null);
  const close = useCallback(() => setAsked(null), []);
  const at = lists.findIndex((l) => l.id === asked?.id);
  const list = lists[at];
  const items: MenuEntry[] = list
    ? [
        { id: 'rename', label: t('rename'), icon: <Pencil className={ICON} />, onSelect: () => openRenameList(list.id) },
        { id: 'home', label: t(list.onDashboard ? 'homeHide' : 'homeShow'), icon: <House className={ICON} />, onSelect: () => actions.setOnDashboard(list, !list.onDashboard) },
        { id: 'sep-order', type: 'separator' },
        { id: 'earlier', label: t('moveEarlier'), icon: <ArrowLeft className={`${ICON} rtl:rotate-180`} />, disabled: at === 0, onSelect: () => actions.reorder(move(lists, at, at - 1)) },
        { id: 'later', label: t('moveLater'), icon: <ArrowRight className={`${ICON} rtl:rotate-180`} />, disabled: at === lists.length - 1, onSelect: () => actions.reorder(move(lists, at, at + 1)) },
        { id: 'manage', label: t('manageLists'), icon: <ListVideo className={ICON} />, onSelect: () => openManageLists(list.id) },
        { id: 'sep-delete', type: 'separator' },
        {
          id: 'delete',
          label: t('deleteList'),
          icon: <Trash2 className={ICON} />,
          danger: true,
          onSelect: () => {
            actions.remove(list);
            onRemoved(list);
          },
        },
      ]
    : [];
  return {
    openMenu: useCallback((pos, of) => setAsked({ pos, id: of.id }), []),
    menu: <ContextMenu pos={list ? asked!.pos : null} items={items} label={list ? t('shell:moreActionsFor', { title: list.name }) : ''} {...(list ? { header: { title: list.name } } : {})} onClose={close} />,
  };
}
