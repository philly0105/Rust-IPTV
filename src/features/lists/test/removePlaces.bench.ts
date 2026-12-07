/**
 * Removing many channels from a big list at once (Edit channels, select all, Remove): before the
 * remove call goes out, `removeEntries` (useListActions.ts) notes each entry's place in the full
 * list for Undo. `pnpm vitest bench --run src/features/lists/test/removePlaces.bench.ts`.
 */
import { bench, describe } from 'vitest';

import { sameRef, type CustomListEntry } from '@/api/types';

import { placesIn } from '../lib/cache';

function entry(i: number): CustomListEntry {
  return {
    ref: { sourceId: `src${i % 3}`, contentType: 'live', itemId: `c${i}` },
    snapshot: { title: `Channel ${i}`, contentType: 'live' },
    available: true,
    position: i,
    addedAt: '2026-11-01T00:00:00Z',
  };
}

for (const [size, removed] of [
  [2_000, 2_000],
  [10_000, 5_000],
] as const) {
  const all = Array.from({ length: size }, (_, i) => entry(i));
  // Every other row, from the end: the rows a filtered select-all picks.
  const entries = all.filter((_, i) => i % Math.max(1, Math.floor(size / removed)) === 0).reverse();
  describe(`places of ${removed.toLocaleString('en')} entries in a ${size.toLocaleString('en')}-entry list`, () => {
    bench('removeEntries places, findIndex per entry (before)', () => {
      entries.map((e) => ({ entry: e, index: all.findIndex((x) => sameRef(x.ref, e.ref)) }));
    });
    bench('removeEntries places, placesIn', () => {
      placesIn(all, entries);
    });
  });
}
