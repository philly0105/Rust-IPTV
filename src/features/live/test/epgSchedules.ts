/** Two guides of one channel for the mergePrograms bench and its properties. */
import type { EpgProgram } from '@/api/types';

import { MINUTE } from '../lib/epgTime';

const T0 = Date.UTC(2026, 10, 1, 0, 0, 0);
const iso = (t: number) => new Date(t).toISOString();

/**
 * `n` provider programmes of 15 to 45 minutes back to back, with a gap after every tenth, and `n`
 * XMLTV programmes over the same days that disagree with them by a few minutes: some graze a
 * provider programme, some fall in its gaps, some are covered.
 */
export function schedules(n: number): { primary: EpgProgram[]; secondary: EpgProgram[] } {
  const primary: EpgProgram[] = [];
  let t = T0;
  for (let i = 0; i < n; i++) {
    const len = (15 + ((i * 7) % 31)) * MINUTE;
    primary.push({ channelId: 'c', title: `P${i}`, start: iso(t), end: iso(t + len) });
    t += len + (i % 10 === 9 ? 40 * MINUTE : 0);
  }
  const secondary: EpgProgram[] = [];
  t = T0 - 3 * MINUTE;
  const span = (t - T0 + (Date.parse(primary[n - 1]!.end) - T0)) / n;
  for (let i = 0; i < n; i++) {
    const len = Math.max(5 * MINUTE, Math.round(span + (((i * 13) % 11) - 5) * MINUTE));
    secondary.push({ channelId: 'c', title: `X${i}`, start: iso(t), end: iso(t + len) });
    t += len;
  }
  return { primary, secondary };
}
