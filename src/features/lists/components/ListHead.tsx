import { Ellipsis, History, ListOrdered, Play, Plus } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { CustomList } from '@/api/types';
import { Facts } from '@/features/library/components/Facts';
import { intlLocale, numberFormat } from '@/lib/intl';
import { buttonMenuAnchor } from '@/shell/cardMenu';

import { Button, cn, IconButton, SourceMonogram, TOUCH_TARGET_SQUARE } from '../deps';
import { openAddChannels, openEditListItems } from '../store';

/** On a phone a button is its icon; its name is still read out. */
const PHONE_ICON = cn('max-sm:w-10 max-sm:px-0', TOUCH_TARGET_SQUARE);

export interface ListHeadProps {
  list: CustomList;
  /** Under the name: what its count does not say, how to use it. */
  facts: readonly ReactNode[];
  /** Where its channels come from, when that is more than one source. */
  sources: readonly { id: string; name: string; count: number }[];
  /** The channel it begins with. Left out while the list has none to watch. */
  watch?: { channel: string; onPress: () => void } | undefined;
  /** What was being watched from catch-up on that channel, and where it stopped. */
  resume?: { label: string; channel: string; onPress: () => void } | undefined;
  onMenu: (pos: { x: number; y: number }) => void;
}

/** A list's name over its channels, with what can be done with it. */
export function ListHead({ list, facts, sources, watch, resume, onMenu }: ListHeadProps) {
  const { t, i18n } = useTranslation('lists');
  const nf = numberFormat(intlLocale(i18n.language));
  return (
    <header className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-3" data-testid="list-head">
      <div className="grid min-w-0 flex-1 basis-80 gap-1">
        <h2 dir="auto" title={list.name} className="truncate text-match-parent text-title text-fg">
          {list.name}
        </h2>
        {facts.some(Boolean) && (
          <p className="text-body-sm text-fg-muted">
            <Facts parts={facts} />
          </p>
        )}
        {sources.length > 1 && (
          <ul aria-label={t('sourcesLabel')} className="mt-0.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-caption text-fg-muted" data-testid="list-sources">
            {sources.map((s) => (
              <li key={s.id} className="flex min-w-0 items-center gap-1.75">
                <SourceMonogram name={s.name} className="size-5 rounded-xs text-2xs" />
                <span dir="auto" title={s.name} className="max-w-48 truncate">
                  {s.name}
                </span>
                <span className="tabular text-fg-subtle">{nf.format(s.count)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        {watch && (
          <Button variant="primary" icon={<Play aria-hidden size={16} className="fill-current" />} title={t('library:playTitle', { title: watch.channel })} onClick={watch.onPress} data-testid="list-watch">
            {t('watchList')}
          </Button>
        )}
        {resume && (
          <Button icon={<History aria-hidden size={16} />} title={resume.channel} onClick={resume.onPress} data-testid="list-resume">
            <span dir="auto" className="max-w-60 truncate">
              {resume.label}
            </span>
          </Button>
        )}
        {list.itemCount > 0 && (
          <>
            <Button icon={<Plus aria-hidden size={16} />} className={PHONE_ICON} onClick={() => openAddChannels(list.id)} data-testid="list-add-channels">
              <span className="max-sm:sr-only">{t('addChannels')}</span>
            </Button>
            <Button icon={<ListOrdered aria-hidden size={16} />} className={PHONE_ICON} onClick={() => openEditListItems(list.id)}>
              <span className="max-sm:sr-only">{t('editChannels')}</span>
            </Button>
          </>
        )}
        <IconButton
          variant="secondary"
          label={t('shell:moreActionsFor', { title: list.name })}
          icon={<Ellipsis aria-hidden size={18} />}
          aria-haspopup="menu"
          onClick={(e) => onMenu(buttonMenuAnchor(e.currentTarget))}
          data-testid="list-more"
        />
      </div>
    </header>
  );
}
