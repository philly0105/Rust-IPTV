/**
 * filterByName and the remembered groupRegion keep the answers of the per-name filter they replaced:
 * the same groups, in the same order, for any names, filters typed in any order, regions and kept groups.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { CATEGORY_TAGS, stripCountryPrefix } from '@/lib/channelName';

import { filterByName, foldForFilter } from '../components/CategorySidebar';
import { groupRegion } from '../lib/groupRegion';

/** groupRegion as it was, reading the name every time. */
function groupRegionBefore(name: string): string | null {
  const trimmed = name.trim();
  const rest = stripCountryPrefix(trimmed);
  if (rest === trimmed || !trimmed.endsWith(rest)) return null;
  const tag = trimmed
    .slice(0, trimmed.length - rest.length)
    .replace(/^[\s|[\p{Extended_Pictographic}\p{S}\p{M}‍]+|[\s|:\-\]]+$/gu, '')
    .normalize('NFKC');
  if (tag !== tag.toUpperCase() || CATEGORY_TAGS.has(tag)) return null;
  return tag.length >= 2 && tag.length <= 8 ? tag : null;
}

interface Group {
  id: number;
  name: string;
}

/** The sidebar's filter as it was: fold and read every name on each keystroke. */
function filterBefore(list: readonly Group[], q: string, region: string | null, keepId: number): Group[] {
  return list.filter((c) => (!region || c.id === keepId || groupRegionBefore(c.name) === region) && (!q || foldForFilter(c.name).includes(q)));
}

const PIECES = ['US', 'UK', 'DE', 'EX-YU', 'LATAM', 'Sports', 'SPORTS', 'News', 'Música', 'España', 'ÉCOLE', 'ᴴᴰ', '⚽', '|', ': ', ' - ', '[', ']', ' ', 'sp', 'o', 'ñ', '\u0000', 'İ'];
const piece = fc.oneof(fc.constantFrom(...PIECES), fc.string({ maxLength: 3, unit: 'binary' }));
const name = fc.array(piece, { maxLength: 6 }).map((parts) => parts.join(''));
const filterText = fc.oneof(fc.constantFrom('s', 'sp', 'spo', 'sports', 'us', 'espa', 'e', 'o', ' ', '\u0000', '|'), fc.array(piece, { maxLength: 2 }).map((p) => p.join('')));

describe('filterByName', () => {
  it('lists what the per-name filter lists, keystroke after keystroke', () => {
    fc.assert(
      fc.property(
        fc.array(name, { maxLength: 40 }),
        fc.array(fc.tuple(filterText, fc.constantFrom(null, 'US', 'DE', 'EX-YU', 'LATAM')), { minLength: 1, maxLength: 8 }),
        fc.nat(45),
        (names, keystrokes, keepId) => {
          const list = names.map((n, id) => ({ id, name: n }));
          for (const [text, region] of keystrokes) {
            const q = foldForFilter(text.trim());
            const got = filterByName(list, (c) => c.name, q, region, (c) => c.id === keepId);
            expect(got).toEqual(filterBefore(list, q, region, keepId));
          }
        },
      ),
      { numRuns: 3000 },
    );
  });

  it('narrows a typed word letter by letter as a fresh search would', () => {
    fc.assert(
      fc.property(fc.array(name, { maxLength: 60 }), fc.array(piece, { minLength: 1, maxLength: 5 }), (names, word) => {
        const list = names.map((n, id) => ({ id, name: n }));
        let text = '';
        for (const p of word) {
          text += p;
          const q = foldForFilter(text.trim());
          expect(filterByName(list, (c) => c.name, q, null)).toEqual(filterBefore(list, q, null, -1));
        }
      }),
      { numRuns: 3000 },
    );
  });
});

describe('groupRegion', () => {
  it('answers as it did when it read the name every time', () => {
    fc.assert(
      fc.property(name, (n) => {
        expect(groupRegion(n)).toBe(groupRegionBefore(n));
        expect(groupRegion(n)).toBe(groupRegionBefore(n));
      }),
      { numRuns: 5000 },
    );
  });
});
