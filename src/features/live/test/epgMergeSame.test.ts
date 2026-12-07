/**
 * mergePrograms finds the primary programmes overlapping each secondary one instead of reading them
 * all; it must give the schedule the full read gave, for any two guides.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { EpgProgram } from '@/api/types';

import { mergePrograms } from '../lib/epgMerge';
import { MINUTE } from '../lib/epgTime';
import { mergeProgramsBefore } from './epgMergeBefore';
import { schedules } from './epgSchedules';

const T0 = Date.UTC(2026, 10, 1);
const iso = (t: number) => new Date(t).toISOString();

/** Programmes on a 5-minute grid over a day, so starts and ends often meet or repeat; some unreadable or backwards. */
const program = (side: string) =>
  fc
    .record({
      start: fc.integer({ min: 0, max: 288 }),
      length: fc.integer({ min: -2, max: 40 }),
      odd: fc.integer({ min: 0, max: 19 }),
    })
    .map(({ start, length, odd }): EpgProgram => {
      const s = T0 + start * 5 * MINUTE;
      const e = s + length * 5 * MINUTE;
      const title = `${side}${start}.${length}`;
      if (odd === 0) return { channelId: 'c', title, start: 'not a time', end: iso(e) };
      if (odd === 1) return { channelId: 'c', title, start: iso(s).replace('Z', '+00:00'), end: iso(e).replace('Z', '+00:00') };
      return { channelId: 'c', title, start: iso(s), end: iso(e) };
    });

describe('mergePrograms', () => {
  it('gives the schedule the full read of every primary programme gave', () => {
    fc.assert(
      fc.property(fc.array(program('P'), { maxLength: 40 }), fc.array(program('X'), { maxLength: 40 }), (primary, secondary) => {
        expect(mergePrograms(primary, secondary)).toEqual(mergeProgramsBefore(primary, secondary));
      }),
      { numRuns: 5000 },
    );
  });

  it('agrees on the bench schedules', () => {
    for (const n of [1, 10, 300, 1_344]) {
      const { primary, secondary } = schedules(n);
      expect(mergePrograms(primary, secondary)).toEqual(mergeProgramsBefore(primary, secondary));
      expect(mergePrograms(secondary, primary)).toEqual(mergeProgramsBefore(secondary, primary));
    }
  });
});
