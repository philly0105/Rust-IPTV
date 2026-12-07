/**
 * The archive browser's day maths over generated days and zones, Lord Howe's half-hour DST
 * included: the picker's days, the programmes listed for a day, and the hourly stand-in slots
 * of a day without a guide. Node re-reads `process.env.TZ` on assignment.
 */
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';

import type { Channel, EpgProgram } from '@/api/types';

import { archiveDays, archiveHourSlots, dayRange, programsInDay } from './archive';
import { HOUR, localDayDiff, localDayStart, MINUTE, ms, wallMinutes } from './epgTime';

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

describe('archiveHourSlots', () => {
  it('Lord Howe, the day its clocks go back half an hour: 24 slots on whole hours (the shrunk counterexample)', () => {
    process.env.TZ = 'Australia/Lord_Howe';
    const now = Date.UTC(2026, 3, 5, 13, 30); // 00:00 on 6 April
    const { start, end } = dayRange(archiveDays(now, 1)[1]!);
    const channel: Pick<Channel, 'archive' | 'ref'> = { ref: { sourceId: 's', contentType: 'live', itemId: 'i' }, archive: { enabled: true, durationHours: 48 } };
    const slots = archiveHourSlots(start, end, now, channel, (s) => String(wallMinutes(s) / 60));
    expect(slots.map((s) => s.title)).toEqual(Array.from({ length: 24 }, (_, h) => String(h)));
    // 01:00 daylight time to 02:00 standard time is 90 minutes.
    expect(ms(slots[1]!.end) - ms(slots[1]!.start)).toBe(90 * MINUTE);
  });

  it('gives back-to-back slots on whole local hours, inside the day, the archive window and the past', () => {
    fc.assert(
      fc.property(fc.constantFrom(...ZONES), instant, fc.integer({ min: 0, max: 3 }), fc.integer({ min: 0, max: 96 }), (tz, now, back, hours) => {
        process.env.TZ = tz;
        const { start, end } = dayRange(archiveDays(now, back)[back]!);
        const channel: Pick<Channel, 'archive' | 'ref'> = { ref: { sourceId: 's', contentType: 'live', itemId: 'i' }, archive: { enabled: true, durationHours: hours } };
        const slots = archiveHourSlots(start, end, now, channel, (s) => String(s));
        const oldest = now - (hours > 0 ? hours : 24) * HOUR;
        slots.forEach((slot, i) => {
          const s = ms(slot.start);
          const e = ms(slot.end);
          expect(slot.title).toBe(String(s));
          expect(wallMinutes(s) % 60, `${tz} ${slot.start}`).toBe(0);
          expect(s).toBeGreaterThanOrEqual(Math.max(start, oldest));
          expect(s).toBeLessThan(Math.min(end, now));
          expect(e).toBeGreaterThan(s);
          expect(e).toBeLessThanOrEqual(end);
          expect(e === end || wallMinutes(e) % 60 === 0, `${tz} ${slot.end}`).toBe(true);
          if (i > 0) expect(slot.start).toBe(slots[i - 1]!.end);
        });
      }),
      { numRuns: 1000 },
    );
  });
});
