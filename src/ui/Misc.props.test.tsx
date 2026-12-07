/**
 * A progress bar tells a screen reader the share it draws, whatever `max` is. With `max={1}` (a watched
 * fraction) it said "1 of 1" for a bar filled to 63 %, because the value was rounded on max's scale.
 */
import { cleanup, render } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';

import { ProgressBar } from './Misc';

afterEach(cleanup);

const bar = fc.oneof(
  // A fraction of 1, of a duration in seconds, or a percentage.
  fc.record({ max: fc.constant(1), value: fc.double({ min: 0, max: 1, noNaN: true }) }),
  fc.integer({ min: 1, max: 20_000 }).chain((max) => fc.record({ max: fc.constant(max), value: fc.double({ min: 0, max, noNaN: true }) })),
);

describe('ProgressBar (property)', () => {
  it('reports the share it draws', () => {
    fc.assert(
      fc.property(bar, ({ value, max }) => {
        const { container } = render(<ProgressBar value={value} max={max} label="Watched" />);
        const el = container.querySelector('[role="progressbar"]')!;
        const drawn = parseFloat((el.firstElementChild as HTMLElement).style.width);
        const lo = Number(el.getAttribute('aria-valuemin'));
        const hi = Number(el.getAttribute('aria-valuemax'));
        const spoken = ((Number(el.getAttribute('aria-valuenow')) - lo) / (hi - lo)) * 100;
        expect(Math.abs(spoken - drawn), `${value} of ${max}: says ${spoken} %, draws ${drawn} %`).toBeLessThanOrEqual(0.5);
        cleanup();
      }),
      { examples: [[{ value: 0.63, max: 1 }]] },
    );
  });
});
