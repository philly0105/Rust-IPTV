// @vitest-environment node
/** Property tests for the Scheduled page's clock ranges (schedule.ts). */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { clockRange, clockTime } from './schedule';

const MINUTE = 60_000;
const LANGS = ['en-US', 'de', 'fr', 'ja', 'ru'];

/** A start between 2000 and 2040 on a whole minute, and a programme of up to 12 hours. */
const programme = fc.record({
  start: fc.integer({ min: Date.UTC(2000, 0, 1) / MINUTE, max: Date.UTC(2040, 0, 1) / MINUTE }).map((m) => m * MINUTE),
  minutes: fc.integer({ min: 0, max: 12 * 60 }),
  lang: fc.constantFrom(...LANGS),
});

const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

describe('clockRange', () => {
  it('keeps a programme that runs past midnight to two clock times, with no dates', () => {
    fc.assert(
      fc.property(programme, ({ start, minutes, lang }) => {
        const end = start + minutes * MINUTE;
        const range = clockRange(start, end, lang);
        expect(range).not.toContain(String(new Date(start).getFullYear()));
        expect(range).not.toContain(String(new Date(end).getFullYear()));
        if (!sameDay(start, end)) expect(range).toBe(`${clockTime(start, lang)} – ${clockTime(end, lang)}`);
      }),
      { examples: [[{ start: new Date(2026, 9, 21, 23, 0).getTime(), minutes: 60, lang: 'en-US' }]] },
    );
  });
});
