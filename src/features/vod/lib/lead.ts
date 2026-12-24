import { itemKey, type SeriesItem, type VodItem } from '@/api/types';

type Title = VodItem | SeriesItem;

/** A rating people take for a good sign. */
export const GOOD_RATING = 7;

/** The title at the top of a section, by its key, for as long as the app runs: the page opens on the same one. '' where there was none. */
const kept = new Map<string, string>();

export const keptLead = (scope: string): string | undefined => kept.get(scope);

export function keepLead(scope: string, lead: Title | undefined): void {
  kept.set(scope, lead ? itemKey(lead.ref) : '');
}

/** Test hook. */
export function forgetLeadsForTests(): void {
  kept.clear();
}

/** Whether a title is worth the top of the page: it is rated well. */
export const isGood = (item: Title): boolean => (item.rating ?? 0) >= GOOD_RATING;

/**
 * The best of `rows`, which come newest first, then best rated: one with a picture that fills the window
 * before one with a poster, one rated well before one that is not, and of equals the first. A title
 * without any picture is none.
 */
export function bestLead(rows: readonly Title[]): Title | undefined {
  let best: Title | undefined;
  let most = 0;
  for (const item of rows) {
    if (!item.backdropUrl && !item.posterUrl) continue;
    const worth = (isGood(item) ? 2 : 1) + (item.backdropUrl ? 2 : 0);
    if (worth > most) {
      best = item;
      most = worth;
    }
  }
  return best;
}
