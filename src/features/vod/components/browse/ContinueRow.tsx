import { Lock } from 'lucide-react';
import { memo, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { ItemRef, ItemSnapshot, PlaybackPosition, SourceKind } from '@/api/types';
import { ContextMenu } from '@/features/live/components/ContextMenu';
import { PHONE_QUERY } from '@/shell/navigation';
import { playFromShell } from '@/shell/playFromShell';
import { useMediaQuery } from '@/shell/useMediaQuery';
import { CardMenuContext, type CardMenuRequest } from '@/shell/dashboard/cards';
import { WIDE_CARD, WIDE_CARD_PHONE } from '@/shell/dashboard/cardWidths';
import { HalfCard, halfTitle } from '@/shell/dashboard/HalfCard';
import type { PlayFn } from '@/shell/dashboard/play';
import { errorDescription, useScaledPx, useToast } from '@/ui';

import type { MyListTarget } from '../../hooks/useMyListKey';
import { PosterRail } from '../PosterRail';

export interface ContinueRowProps {
  positions: readonly PlaybackPosition[];
  sourceKind: SourceKind | undefined;
  locked(item: { ref: ItemRef }): boolean;
}

/**
 * Continue watching for one source and section, in the cards Home has for it: a press goes on in the
 * whole window, the menu has the title's page, Mark watched and Remove. S saves the title to My List.
 * Memoized: its props hold while the page renders again for other answers.
 */
export const ContinueRow = memo(function ContinueRow({ positions, sourceKind, locked }: ContinueRowProps) {
  const { t } = useTranslation('vod');
  const { t: tShell } = useTranslation('shell');
  const { toast } = useToast();
  const phone = useMediaQuery(PHONE_QUERY);
  const width = useScaledPx(phone ? WIDE_CARD_PHONE : WIDE_CARD, true);
  const [menu, setMenu] = useState<CardMenuRequest | null>(null);
  const play = useCallback<PlayFn>(
    (args) => {
      if (!sourceKind) return;
      playFromShell({ ...args, isLive: false, sourceKind }).catch((err: unknown) => toast({ title: t('playFailed'), description: errorDescription(err), variant: 'error' }));
    },
    [sourceKind, toast, t],
  );
  const myList = (p: PlaybackPosition): MyListTarget => {
    const snapshot: ItemSnapshot = { title: halfTitle(p, tShell), contentType: p.ref.contentType };
    if (p.snapshot?.posterUrl) snapshot.posterUrl = p.snapshot.posterUrl;
    return { itemRef: p.ref, snapshot };
  };
  return (
    <CardMenuContext.Provider value={setMenu}>
      <PosterRail<PlaybackPosition>
        title={t('continueWatching')}
        items={positions}
        cardWidth={width}
        bleed
        myList={myList}
        render={(p, i, { tabIndex }) => {
          const rail = { tabIndex, 'data-rail-card': '', 'data-grid-index': i } as const;
          return (
            <>
              <HalfCard position={p} rail={rail} play={play} />
              {locked(p) && (
                <span role="img" aria-label={t('locked')} className="pointer-events-none absolute start-2.5 top-2.5 inline-flex size-6 items-center justify-center rounded-full bg-glass-strong text-on-glass">
                  <Lock aria-hidden size={12} strokeWidth={2.75} />
                </span>
              )}
            </>
          );
        }}
      />
      <ContextMenu pos={menu?.pos ?? null} items={menu?.items ?? []} label={menu?.label ?? ''} header={menu?.header} onClose={() => setMenu(null)} />
    </CardMenuContext.Provider>
  );
});
