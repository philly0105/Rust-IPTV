// When a game starts, in words short enough to stand whole on its card and in the line of games, in every language.
import i18next from 'i18next';
import { describe, expect, it } from 'vitest';

import { formatClock } from '@/features/live/lib/epgTime';
import { LANGUAGES } from '@/i18n/languages';
import { dateTimeFormat, intlLocale } from '@/lib/intl';

import { startLabel } from '../lib/say';
import { game } from './harness';

const texts = import.meta.glob<Record<string, string>>('../../../i18n/*/sports.json', { eager: true, import: 'default' });
const i18n = i18next.createInstance();
void i18n.init({
  lng: 'en',
  fallbackLng: false,
  ns: ['sports'],
  defaultNS: 'sports',
  resources: Object.fromEntries(Object.entries(texts).map(([path, sports]) => [path.split('/').at(-2)!, { sports }])),
  interpolation: { escapeValue: false },
});
const codes = LANGUAGES.map((l) => l.code);
const say = (g: Parameters<typeof startLabel>[0], lang: string) => startLabel(g, lang, i18n.getFixedT(lang, 'sports') as never);
/** Every space alike: those a line does not break at read the same. */
const flat = (text: string) => text.replace(/\s/g, ' ');

/** A quarter past two at night on 24 October where the tests run, a game of the evening before in the East. */
const NIGHT = new Date(2026, 9, 24, 2, 15).getTime();
const late = game('1', { startMs: NIGHT, etDate: '2026-10-23' });
const same = game('2', { startMs: NIGHT, etDate: '2026-10-24' });

describe('when a game starts', () => {
  it('is its time, on its own Eastern day', () => {
    expect(flat(say(same, 'en'))).toBe('2:15 AM');
    expect(say({ ...same, timeValid: false }, 'en')).toBe('TBD');
  });

  it('has the weekday in front where it falls on the next day, and no date', () => {
    expect(flat(say(late, 'en'))).toBe('Sat, 2:15 AM');
    expect(flat(say(late, 'de'))).toMatch(/^Sa\.?, 0?2:15$/);
  });

  it.each(codes)('stays short in %s, and breaks between the day and the time only', (lang) => {
    const label = say(late, lang);
    const day = flat(dateTimeFormat(intlLocale(lang), { weekday: 'short' }).format(NIGHT));
    const time = flat(formatClock(NIGHT, lang));
    const [first, second, ...more] = label.split(' ');
    expect(more, JSON.stringify(label)).toEqual([]);
    expect(flat(first!)).toContain(day);
    expect(flat(second!)).toBe(time);
    // The date is on the page's day strip. About a hundred pixels at the size of a card.
    expect(label).not.toContain('24');
    expect(label.length, label).toBeLessThanOrEqual(17);
  });
});
