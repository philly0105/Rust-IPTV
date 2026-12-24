/** What a source holds, and which of it a list of source cards has columns for. */

import type { AccountStatus } from '@/api/rpc';
import type { Source } from '@/api/types';

import { connections } from './account';

/** Radio stations in the source; 0 when an older core omits `radioCount`. */
export function radioCount(s: Source): number {
  const n: unknown = s.radioCount;
  return typeof n === 'number' && n > 0 ? n : 0;
}

/** The counts a card can show, in the order its columns take. */
export type StatKey = 'channels' | 'radio' | 'movies' | 'series';
export const STAT_ORDER: readonly StatKey[] = ['channels', 'radio', 'movies', 'series'];

/**
 * The counts a source has: channels always, radio when it has stations, movies and series for
 * accounts and portals, and for a playlist that has any.
 */
export function statKeysOf(s: Source): StatKey[] {
  return STAT_ORDER.filter((k) =>
    k === 'channels' ? true : k === 'radio' ? radioCount(s) > 0 : k === 'movies' ? s.kind !== 'm3u' || s.movieCount > 0 : s.kind !== 'm3u' || s.seriesCount > 0,
  );
}

/** The count columns a list of cards shares: every count any of them has, in STAT_ORDER. */
export function statColumnsOf(sources: readonly Source[]): StatKey[] {
  const keys = new Set(sources.flatMap(statKeysOf));
  return STAT_ORDER.filter((k) => keys.has(k));
}

/** Which facts a list has columns for: each count any source has, and the two of an account. */
export interface FactColumns {
  counts: readonly StatKey[];
  subscription: boolean;
  connections: boolean;
}

export function factColumnsOf(sources: readonly Source[], accounts: ReadonlyMap<string, AccountStatus>): FactColumns {
  const known = sources.map((s) => accounts.get(s.id)).filter((a) => a !== undefined);
  return { counts: statColumnsOf(sources), subscription: known.length > 0, connections: known.some((a) => connections(a) !== null) };
}
