/** placesIn reads the list once; it must give the places a findIndex per removed entry gave. */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { sameRef, type ContentType, type CustomListEntry } from '@/api/types';

import { placesIn } from '../lib/cache';

/** The places as removeEntries noted them before placesIn. */
function placesBefore(all: readonly CustomListEntry[] | undefined, entries: readonly CustomListEntry[]) {
  return entries.map((e) => ({ entry: e, index: all?.findIndex((x) => sameRef(x.ref, e.ref)) ?? -1 }));
}

// Short ids from a few pieces, so refs repeat and "a|live" + "live" + "b" meets "a" + "live" + "live|b".
const id = fc.array(fc.constantFrom('a', 'b', '|', ':', '1', 'live'), { maxLength: 3 }).map((p) => p.join(''));
const entry = fc
  .record({ sourceId: id, contentType: fc.constantFrom<ContentType>('live', 'movie', 'series'), itemId: id })
  .map((ref): CustomListEntry => ({ ref, snapshot: { title: ref.itemId, contentType: ref.contentType }, available: true, position: 0, addedAt: '' }));

describe('placesIn', () => {
  it('finds each entry where findIndex found it', () => {
    fc.assert(
      fc.property(fc.option(fc.array(entry, { maxLength: 30 }), { nil: undefined }), fc.array(entry, { maxLength: 15 }), (all, removed) => {
        expect(placesIn(all, removed)).toEqual(placesBefore(all, removed));
        if (all) {
          const picked = all.filter((_, i) => i % 2 === 0);
          expect(placesIn(all, picked)).toEqual(placesBefore(all, picked));
        }
      }),
      { numRuns: 5000 },
    );
  });

  it('tells apart refs whose parts joined with "|" read the same', () => {
    const make = (sourceId: string, itemId: string): CustomListEntry => ({
      ref: { sourceId, contentType: 'live', itemId },
      snapshot: { title: itemId, contentType: 'live' },
      available: true,
      position: 0,
      addedAt: '',
    });
    const all = [make('a|live', 'b'), make('a', 'live|b')];
    expect(placesIn(all, [all[1]!])).toEqual(placesBefore(all, [all[1]!]));
  });
});
