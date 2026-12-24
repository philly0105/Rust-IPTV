import { Plus } from 'lucide-react';
import { useRef, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import type { CustomList } from '@/api/types';
import { intlLocale, numberFormat } from '@/lib/intl';

import { Tabs, chipClass } from '../deps';
import { listPath } from '../paths';
import { openCreateList } from '../store';

export interface ListTabsProps {
  lists: readonly CustomList[];
  openId: string;
  onMenu: (pos: { x: number; y: number }, list: CustomList) => void;
}

/** The user's lists as chips with their counts, and New list behind them. A right click on one opens its menu. */
export function ListTabs({ lists, openId, onMenu }: ListTabsProps) {
  const { t, i18n } = useTranslation('lists');
  const navigate = useNavigate();
  const nf = numberFormat(intlLocale(i18n.language));
  const row = useRef<HTMLDivElement>(null);
  const menuOf = (e: MouseEvent) => {
    const chips = [...(row.current?.querySelectorAll('[role="tab"]') ?? [])];
    const list = lists[chips.findIndex((chip) => e.target instanceof Node && chip.contains(e.target))];
    if (!list) return;
    e.preventDefault();
    onMenu({ x: e.clientX, y: e.clientY }, list);
  };
  return (
    <div ref={row} className="flex min-w-0" onContextMenu={menuOf} data-testid="list-tabs">
      <Tabs
        label={t('title')}
        value={openId}
        onChange={(id) => void navigate(listPath(id), { replace: true })}
        className="min-w-0"
        items={lists.map((l) => ({
          id: l.id,
          label: (
            <span dir="auto" title={l.name} className="max-w-60 truncate">
              {l.name}
            </span>
          ),
          badge: nf.format(l.itemCount),
        }))}
        after={
          <button type="button" className={chipClass(false)} onClick={() => openCreateList({ openAfter: true })}>
            <Plus aria-hidden size={16} />
            {t('newList')}
          </button>
        }
      />
    </div>
  );
}
