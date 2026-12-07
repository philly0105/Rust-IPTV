/**
 * The group filters on a big playlist: Live TV's group column (CategorySidebar), Manage groups
 * and the guide's group picker fold every group's name on each keystroke, and with a region picked
 * read every group's region too. `pnpm vitest bench --run src/features/live/test/groupFilter.bench.ts`.
 */
import { bench, describe } from 'vitest';

import { foldForFilter } from '../components/CategorySidebar';
import { groupRegion, groupRegions } from '../lib/groupRegion';
import { groupNames } from './groupNames';

/** The sidebar's `visible` memo body (CategorySidebar.tsx) for one keystroke. */
function filterGroups(names: readonly string[], filter: string, region: string | null): number {
  const q = foldForFilter(filter.trim());
  let n = 0;
  for (const name of names) if ((!region || groupRegion(name) === region) && (!q || foldForFilter(name).includes(q))) n++;
  return n;
}

for (const size of [5_000, 20_000]) {
  const names = groupNames(size);
  // Warm the per-name caches as an earlier keystroke would.
  filterGroups(names, 'x', 'US');
  describe(`group filter, ${size.toLocaleString('en')} groups`, () => {
    bench('keystroke "spo"', () => {
      filterGroups(names, 'spo', null);
    });
    bench('keystroke "spo" with region US', () => {
      filterGroups(names, 'spo', 'US');
    });
    bench('groupRegions (region picker)', () => {
      groupRegions(names);
    });
  });
}
