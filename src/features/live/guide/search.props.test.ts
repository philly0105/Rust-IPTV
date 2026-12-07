/**
 * The guide search's query cut, over generated input: counted and cut in code points as the core
 * counts (Rust `chars()`), so a cut never splits a surrogate pair, and never sent with the white
 * space the core would trim.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { SEARCH_MAX_CHARS, SEARCH_MIN_CHARS, searchQuery } from './search';

const wellFormed = (s: string) => !/\p{Cs}/u.test(s);

describe('searchQuery', () => {
  it('sends a trimmed, well-formed query of MIN..MAX code points, or nothing', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string({ unit: 'binary', maxLength: 140 }), fc.string({ unit: 'grapheme', maxLength: 120 })), (raw) => {
        const q = searchQuery(raw);
        if (q === null) {
          // Too short, or so long that the cut ends in a run of spaces after one character.
          const n = Array.from(raw.trim()).length;
          expect(n < SEARCH_MIN_CHARS || n > SEARCH_MAX_CHARS).toBe(true);
          return;
        }
        expect(wellFormed(q)).toBe(true);
        expect(q).toBe(q.trim());
        const n = Array.from(q).length;
        expect(n).toBeGreaterThanOrEqual(SEARCH_MIN_CHARS);
        expect(n).toBeLessThanOrEqual(SEARCH_MAX_CHARS);
        expect(raw.trim().startsWith(q)).toBe(true);
      }),
      { numRuns: 2000 },
    );
  });
});
