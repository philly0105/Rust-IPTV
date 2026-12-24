/** Several channels at once on the wall, from a page that knows which belong together (a day's games). */

import { addToWall } from './addChannel';
import { restoreWall, snapshotWall, useMultiviewStore, type WallData } from './store';
import type { MultiviewChannelInput } from './types';

/**
 * Puts `channels` on the wall in place of what is there, each through the parental gate as a single one goes
 * (`addToWall`). Answers with the wall as it was, for an Undo, or null when none of them went up: the wall is
 * then what it was. Opens nothing itself; streams start when the wall is on screen.
 */
export async function fillWall(channels: readonly MultiviewChannelInput[]): Promise<WallData | null> {
  const before = snapshotWall();
  useMultiviewStore.getState().clear();
  let up = 0;
  for (const ch of channels) if ((await addToWall(ch)) === 'added') up += 1;
  if (up > 0) return before;
  restoreWall(before);
  return null;
}
