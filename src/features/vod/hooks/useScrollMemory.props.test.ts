/** Property tests for the VOD pages' scroll memory (useScrollMemory.ts). */
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';

import { forgetSpots, recallSpot, reloadSpotsForTests, rememberSpot, type ScrollSpot } from './useScrollMemory';

afterEach(forgetSpots);

const SECTIONS = ['movies', 'series', 'channels', 'programmes'];

/** A patch as the pages send one: a scroll offset, an opened item, or both; the item maybe in a section. */
const patch = fc.oneof(
  fc.record({ scrollTop: fc.nat({ max: 50_000 }) }),
  fc.record(
    { scrollTop: fc.nat({ max: 50_000 }), index: fc.option(fc.nat({ max: 500 }), { nil: undefined }), section: fc.constantFrom(...SECTIONS) },
    { requiredKeys: ['index'] },
  ),
);

/** What the memory should hold: an index carries the section that numbers it, and a new index brings its own. */
function model(prev: ScrollSpot | undefined, p: Partial<ScrollSpot>): ScrollSpot {
  const next: ScrollSpot = { scrollTop: p.scrollTop ?? prev?.scrollTop ?? 0 };
  const index = 'index' in p ? p.index : prev?.index;
  const section = 'index' in p ? p.section : prev?.section;
  if (index !== undefined) next.index = index;
  if (index !== undefined && section !== undefined) next.section = section;
  return next;
}

describe('rememberSpot', () => {
  it('keeps the section with the index it numbers, through later scrolls and a restart', () => {
    fc.assert(
      fc.property(fc.array(patch, { minLength: 1, maxLength: 12 }), (patches) => {
        forgetSpots();
        let expected: ScrollSpot | undefined;
        for (const p of patches) {
          rememberSpot('/search?q=x', p);
          expected = model(expected, p);
          expect(recallSpot('/search?q=x')).toEqual(expected);
        }
        reloadSpotsForTests();
        expect(recallSpot('/search?q=x')).toEqual(expected);
      }),
      // Back from the third channel of Top results: index 2 in "channels", not the third movie.
      { examples: [[[{ scrollTop: 300, index: 2, section: 'channels' }, { scrollTop: 320 }]]] },
    );
  });
});
