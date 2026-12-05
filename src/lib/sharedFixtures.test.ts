/**
 * The UI and the core each carry a copy of four name rules: the base title and year of a film, whether the
 * English-only mode hides an item, the country or group tag stripped from a channel name, and the picture
 * quality a channel name gives. Both copies read the same case tables in fixtures/parity/ (this file for the
 * UI, crates/iptv-core/tests/shared_fixtures.rs for the core), so a change to one copy that the other lacks
 * fails a test.
 *
 * The tables must also hold a case for every entry of the lists the rules are built from: each colon code and
 * tag word of the title rule, each provider code, non-language prefix and category keyword of the language
 * rule, and each marker and lead word of the quality rule. An entry added to the UI's lists without a case
 * fails here, and the core test does the same for the core's lists.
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
    // Both halves of the 8K EXCLUSIVE rule stay in the table: alone it gives no quality, and a real quality
    // elsewhere in the name still counts.
    const exclusive = all.filter(([name]) => name.toUpperCase().includes('8K EXCLUSIVE'));
    expect(exclusive.some(([, q]) => q === null)).toBe(true);
    expect(exclusive.some(([, q]) => q !== null)).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Reading the UI's lists from its source
// ---------------------------------------------------------------------------------------------------------------

/** Entries the tables may leave out, each with the reason. Empty: every entry of every scanned list has a case. */
const NOT_IN_TABLE: ReadonlyMap<string, string> = new Map();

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
const asciiLower = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());

// Title: colon codes and tag words -------------------------------------------------------------------------------

interface TitleLists {
  colonCodes: string[];
  parenTags: string[];
  trailingTags: string[];
}

/** COLON_PREFIX_CODES and the alternatives of PAREN_TAG and TRAILING_QUALITY in src/lib/title.ts. */
function uiTitleLists(src: string): TitleLists {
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
function missingTitleCases(lists: TitleLists, titles: string[]): string[] {
  const missing: string[] = [];
  for (const code of lists.colonCodes.filter((c) => !NOT_IN_TABLE.has(c))) {
    if (!titles.includes(`${code}: Film`)) missing.push(`colon code ${code} ("${code}: Film")`);
  }
  const need = (list: string, alt: string, re: RegExp, shape: string) => {
    if (!NOT_IN_TABLE.has(alt) && !titles.some((t) => re.test(t))) missing.push(`${list} alternative ${alt} (${shape})`);
  };
  for (const alt of lists.parenTags) need('PAREN_TAG', alt, new RegExp(`^Film \\(\\s*(?:${alt})\\s*\\)$`, 'i'), '"Film (…)"');
  for (const alt of lists.trailingTags) need('TRAILING_QUALITY', alt, new RegExp(`^Film[\\s._|-]+(?:${alt})$`, 'i'), '"Film …"');
  return missing;
}

describe('the title table lists every colon code and tag word the UI knows', () => {
  it('the scan reads the colon codes and every tag alternative', () => {
    const src =
      "const COLON_PREFIX_CODES = new Set(\r\n  'EN LAT'.split(' '),\r\n);\r\nconst QUALITY = '4k|x26[45]|h\\\\.?26[45]|multi(?:[- ]?sub)?';\r\n" +
      'const PAREN_TAG = new RegExp(`\\\\(\\\\s*(?:${QUALITY}|a\\\\|b)\\\\s*\\\\)`, \'gi\');\r\n' +
      "const TRAILING_QUALITY = new RegExp(`[\\\\s._|-]+(?:${QUALITY}|dual)\\\\s*$`, 'i');\r\n";
    expect(uiTitleLists(src)).toEqual({
      colonCodes: ['EN', 'LAT'],
      parenTags: ['4k', 'x26[45]', 'h\\.?26[45]', 'multi(?:[- ]?sub)?', 'a\\|b'],
      trailingTags: ['4k', 'x26[45]', 'h\\.?26[45]', 'multi(?:[- ]?sub)?', 'dual'],
    });
  });

  it('reports a title rule with no case in the table', () => {
    const lists = { colonCodes: ['EN', 'LAT'], parenTags: ['4k', 'x26[45]'], trailingTags: ['hd', 'dual'] };
    expect(missingTitleCases(lists, ['EN: Film', 'Film ( 4K )', 'Film x265', 'Film.HD'])).toEqual([
      'colon code LAT ("LAT: Film")',
      'PAREN_TAG alternative x26[45] ("Film (…)")',
      'TRAILING_QUALITY alternative dual ("Film …")',
    ]);
  });

  it('covers every colon code and tag word in lib/title.ts', () => {
    const lists = uiTitleLists(source('lib', 'title.ts'));
    expect(lists.colonCodes.length, 'the scan found too few colon codes; did COLON_PREFIX_CODES move?').toBeGreaterThan(40);
    expect(lists.colonCodes).toContain('EN');
    expect(lists.parenTags.length, 'the scan found too few PAREN_TAG words; did PAREN_TAG or QUALITY move?').toBeGreaterThan(20);
    expect(lists.parenTags).toContain('4k');
    expect(lists.trailingTags.length, 'the scan found too few TRAILING_QUALITY words; did it move?').toBeGreaterThan(15);
    expect(lists.trailingTags).toContain('4k');
    expect(missingTitleCases(lists, cases<TitleCase>('title-cases.json').map(([title]) => title))).toEqual([]);
  });
});

// Language: codes, non-language prefixes and category keywords ---------------------------------------------------

interface LanguageLists {
  codes: string[];
  notLanguage: string[];
  keywords: string[];
}

/**
 * The keys of the UI's CODES table and the codes `resolve` handles itself (`upper === 'MA'`), the entries of its
 * NOT_LANGUAGE set, and every alternative of every CATEGORY_WORDS pattern.
 */
function uiLanguageLists(src: string): LanguageLists {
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
 * The codes with no title-tag or category-bracket case, the non-language prefixes with no title case, and the
 * keywords with no "Film" case in a "MOVIES …" category they match.
 */
function missingCases(lists: LanguageLists, table: LanguageCase[]): string[] {
  const has = (title: string, category: string | null) => table.some(([t, c]) => t === title && c === category);
  const missing: string[] = [];
  for (const code of lists.codes.filter((c) => !NOT_IN_TABLE.has(c))) {
    if (!has(`${code} - Film`, null)) missing.push(`${code} as a title tag ("${code} - Film")`);
    if (!has('Film', `[${code}] MOVIES`)) missing.push(`${code} in a category ("[${code}] MOVIES")`);
  }
  for (const prefix of lists.notLanguage.filter((c) => !NOT_IN_TABLE.has(c))) {
    if (!has(`${prefix} - Film`, null)) missing.push(`${prefix} as a title prefix ("${prefix} - Film")`);
  }
  for (const keyword of lists.keywords.filter((k) => !NOT_IN_TABLE.has(k))) {
    const re = new RegExp(keyword, 'i');
    if (!table.some(([t, c]) => t === 'Film' && c !== null && c.startsWith('MOVIES ') && re.test(c))) {
      missing.push(`keyword ${keyword} in a category ("Film" in "MOVIES …")`);
    }
  }
  return missing;
}

describe('the language table lists every code the UI knows', () => {
  it('the scan reads every CODES key, special code, NOT_LANGUAGE entry and keyword alternative', () => {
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
      '  const upper = code.toUpperCase();',
      "  if (upper === 'MA') {",
      "    return /\\bINDIA\\b/i.test(categoryName ?? '') ? { code: 'MA', tag: 'ml' } : { code: 'MA', tag: 'ar-MA' };",
      '  }',
      '  const entry = CODES[upper];',
      '}',
    ].join('\r\n');
    expect(uiLanguageLists(src)).toEqual({
      codes: ['EN', 'ZZ', 'MA'],
      notLanguage: ['NF', 'D+'],
      keywords: ['\\bENGLISH\\b', '\\bFRAN[CÇ]AIS\\b', '\\bQUEBEC'],
    });
  });

  it('reports a code or keyword with no case in the table', () => {
    const table: LanguageCase[] = [
      ['EN - Film', null, false],
      ['Film', '[EN] MOVIES', false],
      ['ZZ - Film', null, true],
      ['Film', 'MOVIES ENGLISH', false],
      ['Film', 'VOD - QUEBEC', true],
    ];
    const lists = { codes: ['EN', 'ZZ'], notLanguage: ['NF'], keywords: ['\\bENGLISH\\b', '\\bQUEBEC\\b'] };
    expect(missingCases(lists, table)).toEqual([
      'ZZ in a category ("[ZZ] MOVIES")',
      'NF as a title prefix ("NF - Film")',
      'keyword \\bQUEBEC\\b in a category ("Film" in "MOVIES …")',
    ]);
  });

  it('covers every code, non-language prefix and category keyword in features/vod/lib/language.ts', () => {
    const lists = uiLanguageLists(source('features', 'vod', 'lib', 'language.ts'));
    expect(lists.codes.length, 'the scan found too few CODES keys; did the table move?').toBeGreaterThan(50);
    expect(lists.codes).toContain('EN');
    expect(lists.notLanguage.length, 'the scan found too few NOT_LANGUAGE entries; did the set move?').toBeGreaterThan(10);
    expect(lists.keywords.length, 'the scan found too few category keywords; did CATEGORY_WORDS move?').toBeGreaterThan(60);
    expect(lists.keywords).toContain('\\bENGLISH\\b');
    expect(missingCases(lists, cases<LanguageCase>('language-cases.json'))).toEqual([]);
  });
});

// Quality: marker and lead words ----------------------------------------------------------------------------------

/** The words of channelQuality.ts's MARKERS and the lead words of its pair rule ("full", "ultra"). */
function uiQualityWords(src: string): { markers: string[]; leads: string[] } {
  const markers = linesBetween(src, 'const MARKERS', ']);').flatMap((l) => quoted(l.split('].map')[0] ?? ''));
  const leads = [...(/lead = w === .*/.exec(src)?.[0] ?? '').matchAll(/w === '([^']+)'/g)].map((m) => m[1] ?? '');
  return { markers, leads };
}

/** The markers with no "ESPN marker" case and the lead words with no "ESPN lead HD" case (ASCII case aside). */
function missingQualityCases(markers: string[], leads: string[], names: string[]): string[] {
  const has = (want: string) => names.some((n) => asciiLower(n) === asciiLower(want));
  const missing: string[] = [];
  for (const marker of markers.filter((m) => !NOT_IN_TABLE.has(m))) {
    if (!has(`ESPN ${marker}`)) missing.push(`marker ${marker} ("ESPN ${marker}")`);
  }
  for (const lead of leads.filter((l) => !NOT_IN_TABLE.has(l))) {
    if (!has(`ESPN ${lead} HD`)) missing.push(`lead word ${lead} ("ESPN ${lead} HD")`);
  }
  return missing;
}

describe('the quality table lists every marker the UI knows', () => {
  it('the scan reads every marker and lead word', () => {
    const src = [
      'const MARKERS = new Map<string, ChannelQuality>([',
      "  ...['sd', 'lq'].map((w) => [w, 'sd'] as const),",
      "  ...['uhd', 'ᴜʜᴅ'].map((w) => [w, 'uhd'] as const),",
      ']);',
      "    lead = w === 'full' ? 'fhd' : null;",
    ].join('\r\n');
    expect(uiQualityWords(src)).toEqual({ markers: ['sd', 'lq', 'uhd', 'ᴜʜᴅ'], leads: ['full'] });
  });

  it('reports a quality word with no case in the table', () => {
    expect(missingQualityCases(['lq', '720p', 'ᴜʜᴅ'], ['full', 'ultra'], ['ESPN LQ', 'ESPN ᴜʜᴅ', 'ESPN Full HD'])).toEqual([
      'marker 720p ("ESPN 720p")',
      'lead word ultra ("ESPN ultra HD")',
    ]);
  });

  it('covers every marker and lead word in lib/channelQuality.ts', () => {
    const { markers, leads } = uiQualityWords(source('lib', 'channelQuality.ts'));
    expect(markers.length, 'the scan found too few MARKERS words; did MARKERS move?').toBeGreaterThan(20);
    expect(markers).toContain('hd');
    expect(leads, 'the scan found no lead words; did the "full"/"ultra" rule move?').toContain('full');
    expect(missingQualityCases(markers, leads, cases<QualityCase>('quality-cases.json').map(([name]) => name))).toEqual([]);
  });
});
