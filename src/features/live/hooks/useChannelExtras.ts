import { useMemo } from 'react';

import { favoritesContainsArgs, nowNextArgs } from '@/api/bootPrefetch';
import { useRpcQuery } from '@/api/query';
import { itemKey, type EpgNowNext, type ItemKey, type ItemRef } from '@/api/types';

import { refsKeyHash } from '../lib/epgMerge';

const STALE_MS = 60_000;

export interface ChannelExtras {
  /** What is on, by `itemKey`; a channel without a guide is in it too. */
  nowNext: Record<ItemKey, EpgNowNext> | undefined;
  /** The same, without what stands in from the question before. */
  answer: Record<ItemKey, EpgNowNext> | undefined;
  /** What is on is still being read, for most of them. */
  pending: boolean;
  /** The same for one of them. */
  awaits(ref: ItemRef): boolean;
  favorites: ReadonlySet<ItemKey>;
}

/**
 * What is on now on some channels of a list, and which of them are favorites: one question each, for
 * all of `refs` (memoized by the caller). When the list changes (a favorite taken out, a channel
 * hidden), the answers from before stand in for the channels they have until the next ones come:
 * the others keep their programmes instead of going blank for a moment.
 */
export function useChannelExtras(refs: ItemRef[], offsetMinutes: number, { enabled = true, favorites = true }: { enabled?: boolean; favorites?: boolean } = {}): ChannelExtras {
  const any = refs.length > 0;
  const guide = useRpcQuery('epg.nowNext', nowNextArgs(refs, offsetMinutes), { enabled: enabled && any, staleTime: STALE_MS, queryKeyHashFn: refsKeyHash, keepPrevious: true });
  const flags = useRpcQuery('favorites.contains', favoritesContainsArgs(refs), { enabled: enabled && favorites && any, queryKeyHashFn: refsKeyHash, keepPrevious: true });
  const { data, isPending, isPlaceholderData: before } = guide;
  const hearts = useMemo(() => new Set<ItemKey>((flags.data ?? []).map(itemKey)), [flags.data]);
  return useMemo(() => {
    const awaits = (ref: ItemRef) => (before ? !data || !(itemKey(ref) in data) : isPending);
    return {
      nowNext: any ? data : undefined,
      answer: before ? undefined : data,
      pending: any && (before ? refs.filter(awaits).length * 2 > refs.length : isPending),
      awaits,
      favorites: hearts,
    };
  }, [refs, any, data, before, isPending, hearts]);
}
