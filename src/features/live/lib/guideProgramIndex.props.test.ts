/**
 * The interval index against the plain scan it replaces: for any answer (unsorted, overlapping,
 * duplicated, unreadable or inverted times) and any window, the programmes overlapping
 * [from, to) in the answer's own order, as the same objects.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { EpgProgram } from '@/api/types';

import { MINUTE, ms } from './epgTime';
import { hasProgramInRange, programsInRange } from './guideProgramIndex';

const BASE = Date.UTC(2026, 9, 25);
/** Minutes from BASE on a small grid, so starts, ends and window edges often coincide. */
const minute = fc.integer({ min: -600, max: 600 });
const time = fc.oneof(
  { weight: 8, arbitrary: minute.map((m) => new Date(BASE + m * MINUTE).toISOString()) },
  { weight: 1, arbitrary: minute.map((m) => new Date(BASE + m * MINUTE).toISOString().replace(/[-:T]|\.\d+Z$/g, '') + ' +0000') },
  { weight: 1, arbitrary: fc.constantFrom('', 'not a time') },
);
const answer = fc.array(fc.record({ start: time, end: time, title: fc.string({ maxLength: 3 }) }), { maxLength: 60 }).map((rows) =>
  rows.map((r): EpgProgram => ({ channelId: 'c', ...r })),
);
const window = fc.tuple(minute, minute).map(([a, b]) => [BASE + a * MINUTE, BASE + b * MINUTE] as const);

const scan = (programs: readonly EpgProgram[], from: number, to: number) =>
  to > from ? programs.filter((p) => ms(p.start) < to && ms(p.end) > from) : [];

describe('programsInRange', () => {
  it('equals the plain scan, in provider order and by identity, across repeated windows on one answer', () => {
    fc.assert(
      fc.property(answer, fc.array(window, { minLength: 1, maxLength: 6 }), (programs, windows) => {
        for (const [from, to] of windows) {
          const got = programsInRange(programs, from, to);
          const want = scan(programs, from, to);
          expect(got.length).toBe(want.length);
          got.forEach((p, i) => expect(p).toBe(want[i]));
          expect(hasProgramInRange(programs, from, to)).toBe(want.length > 0);
        }
      }),
      { numRuns: 1000 },
    );
  });
});
