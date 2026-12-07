/**
 * Clock times take the hour form of the locale's own clock: two digits on a 24-hour clock ("08:05")
 * and no leading zero on a 12-hour one ("8:05 PM"). The guide first wrote every hour with two
 * digits ("08:30 PM"), then every hour as a bare number ("8:05" in German).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { LANGUAGES } from '@/i18n/languages';
import { intlLocale } from '@/lib/intl';

import { formatClock, formatClockZone } from './epgTime';

const at = (h: number, m: number) => new Date(2026, 9, 20, h, m).getTime();
const cycleOf = (lang: string) => new Intl.DateTimeFormat(intlLocale(lang), { hour: 'numeric' }).resolvedOptions().hourCycle;
const twentyFour = (lang: string) => ['h23', 'h24'].includes(cycleOf(lang) ?? '');
/** The hour's digits, in whatever script the locale writes them: the run before the minutes' separator. */
const hourDigits = (text: string) => /(\p{Nd}+)[^\p{Nd}\s]\s?\p{Nd}{2}(?!\p{Nd})/u.exec(text)![1]!;
const zeroOf = (lang: string) => new Intl.NumberFormat(intlLocale(lang), { useGrouping: false }).format(0);

const langs = LANGUAGES.map((l) => l.code);
const clocks24 = langs.filter(twentyFour);
const clocks12 = langs.filter((l) => !twentyFour(l));
const time = fc.record({ h: fc.integer({ min: 0, max: 23 }), m: fc.integer({ min: 0, max: 59 }) });

describe('clock hour form (property)', () => {
  it('both kinds of clock are among the app languages', () => {
    expect(clocks24.length).toBeGreaterThan(0);
    expect(clocks12).toContain('en');
  });

  it('a 24-hour clock writes the hour with two digits', () => {
    fc.assert(
      fc.property(fc.constantFrom(...clocks24), time, (lang, { h, m }) => {
        expect(hourDigits(formatClock(at(h, m), lang)), `${lang} ${h}:${m}`).toHaveLength(2);
        expect(hourDigits(formatClockZone(at(h, m), lang)), `${lang} ${h}:${m}`).toHaveLength(2);
      }),
      { examples: [['de', { h: 8, m: 5 }]] },
    );
  });

  it('a 12-hour clock writes the hour without a leading zero', () => {
    fc.assert(
      fc.property(fc.constantFrom(...clocks12), time, (lang, { h, m }) => {
        expect(hourDigits(formatClock(at(h, m), lang)).startsWith(zeroOf(lang)), `${lang} ${h}:${m}`).toBe(false);
        expect(hourDigits(formatClockZone(at(h, m), lang)).startsWith(zeroOf(lang)), `${lang} ${h}:${m}`).toBe(false);
      }),
      { examples: [['en', { h: 20, m: 30 }]] },
    );
  });
});
