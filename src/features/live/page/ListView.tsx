import { ListPlus, ListVideo } from 'lucide-react';
import { memo, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import type { Channel, CustomList, EpgNowNext } from '@/api/types';
import { openAddChannels } from '@/features/lists';
import { useListChannels } from '@/features/lists/hooks/useListChannels';
import { useListLocks } from '@/features/lists/hooks/useListLocks';
import { openEditListItems } from '@/features/lists/store';
import { intlLocale, numberFormat } from '@/lib/intl';
import { KEEP_SCROLL } from '@/shell/scrollMemory';
import { Button, EmptyState, TEXT_LINK, buttonClass, cn } from '@/ui';

import { QualityFilterNote, type LiveQuality } from '../components/QualityFilterButton';
import type { LiveShared } from './channelView';
import { OneList, type ListShared } from './GroupView';

export interface ListViewProps extends ListShared {
  listId: string;
  /** Undefined once it is known that there is no such list. */
  list: CustomList | undefined;
  /** The lists are still being read. */
  pending: boolean;
  epgOffsetMinutes: number;
  /** All channels. */
  allHref: string;
  quality: LiveQuality;
  /** Plays, and makes channel up and down walk the list. */
  playListed(channel: Channel, nowNext: EpgNowNext | undefined): void;
  countLabel(count: number): string;
  /** A line over the list, when it has something in it. */
  note?: ReactNode;
  onListMenu(pos: { x: number; y: number }, list: CustomList): void;
}

/** A list of the user's own: channels of any of their providers, in their order. */
export const ListView = memo(function ListView({ listId, list, pending, epgOffsetMinutes, allHref, quality, playListed, onListMenu, live, ...grid }: ListViewProps) {
  const { t, i18n } = useTranslation(['live', 'lists']);
  const paged = useListChannels(listId, { now: live.now, epgOffsetMinutes });
  const { locks, pending: locksPending } = useListLocks(paged.channels);
  const own = useMemo((): LiveShared => ({ ...live, locksPending, locked: (channel) => locks.channelLocked(channel), play: playListed }), [live, locks, locksPending, playListed]);
  const gone = paged.unavailable.length;

  if (!list && !pending) {
    return (
      <EmptyState
        icon={<ListVideo size={24} />}
        title={t('lists:notFoundTitle')}
        description={t('lists:notFoundHint')}
        action={
          <Link to={allHref} state={KEEP_SCROLL} className={buttonClass('primary')}>
            {t('allChannels')}
          </Link>
        }
      />
    );
  }
  return (
    <>
      <OneList
        {...grid}
        id={`list|${listId}`}
        live={own}
        paged={paged}
        title={list?.name ?? ''}
        expected={list?.itemCount}
        onMenu={list && ((pos) => onListMenu(pos, list))}
        empty={
          <EmptyState
            icon={<ListVideo size={24} />}
            title={gone > 0 ? t('lists:allUnavailableTitle') : t('lists:listEmptyTitle')}
            description={gone > 0 ? t('lists:unavailableHint') : t('lists:listEmptyHint')}
            action={
              <>
                <Button variant="primary" icon={<ListPlus aria-hidden size={16} />} onClick={() => openAddChannels(listId)}>
                  {t('lists:addChannels')}
                </Button>
                <QualityFilterNote quality={quality} />
              </>
            }
          />
        }
      />
      {gone > 0 && (
        <p title={t('lists:unavailableHint')} className="mt-6 flex items-baseline gap-2 px-(--page-gutter) text-body-sm text-fg-muted">
          {t('lists:unavailableCount', { count: gone, formatted: numberFormat(intlLocale(i18n.language)).format(gone) })}
          <button type="button" className={cn(TEXT_LINK, 'shrink-0')} onClick={() => openEditListItems(listId)}>
            {t('lists:editChannels')}
          </button>
        </p>
      )}
    </>
  );
});
