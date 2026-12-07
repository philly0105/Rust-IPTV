/**
 * The archive browser's day maths over generated days and zones, Lord Howe's half-hour DST
 * included: the picker's days, the programmes listed for a day, and the hourly stand-in slots
 * of a day without a guide. Node re-reads `process.env.TZ` on assignment.
 */
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';

import type { EpgProgram } from '@/api/types';

import { archiveDays, dayRange, programsInDay } from './archive';
import { HOUR, localDayDiff, localDayStart, MINUTE, ms } from './epgTime';

const ORIGINAL_TZ = process.env.TZ;
afterEach(() => {
  if (ORIGINAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = ORIGINAL_TZ;
});

const ZONES = ['UTC', 'Europe/London', 'America/New_York', 'America/Santiago', 'Australia/Lord_Howe', 'Asia/Kathmandu'] as const;
/** Days around 2026's offset changes as well as any day of the year. */
const DAYS = [Date.UTC(2026, 2, 29), Date.UTC(2026, 3, 5), Date.UTC(2026, 3, 4), Date.UTC(2026, 8, 6), Date.UTC(2026, 9, 4), Date.UTC(2026, 9, 25), Date.UTC(2026, 10, 1)];
const instant = fc.oneof(
  fc.integer({ min: Date.UTC(2026, 0, 1), max: Date.UTC(2027, 0, 1) }),
  fc.tuple(fc.constantFrom(...DAYS), fc.integer({ min: -36 * HOUR, max: 36 * HOUR })).map(([d, off]) => d + off),
);

describe('archive days', () => {
  it('archiveDays lists today and each earlier calendar day once, newest first, each a whole local day', () => {
    fc.assert(
      fc.property(fc.constantFrom(...ZONES), instant, fc.integer({ min: 0, max: 30 }), (tz, now, count) => {
        process.env.TZ = tz;
        const days = archiveDays(now, count);
        expect(days).toHaveLength(count + 1);
        days.forEach((d, i) => {
          expect(localDayStart(d)).toBe(d);
          expect(localDayDiff(d, now) + i).toBe(0);
          const { start, end } = dayRange(d);
          expect(start).toBe(d);
          expect(localDayDiff(end, d)).toBe(1);
          expect(localDayStart(end)).toBe(end);
        });
      }),
      { numRuns: 500 },
    );
  });
});

const BASE = Date.UTC(2026, 9, 25);
const at = fc.integer({ min: -60, max: 400 }).map((m) => BASE + m * 5 * MINUTE);
const program = fc
  .record({ s: at, e: at, z: fc.boolean() })
  .map(({ s, e, z }): EpgProgram => ({ channelId: 'c', title: 't', start: z ? new Date(s).toISOString().replace('.000Z', 'Z') : new Date(s).toISOString(), end: new Date(e).toISOString() }));

describe('programsInDay', () => {
  it('lists one programme for an instant written two ways (the shrunk counterexample)', () => {
    const slot = (start: string): EpgProgram => ({ channelId: 'c', title: 't', start, end: '2026-10-25T00:30:00.000Z' });
    expect(programsInDay([slot('2026-10-25T00:25:00.000Z'), slot('2026-10-25T00:25:00Z')], BASE, BASE + HOUR)).toHaveLength(1);
  });

  it('lists the valid programmes overlapping the day, in start order, one per start', () => {
    fc.assert(
      fc.property(fc.array(program, { maxLength: 30 }), at, fc.integer({ min: 1, max: 30 * HOUR }), (list, start, span) => {
        const end = start + span;
        const out = programsInDay(list, start, end);
        for (const p of out) {
          expect(ms(p.end)).toBeGreaterThan(ms(p.start));
          expect(ms(p.end) > start && ms(p.start) < end).toBe(true);
        }
        for (let i = 1; i < out.length; i++) expect(ms(out[i]!.start)).toBeGreaterThan(ms(out[i - 1]!.start));
        const wanted = new Set(list.filter((p) => ms(p.end) > ms(p.start) && ms(p.end) > start && ms(p.start) < end).map((p) => ms(p.start)));
        expect(new Set(out.map((p) => ms(p.start)))).toEqual(wanted);
      }),
      { numRuns: 1000 },
    );
  });
});
