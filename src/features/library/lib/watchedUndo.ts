import { rpc } from '@/api/transport';
import type { ItemRef, PlaybackPosition } from '@/api/types';
import { invalidateWatched } from '@/features/vod/lib/watchedQueries';

/** What Mark watched / unwatched changes: a movie, or some episodes of a series and (`series`) its own mark. */
export type WatchedTarget = { ref: ItemRef; episodeIds?: readonly string[]; series?: boolean };

/** The position rows Mark watched / unwatched is about to rewrite or delete. */
export async function captureWatched({ ref, episodeIds, series }: WatchedTarget): Promise<PlaybackPosition[]> {
  if (!episodeIds) {
    const row = await rpc('positions.get', { ref });
    return row ? [row] : [];
  }
  const ids = new Set(episodeIds);
  return (await rpc('positions.forSeries', { ref })).filter((p) => (p.episodeId === undefined ? !!series : ids.has(p.episodeId)));
}

/**
 * Undo for Mark watched / unwatched. `userstate.setWatched` stamps rows with
 * now, or deletes them, so the rows it left are removed and the captured ones
 * go back with their original time and watched flag (C14), in one request that
 * the core does whole or not at all. The resume point, the watched marks and
 * the Continue Watching order all return.
 */
export async function undoWatched({ ref, episodeIds, series }: WatchedTarget, before: readonly PlaybackPosition[]): Promise<void> {
  // Read newest first, written oldest first: rows with the same time keep their order.
  const rows = before.map(({ ref: _, ...row }) => row).reverse();
  await rpc('positions.restore', { ref, ...(episodeIds ? { episodeIds: [...episodeIds] } : {}), item: !episodeIds || !!series, rows });
}

/**
 * The Undo action for the Mark watched / unwatched toast (`before` from
 * {@link captureWatched}). Refreshes what a watched change touches afterwards
 * (positions, My List's ticks, "Hide watched" grid pages); `onFailed` reports
 * that the mark was not undone.
 */
export function watchedUndoAction(
  target: WatchedTarget,
  before: readonly PlaybackPosition[],
  { label, onFailed }: { label: string; onFailed: () => void },
): { label: string; onClick: () => void } {
  return {
    label,
    onClick: () => {
      void undoWatched(target, before)
        .catch(onFailed)
        .finally(() => invalidateWatched());
    },
  };
}
