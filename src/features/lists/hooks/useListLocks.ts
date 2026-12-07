import { useQueries } from '@tanstack/react-query';
import { useMemo } from 'react';

import { rpcKey, useRpcQuery } from '@/api/query';
import { rpcRaw } from '@/api/transport';
import type { Channel, ContentType } from '@/api/types';

import { buildLocks, locksShown, useParentalStatus, type ParentalLocks, type ParentalLocksState } from '../deps';

const LOCKS_STALE_MS = 30_000;
const NONE: ParentalLocks = { channelLocked: () => false, categoryLocked: () => false };

interface Scope {
  sourceId: string;
  contentType: ContentType;
}

const scopeKey = (sourceId: string, contentType: string) => `${sourceId}|${contentType}`;
// At module level, so TanStack keeps the combined result while the answers stay the same.
const adultOf = (results: { data?: string[]; isPending: boolean }[]) => ({ ids: results.map((r) => r.data), pending: results.some((r) => r.isPending) });

/**
 * What the parental gate will ask the PIN for among a custom list's channels (C2), so the rows
 * can mark it and keep its programme titles back, as Live's `useParentalLocksState` does for one
 * source. A list mixes sources, and live with radio, so this reads the whole lock list once
 * (`parental.locks` without a source) and the adult groups per source and kind, then judges each
 * channel by its own source's rule. A list has no groups, so `categoryLocked` is always false.
 * Nothing is marked outside Ask mode. While `pending` is true any channel may be locked, so the
 * page keeps every programme title back.
 */
export function useListLocks(channels: readonly Channel[]): ParentalLocksState {
  const statusQuery = useParentalStatus();
  const status = statusQuery.data;
  // Read during a session unlock too, so the marks are there at once when it ends.
  const ask = !!status?.enabled && status.mode === 'ask';
  const on = locksShown(status);
  const autoAdult = on && status?.autoAdult === true;
  const locks = useRpcQuery('parental.locks', {}, { enabled: ask, staleTime: LOCKS_STALE_MS });
  const scopes = useMemo(() => {
    const seen = new Map<string, Scope>();
    for (const c of channels) seen.set(scopeKey(c.ref.sourceId, c.ref.contentType), { sourceId: c.ref.sourceId, contentType: c.ref.contentType });
    return [...seen.values()];
  }, [channels]);
  const adult = useQueries({
    queries: scopes.map((s) => ({
      queryKey: rpcKey('parental.adultCategories', s),
      queryFn: async ({ signal }: { signal: AbortSignal }) => (await rpcRaw('parental.adultCategories', s, { signal })) as string[],
      enabled: ask && status?.autoAdult === true,
      staleTime: LOCKS_STALE_MS,
    })),
    combine: adultOf,
  });
  const built = useMemo((): ParentalLocks => {
    if (!on) return NONE;
    const byScope = new Map<string, ParentalLocks>();
    scopes.forEach((s, i) =>
      byScope.set(scopeKey(s.sourceId, s.contentType), buildLocks(locks.data ?? [], (autoAdult && adult.ids[i]) || [], s.sourceId, s.contentType)),
    );
    return {
      channelLocked: (ch) => !!ch && (byScope.get(scopeKey(ch.ref.sourceId, ch.ref.contentType))?.channelLocked(ch) ?? false),
      categoryLocked: () => false,
    };
  }, [on, autoAdult, scopes, locks.data, adult.ids]);
  // A failed read is not pending, as in Live's hook.
  const pending = statusQuery.isPending || (on && locks.isPending) || (autoAdult && adult.pending);
  return useMemo(() => ({ locks: built, pending }), [built, pending]);
}
