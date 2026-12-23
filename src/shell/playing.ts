/**
 * What plays, for the pages: Home's hero shows the picture itself when it is about the item that
 * plays, a card says so, the guide marks its channel. The player writes it once it is loaded
 * (features/player/playing.ts); reading it loads nothing, so a page's chunk stays free of the player.
 */

import { create } from 'zustand';

import { itemKey, type ItemRef } from '@/api/types';

export interface PlayingItem {
  ref: ItemRef;
  episodeId?: string;
  /** On air now, not an archive of it, a movie or an episode. */
  isLive: boolean;
  title: string;
}

export interface PlayingState {
  item: PlayingItem | null;
  /**
   * The picture can go into a page's hero: a video in the built-in player. A station has none, mpv
   * draws in a surface of its own over the page, and another app has a window of its own.
   */
  movable: boolean;
  /** It is in a page's hero now, with a frame to show, so the hero's still can go. */
  inHero: boolean;
}

export const usePlaying = create<PlayingState>(() => ({ item: null, movable: false, inHero: false }));

const selectKey = (s: PlayingState): string | null => (s.item ? itemKey(s.item.ref) : null);

/** The key (`itemKey`) of the item that plays, or null. */
export function usePlayingKey(): string | null {
  return usePlaying(selectKey);
}

/** True while `ref` plays, live or not. */
export function useIsPlaying(ref: ItemRef | null | undefined): boolean {
  const key = ref ? itemKey(ref) : null;
  return usePlaying((s) => key !== null && selectKey(s) === key);
}

/** The key of the channel on air in the player, or null: what a list of channels marks. */
export function usePlayingChannel(): string | null {
  return usePlaying((s) => (s.item?.isLive ? itemKey(s.item.ref) : null));
}
