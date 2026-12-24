/**
 * How many streams each account still allows, for a page that offers to open several channels at once. Read
 * from what the core keeps (the limit a panel reported with its account, the recordings running), so nothing
 * is asked of a provider. The wall itself checks the account again once it opens (useWallData.ts).
 */

import { useMemo } from 'react';

import { useRpcQuery } from '@/api/query';

export interface AccountRoom {
  /** The account's connection limit. */
  max: number;
  /** Streams this app holds that stay open when the wall opens: recordings. The player hands over to the wall. */
  busy: number;
}

/** By source id. A source left out has no limit anyone knows of. */
export function useAccountRoom(enabled = true): ReadonlyMap<string, AccountRoom> {
  const { data } = useRpcQuery('downloads.connectionLimits', undefined, { enabled, staleTime: 30_000 });
  return useMemo(() => {
    const out = new Map<string, AccountRoom>();
    for (const l of data ?? []) {
      const max = l.reported || l.learned || 0;
      if (max > 0) out.set(l.sourceId, { max, busy: l.recordingConnections ?? 0 });
    }
    return out;
  }, [data]);
}
