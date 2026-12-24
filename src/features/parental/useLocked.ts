import { useQueries, type UseQueryResult } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef } from 'react';

import { rpcKey } from '@/api/query';
import { rpcRaw } from '@/api/transport';
import { itemKey, type ItemRef } from '@/api/types';
import { locksShown } from '@/features/live/hooks/useParentalLocks';

import { CHECK_BATCH } from './gate';
import { useParentalStatus } from './status';

/** Whether an item (by `itemKey`) asks for the PIN; undefined while that is being asked. */
export type LockedLookup = (key: string) => boolean | undefined;

interface Answers {
  /** What each batch was told, in the batches' order. */
  locked: (readonly ItemRef[] | undefined)[];
  failed: boolean;
}

// At module level, so TanStack hands out the same object while the answers are the same.
const joined = (results: UseQueryResult<ItemRef[]>[]): Answers => ({ locked: results.map((r) => r.data), failed: results.some((r) => r.isError) });

const NOTHING_KNOWN: ReadonlyMap<string, boolean> = new Map();
const NO_BATCHES: readonly (readonly ItemRef[])[] = [];

/**
 * Which of these ask for the PIN (Ask mode with nothing unlocked), for a page that shows what the user has
 * from any source: `parental.check` finds each one's group itself. When the list grows, what is known about
 * the rest of it stays known, so nothing on show goes out for as long as the check takes.
 */
export function useLocked(refs: readonly ItemRef[]): LockedLookup {
  const status = useParentalStatus();
  const ask = locksShown(status.data) && refs.length > 0;
  const batches = useMemo(() => {
    if (!ask) return NO_BATCHES;
    return Array.from({ length: Math.ceil(refs.length / CHECK_BATCH) }, (_, i) => refs.slice(i * CHECK_BATCH, (i + 1) * CHECK_BATCH));
  }, [ask, refs]);
  const { locked, failed } = useQueries({
    queries: batches.map((batch) => {
      const args = { items: batch.map((ref) => ({ ref })) };
      return {
        queryKey: rpcKey('parental.check', args),
        queryFn: async ({ signal }: { signal: AbortSignal }) => (await rpcRaw('parental.check', args, { signal })) as ItemRef[],
        staleTime: 30_000,
      };
    }),
    combine: joined,
  });
  // Locks may change while everything is open: the next time they count, they are asked for anew.
  const before = useRef(NOTHING_KNOWN);
  const known = useMemo(() => {
    if (batches.length === 0) return NOTHING_KNOWN;
    const out = new Map<string, boolean>();
    batches.forEach((batch, i) => {
      const told = locked[i] && new Set(locked[i].map(itemKey));
      for (const ref of batch) {
        const key = itemKey(ref);
        const is = told ? told.has(key) : before.current.get(key);
        if (is !== undefined) out.set(key, is);
      }
    });
    return out;
  }, [batches, locked]);
  useEffect(() => {
    before.current = known;
  }, [known]);
  const { isPending } = status;
  return useCallback(
    (key) => {
      if (isPending) return undefined;
      if (!ask) return false;
      // Not known counts as locked: a failed check offers nothing rather than something behind the PIN.
      return known.get(key) ?? (failed ? true : undefined);
    },
    [isPending, ask, known, failed],
  );
}
