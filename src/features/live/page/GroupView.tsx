import { memo, useId, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { ItemRef } from '@/api/types';
import { ErrorState } from '@/ui';

import { useLiveViewChannels, type LiveView } from '../hooks/useLiveViewChannels';
import { usePagedChannels, type PagedChannels } from '../hooks/usePagedChannels';
import { BlockHead } from './BlockHead';
import { ChannelGrid } from './ChannelGrid';
import type { LiveShared } from './channelView';
import { headHeights, useSize, type LiveLayout } from './layout';
import type { GroupReading } from './LiveBlocks';
import { isPlain } from './LiveShelf';

/** What every list of the page needs of it. */
export interface ListShared {
  layout: LiveLayout;
  live: LiveShared;
  playingRef: ItemRef | undefined;
  playingNumber: number | undefined;
  zapKeys: boolean;
}

export interface OneListProps extends ListShared {
  /** Names the list for its cursor and its layout. */
  id: string;
  paged: PagedChannels;
  title: string;
  /** The provider's own name, whose tags are drawn quietly. */
  provided?: boolean;
  locked?: boolean;
  /** How many channels to expect before the first ones are in. */
  expected?: number | undefined;
  countLabel(count: number): string;
  onMenu?: ((pos: { x: number; y: number }) => void) | undefined;
  /** After the heading: a way to the list's own page. */
  action?: ReactNode;
  empty: ReactNode;
}

/** One list of channels under its heading: a grid of cards, or lines where they say more. */
export function OneList({ id, paged, title, provided = false, locked = false, expected, countLabel, onMenu, action, empty, layout, ...grid }: OneListProps) {
  const { t } = useTranslation('live');
  const headingId = useId();
  const heads = headHeights(useSize());

  // Cards or lines is decided once per list, when what is on its first channels is known. Until then
  // the list before it stays up, dimmed.
  const wants = `${id} ${layout}`;
  const decided = useRef<{ wants: string; plain: boolean } | null>(null);
  const { total } = paged;
  if (decided.current?.wants !== wants && total !== undefined && !paged.refreshing) {
    if (layout === 'list') decided.current = { wants, plain: true };
    else if (!paged.guidePending || !isPlain(paged, total)) decided.current = { wants, plain: isPlain(paged, total) };
  }
  const waiting = decided.current?.wants !== wants;
  const shown = useRef<{ id: string; paged: PagedChannels; plain: boolean } | null>(null);
  if (!waiting) shown.current = { id, paged, plain: decided.current!.plain };
  const last = shown.current;
  const list = waiting ? (last ? { ...last, paged: { ...last.paged, refreshing: true } } : { id, plain: layout === 'list', paged: { ...paged, total: undefined } }) : last!;

  return (
    <section aria-labelledby={headingId} className="px-(--page-gutter)" data-testid="live-group">
      <div style={{ height: heads.head, marginTop: heads.above, marginBottom: heads.below }}>
        <BlockHead id={headingId} title={title} provided={provided} locked={locked} onMenu={onMenu} count={total === undefined || paged.refreshing ? undefined : countLabel(total)}>
          {action}
        </BlockHead>
      </div>
      {paged.error && total === undefined ? (
        <ErrorState error={paged.error} title={t('channelsLoadFailed')} onRetry={paged.retry} />
      ) : total === 0 && !paged.refreshing ? (
        empty
      ) : (
        <ChannelGrid {...grid} id={list.id} label={title} paged={list.paged} shape={list.plain ? 'list' : 'cards'} expected={expected} main />
      )}
    </section>
  );
}

export interface GroupViewProps extends Omit<OneListProps, 'paged' | 'id'> {
  reading: GroupReading;
  /** The group; undefined for all of the source's channels, and for a view. */
  groupId: string | undefined;
  /** The favorites, or what was watched last. */
  view: LiveView | undefined;
}

/** One group's channels, the favorites, or what was watched last. */
export const GroupView = memo(function GroupView({ reading, groupId, view, ...p }: GroupViewProps) {
  const { sourceId, radio, now, epgOffsetMinutes } = reading;
  // A view lists its own channels: the source's pages are not asked for.
  const grouped = usePagedChannels({ ...reading, sourceId: view ? '' : sourceId, categoryId: groupId });
  const viewed = useLiveViewChannels(view, { sourceId, contentType: radio ? 'radio' : 'live', now, epgOffsetMinutes });
  return <OneList {...p} id={`${radio ? 'radio' : 'live'}|${sourceId}|${view ?? groupId ?? ''}`} paged={viewed ?? grouped} />;
});
