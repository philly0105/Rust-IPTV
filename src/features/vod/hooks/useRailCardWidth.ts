import type { Settings } from '@/api/types';
import { useSettingsValue } from '@/shell/useSettings';
import { useScaledPx } from '@/ui';

import { NARROW_COVER_WIDTH, useCoverWidth } from './useCoverWidth';

const selectCoverSize = (settings: Settings) => settings.coverSize;

/**
 * Card width of a poster rail at 100 % UI scale (VL-page-rhythm): the cover-size setting drives rails
 * as it drives the grids, so one setting sizes every poster. A rail card is a little narrower than a
 * grid column's minimum (164 -> 157 at medium), since a rail shows a slice and a peek of the next card
 * rather than filling a row. On a phone-width screen the rail keeps about three cards and a peek
 * (108 px) instead of the grid's 80 px columns.
 *
 * It reads that setting alone: the write of another one (the last screen, saved after each move)
 * renders no row of posters again.
 */
export function useRailCardBase(): number {
  const cover = useCoverWidth(useSettingsValue(selectCoverSize).data);
  return cover <= NARROW_COVER_WIDTH ? 108 : Math.round(cover * 0.96);
}

/** The same in px at the current UI scale, for a rail that does not scale its cards itself. */
export function useRailCardWidth(): number {
  // Card widths count as spacing (the grid scales its columns the same way), so compact density narrows them too.
  return useScaledPx(useRailCardBase(), true);
}
