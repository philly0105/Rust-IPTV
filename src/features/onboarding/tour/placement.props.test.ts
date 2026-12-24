import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { spotlightBox } from './placement';

/** The spotlight's ring is drawn this far outside its box. */
const RING = 3;

describe('spotlightBox props (4cb521a5: the ring round an anchor at the edge ran out of the window)', () => {
  it('keeps the ring off every window edge, wherever the anchor sits', () => {
    const check = (anchor: { left: number; top: number; width: number; height: number }, vw: number, vh: number) => {
      const b = spotlightBox(anchor, vw, vh);
      expect(b.left - RING).toBeGreaterThan(0);
      expect(b.top - RING).toBeGreaterThan(0);
      expect(b.left + b.width + RING).toBeLessThan(vw);
      expect(b.top + b.height + RING).toBeLessThan(vh);
    };
    // The concrete cases: the bar close to the top, and a phone's tabs, which run from edge to edge.
    check({ top: 8, left: 320, width: 800, height: 52 }, 1440, 900);
    check({ top: 784, left: 0, width: 390, height: 60 }, 390, 844);
    fc.assert(
      fc.property(
        fc.integer({ min: 320, max: 3840 }),
        fc.integer({ min: 320, max: 2160 }),
        fc.record({
          left: fc.integer({ min: -50, max: 3900 }),
          top: fc.integer({ min: -50, max: 2200 }),
          width: fc.integer({ min: 1, max: 600 }),
          height: fc.integer({ min: 1, max: 300 }),
        }),
        (vw, vh, anchor) => check(anchor, vw, vh),
      ),
    );
  });
});
