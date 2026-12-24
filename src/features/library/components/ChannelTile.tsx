import { memo, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';

import type { ItemRef, ItemSnapshot } from '@/api/types';
import { useLongPress } from '@/features/live/hooks/useLongPress';
import { plainChannelName } from '@/lib/channelName';
import { timeLeftText } from '@/lib/timeLeft';
import { buttonMenuAnchor, CardMenuButton } from '@/shell/cardMenu';
import { joinList } from '@/shell/dashboard/cards';
import { NowTile } from '@/shell/NowTile';
import { Skeleton, cn } from '@/ui';

import type { NowOn } from '../hooks/useNowOn';
import { MarkedName, type ChannelMark } from './ChannelMarks';
import { openHandlers } from './SavedLine';

/** Narrowest a tile gets, and its height, at 100 % UI scale. */
export const TILE_WIDTH = 330;
export const TILE_HEIGHT = 76;

export interface ChannelTileProps {
  entryKey: string;
  channel: ItemRef;
  snapshot: ItemSnapshot;
  /** What is on it now; null once the guide has answered that it does not know. */
  now: NowOn | null | undefined;
  /** Said in place of the programme ("Locked"). */
  note?: string | undefined;
  /** The signs beside its name. */
  marks?: readonly ChannelMark[] | undefined;
  /** Its source, where another channel here has the same name. */
  source?: string | undefined;
  /** `settings.stripCountryPrefix`. */
  strip: boolean;
  /** It is what plays. */
  current: boolean;
  /** It takes a double click (`settings.openStreamOnDoubleClick`). */
  twice?: boolean | undefined;
  busy: boolean;
  onOpen: () => void;
  onMenu: (pos: { x: number; y: number }) => void;
}

/**
 * A saved channel in a list that puts several side by side (VirtualRows): its picture, its name and what
 * is on it now. A press plays it. The box around it is what the keyboard stops at, so nothing in it is in
 * the Tab order.
 */
export const ChannelTile = memo(function ChannelTile({ entryKey, channel, snapshot, now, note, marks, source, strip, current, twice, busy, onOpen, onMenu }: ChannelTileProps) {
  const { t, i18n } = useTranslation('library');
  const { title, subtitle, posterUrl } = snapshot;
  const name = plainChannelName(title, strip);
  const left = now ? timeLeftText(now.minutesLeft, t, i18n.language) : undefined;
  const radio = channel.contentType === 'radio';
  const longPress = useLongPress((x, y) => onMenu({ x, y }));
  return (
    <div
      className={cn('group/wide relative h-full min-w-0 pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]', busy && 'opacity-50')}
      data-entry-key={entryKey}
      data-content-type={channel.contentType}
      data-testid="channel-tile"
      onContextMenu={(e: MouseEvent) => {
        e.preventDefault();
        onMenu({ x: e.clientX, y: e.clientY });
      }}
      {...longPress}
    >
      <NowTile
        tabIndex={-1}
        data-action="open"
        {...openHandlers(onOpen, twice)}
        aria-label={joinList([t('playTitle', { title: name }), now?.title, left, source, ...(marks ?? []).map((m) => m.label)], i18n.language)}
        title={<MarkedName name={title} strip={strip} marks={marks} />}
        // A blank line until the guide has answered, so the words do not change under the reader.
        line={note ?? now?.title ?? (now === undefined ? ' ' : (radio && t('typeRadio')) || subtitle || t('live:noGuideShort'))}
        left={left}
        {...(source ? { meta: <bdi className="truncate">{source}</bdi> } : { progress: now?.progress })}
        current={current}
        still={now?.icon}
        name={title}
        logo={posterUrl}
        sourceId={channel.sourceId}
        // A finger has no hover: there the menu's button has a place of its own at the end.
        className="h-full [@media(hover:none)]:pe-11"
      />
      <CardMenuButton
        label={t('entryMenu', { title: name })}
        tabIndex={-1}
        onOpen={(el) => onMenu(buttonMenuAnchor(el))}
        className="top-3 start-[4.875rem] end-auto in-focus-visible:opacity-100 [@media(hover:none)]:start-auto [@media(hover:none)]:end-2 [@media(hover:none)]:top-1/2 [@media(hover:none)]:-translate-y-1/2 [@media(hover:none)]:bg-transparent [@media(hover:none)]:text-fg-muted"
      />
    </div>
  );
});

/** Tiles in the shape of the ones to come. */
export function TilesSkeleton({ count = 12, label }: { count?: number; label: string }) {
  return (
    <div role="status" aria-busy="true" className="-mx-2 grid grid-cols-[repeat(auto-fill,minmax(min(22rem,100%),1fr))] gap-x-6">
      <span className="sr-only">{label}</span>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} aria-hidden className="grid grid-cols-[6.75rem_minmax(0,1fr)] items-center gap-3.5 p-2">
          <Skeleton className="aspect-video h-auto w-full rounded-[0.6875rem]" />
          <span className="grid gap-2.5 pe-2">
            <Skeleton className="h-3.5 w-3/5" />
            <Skeleton className="h-3 w-4/5 opacity-70" />
          </span>
        </div>
      ))}
    </div>
  );
}
