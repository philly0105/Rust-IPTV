import { Play } from 'lucide-react';
import { useState } from 'react';

import type { Episode } from '@/api/types';
import { CARD_ART, ProgressBar, WatchedChip, WideArt, cn } from '@/ui';

import type { EpisodeFacts } from './episodeFacts';

/** On hover and focus: a press plays. At the end of the picture, clear of the bar. */
function PlayMark({ small }: { small: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'pointer-events-none absolute z-1 grid scale-80 place-items-center rounded-full on-white opacity-0',
        small ? 'inset-0 m-auto size-9' : 'end-3 bottom-5.5 size-11',
        'group-hover/card:scale-100 group-hover/card:opacity-100 group-focus-visible/card:scale-100 group-focus-visible/card:opacity-100',
        'motion-safe:transition-[opacity,scale] motion-safe:duration-(--duration-fast)',
      )}
    >
      <Play size={small ? 16 : 18} className="translate-x-px fill-current" />
    </span>
  );
}

/**
 * An episode's still, in the card or row around it (CARD_ROOT): how far it has run at its foot, a tick
 * once it is watched, a pale frame round the one that plays or is under way. Without a still, which is
 * normal for a playlist and for many providers, its number: initials tinted from each title would make
 * a season a row of colours that tell the episodes apart no better.
 */
export function EpisodePicture({
  ep,
  facts,
  width,
  small = false,
  plain = false,
  className,
}: {
  ep: Episode;
  facts: EpisodeFacts;
  width: number;
  small?: boolean;
  /** On its own, not one of a season: no frame that tells it from the others, and nothing to press. */
  plain?: boolean;
  className?: string;
}) {
  const { watched, fraction, playing, upNext, resumable, code } = facts;
  // The one it mounted with: a phone turned on its side does not load every picture again.
  const [asked] = useState(width);
  return (
    <span
      className={cn(
        CARD_ART,
        'block aspect-video shrink-0 bg-surface-2',
        small && 'rounded-md',
        // The one they are at. Round the picture, clear of it: a hover draws its frame inside.
        !plain && (playing || (upNext && resumable)) && 'shadow-[0_0_0_0.1875rem_var(--color-bg),0_0_0_0.375rem_var(--color-pale)]',
        className,
      )}
      data-testid="episode-thumb"
    >
      {ep.posterUrl?.trim() ? (
        <WideArt title={ep.title.trim() || code} wide={ep.posterUrl} sourceId={ep.seriesRef.sourceId} width={asked} />
      ) : (
        <span aria-hidden className={cn('absolute inset-0 grid place-items-center font-bold tabular text-fg-subtle', small ? 'text-title' : 'text-headline')} data-testid="episode-number-tile">
          {ep.episode > 0 ? ep.episode : code}
        </span>
      )}
      {watched ? (
        <WatchedChip className={cn('pointer-events-none absolute', small ? 'end-1.5 top-1.5' : 'end-2.5 top-2.5')} testId="episode-watched-chip" />
      ) : fraction > 0 ? (
        // Drawn only: the line under the picture and the button's name say how far.
        <span className={cn('pointer-events-none absolute', small ? 'inset-x-2 bottom-2' : 'inset-x-3 bottom-2.75')}>
          <ProgressBar value={fraction} max={1} size={small ? 'xs' : 'sm'} tone="glass" decorative />
        </span>
      ) : null}
      {!plain && <PlayMark small={small} />}
    </span>
  );
}
