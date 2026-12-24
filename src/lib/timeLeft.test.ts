/** "48m", "1h 48m left": whole minutes, never under one, in every language's own words. */

import i18next from 'i18next';
import { describe, expect, it } from 'vitest';

import commonDe from '@/i18n/de/common.json';
import vodDe from '@/i18n/de/vod.json';
import common from '@/i18n/en/common.json';
import vod from '@/i18n/en/vod.json';

import { minutesText, timeLeftText } from './timeLeft';

const i18n = i18next.createInstance();
await i18n.init({ lng: 'en', ns: ['common', 'vod'], defaultNS: 'common', resources: { en: { common, vod }, de: { common: commonDe, vod: vodDe } }, interpolation: { escapeValue: false } });
const en = i18n.getFixedT('en');
const de = i18n.getFixedT('de');

describe('minutesText', () => {
  it.each([
    [48, '48m'],
    [60, '1h'],
    [108, '1h 48m'],
    [0, '1m'],
    [0.2, '1m'],
    [-5, '1m'],
    [59.6, '1h'],
    [120, '2h'],
  ])('%s minutes', (minutes, text) => {
    expect(minutesText(minutes, en, 'en')).toBe(text);
  });
});

describe('timeLeftText', () => {
  it('says how long is left, in the language of the app', () => {
    expect(timeLeftText(19, en, 'en')).toBe('19m left');
    expect(timeLeftText(0, en, 'en')).toBe('1m left');
    const german = timeLeftText(108, de, 'de');
    expect(german).toContain('1');
    expect(german).toContain('48');
    expect(german).not.toContain('left');
  });
});
