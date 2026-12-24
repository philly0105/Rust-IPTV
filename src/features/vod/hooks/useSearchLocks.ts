import { useQueries } from '@tanstack/react-query';
import { useMemo } from 'react';

import { rpcKey } from '@/api/query';
import { rpcRaw } from '@/api/transport';
import type { Channel, ContentType, ItemRef, ParentalLock } from '@/api/types';
import { buildLocks, locksShown, type ParentalLocks } from '@/features/live/hooks/useParentalLocks';
import { useParentalStatus } from '@/features/parental/status';

const LOCKS_STALE_MS = 30_000;
const TITLES: readonly ContentType[] = ['movie', 'series'];
/** Everything a search finds. */
export const SEARCHED: readonly ContentType[] = ['movie', 'series', 'live', 'radio'];

export interface SearchLocks {
  /** It asks for the PIN: a title, a channel, or a programme on one. */
  locked: (item: { ref: ItemRef; categoryId?: string | undefined }) => boolean;
  /** That is still being read: `locked` says no to everything, though anything may be. */
  pending: boolean;
}

/**
 * Parental locks for search results from several sources at once (VL-search-locks): the rule of
 * `useVodLocks` (own lock, its category's, an adult category; Ask mode only), with the lock list
 * and adult categories of every source that is searched. The queries share their keys with
 * `useParentalLocksState`, so a grid or rail of the same source reads them from the cache.
 */
export function useSearchLocks(sourceIds: readonly string[], kinds: readonly ContentType[] = TITLES): SearchLocks {
  const { data: status, isPending } = useParentalStatus();
  const on = locksShown(status);
  const adultOn = on && status?.autoAdult === true;
  const ids = on ? [...new Set(sourceIds)].sort() : [];
  const locks = useQueries({
    queries: ids.map((sourceId) => ({
      queryKey: rpcKey('parental.locks', { sourceId }),
      queryFn: async ({ signal }: { signal: AbortSignal }) => (await rpcRaw('parental.locks', { sourceId }, { signal })) as ParentalLock[],
      staleTime: LOCKS_STALE_MS,
    })),
  });
  const adult = useQueries({
    queries: (adultOn ? ids : []).flatMap((sourceId) =>
      kinds.map((contentType) => ({
        queryKey: rpcKey('parental.adultCategories', { sourceId, contentType }),
        queryFn: async ({ signal }: { signal: AbortSignal }) => (await rpcRaw('parental.adultCategories', { sourceId, contentType }, { signal })) as string[],
        staleTime: LOCKS_STALE_MS,
      })),
    ),
  });
  const stamp = `${ids.join(',')}|${kinds.join(',')}|${adultOn}|${locks.map((q) => q.dataUpdatedAt).join(',')}|${adult.map((q) => q.dataUpdatedAt).join(',')}`;
  const locked = useMemo((): SearchLocks['locked'] => {
    if (ids.length === 0) return () => false;
    const lookup = new Map<string, ParentalLocks>();
    ids.forEach((sourceId, i) => {
      const list = locks[i]?.data ?? [];
      kinds.forEach((kind, k) => {
        const adultIds = adultOn ? (adult[i * kinds.length + k]?.data ?? []) : [];
        lookup.set(`${sourceId}|${kind}`, buildLocks(list, adultIds, sourceId, kind));
      });
    });
    return (item) =>
      lookup.get(`${item.ref.sourceId}|${item.ref.contentType}`)?.channelLocked({ ref: item.ref, categoryId: item.categoryId ?? '' } as Channel) ?? false;
    // `stamp` names every answer the lookup is built from.
  }, [stamp]); // eslint-disable-line react-hooks/exhaustive-deps
  // A failed read is not pending, as in Live's hook.
  return { locked, pending: isPending || locks.some((q) => q.isPending) || adult.some((q) => q.isPending) };
}
