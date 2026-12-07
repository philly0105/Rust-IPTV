/**
 * A saved screenshot's file name for any title: no character Windows refuses, no control
 * character, a stem that does not end in a dot or space (Windows drops them), and a cut on whole
 * code points.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { screenshotFileName } from './screenshot';

const wellFormed = (s: string) => !/\p{Cs}/u.test(s);

describe('screenshotFileName', () => {
  it('is a valid Windows file name for any title', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string({ unit: 'binary', maxLength: 120 }), fc.string({ unit: 'grapheme', maxLength: 100 })), fc.constantFrom('png', 'jpg') as fc.Arbitrary<'png' | 'jpg'>, (title, ext) => {
        const name = screenshotFileName(title, new Date(2026, 11, 7, 9, 5, 3), ext);
        expect(wellFormed(name)).toBe(true);
        // eslint-disable-next-line no-control-regex
        expect(name).not.toMatch(/[<>:"/\|?*\u0000-\u001f\u007f]/);
        const stem = name.slice(0, -' 2026-12-07 09-05-03.png'.length);
        expect(stem.length).toBeGreaterThan(0);
        expect(stem).not.toMatch(/[. ]$/);
        expect(Array.from(stem).length).toBeLessThanOrEqual(80);
      }),
      { numRuns: 2000 },
    );
  });
});
