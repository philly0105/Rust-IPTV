/** Keeps the shell's `usePlaying` (src/shell/playing.ts) in step with the player. */

import type { ItemRef, PlayerSource } from '@/api/types';
import { sameRef } from '@/api/types';
import { usePlaying, type PlayingArchive, type PlayingItem } from '@/shell/playing';

import { usePlayerStore, type PlayerState } from './store';

function archiveOf({ catchupProgramStart: start, durationSeconds, catchupProgramSeconds, subtitle, title }: PlayerSource): PlayingArchive | undefined {
  if (!start) return undefined;
  const seconds = durationSeconds ?? catchupProgramSeconds;
  return { title: subtitle || title, start, ...(seconds ? { end: new Date(Date.parse(start) + seconds * 1000).toISOString() } : {}) };
}

function itemOf(s: PlayerState): PlayingItem | null {
  const src = s.source;
  const ref: ItemRef | undefined = src?.ref;
  if (!src || !ref || s.status === 'idle') return null;
  const archive = archiveOf(src);
  return {
    ref,
    isLive: src.isLive,
    title: src.title,
    ...(src.episodeId ? { episodeId: src.episodeId } : {}),
    ...(archive ? { archive } : {}),
    ...(s.mode === 'external' ? { elsewhere: true } : {}),
    ...(s.status === 'error' ? { failed: true } : {}),
    ...(src.isRadio ? { station: s.status === 'paused' ? 'paused' : 'on' } : {}),
  };
}

function same(a: PlayingItem | null, b: PlayingItem | null): boolean {
  if (!a || !b) return a === b;
  const archives = a.archive?.start === b.archive?.start && a.archive?.end === b.archive?.end && a.archive?.title === b.archive?.title;
  return sameRef(a.ref, b.ref) && a.episodeId === b.episodeId && a.isLive === b.isLive && archives && a.title === b.title && a.elsewhere === b.elsewhere && a.failed === b.failed && a.station === b.station;
}

/** The picture is a video element the page can hold (see `PlayingState.movable`). */
export function pictureMoves(s: Pick<PlayerState, 'source' | 'mode' | 'status'>): boolean {
  return !!s.source && !s.source.isRadio && s.mode === 'inline' && s.status !== 'error' && s.status !== 'idle';
}

function sync(s: PlayerState): void {
  const now = usePlaying.getState();
  const item = itemOf(s);
  const movable = pictureMoves(s);
  if (same(now.item, item) && now.movable === movable) return;
  usePlaying.setState({ item: same(now.item, item) ? now.item : item, movable });
}

/** Bound once by the player's dock. */
export function bindPlaying(): () => void {
  sync(usePlayerStore.getState());
  const stop = usePlayerStore.subscribe((s, prev) => {
    // The position ticks several times a second; only these four can change the answer.
    if (s.source !== prev.source || s.mode !== prev.mode || s.status !== prev.status) sync(s);
  });
  return () => {
    stop();
    usePlaying.setState({ item: null, movable: false, inHero: false });
  };
}
