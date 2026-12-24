/**
 * Laying a provider's guide over XMLTV (`mergePrograms`): the mini guide's catch-up table (up to 14
 * days of an Xtream channel), a Stalker portal's guide of one channel and the /epg grid's rows.
 * `pnpm vitest bench --run src/features/live/test/epgMerge.bench.ts`.
 */
import { bench, describe } from 'vitest';

import { mergePrograms } from '../lib/epgMerge';
import { mergeProgramsBefore } from './epgMergeBefore';
import { schedules } from './epgSchedules';

for (const n of [300, 1_344, 5_000]) {
  const { primary, secondary } = schedules(n);
  describe(`mergePrograms, ${n.toLocaleString('en')} + ${n.toLocaleString('en')} programmes`, () => {
    bench('provider over XMLTV, every primary programme per secondary one (before)', () => {
      mergeProgramsBefore(primary, secondary);
    });
    bench('provider over XMLTV', () => {
      mergePrograms(primary, secondary);
    });
  });
}
