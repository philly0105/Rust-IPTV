/**
 * The UI and the core each carry a copy of four name rules (a film's base title and year, the English-only verdict,
 * the channel tag strip and the channel quality), so both must give the answers in the shared tables in
 * fixtures/parity/; crates/iptv-core/tests/shared_fixtures.rs checks the core. The scans fail when a list in the UI
 * gains an entry the tables have no case for, so a change to one copy cannot go unnoticed by the other.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { isNonEnglish } from '@/features/vod/lib/language';
import { stripCountryPrefix } from '@/lib/channelName';
import { channelQuality } from '@/lib/channelQuality';
import { baseTitle } from '@/lib/title';

const root = join(__dirname, '..', '..');

function cases<T>(file: string): T[] {
  const table = JSON.parse(readFileSync(join(root, 'fixtures', 'parity', file), 'utf8')) as { cases: T[] };
  expect(table.cases.length, `fixtures/parity/${file} has no cases`).toBeGreaterThan(0);
  return table.cases;
}

function source(...path: string[]): string {
  return readFileSync(join(root, 'src', ...path), 'utf8');
}

type TitleCase = [title: string, base: string, year: number | null];
type LanguageCase = [title: string, category: string | null, hidden: boolean];
type QualityCase = [name: string, quality: string | null];

describe('the UI gives the same answers as the core on the shared case tables', () => {
  it('baseTitle gives the shared base title and year', () => {
    const wrong = cases<TitleCase>('title-cases.json')
      .map(([title, base, year]) => ({ title, want: [base, year], got: [baseTitle(title).title, baseTitle(title).year ?? null] }))
      .filter(({ want, got }) => want[0] !== got[0] || want[1] !== got[1]);
    expect(wrong).toEqual([]);
  });

  it('isNonEnglish gives the shared answer for every tag and category', () => {
    const wrong = cases<LanguageCase>('language-cases.json')
      .map(([title, category, want]) => ({ title, category, want, got: isNonEnglish(title, category ?? undefined) }))
      .filter(({ want, got }) => want !== got);
    expect(wrong).toEqual([]);
  });

  it('stripCountryPrefix strips the shared tags', () => {
    const wrong = cases<[string, string]>('country-prefix-cases.json')
      .map(([name, want]) => ({ name, want, got: stripCountryPrefix(name) }))
      .filter(({ want, got }) => want !== got);
    expect(wrong).toEqual([]);
  });

  it('channelQuality reads the shared quality from a channel name, skipping an 8K right before EXCLUSIVE', () => {
    const all = cases<QualityCase>('quality-cases.json');
    const wrong = all.map(([name, want]) => ({ name, want, got: channelQuality(name) })).filter(({ want, got }) => want !== got);
    expect(wrong).toEqual([]);
    // The table keeps both halves of the 8K EXCLUSIVE rule, which no list scan covers: alone it gives no quality,
    // and a real quality elsewhere in the name still counts.
    const exclusive = all.filter(([name]) => name.toUpperCase().includes('8K EXCLUSIVE'));
    expect(exclusive.some(([, q]) => q === null)).toBe(true);
    expect(exclusive.some(([, q]) => q !== null)).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Reading the UI's lists from its source
// ---------------------------------------------------------------------------------------------------------------

/** The lines of `src` after the first one holding `start`, up to the next one holding `end`. */
function linesBetween(src: string, start: string, end: string): string[] {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const from = lines.findIndex((l) => l.includes(start));
  if (from < 0) return [];
  const to = lines.findIndex((l, i) => i > from && l.includes(end));
  return lines.slice(from + 1, to < 0 ? lines.length : to);
}

/** The regex `s` split at its top-level `|`, up to a `)` that closes a group opened before `s`. */
function alternatives(s: string): string[] {
  const out: string[] = [];
  let cur = '';
  let depth = 0;
  let inClass = false;
  for (let i = 0; i < s.length; i++) {
    let c = s[i]!;
    if (c === '\\') c += s[++i] ?? '';
    else if (inClass) inClass = c !== ']';
    else if (c === '[') inClass = true;
    else if (c === '(') depth++;
    else if (c === ')') {
      if (depth === 0) break;
      depth--;
    } else if (c === '|' && depth === 0) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += c;
  }
  out.push(cur);
  return out;
}

/** The alternatives of the first `(?:…)` group of `pattern`. */
function groupAlternatives(pattern: string): string[] {
  const i = pattern.indexOf('(?:');
  return i < 0 ? [] : alternatives(pattern.slice(i + 3));
}

/** The single-quoted strings in `text`. */
const quoted = (text: string) => [...text.matchAll(/'([^']+)'/g)].map((m) => m[1] ?? '');

// Title: colon codes and tag words -------------------------------------------------------------------------------

/** COLON_PREFIX_CODES and the alternatives of PAREN_TAG and TRAILING_QUALITY in the title rule source `src`. */
function uiTitleLists(src: string) {
  const unescape = (s: string) => s.replace(/\\\\/g, '\\');
  const quality = unescape(/const QUALITY = '([^']*)'/.exec(src)?.[1] ?? '');
  const pattern = (name: string) =>
    unescape(new RegExp(`const ${name} = new RegExp\\(\`([^\`]*)\``).exec(src)?.[1] ?? '').replace('${QUALITY}', () => quality);
  return {
    colonCodes: (/const COLON_PREFIX_CODES = new Set\(\s*'([^']*)'/.exec(src)?.[1] ?? '').split(' ').filter(Boolean),
    parenTags: groupAlternatives(pattern('PAREN_TAG')),
    trailingTags: groupAlternatives(pattern('TRAILING_QUALITY')),
  };
}

/** The colon codes with no "XX: Film" case, and the tag alternatives with no "Film (tag)" or "Film tag" case. */
function missingTitleCases(src: string, titles: string[]): string[] {
  const { colonCodes, parenTags, trailingTags } = uiTitleLists(src);
  const missing = colonCodes.filter((code) => !titles.includes(`${code}: Film`)).map((code) => `colon code ${code}`);
  const need = (list: string, alts: string[], shape: (alt: string) => string) => {
    for (const alt of alts) {
      const re = new RegExp(shape(alt), 'i');
      if (!titles.some((t) => re.test(t))) missing.push(`${list} alternative ${alt}`);
    }
  };
  need('PAREN_TAG', parenTags, (alt) => `^Film \\(\\s*(?:${alt})\\s*\\)$`);
  need('TRAILING_QUALITY', trailingTags, (alt) => `^Film[\\s._|-]+(?:${alt})$`);
  return missing;
}

describe('the title table covers every colon code and tag word in lib/title.ts', () => {
  it('reports a title rule with no case in the table', () => {
    const src =
      "const COLON_PREFIX_CODES = new Set(\r\n  'EN LAT'.split(' '),\r\n);\r\nconst QUALITY = '4k|x26[45]|h\\\\.?26[45]|multi(?:[- ]?sub)?';\r\n" +
      'const PAREN_TAG = new RegExp(`\\\\(\\\\s*(?:${QUALITY}|a\\\\|b)\\\\s*\\\\)`, \'gi\');\r\n' +
      "const TRAILING_QUALITY = new RegExp(`[\\\\s._|-]+(?:${QUALITY}|dual)\\\\s*$`, 'i');\r\n";
    const titles = ['EN: Film', 'Film ( 4K )', 'Film (x265)', 'Film (H.264)', 'Film.4K', 'Film x264', 'Film H264', 'Film MULTI-SUB'];
    expect(missingTitleCases(src, titles)).toEqual([
      'colon code LAT',
      'PAREN_TAG alternative multi(?:[- ]?sub)?',
      'PAREN_TAG alternative a\\|b',
      'TRAILING_QUALITY alternative dual',
    ]);
  });

  it('covers every colon code and tag word in lib/title.ts', () => {
    const src = source('lib', 'title.ts');
    const { colonCodes, parenTags, trailingTags } = uiTitleLists(src);
    expect([colonCodes.length > 40, parenTags.length > 20, trailingTags.length > 15], 'the scan lost its lists').not.toContain(false);
    expect(missingTitleCases(src, cases<TitleCase>('title-cases.json').map(([title]) => title))).toEqual([]);
  });
});

// Language: codes, non-language prefixes and category keywords ---------------------------------------------------

/**
 * The keys of the UI's CODES table and the codes `resolve` handles itself (`upper === 'MA'`), the entries of its
 * NOT_LANGUAGE set, and every alternative of every CATEGORY_WORDS pattern.
 */
function uiLanguageLists(src: string) {
  const codes = linesBetween(src, 'const CODES', '};').flatMap((l) => /^\s*'?([A-Z0-9+]+)'?:/.exec(l)?.slice(1) ?? []);
  for (const l of linesBetween(src, 'function resolve(', 'CODES[upper]')) codes.push(...[...l.matchAll(/upper === '([^']+)'/g)].map((m) => m[1] ?? ''));
  const set = src.replace(/\r\n/g, '\n').split('\n').find((l) => l.startsWith('const NOT_LANGUAGE')) ?? '';
  const keywords = linesBetween(src, 'const CATEGORY_WORDS', '];').flatMap((l) => {
    const pattern = /^\s*\[\/(.*)\/i, '[^']*'\],?$/.exec(l)?.[1];
    return pattern ? alternatives(pattern) : [];
  });
  return { codes, notLanguage: quoted(set), keywords };
}

/**
 * The codes with no "XX - Film" or "[XX] MOVIES" case, the non-language prefixes with no "XX - Film" case, and the
 * keywords with no "Film" case in a "MOVIES …" category they match.
 */
function missingLanguageCases(src: string, table: LanguageCase[]): string[] {
  const { codes, notLanguage, keywords } = uiLanguageLists(src);
  const has = (title: string, category: string | null) => table.some(([t, c]) => t === title && c === category);
  const missing: string[] = [];
  for (const code of codes) {
    if (!has(`${code} - Film`, null)) missing.push(`${code} as a title tag`);
    if (!has('Film', `[${code}] MOVIES`)) missing.push(`${code} in a category`);
  }
  for (const prefix of notLanguage) {
    if (!has(`${prefix} - Film`, null)) missing.push(`${prefix} as a title prefix`);
  }
  for (const keyword of keywords) {
    const re = new RegExp(keyword, 'i');
    if (!table.some(([t, c]) => t === 'Film' && c !== null && c.startsWith('MOVIES ') && re.test(c))) missing.push(`keyword ${keyword}`);
  }
  return missing;
}

describe('the language table covers every code, prefix and keyword in features/vod/lib/language.ts', () => {
  it('reports a code or keyword with no case in the table', () => {
    const src = [
      'const CODES: Record<string, Entry> = {',
      "  EN: { tag: 'en' },",
      "  ZZ: { group: 'x' },",
      '};',
      "const NOT_LANGUAGE = new Set(['NF', 'D+']);",
      'const CATEGORY_WORDS: [RegExp, string][] = [',
      "  [/\\bENGLISH\\b/i, 'EN'],",
      "  [/\\bFRAN[CÇ]AIS\\b|\\bQUEBEC/i, 'FR'],",
      '];',
      'function resolve(code: string, categoryName: string | undefined): ItemLanguage | undefined {',
      "  if (upper === 'MA') {",
      "    return { code: 'MA', tag: 'ar-MA' };",
      '  }',
      '  const entry = CODES[upper];',
      '}',
    ].join('\r\n');
    const table: LanguageCase[] = [
      ['EN - Film', null, false],
      ['Film', '[EN] MOVIES', false],
      ['ZZ - Film', null, true],
      ['MA - Film', null, true],
      ['Film', '[MA] MOVIES', true],
      ['D+ - Film', null, false],
      ['Film', 'MOVIES ENGLISH', false],
      ['Film', 'MOVIES FRANÇAIS', true],
      ['Film', 'VOD - QUEBEC', true],
    ];
    expect(missingLanguageCases(src, table)).toEqual(['ZZ in a category', 'NF as a title prefix', 'keyword \\bQUEBEC']);
  });

  it('covers every code, non-language prefix and category keyword in features/vod/lib/language.ts', () => {
    const src = source('features', 'vod', 'lib', 'language.ts');
    const { codes, notLanguage, keywords } = uiLanguageLists(src);
    expect([codes.length > 50, codes.includes('MA'), notLanguage.length > 10, keywords.length > 60], 'the scan lost its lists').not.toContain(false);
    expect(missingLanguageCases(src, cases<LanguageCase>('language-cases.json'))).toEqual([]);
  });
});

// Quality: marker and lead words ----------------------------------------------------------------------------------

/** The words of channelQuality.ts's MARKERS and the lead words of its pair rule ("full", "ultra"). */
function uiQualityWords(src: string): { markers: string[]; leads: string[] } {
  const markers = linesBetween(src, 'const MARKERS', ']);').flatMap((l) => quoted(l.split('].map')[0] ?? ''));
  const leads = [...(/lead = w === .*/.exec(src)?.[0] ?? '').matchAll(/w === '([^']+)'/g)].map((m) => m[1] ?? '');
  return { markers, leads };
}

/** The markers with no "ESPN marker" case and the lead words with no "ESPN lead HD" case (case aside). */
function missingQualityCases(src: string, names: string[]): string[] {
  const { markers, leads } = uiQualityWords(src);
  const has = (want: string) => names.some((n) => n.toLowerCase() === want.toLowerCase());
  return [
    ...markers.filter((m) => !has(`ESPN ${m}`)).map((m) => `marker ${m}`),
    ...leads.filter((l) => !has(`ESPN ${l} HD`)).map((l) => `lead word ${l}`),
  ];
}

describe('the quality table covers every marker and lead word in lib/channelQuality.ts', () => {
  it('reports a quality word with no case in the table', () => {
    const src = [
      'const MARKERS = new Map<string, ChannelQuality>([',
      "  ...['sd', '720p'].map((w) => [w, 'sd'] as const),",
      "  ...['uhd', 'ᴜʜᴅ'].map((w) => [w, 'uhd'] as const),",
      ']);',
      "    lead = w === 'full' ? 'fhd' : w === 'ultra' ? 'uhd' : null;",
    ].join('\r\n');
    expect(missingQualityCases(src, ['ESPN SD', 'ESPN ᴜʜᴅ', 'ESPN uhd', 'ESPN Full HD'])).toEqual(['marker 720p', 'lead word ultra']);
  });

  it('covers every marker and lead word in lib/channelQuality.ts', () => {
    const src = source('lib', 'channelQuality.ts');
    const { markers, leads } = uiQualityWords(src);
    expect([markers.length > 20, leads.length >= 2], 'the scan lost its words').not.toContain(false);
    expect(missingQualityCases(src, cases<QualityCase>('quality-cases.json').map(([name]) => name))).toEqual([]);
  });
});
