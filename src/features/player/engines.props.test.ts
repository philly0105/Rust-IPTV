import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';

import { applyLanguage, i18n } from '@/i18n';
import { intlLocale } from '@/lib/intl';

import { trackLanguageName } from './engines';

afterEach(async () => {
  await applyLanguage('en');
});

const APP_LANGS = ['de', 'fr', 'es', 'it', 'ja', 'ru', 'pl', 'nl', 'tr'] as const;
const TRACK_LANGS = ['en', 'de', 'fr', 'es', 'it', 'ja', 'ar', 'ru', 'zh', 'ko', 'pt'] as const;

describe('trackLanguageName props (3aaab01d: F-INTL-LOCALE, track languages were named in the OS language)', () => {
  it("names a track's language in the app's language", async () => {
    const run = async (app: string, track: string) => {
      await i18n.changeLanguage(app);
      expect(trackLanguageName(track)).toBe(new Intl.DisplayNames(intlLocale(app), { type: 'language' }).of(track));
    };
    // The concrete case: a French track in the German UI reads "Französisch", not "French".
    await run('de', 'fr');
    await fc.assert(fc.asyncProperty(fc.constantFrom(...APP_LANGS), fc.constantFrom(...TRACK_LANGS), run), { numRuns: 40 });
  });
});
