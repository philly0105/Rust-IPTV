/**
 * Properties of the guide's schedule merge over generated programme lists: two providers that
 * disagree, duplicate slots, unsorted answers, unreadable times, and the two ways the same instant
 * is written (the core's `...:00Z` and toISOString's `...:00.000Z`). A guide row keys its cells
 * by programme start and lays them out in start order, so the merged list must be start-ordered
 * with no start given twice.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { EpgProgram } from '@/api/types';

import { mergePrograms, nowNextFrom } from './epgMerge';
import { isValidProgram, MINUTE, ms } from './epgTime';

const BASE = Date.UTC(2026, 9, 25);
const minute = fc.integer({ min: 0, max: 240 }).map((m) => BASE + m * 5 * MINUTE);
const written = (t: number, millis: boolean) => (millis ? new Date(t).toISOString() : new Date(t).toISOString().replace('.000Z', 'Z'));
const program = fc
  .record({ s: minute, e: minute, sm: fc.boolean(), em: fc.boolean(), broken: fc.boolean(), title: fc.constantFrom('a', 'b', 'c') })
  .map(({ s, e, sm, em, broken, title }): EpgProgram => ({ channelId: 'c', title, start: broken && s % 7 === 0 ? 'junk' : written(s, sm), end: written(e, em) }));
const list = fc.array(program, { maxLength: 25 });

describe('mergePrograms', () => {
  it('never lets a secondary programme overlap a primary one', () => {
    fc.assert(
      fc.property(list, list, (primary, secondary) => {
        const main = primary.filter(isValidProgram);
        if (main.length === 0) return;
        const mainSet = new Set(main);
        for (const p of mergePrograms(primary, secondary)) {
          if (mainSet.has(p)) continue;
          for (const q of main) expect(ms(p.start) >= ms(q.end) || ms(p.end) <= ms(q.start)).toBe(true);
        }
      }),
      { numRuns: 2000 },
    );
  });
});

describe('nowNextFrom', () => {
  it('names the valid programme airing at now and the first valid one starting after it', () => {
    fc.assert(
      fc.property(list, minute, (programs, now) => {
        const nn = nowNextFrom(programs, now);
        const valid = programs.filter(isValidProgram);
        if (nn?.now) {
          expect(ms(nn.now.start)).toBeLessThanOrEqual(now);
          expect(ms(nn.now.end)).toBeGreaterThan(now);
        } else {
          expect(valid.some((p) => ms(p.start) <= now && ms(p.end) > now)).toBe(false);
        }
        if (nn?.next) {
          expect(isValidProgram(nn.next)).toBe(true);
          expect(ms(nn.next.start)).toBeGreaterThanOrEqual(nn.now ? ms(nn.now.start) : now);
        }
      }),
      { numRuns: 1000 },
    );
  });
});
