import { useEffect, useState } from 'react';

import { UP_NEXT_SECONDS, useMediaStore } from '../media';
import { usePlayerStore } from '../store';

/*
 * What both the player's own overlays and the bottom strip say about the player (PlayerSurface,
 * StripParts).
 */

/** The unmute prompt is up: the browser muted a start it would not allow with sound. */
export function useUnmutePromptShown(): boolean {
  const autoMuted = useMediaStore((s) => !!s.autoMuted);
  const muted = usePlayerStore((s) => s.muted);
  return autoMuted && muted;
}

export interface UpNextCountdown {
  /** Whole seconds until it starts by itself. */
  left: number;
  /** How much of the countdown has run, 0 to 1. */
  progress: number;
  /** The episode's own line ("S01E02 · Low Tide"), or the title of a movie. */
  lead: string;
  /** The series an episode belongs to. */
  series?: string;
  /** Both in one line. */
  name: string;
}

/** The next episode while its countdown runs. Display only: the store's timer starts it at zero. */
export function useUpNextCountdown(): UpNextCountdown | null {
  const upNext = useMediaStore((s) => s.upNext);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!upNext) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [upNext]);
  if (!upNext) return null;
  const left = Math.max(0, Math.ceil((upNext.deadline - now) / 1000));
  // An episode's own line leads, the series name follows as a quieter one.
  const episode = upNext.source.subtitle;
  const lead = episode ?? upNext.source.title;
  const progress = Math.min(1, Math.max(0, 1 - left / UP_NEXT_SECONDS));
  return episode ? { left, progress, lead, series: upNext.source.title, name: `${lead} · ${upNext.source.title}` } : { left, progress, lead, name: lead };
}
