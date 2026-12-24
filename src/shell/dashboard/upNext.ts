/** Home's first row: what was left half-watched and the favorite channels, taking turns. Pure. */

import { itemKey, type EpgProgram, type FavoriteEntry, type PlaybackPosition } from '@/api/types';

export interface HalfItem {
  kind: 'half';
  key: string;
  position: PlaybackPosition;
}

export interface FavoriteItem {
  kind: 'live';
  key: string;
  entry: FavoriteEntry;
  /** On air now, at the times the app shows. */
  programme?: EpgProgram | undefined;
}

export type UpNextItem = HalfItem | FavoriteItem;

/** At most this many of each, so that neither is far along the row. */
export const UP_NEXT_HALF = 6;
export const UP_NEXT_LIVE = 8;

export const halfKey = (p: PlaybackPosition): string => `${itemKey(p.ref)}|${p.episodeId ?? ''}`;

/** The first of each kind without `lead` (the one that fills the top of Home). */
export function halfItems(rows: readonly PlaybackPosition[], lead: string | null): HalfItem[] {
  return rows
    .filter((p) => itemKey(p.ref) !== lead)
    .slice(0, UP_NEXT_HALF)
    .map((position) => ({ kind: 'half', key: halfKey(position), position }));
}

export function favoriteItems(rows: readonly FavoriteEntry[], lead: string | null, airing: ReadonlyMap<string, EpgProgram> | undefined): FavoriteItem[] {
  return rows
    .filter((f) => itemKey(f.ref) !== lead)
    .slice(0, UP_NEXT_LIVE)
    .map((entry) => ({ kind: 'live', key: itemKey(entry.ref), entry, programme: airing?.get(itemKey(entry.ref)) }));
}

/** One of each in turn, a title first; the rest of the longer list after that. */
export function takingTurns<A, B>(a: readonly A[], b: readonly B[]): (A | B)[] {
  const out: (A | B)[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (i < a.length) out.push(a[i]!);
    if (i < b.length) out.push(b[i]!);
  }
  return out;
}
