import type { QueryClient } from '@tanstack/react-query';

import { invalidate } from '@/api/query';

/** The clock tick each cache's now/next was last asked again at. */
const asked = new WeakMap<QueryClient, number>();

/**
 * Asks what is on again, once per tick of the page's clock for all the lists on the page: each one
 * notices the same programme end, and every further ask would cancel the one before it. A core whose
 * clock lags ours keeps answering with the programme that is over; asking again on every answer
 * would spin.
 */
export function refreshNowNext(client: QueryClient, now: number): void {
  if (asked.get(client) === now) return;
  asked.set(client, now);
  void invalidate('epg.nowNext');
}
