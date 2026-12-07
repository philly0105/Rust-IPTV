/**
 * The guide's render window over generated scroll positions: whatever window is current, the one
 * returned covers the visible span with at least the guard band on each side, so no visible
 * programme is ever left out of the DOM, and holding still never re-renders.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { MINUTE } from '../lib/epgTime';
import { nextGuideRenderWindow, type GuideRenderWindow } from './renderWindow';

const BASE = Date.UTC(2026, 9, 25);
const time = fc.integer({ min: -48 * 60, max: 48 * 60 }).map((m) => BASE + m * MINUTE + 0.5);
const span = fc.tuple(time, fc.integer({ min: 0, max: 6 * 60 })).map(([s, len]) => [s, s + len * MINUTE] as const);
const current = fc.option(fc.tuple(time, time).map(([a, b]): GuideRenderWindow => [Math.min(a, b), Math.max(a, b)]), { nil: undefined });

describe('nextGuideRenderWindow', () => {
  it('covers the visible span plus the guard band and keeps its window while the view stays inside', () => {
    fc.assert(
      fc.property(fc.array(span, { minLength: 1, maxLength: 8 }), current, (views, start) => {
        let win = start;
        for (const [vs, ve] of views) {
          const next = nextGuideRenderWindow(vs, ve, win);
          expect(next[0]).toBeLessThanOrEqual(vs - 15 * MINUTE);
          expect(next[1]).toBeGreaterThanOrEqual(ve + 15 * MINUTE);
          expect(nextGuideRenderWindow(vs, ve, next)).toBe(next);
          win = next;
        }
      }),
      { numRuns: 2000 },
    );
  });
});
