import { useEffect, useMemo, useRef } from 'react';

import { itemKey, type SeriesItem, type VodItem } from '@/api/types';

import { bestLead, isGood, keepLead, keptLead } from '../lib/lead';
import { ALL_CATEGORIES, type GridQueryInput } from '../lib/paging';
import { resumeKey, useVodPage } from './queries';
import { useWatchedLookup } from './useWatched';

type Title = VodItem | SeriesItem;

export interface LeadOptions {
  /** The section: its source and kind. */
  scope: string;
  /** The titles added last, once they are known. */
  recent: readonly Title[] | undefined;
  /** The section's own grid, for its best rated titles; undefined where a source cannot sort by rating. */
  rated: Omit<GridQueryInput, 'categoryId' | 'sort'> | undefined;
  /** False while the locks or the saved positions are being read, or the source is. */
  ready: boolean;
  /** Saved positions by `resumeKey`: what has been started is no news. */
  started: ReadonlyMap<string, number>;
  /** It may be shown at all: not locked, not rated under the lowest rating from Settings. */
  fits(item: Title): boolean;
}

/**
 * The title at the top of Movies and Series: a good one that they have not started, among those added
 * last and, where none of them is rated well, the best rated. It stays while the page is open, played
 * or not, and comes back with the page until it has been started.
 *
 * Everything it reads is in the local catalog, or asked for by the page already.
 */
export function useLead({ scope, recent, rated, ready, started, fits }: LeadOptions): { lead: Title | undefined; pending: boolean } {
  const shown = useRef<{ scope: string; lead: Title } | undefined>(undefined);
  const seenNew = useWatchedLookup(recent);
  const isNew = (item: Title, seen: ReadonlySet<string>) => fits(item) && !started.has(resumeKey(item.ref)) && !seen.has(itemKey(item.ref));
  // The best rated ones are read only where the newest have nothing good to offer.
  const wantsRated = ready && !!recent && !!rated && !recent.some((i) => isGood(i) && isNew(i, seenNew.keys));
  const input = useMemo(() => (wantsRated && rated ? { ...rated, categoryId: ALL_CATEGORIES, sort: 'rating' as const } : undefined), [wantsRated, rated]);
  const page = useVodPage(input, 0);
  const best = useMemo(() => (input ? (page.data?.items ?? []).filter((i) => (i.rating ?? 0) > 0) : undefined), [input, page.data]);
  const seenBest = useWatchedLookup(best);
  const waiting = !ready || !recent || !seenNew.settled || (wantsRated && (page.isPending || !seenBest.settled));

  const lead = useMemo(() => {
    const now = shown.current;
    if (now?.scope === scope && fits(now.lead)) return now.lead;
    if (waiting) return undefined;
    const fresh = [...recent.filter((i) => isNew(i, seenNew.keys)), ...(best ?? []).filter((i) => isNew(i, seenBest.keys))];
    return fresh.find((i) => itemKey(i.ref) === keptLead(scope)) ?? bestLead(fresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isNew reads fits and started, which are named
  }, [waiting, scope, recent, best, fits, started, seenNew.keys, seenBest.keys]);

  useEffect(() => {
    if (waiting) return;
    shown.current = lead && { scope, lead };
    keepLead(scope, lead);
  }, [waiting, lead, scope]);

  return { lead, pending: waiting && !lead };
}
