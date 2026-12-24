import type { QueryClient } from '@tanstack/react-query';

/**
 * "This rail loaded empty last time" flags. A flagged rail skips its loading
 * skeleton on the next dashboard visit (it would most likely just collapse).
 * Set only by a rail whose own query succeeded with no items; cleared as soon
 * as data for that rail shows up anywhere in the query cache. The top picture keeps
 * one too (`hero`, SH-hero-skeleton-flash): with nothing to offer yet, its tall
 * placeholder would show and collapse on every start.
 */
const RAIL_EMPTY_KEY = 'tsrust.dashRailEmpty.';

export function readRailEmpty(id: string): boolean {
  try {
    return localStorage.getItem(RAIL_EMPTY_KEY + id) === '1';
  } catch {
    return false;
  }
}

export function writeRailEmpty(id: string, empty: boolean): void {
  try {
    if (empty) localStorage.setItem(RAIL_EMPTY_KEY + id, '1');
    else localStorage.removeItem(RAIL_EMPTY_KEY + id);
  } catch {
    // Storage unavailable (private mode): rails just keep their skeletons.
  }
}

const RAIL_COUNT_KEY = 'tsrust.dashRailCount.';

/** How many items a row had last time, when it was not full; undefined when it was, or nothing is known. */
export function readRailCount(id: string): number | undefined {
  try {
    return Number(localStorage.getItem(RAIL_COUNT_KEY + id)) || undefined;
  } catch {
    return undefined;
  }
}

export function writeRailCount(id: string, count: number | undefined): void {
  try {
    if (count) localStorage.setItem(RAIL_COUNT_KEY + id, String(count));
    else localStorage.removeItem(RAIL_COUNT_KEY + id);
  } catch {
    // As above: the row keeps its whole placeholder.
  }
}

type Ref = { ref?: { contentType?: string } };
const isLive = (x: Ref) => x.ref?.contentType === 'live' || x.ref?.contentType === 'radio';
const isVod = (x: Ref) => x.ref?.contentType === 'movie' || x.ref?.contentType === 'series';

/** Which dashboard rails a successful query result feeds, given its data. Exported for tests. */
export function railsWithContent(cmd: string, data: unknown): string[] {
  if (!Array.isArray(data) || data.length === 0) return [];
  const list = data as Ref[];
  switch (cmd) {
    case 'positions.continueWatching':
      return ['up-next', 'hero'];
    case 'favorites.list':
      return [...(list.some(isLive) ? ['up-next', 'hero'] : []), ...(list.some(isVod) ? ['favorite-vod'] : [])];
    case 'recent.list':
      return list.some(isLive) ? ['recent-live', 'hero'] : [];
    case 'watchlist.list':
      return ['my-list', 'hero'];
    case 'catalog.recentlyAdded':
      return [...(list.some((x) => x.ref?.contentType === 'series') ? ['new-shows'] : []), ...(list.some((x) => x.ref?.contentType === 'movie') ? ['new-movies'] : []), 'hero'];
    default:
      return [];
  }
}

/**
 * Clears a rail's flag whenever any page loads data for it (the Favorites page
 * after a first favorite, Recent after playback, the dashboard itself), so a
 * rail that gained content shows its skeleton again next launch. Returns the
 * unsubscribe function.
 */
export function bindRailEmptySync(client: QueryClient): () => void {
  return client.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success') return;
    const cmd = event.query.queryKey[0];
    if (typeof cmd !== 'string') return;
    for (const id of railsWithContent(cmd, event.query.state.data)) writeRailEmpty(id, false);
  });
}
