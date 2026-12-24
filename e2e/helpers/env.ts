/**
 * Where the e2e servers live. playwright.config.ts starts both:
 * iptv-mock on E2E_MOCK_PORT (7290) and iptv-server on E2E_PORT (7180).
 */
export const SERVER_PORT = Number(process.env['E2E_PORT'] ?? 7180);
export const MOCK_PORT = Number(process.env['E2E_MOCK_PORT'] ?? 7290);
export const SERVER = `http://127.0.0.1:${SERVER_PORT}`;
export const MOCK = `http://127.0.0.1:${MOCK_PORT}`;

/** Mock portal coordinates (crates/iptv-mock/src/lib.rs). */
export const XTREAM = {
  serverUrl: `${MOCK}/xtream`,
  username: 'demo',
  password: 'secret',
} as const;

/** The only MAC the mock Stalker portal accepts (iptv-fixtures backup manifest, iptv-mock docs). */
export const STALKER_MAC = '00:1A:79:00:00:01';
export const STALKER = {
  portalUrl: `${MOCK}/stalker/c/`,
  macAddress: STALKER_MAC,
} as const;

export const M3U_URL = `${MOCK}/m3u/sample.m3u`;

/** Catalog facts the specs rely on (crates/iptv-mock/src/catalog.rs). */
export const MOCK_FACTS = {
  /** sample.m3u: 25 entries, one of them radio. `channelCount` is live only; radio is `radioCount`. */
  m3uChannels: 24,
  m3uRadio: 1,
  m3uGroups: ['News', 'Sports', 'Entertainment', 'Music'],
  /** Xtream live streams: 40, one of them radio (Classic FM). */
  xtreamLive: 39,
  xtreamRadio: 1,
  xtreamMovies: 30,
  xtreamSeries: 10,
  /** First Xtream movie: id 201, 60 s sample.mp4. */
  firstMovie: { id: '201', title: 'Black Harbor' },
  firstSeries: { id: '301', title: 'Harbor Lights' },
  /** sample.mp4 duration in seconds. */
  sampleMp4Seconds: 60,
} as const;

/**
 * The mock's two streaming accounts (crates/iptv-mock/src/services.rs): `streamer` serves movie,
 * series and live groups named after the twelve services plus a few look-alikes, `streamer2` four
 * multi-subtitle groups that repeat some of its titles under other ids.
 */
export const XTREAM_STREAMER = {
  serverUrl: `${MOCK}/xtream`,
  username: 'streamer',
  password: 'secret',
} as const;
export const XTREAM_STREAMER2 = {
  serverUrl: `${MOCK}/xtream`,
  username: 'streamer2',
  password: 'secret',
} as const;

/**
 * Distinct titles under each language scope. `englishOnly` is what a tab shows with English only on
 * or with its language menu on English: English, untagged and multi-subtitle groups. `en` leaves
 * the multi-subtitle groups out too; no tab shows that scope, the mock's tests pin it.
 */
export interface ScopedCount {
  en: number;
  englishOnly: number;
  all: number;
}

export interface ServiceFact {
  /** Distinct movies and series with both streaming accounts added. */
  movies: ScopedCount;
  series: ScopedCount;
  /** The same with `streamer` alone. */
  streamerMovies: ScopedCount;
  streamerSeries: ScopedCount;
  /** Channels in the service's live groups. */
  liveChannels: number;
  /** Groups of any kind matched to the service, with both accounts. */
  groups: number;
}

const same = (n: number): ScopedCount => ({ en: n, englishOnly: n, all: n });
const plain = (movies: number, series: number, liveChannels: number, groups: number): ServiceFact => ({
  movies: same(movies),
  series: same(series),
  streamerMovies: same(movies),
  streamerSeries: same(series),
  liveChannels,
  groups,
});

/**
 * What each service holds on the mock, copied from `SERVICE_TOTALS` in
 * crates/iptv-mock/src/services.rs, whose own tests pin it. Keys are in SERVICE_IDS order.
 */
export const SERVICE_FACTS = {
  netflix: {
    movies: { en: 80, englishOnly: 84, all: 88 },
    series: { en: 66, englishOnly: 69, all: 72 },
    streamerMovies: { en: 80, englishOnly: 80, all: 84 },
    streamerSeries: { en: 66, englishOnly: 66, all: 69 },
    liveChannels: 6,
    groups: 15,
  },
  'disney-plus': plain(52, 40, 4, 8),
  'apple-tv-plus': plain(20, 20, 0, 3),
  'prime-video': plain(36, 24, 0, 3),
  'hbo-max': plain(16, 20, 0, 2),
  hulu: plain(0, 18, 0, 1),
  'paramount-plus': plain(0, 16, 0, 1),
  peacock: plain(0, 14, 4, 2),
  showtime: plain(8, 10, 0, 2),
  'discovery-plus': plain(6, 14, 0, 2),
  crunchyroll: {
    movies: same(0),
    series: { en: 0, englishOnly: 16, all: 16 },
    streamerMovies: same(0),
    streamerSeries: { en: 0, englishOnly: 16, all: 16 },
    liveChannels: 0,
    groups: 1,
  },
  viaplay: plain(14, 12, 0, 2),
} as const satisfies Record<string, ServiceFact>;

/**
 * Groups on `streamer` that look like a service but belong to none; no tab may count them.
 * `[FR] NETFLIX` and `SRS - NETFLIX [FR]` are Netflix's French groups (titles prefixed `FR - `).
 */
export const STREAMER_LOOK_ALIKES = ['PARAMOUNT PICTURES', 'UNIVERSAL', 'TURKISH ATV SERIES', 'PAKISTAN DRAMA', 'US| ROKU ᴿᴬᵂ ⁶⁰ᶠᵖˢ'] as const;
