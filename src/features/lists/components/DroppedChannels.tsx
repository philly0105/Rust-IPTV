import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { itemKey, type CustomListEntry } from '@/api/types';
import { VirtualRows } from '@/features/library/components/VirtualRows';
import { intlLocale, numberFormat } from '@/lib/intl';

import { Button, ChannelLogo, ChannelName, IconButton, ROW, ROW_ACTIONS, ROW_LINE, ROW_TEXT, SectionHeader, cn, plainChannelName, useRowHeight } from '../deps';

/** A row's logo with a little room, and how much of it compact density tightens. */
const ROW_HEIGHT = 56;
const ROW_SPACING = 20;
const COLUMN_WIDTH = 330;
/** 2.25rem, on the 15 px root. */
const LOGO = 34;

export interface DroppedChannelsProps {
  entries: readonly CustomListEntry[];
  /** `settings.stripCountryPrefix`. */
  strip: boolean;
  /** Its source, where the user has several. */
  sourceName: (sourceId: string) => string | undefined;
  onRemove: (entries: readonly CustomListEntry[], label: string) => void;
}

/** The channels of a list that its provider no longer offers: they keep their place in it, and can be taken out. */
export function DroppedChannels({ entries, strip, sourceName, onRemove }: DroppedChannelsProps) {
  const { t, i18n } = useTranslation('lists');
  const height = useRowHeight(ROW_HEIGHT, ROW_SPACING);
  const formatted = numberFormat(intlLocale(i18n.language)).format(entries.length);
  const rows = entries.map((entry) => ({ key: itemKey(entry.ref), kind: 'dropped', entry }));
  return (
    <section className="mt-9" data-testid="list-unavailable">
      <SectionHeader
        title={t('unavailableHeading')}
        count={formatted}
        action={
          entries.length > 1 && (
            <Button size="sm" onClick={() => onRemove(entries, t('unavailableCount', { count: entries.length, formatted }))}>
              {t('removeAll')}
            </Button>
          )
        }
      />
      <p className="mb-2 max-w-prose text-body-sm text-fg-muted">{t('unavailableHint')}</p>
      <VirtualRows
        rows={rows}
        label={t('unavailableHeading')}
        rowHeight={() => height}
        columnWidth={COLUMN_WIDTH}
        isFocusable={() => true}
        className="-mx-2 w-auto"
        renderRow={({ key, entry }) => {
          const { title, subtitle, posterUrl } = entry.snapshot;
          const name = plainChannelName(title, strip);
          return (
            <div className={cn(ROW, 'h-full max-sm:flex-nowrap')} data-entry-key={key} data-testid="dropped-channel">
              <ChannelLogo src={posterUrl} name={name} size={LOGO} sourceId={entry.ref.sourceId} className="rounded-[26%] opacity-55 grayscale" />
              <span className={ROW_TEXT}>
                <ChannelName name={title} strip={strip} title={title} className="truncate text-ui text-fg-muted" />
                <span className={ROW_LINE}>{sourceName(entry.ref.sourceId) ?? subtitle}</span>
              </span>
              <span className={ROW_ACTIONS}>
                <IconButton size="sm" tabIndex={-1} label={t('removeNamed', { name })} icon={<X aria-hidden size={16} />} onClick={() => onRemove([entry], name)} />
              </span>
            </div>
          );
        }}
      />
    </section>
  );
}
