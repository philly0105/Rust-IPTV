/**
 * Invented Streaming data for tests and the development gallery. Every title is made up from the
 * word lists below; service names appear only in group names. The same seed always gives the same
 * data, and artwork is inline SVG, so nothing here touches the network.
 */

import type {
  SeriesItem,
  ServiceFacet,
  ServiceGroup,
  ServiceId,
  ServiceKind,
  ServiceRow,
  ServiceSummary,
  ServiceTitle,
  StreamingSettings,
  VodItem,
} from '@/api/types';
import { DEFAULT_SETTINGS, SERVICE_IDS, SERVICE_NAMES } from '@/api/types';

const ADJECTIVES = [
  'Cobalt',
  'Saffron',
  'Juniper',
  'Thistle',
  'Brindle',
  'Tamarind',
  'Larkspur',
  'Wicker',
  'Pewter',
  'Fennel',
  'Marigold',
  'Quillon',
] as const;

const NOUNS = [
  'Foundry',
  'Almanac',
  'Causeway',
  'Hayloft',
  'Tollhouse',
  'Millpond',
  'Weathervane',
  'Bellows',
  'Quarry',
  'Meridian',
  'Orchard',
  'Signal Box',
] as const;

const GENRES = ['Drama', 'Comedy', 'Thriller', 'Mystery', 'Adventure', 'Family', 'Documentary', 'Science fiction'] as const;

const PLOTS = [
  'A retired cartographer finds a map of a town that was never built.',
  'Two rival bakers share one oven for a single winter.',
  'A night ferry crew keeps a passenger list nobody can read.',
  'An apprentice clockmaker is asked to stop every clock in the valley.',
  'Three cousins inherit a lighthouse and the debts that come with it.',
  'A radio host takes a call from a listener who lives next door.',
] as const;

/** Small deterministic generator (mulberry32): same seed, same numbers, on every machine. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(list: readonly T[], r: () => number): T {
  return list[Math.floor(r() * list.length)] ?? list[0]!;
}

/** Inline artwork: a two-tone gradient with no text, so it reads as a placeholder in any look. */
function artwork(width: number, height: number, hue: number): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="hsl(${hue} 55% 38%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360} 60% 14%)"/>` +
    `</linearGradient></defs><rect width="${width}" height="${height}" fill="url(#g)"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** The newest `added` time: titles are spread over the two years before it. */
const ADDED_UNTIL = Date.UTC(2026, 11, 1);
const TWO_YEARS_MS = 2 * 365 * 24 * 60 * 60 * 1000;

const FIXTURE_SOURCE = 'src-fixture';

/** One invented title; the index keeps names and ids unique within a seed. */
function buildTitle(index: number, r: () => number, start: { adjective: number; noun: number }, kind: ServiceKind): ServiceTitle {
  const combos = ADJECTIVES.length * NOUNS.length;
  const within = index % combos;
  const adjective = ADJECTIVES[(start.adjective + within) % ADJECTIVES.length]!;
  const noun = NOUNS[(start.noun + Math.floor(within / ADJECTIVES.length)) % NOUNS.length]!;
  const round = Math.floor(index / combos);
  const titleBase = round === 0 ? `${adjective} ${noun}` : `${adjective} ${noun} ${round + 1}`;

  const hasYear = index % 5 !== 4;
  const hasRating = index % 6 !== 5;
  const hasBackdrop = index % 3 !== 2;
  const hasPlot = index % 7 !== 6;
  const year = 2019 + Math.floor(r() * 8);
  const rating = Math.round((5 + r() * 4.4) * 10) / 10;
  const hue = Math.floor(r() * 360);
  const added = new Date(ADDED_UNTIL - Math.floor(r() * TWO_YEARS_MS)).toISOString();
  const categoryId = kind === 'movie' ? 'cat-movies' : 'cat-series';

  const item: VodItem | SeriesItem = {
    ref: { sourceId: FIXTURE_SOURCE, contentType: kind, itemId: `${kind}-${index + 1}` },
    title: hasYear ? `${titleBase} (${year})` : titleBase,
    titleBase,
    categoryId,
    categoryName: kind === 'movie' ? 'FIXTURE MOVIES' : 'FIXTURE SERIES',
    posterUrl: artwork(200, 300, hue),
    added,
    genres: [pick(GENRES, r), pick(GENRES, r)].filter((g, i, all) => all.indexOf(g) === i),
    ...(hasYear ? { year } : {}),
    ...(hasRating ? { rating } : {}),
    ...(hasBackdrop ? { backdropUrl: artwork(1280, 720, hue) } : {}),
    ...(hasPlot ? { plot: pick(PLOTS, r) } : {}),
    ...(kind === 'movie' ? { durationSeconds: (80 + Math.floor(r() * 70)) * 60, containerExtension: 'mp4' } : {}),
  };
  return { item, facets: [], copies: 1 + (index % 4 === 0 ? 1 : 0) };
}

/**
 * `count` titles, movies and series in turn. Deterministic for a seed. About one in five has no
 * year, one in six no rating, one in three no backdrop and one in seven no plot.
 */
export function makeTitles(count: number, seed = 1): ServiceTitle[] {
  const r = random(seed);
  const start = { adjective: Math.floor(r() * ADJECTIVES.length), noun: Math.floor(r() * NOUNS.length) };
  const out: ServiceTitle[] = [];
  for (let i = 0; i < count; i++) out.push(buildTitle(i, r, start, i % 2 === 0 ? 'movie' : 'series'));
  return out;
}

export interface ServiceTitleOverrides {
  /** Default 'movie'. Sets `item.ref.contentType`. */
  kind?: ServiceKind;
  /** Merged over the built item. */
  item?: Partial<VodItem>;
  facets?: ServiceFacet[];
  copies?: number;
}

/** One title with every field filled, then `overrides` on top. */
export function makeServiceTitle(overrides: ServiceTitleOverrides = {}): ServiceTitle {
  const kind = overrides.kind ?? 'movie';
  const r = random(7);
  const base = buildTitle(0, r, { adjective: 0, noun: 0 }, kind);
  return {
    item: { ...base.item, ...overrides.item },
    facets: overrides.facets ?? base.facets,
    copies: overrides.copies ?? base.copies,
  };
}

/** A `services.list` entry; counts follow the service's position so lists sort predictably. */
export function makeSummary(id: ServiceId, overrides: Partial<Omit<ServiceSummary, 'id'>> = {}): ServiceSummary {
  const rank = SERVICE_IDS.indexOf(id);
  return {
    id,
    movies: 600 - rank * 40,
    series: 300 - rank * 20,
    liveChannels: rank % 3 === 0 ? 6 : 0,
    groups: 4 + (rank % 4),
    ...overrides,
  };
}

/** One row of every form `services.rows` gives, in display order. */
export function makeRows(): ServiceRow[] {
  return [
    { id: 'new', sort: 'added', count: 412 },
    { id: 'top', sort: 'rating', count: 388 },
    { id: 'new-series', kind: 'series', sort: 'added', count: 140 },
    { id: 'new-movies', kind: 'movie', sort: 'added', count: 272 },
    { id: 'facet-kids', facet: 'kids', sort: 'added', count: 46 },
    { id: 'facet-uhd', facet: 'uhd', sort: 'added', count: 22 },
    { id: 'facet-marvel', facet: 'marvel', sort: 'added', count: 3 },
    { id: 'year-2026', year: 2026, sort: 'added', count: 58 },
    { id: 'year-2025', year: 2025, sort: 'added', count: 91 },
  ];
}

/**
 * The groups of one service: series, movie and live groups across two sources, one hidden, one left
 * out, one French and one multi-subtitle, in the order `services.groups` gives them. Disney+ also
 * gets a Marvel brand group.
 */
export function makeGroups(service: ServiceId): ServiceGroup[] {
  const name = SERVICE_NAMES[service].toUpperCase();
  const group = (g: Omit<ServiceGroup, 'excluded' | 'hidden' | 'facets'> & Partial<ServiceGroup>): ServiceGroup => ({
    facets: [],
    excluded: false,
    hidden: false,
    ...g,
  });
  const groups: ServiceGroup[] = [
    group({ sourceId: 'src1', contentType: 'series', categoryId: `${service}-s1`, name: `${name} SERIES`, itemCount: 120 }),
    group({ sourceId: 'src1', contentType: 'series', categoryId: `${service}-s2`, name: `${name} KIDS SERIES`, itemCount: 24, facets: ['kids'] }),
    group({ sourceId: 'src2', contentType: 'series', categoryId: `${service}-s3`, name: `SRS - ${name} [MULTISUB]`, itemCount: 40, lang: 'multisub' }),
    group({ sourceId: 'src1', contentType: 'movie', categoryId: `${service}-m1`, name: `${name} MOVIES`, itemCount: 260, lang: 'en' }),
    group({
      sourceId: 'src1',
      contentType: 'movie',
      categoryId: `${service}-m2`,
      name: `${name} MOVIES 4K`,
      itemCount: 30,
      facets: ['uhd'],
      excluded: true,
    }),
    group({ sourceId: 'src1', contentType: 'movie', categoryId: `${service}-m3`, name: `[FR] ${name}`, itemCount: 18, lang: 'fr' }),
    group({ sourceId: 'src2', contentType: 'movie', categoryId: `${service}-m4`, name: `${name} DOCU-MOVIES`, itemCount: 12, facets: ['docs'], hidden: true }),
  ];
  if (service === 'disney-plus') {
    groups.splice(4, 0, group({ sourceId: 'src1', contentType: 'movie', categoryId: 'marvel-m1', name: 'MARVEL MOVIES (MULTI)', itemCount: 14, facets: ['marvel'] }));
  }
  groups.push(group({ sourceId: 'src1', contentType: 'live', categoryId: `${service}-l1`, name: `US| ${name} 24/7`, itemCount: 6 }));
  return groups;
}

/** `settings.streaming` with fresh arrays, then `patch` on top. */
export function makeStreamingSettings(patch: Partial<StreamingSettings> = {}): StreamingSettings {
  const d = DEFAULT_SETTINGS.streaming;
  return {
    ...d,
    hidden: [...d.hidden],
    order: [...d.order],
    excludedGroups: [...d.excludedGroups],
    ...patch,
  };
}
