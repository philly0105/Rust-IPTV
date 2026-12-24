/**
 * What plays, for the pages: Home's hero shows the picture itself when it is about the item that
 * plays, a card says so, the guide marks its channel. The player writes it once it is loaded
 * (features/player/playing.ts); reading it loads nothing, so a page's chunk stays free of the player.
 */

import { create } from 'zustand';

import { itemKey, type ItemRef } from '@/api/types';

/** A past programme of a channel. */
export interface PlayingArchive {
  title: string;
  /** When it began, which tells one archive of a channel from another. */
  start: string;
  /** Unknown for one that plays on into what followed. */
  end?: string;
}

export interface PlayingItem {
  ref: ItemRef;
  episodeId?: string;
  /** On air now, not an archive of it, a movie or an episode. */
  isLive: boolean;
  title: string;
  /** What it plays of a channel that is not on air. */
  archive?: PlayingArchive;
  /** In another app (VLC, MPV), whose window is its own. */
  elsewhere?: true;
  /** It could not be played, and says so. */
  failed?: true;
  /** A radio station, which has no picture to give the window to: whether it is on pause. */
  station?: 'on' | 'paused';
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

/** What plays in one word: another channel, or another past programme of the same one, is another. */
export const playingId = (item: PlayingItem | null): string | null => item && [itemKey(item.ref), item.archive?.start].filter(Boolean).join(' ');

/** Its picture is in the app, so it can have the whole window. */
export function playsHere(item: PlayingItem | null | undefined): boolean {
  return !!item && !item.elsewhere && !item.failed;
}

/** True while `ref` plays in the app: live or not, or only while it is on air (`live`). */
export function useIsPlaying(ref: ItemRef | null | undefined, live = false): boolean {
  const key = ref ? itemKey(ref) : null;
  return usePlaying((s) => key !== null && playsHere(s.item) && itemKey(s.item!.ref) === key && (!live || !!s.item?.isLive));
}

/** The key of the channel on air in the player, or null: what a list of channels marks. */
export function usePlayingChannel(): string | null {
  return usePlaying((s) => (s.item?.isLive ? itemKey(s.item.ref) : null));
}
