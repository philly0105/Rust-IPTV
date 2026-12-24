import { useShallow } from 'zustand/react/shallow';

import { sameRef, type ItemRef } from '@/api/types';
import { usePlayerStore } from '@/features/player';

export interface WatchState {
  /** This title plays in the app (not in an external player). */
  active: boolean;
  /** The episode that plays. */
  episodeId?: string;
  /** It has played to its end (paused at the duration). */
  ended: boolean;
}

/** What the player is doing with the title of a page (C8). */
export function useWatchState(ref: ItemRef): WatchState {
  return usePlayerStore(
    useShallow((s) => {
      const current = !!s.source && sameRef(s.source.ref, ref);
      const inApp = s.mode === 'inline' || s.mode === 'embedded-mpv';
      const duration = s.durationSeconds ?? 0;
      const out: WatchState = {
        active: current && inApp && s.status !== 'idle',
        ended: current && s.status === 'paused' && duration > 0 && s.positionSeconds >= duration - 1,
      };
      if (current && s.source?.episodeId) out.episodeId = s.source.episodeId;
      return out;
    }),
  );
}
