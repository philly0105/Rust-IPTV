/**
 * mergePrograms as it was before its span search, kept for the bench and the property that the new one agrees.
 * It includes the later fix that keeps one programme per start instant, also with no primary guide.
 */
import type { EpgProgram } from '@/api/types';

import { isValidProgram as valid, ms } from '../lib/epgTime';

export function mergeProgramsBefore(primary: readonly EpgProgram[], secondary: readonly EpgProgram[]): EpgProgram[] {
  const main = primary.filter(valid);
  if (main.length === 0) return onePerStart(secondary.filter(valid));
  const spans = main.map((p) => [ms(p.start), ms(p.end)] as const);
  const extra: EpgProgram[] = [];
  for (const p of secondary) {
    if (!valid(p)) continue;
    const s0 = ms(p.start);
    const e0 = ms(p.end);
    let s = s0;
    let e = e0;
    for (const [ps, pe] of spans) {
      if (s >= pe || e <= ps) continue;
      if (ps <= s && pe >= e) {
        e = s;
        break;
      }
      if (ps > s) e = Math.min(e, ps);
      else s = Math.max(s, pe);
    }
    if (e - s < (e0 - s0) / 2) continue;
    extra.push(s === s0 && e === e0 ? p : { ...p, start: new Date(s).toISOString(), end: new Date(e).toISOString() });
  }
  return onePerStart([...main, ...extra]);
}

function onePerStart(list: EpgProgram[]): EpgProgram[] {
  const out = list.sort((a, b) => ms(a.start) - ms(b.start));
  return out.filter((p, i) => i === 0 || ms(p.start) !== ms(out[i - 1]!.start));
}
