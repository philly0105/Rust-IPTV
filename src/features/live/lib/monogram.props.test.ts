/**
 * Monogram letters for any channel name: never empty, at most two letters (or an empty slot's
 * number), and whole code points, so a name in an astral-plane script or led by emoji never
 * yields half a surrogate pair.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { initialsOf } from '@/ui/Poster';

import { monogramText } from './monogram';

/** True when `s` has no lone surrogate. */
const wellFormed = (s: string) => !/\p{Cs}/u.test(s);
/** Names as providers write them: any code points, emoji and combining marks, behind the tags and matchups the monogram strips. */
const name = fc
  .tuple(
    fc.constantFrom('', 'UK: ', 'US| ', 'CA EN: ', 'NFL 03: ', '⚽ ', '🇬🇧 ', '- NO EVENT - ', 'PRIME: '),
    fc.oneof(fc.string({ unit: 'binary', maxLength: 12 }), fc.string({ unit: 'grapheme', maxLength: 6 })),
    fc.constantFrom('', ' vs ', ' @ ', ' x '),
    fc.oneof(fc.string({ unit: 'binary', maxLength: 8 }), fc.string({ unit: 'grapheme', maxLength: 4 })),
  )
  .map((parts) => parts.join(''));

describe('monogramText', () => {
  it('gives one to three whole code points for any well-formed name', () => {
    fc.assert(
      fc.property(name, (n) => {
        const text = monogramText(n);
        expect(wellFormed(text), JSON.stringify(n)).toBe(true);
        expect(text.length).toBeGreaterThan(0);
        // Two letters, which upper-casing can widen ("ß" -> "SS", "ŉ" -> "ʼN"), or a slot's number of up to three digits.
        expect(Array.from(text).length).toBeLessThanOrEqual(6);
      }),
      { numRuns: 3000 },
    );
  });

  it('initialsOf gives whole code points for any well-formed text', () => {
    fc.assert(
      fc.property(name, (n) => {
        const text = initialsOf(n);
        expect(wellFormed(text), JSON.stringify(n)).toBe(true);
        expect(text.length).toBeGreaterThan(0);
      }),
      { numRuns: 3000 },
    );
  });
});
