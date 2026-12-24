import { memo, useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import type { PlaybackPosition, Source } from '@/api/types';
import { errorDescription, useToast } from '@/ui';

import { playFromShell } from '../playFromShell';
import { ChannelMenuHost } from './ChannelCardMenu';
import { WIDE_CARD, WIDE_CARD_PHONE } from './cardWidths';
import { DashboardRail, type RailCardProps } from './DashboardRail';
import { HalfCard } from './HalfCard';
import type { PlayFn } from './play';
import { halfKey } from './upNext';

/** The row holds this many; the rest are found in the lists under it. */
const MAX_CARDS = 12;

export interface ContinueRowProps {
  /** Newest first. */
  positions: readonly PlaybackPosition[];
  sources: ReadonlyMap<string, Source>;
}

/**
 * What was left half-watched, newest first, for a page that begins with it: the cards of Home's first
 * row. A press carries on; a card's menu marks it watched or takes it off the row. Nothing at all when
 * there is nothing to go on with.
 */
export const ContinueRow = memo(function ContinueRow({ positions, sources }: ContinueRowProps) {
  const { t } = useTranslation('shell');
  const { toast } = useToast();
  const known = useRef(sources);
  known.current = sources;
  const play = useCallback<PlayFn>(
    (args) => {
      const source = known.current.get(args.ref.sourceId);
      if (!source) {
        toast({ variant: 'error', title: t('sourceMissing'), description: t('sourceMissingHint') });
        return;
      }
      playFromShell({ ...args, isLive: false, isRadio: false, sourceKind: source.kind }).catch((err: unknown) =>
        toast({ variant: 'error', title: t('playFailed', { title: args.title }), description: errorDescription(err) }),
      );
    },
    [toast, t],
  );
  const renderCard = useCallback((p: PlaybackPosition, rail: RailCardProps) => <HalfCard position={p} rail={rail} play={play} />, [play]);
  if (positions.length === 0) return null;
  return (
    <ChannelMenuHost>
      <DashboardRail<PlaybackPosition>
        id="continue-watching"
        title={t('railContinueWatching')}
        items={positions.slice(0, MAX_CARDS)}
        loaded
        getKey={halfKey}
        renderCard={renderCard}
        cardWidth={WIDE_CARD}
        phoneCardWidth={WIDE_CARD_PHONE}
        skeletonAspect={16 / 9}
      />
    </ChannelMenuHost>
  );
});
