import type { WatchlistEntry } from '@/api/types';
import { snapshotTitle } from '@/lib/title';

/** What is known of a saved title, for its poster and the card that opens from it. */
export function titleOfEntry({ ref, snapshot }: WatchlistEntry) {
  // Older snapshots hold the provider's raw name ("EN - Heat (1995)"); show what the VOD cards show.
  const base = snapshotTitle(ref, snapshot.title);
  const year = Number(snapshot.subtitle) || base.year;
  return { ref, title: base.title, ...(year ? { year } : {}), ...(snapshot.posterUrl ? { posterUrl: snapshot.posterUrl } : {}) };
}
