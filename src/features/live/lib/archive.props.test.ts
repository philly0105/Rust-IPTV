import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { archiveDayCount, archiveHourSlots, dayStart } from './archive';
import { addLocalDays, canCatchUp, HOUR, ms } from './epgTime';

const ref = { sourceId: 's1', contentType: 'live' as const, itemId: '7' };

describe('archiveHourSlots props (00650d65: F-ARCHIVE-SLOTS, a catch-up day with no guide listed nothing to play)', () => {
  it('a day without guide data offers every whole hour inside the archive window, each one catch-up can play', () => {
    const run = (now: number, daysBack: number, durationHours: number) => {
      const channel = { ref, archive: { enabled: true, ...(durationHours > 0 ? { durationHours } : {}) } };
      const start = dayStart(addLocalDays(now, -daysBack));
      const end = addLocalDays(start, 1);
      const slots = archiveHourSlots(start, end, now, channel, (s) => String(s));
      const oldest = now - (durationHours > 0 ? durationHours : archiveDayCount(channel) * 24) * HOUR;
      let want = 0;
      for (let s = start; s < end && s < now; s += HOUR) if (s >= oldest) want++;
      expect(slots).toHaveLength(want);
      for (const p of slots) {
        expect(canCatchUp(p, channel, 'xtream', now)).toBe(true);
        expect(ms(p.start)).toBeGreaterThanOrEqual(start);
        expect(ms(p.end)).toBeLessThanOrEqual(end);
      }
    };
    // The concrete case: yesterday on a channel with a 5-day archive and no guide at all.
    run(Date.UTC(2026, 9, 19, 14, 30), 1, 120);
    fc.assert(
      fc.property(
        fc.integer({ min: Date.UTC(2026, 0, 1), max: Date.UTC(2027, 0, 1) }),
        fc.integer({ min: 0, max: 8 }),
        fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 24 * 8 })),
        run,
      ),
    );
  });
});
