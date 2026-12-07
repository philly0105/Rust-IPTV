/**
 * The group filters on a big playlist: Live TV's group column (CategorySidebar), Manage groups
 * and the guide's group picker filter every group's name on each keystroke, and with a region
 * picked read every group's region too. `pnpm vitest bench --run src/features/live/test/groupFilter.bench.ts`.
 */
import { bench, describe } from 'vitest';

import { filterByName, foldForFilter } from '../components/CategorySidebar';
import { groupRegion, groupRegions } from '../lib/groupRegion';
import { groupNames } from './groupNames';

/** What the sidebar's `visible` memo did per keystroke before filterByName: fold every name again. */
function filterGroupsPerName(names: readonly string[], filter: string, region: string | null): number {
  const q = foldForFilter(filter.trim());
  let n = 0;
  for (const name of names) if ((!region || groupRegion(name) === region) && (!q || foldForFilter(name).includes(q))) n++;
  return n;
}

const nameOf = (g: { name: string }) => g.name;
/** Typing a word: the first letter searches every name, the next ones narrow its hits. */
const WORD = ['s', 'sp', 'spo', 'spor'];
/** Two filters, neither typed on from the other: each searches every name. */
const UNRELATED = ['spo', 'news'];

for (const size of [5_000, 20_000]) {
  const names = groupNames(size);
  const groups = names.map((name) => ({ name }));
  // Warm the per-name and per-list caches as an earlier keystroke would.
  filterGroupsPerName(names, 'x', 'US');
  filterByName(groups, nameOf, 'x', 'US');
  describe(`group filter, ${size.toLocaleString('en')} groups`, () => {
    for (const [label, keys] of [
      ['typing "spor" (4 keystrokes)', WORD],
      ['"spo" then "news" (2 keystrokes)', UNRELATED],
    ] as const) {
      for (const region of [null, 'US']) {
        const where = region ? `, region ${region}` : '';
        bench(`${label}${where}, per name (before)`, () => {
          for (const k of keys) filterGroupsPerName(names, k, region);
        });
        bench(`${label}${where}, filterByName`, () => {
          for (const k of keys) filterByName(groups, nameOf, k, region);
        });
      }
    }
    bench('groupRegions (region picker)', () => {
      groupRegions(names);
    });
  });
}
