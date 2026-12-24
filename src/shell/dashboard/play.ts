import type { ItemRef } from '@/api/types';

export interface PlayArgs {
  ref: ItemRef;
  episodeId?: string | undefined;
  title: string;
  subtitle?: string | undefined;
  posterUrl?: string | undefined;
}

/** Home's one way to play something, for the hero and every card: in the full window, with a word when its source is gone. */
export type PlayFn = (args: PlayArgs) => void;
