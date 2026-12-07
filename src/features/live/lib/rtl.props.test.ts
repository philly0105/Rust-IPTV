/**
 * The guide reads how far it is scrolled from the inline-start edge with `scrollStart`. WebKit can
 * report a `scrollLeft` past the start edge while a trackpad gesture rubber-bands there (negative in
 * LTR, positive in RTL). Read as a distance, that overshoot put the view as far into the track as it
 * had bounced out of it; it is the start edge.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { scrollLeftFor, scrollStart } from './rtl';

const scroller = (scrollLeft: number) => ({ scrollLeft }) as Element;
const distance = fc.integer({ min: 0, max: 200_000 });
const overshoot = fc.integer({ min: 1, max: 2_000 });

describe('scrollStart (property)', () => {
  it('reads back the distance scrollLeftFor set, in either direction', () => {
    fc.assert(
      fc.property(fc.boolean(), distance, (rtl, x) => {
        expect(scrollStart(scroller(scrollLeftFor(x, rtl)), rtl)).toBe(x);
      }),
    );
  });

  it('is the start edge, 0, while the scroller rubber-bands past it', () => {
    fc.assert(
      fc.property(fc.boolean(), overshoot, (rtl, d) => {
        // Past the start edge: below 0 in LTR, above 0 in RTL (where scrollLeft runs negative).
        expect(scrollStart(scroller(rtl ? d : -d), rtl), `${rtl ? 'rtl' : 'ltr'} overshoot ${d}`).toBe(0);
      }),
      { examples: [[false, 24], [true, 24]] },
    );
  });
});
