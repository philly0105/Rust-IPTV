/**
 * Properties of the guide's time maths over generated instants, in zones with DST in both
 * directions, a midnight that does not exist (Santiago), half-hour DST (Lord Howe) and :30/:45
 * offsets. Instants are drawn near each zone's offset changes as often as anywhere else, since
 * that is where the calendar maths can go wrong. Node re-reads `process.env.TZ` on assignment.
 */
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';

import type { EpgProgram } from '@/api/types';

import {
  HOUR,
  MINUTE,
  addLocalDays,
  atWallTime,
  daySlots,
  durationMinutes,
  floorLocal,
  jumpDays,
  layoutBlocks,
  localDayDiff,
  localDayKey,
  localDayStart,
  localHourTicks,
  minutesLeft,
  ms,
  nowRestLeft,
  programProgress,
  wallMinutes,
} from './epgTime';

const ORIGINAL_TZ = process.env.TZ;
afterEach(() => {
  if (ORIGINAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = ORIGINAL_TZ;
});

const ZONES = [
  'UTC',
  'Europe/London',
  'America/New_York',
  'America/Santiago',
  'Australia/Lord_Howe',
  'Pacific/Chatham',
  'Asia/Kathmandu',
  'Asia/Kolkata',
] as const;
const FROM = Date.UTC(2025, 0, 1);
const TO = Date.UTC(2028, 0, 1);

/** Instants where the zone's UTC offset changes in [FROM, TO), to within an hour. */
const transitions = new Map<string, number[]>();
function offsetChanges(tz: string): number[] {
  let out = transitions.get(tz);
  if (out) return out;
  process.env.TZ = tz;
  out = [];
  for (let t = FROM, prev = new Date(t).getTimezoneOffset(); t < TO; t += HOUR) {
    const off = new Date(t).getTimezoneOffset();
    if (off !== prev) out.push(t);
    prev = off;
  }
  transitions.set(tz, out);
  return out;
}

/** A zone and an instant in it: anywhere in 2025..2027, or within 3 h of one of the zone's offset changes. */
const zonedInstant = fc
  .tuple(fc.constantFrom(...ZONES), fc.integer({ min: FROM, max: TO - 1 }), fc.nat(), fc.integer({ min: -3 * HOUR, max: 3 * HOUR }), fc.boolean())
  .map(([tz, anywhere, pick, delta, nearChange]) => {
    const changes = offsetChanges(tz);
    const t = nearChange && changes.length > 0 ? changes[pick % changes.length]! + delta : anywhere;
    return { tz, t };
  });

const aligned = (t: number, step: number) => {
  const d = new Date(t);
  return (d.getHours() * 60 + d.getMinutes()) % step === 0 && d.getSeconds() === 0 && d.getMilliseconds() === 0;
};
/** The whole UTC minutes in (a, b]; every zone in ZONES has whole-minute offsets, so these are all the instants a wall-clock boundary can sit on. */
function* minutesIn(a: number, b: number) {
  for (let u = Math.floor(a / MINUTE) * MINUTE + MINUTE; u <= b; u += MINUTE) yield u;
}

describe('floorLocal', () => {
  it('returns the latest instant at or before t whose local wall time is on the step grid', () => {
    fc.assert(
      fc.property(zonedInstant, fc.constantFrom(30, 60), ({ tz, t }, step) => {
        process.env.TZ = tz;
        const f = floorLocal(t, step);
        expect(f).toBeLessThanOrEqual(t);
        expect(aligned(f, step), `${tz} ${new Date(t).toISOString()} step ${step} -> ${new Date(f).toISOString()}`).toBe(true);
        for (const u of minutesIn(f, t)) expect(aligned(u, step), `${tz} skipped ${new Date(u).toISOString()}`).toBe(false);
      }),
      { numRuns: 2000 },
    );
  });

  it('Lord Howe: floors to the whole hour across its half-hour DST changes', () => {
    process.env.TZ = 'Australia/Lord_Howe';
    // 02:40 just after clocks go from 02:00 to 02:30 (4 Oct 2026): the last whole hour is 01:00.
    const spring = Date.UTC(2026, 9, 3, 15, 40);
    expect(new Date(floorLocal(spring, 60)).getMinutes()).toBe(0);
    expect(floorLocal(spring, 60)).toBe(Date.UTC(2026, 9, 3, 14, 30));
    // 01:31 just after clocks go from 02:00 back to 01:30 (5 Apr 2026): the last whole hour is 01:00 (daylight time).
    const autumn = Date.UTC(2026, 3, 4, 15, 1);
    expect(floorLocal(autumn, 60)).toBe(Date.UTC(2026, 3, 4, 14, 0));
  });

  it('Lord Howe: the ribbon ticks 01:00 then 03:00 in spring and 01:00 then 02:00 in autumn, never 01:30', () => {
    process.env.TZ = 'Australia/Lord_Howe';
    const iso = (ts: number[]) => ts.map((x) => new Date(x).toISOString());
    expect(iso(localHourTicks(Date.UTC(2026, 9, 3, 14), Date.UTC(2026, 9, 3, 16, 1)))).toEqual(['2026-10-03T14:30:00.000Z', '2026-10-03T16:00:00.000Z']);
    // The shrunk counterexample: an hour-long window from just before 01:30 daylight time.
    const from = Date.UTC(2026, 3, 4, 14, 30) - 1;
    expect(iso(localHourTicks(from, from + HOUR + 2))).toEqual(['2026-04-04T15:30:00.000Z']);
  });
});

describe('localHourTicks', () => {
  it('names every whole local hour in (from, to), in order, and nothing else', () => {
    fc.assert(
      fc.property(zonedInstant, fc.integer({ min: 0, max: 8 * HOUR }), ({ tz, t: from }, span) => {
        process.env.TZ = tz;
        const to = from + span;
        const ticks = localHourTicks(from, to);
        const expected = [...minutesIn(from, to - 1)].filter((u) => aligned(u, 60));
        expect(ticks.map((x) => new Date(x).toISOString()), tz).toEqual(expected.map((x) => new Date(x).toISOString()));
      }),
      { numRuns: 500 },
    );
  });
});

describe('local calendar days', () => {
  it('daySlots lists every 30-minute wall boundary of the day, in order, and only that day', () => {
    fc.assert(
      fc.property(zonedInstant, ({ tz, t }) => {
        process.env.TZ = tz;
        const day = localDayStart(t);
        const slots = daySlots(day);
        const key = localDayKey(day);
        const expected = [...minutesIn(day - 1, day + 26 * HOUR)].filter((u) => u >= day && localDayKey(u) === key && aligned(u, 30));
        expect(slots).toEqual(expected);
      }),
      { numRuns: 150 },
    );
  });

  it('addLocalDays moves by whole calendar days and jumpDays lists consecutive day starts', () => {
    fc.assert(
      fc.property(zonedInstant, fc.integer({ min: -30, max: 30 }), ({ tz, t }, n) => {
        process.env.TZ = tz;
        expect(localDayDiff(addLocalDays(t, n), t)).toBe(n);
        const days = jumpDays(t);
        expect(days).toHaveLength(16);
        days.forEach((d, i) => {
          expect(localDayStart(d)).toBe(d);
          expect(localDayDiff(d, t)).toBe(i - 2);
        });
      }),
      { numRuns: 500 },
    );
  });

  it('atWallTime picks a slot of the day at or after the wall time asked for, or the last slot', () => {
    fc.assert(
      fc.property(zonedInstant, fc.integer({ min: 0, max: 24 * 60 - 1 }), ({ tz, t }, minutes) => {
        process.env.TZ = tz;
        const day = localDayStart(t);
        const slots = daySlots(day);
        const at = atWallTime(day, minutes);
        expect(slots).toContain(at);
        if (at !== slots[slots.length - 1]) expect(wallMinutes(at)).toBeGreaterThanOrEqual(minutes);
        const i = slots.indexOf(at);
        if (i > 0) expect(wallMinutes(slots[i - 1]!)).toBeLessThan(minutes);
      }),
      { numRuns: 300 },
    );
  });
});

/** Programme times as providers write them: ISO with Z or an offset, XMLTV compact, or junk. */
const timeText = fc.oneof(
  fc.integer({ min: FROM, max: TO }).map((t) => new Date(t).toISOString()),
  fc.integer({ min: FROM, max: TO }).map((t) => new Date(t).toISOString().replace(/\.\d+Z$/, '+05:45')),
  fc.integer({ min: FROM, max: TO }).map((t) => new Date(t).toISOString().replace(/[-:T]|\.\d+Z$/g, '') + ' -0330'),
  fc.string(),
  fc.constant(''),
);
const program = fc.record({ start: timeText, end: timeText }).map(({ start, end }): EpgProgram => ({ channelId: 'c', title: 't', start, end }));

describe('programme times', () => {
  it('ms reads XMLTV compact times with any offset as the same instant as Date.UTC', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1971, max: 2099 }),
        fc.integer({ min: 1, max: 12 }),
        fc.integer({ min: 1, max: 28 }),
        fc.integer({ min: 0, max: 23 }),
        fc.integer({ min: 0, max: 59 }),
        fc.integer({ min: 0, max: 59 }),
        fc.constantFrom('+', '-'),
        fc.integer({ min: 0, max: 14 }),
        fc.constantFrom(0, 15, 30, 45),
        fc.constantFrom('', ' ', ':'),
        (y, mo, d, h, mi, s, sign, oh, om, sep) => {
          const p = (n: number, w = 2) => String(n).padStart(w, '0');
          const text = `${p(y, 4)}${p(mo)}${p(d)}${p(h)}${p(mi)}${p(s)}${sep === ' ' ? ' ' : ''}${sign}${p(oh)}${sep === ':' ? ':' : ''}${p(om)}`;
          const offset = (sign === '-' ? -1 : 1) * (oh * 60 + om) * MINUTE;
          expect(ms(text)).toBe(Date.UTC(y, mo - 1, d, h, mi, s) - offset);
        },
      ),
      { numRuns: 1000 },
    );
  });

  it('ms is a finite number for any text, and the derived figures stay in range', () => {
    fc.assert(
      fc.property(program, fc.integer({ min: FROM, max: TO }), (p, now) => {
        expect(Number.isFinite(ms(p.start))).toBe(true);
        const progress = programProgress(p, now);
        expect(progress).toBeGreaterThanOrEqual(0);
        expect(progress).toBeLessThanOrEqual(1);
        expect(minutesLeft(p, now)).toBeGreaterThanOrEqual(0);
        expect(durationMinutes(p)).toBeGreaterThanOrEqual(1);
      }),
      { numRuns: 1000 },
    );
  });
});

describe('layoutBlocks', () => {
  it('lays out only valid programmes in the window, in order, without overlaps, inside the track', () => {
    fc.assert(
      fc.property(
        fc.array(program, { maxLength: 30 }),
        fc.integer({ min: FROM, max: TO }),
        fc.integer({ min: 1, max: 48 * HOUR }),
        fc.double({ min: 0.5, max: 20, noNaN: true }),
        (programs, from, span, px) => {
          const to = from + span;
          const blocks = layoutBlocks(programs, from, to, px, from);
          const trackPx = (span / MINUTE) * px;
          const eps = 1e-6 * Math.max(1, trackPx);
          let prevEnd = 0;
          for (const b of blocks) {
            expect(b.width).toBeGreaterThan(0);
            expect(b.left).toBeGreaterThanOrEqual(prevEnd - eps);
            expect(b.left + b.width).toBeLessThanOrEqual(trackPx + eps);
            prevEnd = b.left + b.width;
            const s = ms(b.program.start);
            const e = ms(b.program.end);
            expect(s > 0 && e > s && e > from && s < to).toBe(true);
          }
        },
      ),
      { numRuns: 500 },
    );
  });
});

describe('nowRestLeft', () => {
  it('rests at or before now (within its rounding to whole px) and never before the track start', () => {
    fc.assert(
      fc.property(
        zonedInstant,
        fc.integer({ min: 0, max: 24 * HOUR }),
        fc.double({ min: 0.5, max: 20, noNaN: true }),
        fc.integer({ min: -100, max: 4000 }),
        fc.integer({ min: 0, max: 200 }),
        ({ tz, t: now }, back, px, view, lead) => {
          process.env.TZ = tz;
          const from = now - back;
          const left = nowRestLeft(now, from, px, view, lead);
          expect(Number.isFinite(left)).toBe(true);
          expect(left).toBeGreaterThanOrEqual(0);
          expect(left).toBeLessThanOrEqual(Math.max(0, ((now - from) / MINUTE) * px) + 0.5);
        },
      ),
      { numRuns: 500 },
    );
  });
});
