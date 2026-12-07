import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { LANGUAGES } from '@/i18n/languages';

import { formatList, intlLocale } from './intl';

const supported = (tag: string) => {
  try {
    return Intl.NumberFormat.supportedLocalesOf(tag).length > 0;
  } catch {
    return false;
  }
};

/** The language each app code should format in: its own, or a stated stand-in when the runtime has no data. */
const EXPECTED_BASE: Readonly<Record<string, readonly string[]>> = { ary: ['ar'], by: ['be', 'ru'], zh: ['zh'], zhtw: ['zh'] };

describe('intlLocale props (3aaab01d: F-INTL-LOCALE, Intl got app codes it does not know)', () => {
  it('every app language, and any other string, gives a tag Intl has data for, in that language', () => {
    const run = (lang: string) => {
      const tag = intlLocale(lang);
      expect(supported(tag)).toBe(true);
      const known = LANGUAGES.find((l) => l.code === lang);
      if (known) {
        const want = EXPECTED_BASE[lang] ?? [known.bcp47.split('-')[0]];
        expect(want).toContain(tag.split('-')[0]);
      }
    };
    // The concrete case: Moroccan Arabic has no CLDR data, so Intl fell back to the machine's locale.
    run('ary');
    run('by');
    // Found by this test at HEAD: a name on Object.prototype read the inherited method as a tag and threw.
    run('valueOf');
    run('constructor');
    fc.assert(fc.property(fc.oneof(fc.constantFrom(...LANGUAGES.map((l) => l.code)), fc.string({ maxLength: 12 })), run));
  });
});

describe('formatList props (3aaab01d: F-INTL-LOCALE, lists were joined with an English comma in every language)', () => {
  it('Japanese and Chinese lists join with the ideographic comma, never ", "', () => {
    const word = fc.stringMatching(/^[a-z]{1,8}$/);
    const run = (lang: string, items: string[]) => {
      const out = formatList(items, lang);
      expect(out).not.toContain(', ');
      expect(out).toContain('、');
      for (const item of items) expect(out).toContain(item);
    };
    run('ja', ['Action', 'Drama', 'Comedy']);
    fc.assert(fc.property(fc.constantFrom('ja', 'zh', 'zhtw'), fc.array(word, { minLength: 3, maxLength: 6 }), run));
  });
});
