import { expect, type APIRequestContext, type Page, type Request } from '@playwright/test';

import type { Category, Channel, CustomList, Download, GuideSearchHit, ItemRef, Page as RpcPage, SeriesItem, VodItem } from '../../src/api/types';
import { ensureSource, resetApp, rpc } from './api';
import { MOCK, MOCK_FACTS, XTREAM } from './env';
import { answerEspn } from './espn';
import { fullWindow } from './ui';

/**
 * Every page of the app, with something on it, for the specs that look at all of them: accessibility, the
 * themes, left to right and right to left. A page the app gains goes in here once and is checked everywhere.
 */
export interface Screen {
  /** What a finding calls it. */
  name: string;
  path: string;
  /** Choices the app keeps in localStorage, there before the page opens and gone after it. */
  stored?: Readonly<Record<string, string>>;
  /** Presses what leads there and waits for what the page is about. Without words: the app may speak any language. */
  ready(page: Page): Promise<unknown>;
  /** The way there on a phone, where it is another one. */
  onPhone?(page: Page): Promise<unknown>;
  /** Puts away what would follow to the next page. */
  leave?(page: Page): Promise<unknown>;
  /** Comes up under a resting mouse or by a key, so a phone has none. */
  desktop?: boolean;
}

export interface Filled {
  sourceId: string;
  /** Three channels, on Home too. */
  listId: string;
  /** A group of channels. */
  groupId: string;
  /** Live channels, by number. */
  channels: readonly Channel[];
  /** A channel the provider keeps an archive for. */
  archived: Channel;
}

const DAY = 24 * 3600_000;

/** The browser's local day, `YYYY-MM-DD`. */
function localDay(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** A fresh app with one source, and someone's use of it: favorites, a history, half-watched titles, a list and so on. */
export async function fillApp(request: APIRequestContext, name: string): Promise<Filled> {
  await resetApp(request);
  for (const l of await rpc<CustomList[]>(request, 'lists.list')) await rpc(request, 'lists.remove', { id: l.id });
  const sourceId = (await ensureSource(request, 'xtream', name)).id;
  const query = { offset: 0, limit: 200, sort: 'number', dir: 'asc' };
  const channels = (await rpc<RpcPage<Channel>>(request, 'catalog.channels', { sourceId, query })).items.filter((c) => !c.isRadio);
  const movies = (await rpc<RpcPage<VodItem>>(request, 'catalog.movies', { sourceId, query: { offset: 0, limit: 12 } })).items;
  const shows = (await rpc<RpcPage<SeriesItem>>(request, 'catalog.series', { sourceId, query: { offset: 0, limit: 8 } })).items;
  const groups = await rpc<Category[]>(request, 'catalog.categories', { sourceId, contentType: 'live' });
  const archived = channels.find((c) => c.archive);
  if (!archived || !groups[0]) throw new Error('the sample portal has no channel with an archive, or no groups');

  const of = (c: Channel) => ({ ref: c.ref, snapshot: { title: c.name, contentType: c.ref.contentType, ...(c.logoUrl ? { posterUrl: c.logoUrl } : {}) } });
  const title = (v: VodItem | SeriesItem) => ({ ref: v.ref, snapshot: { title: v.title, contentType: v.ref.contentType, ...(v.posterUrl ? { posterUrl: v.posterUrl } : {}) } });
  for (const item of [...channels.slice(0, 4).map(of), ...movies.slice(0, 2).map(title), title(shows[0]!)]) await rpc(request, 'favorites.toggle', item);
  for (const item of [...movies.slice(2, 6).map(title), ...shows.slice(1, 3).map(title)]) await rpc(request, 'watchlist.toggle', item);
  const seen = [of(channels[5]!), title(movies[6]!), of(channels[14]!), title(shows[0]!), of(channels[26]!), of(channels[1]!)];
  for (const [i, item] of seen.entries()) await rpc(request, 'recent.add', { ...item, viewedAt: new Date(Date.now() - (i * DAY) / 2).toISOString() });
  await rpc(request, 'positions.set', { ...title(movies[7]!), positionSeconds: 1500, durationSeconds: 5400 });
  await rpc(request, 'positions.set', { ...title(movies[8]!), positionSeconds: 600, durationSeconds: 6000 });
  const show: ItemRef = { sourceId, contentType: 'series', itemId: MOCK_FACTS.firstSeries.id };
  await rpc(request, 'positions.set', { ref: show, episodeId: '3001', positionSeconds: 700, durationSeconds: 2700, snapshot: { title: MOCK_FACTS.firstSeries.title, subtitle: 'S01E01', contentType: 'series' } });
  const list = await rpc<CustomList>(request, 'lists.create', { name: 'Weekend', items: channels.slice(8, 11).map(of) });
  await rpc(request, 'lists.update', { id: list.id, onDashboard: true });
  await rpc(request, 'channels.setHidden', { refs: [channels[7]!.ref], hidden: true });
  // The core takes at most 300 s per call.
  for (const [c, times] of [[channels[0]!, 6], [channels[1]!, 3]] as const) for (let i = 0; i < times; i++) await rpc(request, 'stats.record', { ref: c.ref, title: c.name, seconds: 300, day: localDay() });
  await rpc(request, 'stats.record', { ref: movies[7]!.ref, title: movies[7]!.title, seconds: 300, day: localDay() });
  const start = Date.now() + DAY;
  await rpc(request, 'reminders.add', { ref: channels[0]!.ref, channelName: channels[0]!.name, title: 'Tomorrow at this time', start: new Date(start).toISOString(), end: new Date(start + DAY / 48).toISOString() });
  await download(request, movies[0]!);
  // The guide's search answers once the guide is in, and so does every "on now".
  await expect.poll(async () => (await rpc<GuideSearchHit[]>(request, 'epg.search', { sourceId, query: 'news' })).length, { timeout: 30_000 }).toBeGreaterThan(0);
  return { sourceId, listId: list.id, groupId: groups[0].id, channels, archived };
}

/** A finished download, for Downloads and My videos. The sample films are about a minute long. */
async function download(request: APIRequestContext, movie: VodItem): Promise<void> {
  const url = `${MOCK}/xtream/movie/${XTREAM.username}/${XTREAM.password}/${movie.ref.itemId}.mp4`;
  const { id } = await rpc<Download>(request, 'downloads.start', { ref: movie.ref, title: movie.title, url, ...(movie.posterUrl ? { posterUrl: movie.posterUrl } : {}) });
  await expect.poll(async () => (await rpc<Download>(request, 'downloads.get', { id })).status, { timeout: 30_000 }).toBe('completed');
}

/** A wall of two channels, saved the way Multi-view saves it. */
export function twoTileWall(channels: readonly Channel[]): string {
  return JSON.stringify({ v: 1, tiles: channels.slice(0, 2).map((c, i) => ({ key: `tile-${i}`, ref: c.ref, title: c.name })), layout: '1x2', audioKey: 'tile-0' });
}

const shown = (testId: string) => (page: Page) => expect(page.getByTestId(testId).first()).toBeVisible();
const listed = (page: Page) => expect(page.getByTestId('channel-list').locator('[data-row-index]').first()).toBeVisible();
/** A film's or a show's own name, not the hidden heading its placeholder has. */
const named = (testId: string) => (page: Page) => expect(page.getByTestId(testId).locator('h1:not(.sr-only)')).toBeVisible({ timeout: 20_000 });

/** Every section of Settings the browser has: External players ('players') is the desktop app's. */
export const SETTINGS_SECTIONS = [
  'everyday',
  'general',
  'appearance',
  'playback',
  'subtitles',
  'epg',
  'recording',
  'downloads',
  'metadata',
  'streaming',
  'parental',
  'remote',
  'backup',
  'shortcuts',
  'about',
] as const;

export const settingsScreens = (): Screen[] =>
  SETTINGS_SECTIONS.map((section) => ({ name: `settings ${section}`, path: `/settings/${section}`, ready: (p) => expect(p.getByRole('main').getByRole('heading').first()).toBeAttached() }));

export const titleScreens = ({ sourceId: id }: Filled): Screen[] => [
  { name: 'movie', path: `/s/${id}/movie/${MOCK_FACTS.firstMovie.id}`, ready: named('vod-movie-detail') },
  { name: 'show', path: `/s/${id}/series/${MOCK_FACTS.firstSeries.id}`, ready: named('vod-series-detail') },
];

/** Presses the main button of Live's channel on top, and waits for the player with its controls. */
async function watchLive(page: Page): Promise<void> {
  await page.getByTestId('live-hero-watch').click();
  await expect(fullWindow(page)).toBeVisible();
}

/** Closes the player, wherever it is: it would come back with the next page. */
async function closePlayer(page: Page): Promise<void> {
  if (await fullWindow(page).isVisible()) await page.keyboard.press('Escape');
  await page.locator('[data-player-mini] button').last().click();
  await expect(page.locator('[data-player-mini]')).toBeHidden();
}

/** All of them but Settings' sections and the pages about one title, in the order of the app's own bar. */
export function appScreens({ sourceId: id, listId, groupId, channels, archived }: Filled): Screen[] {
  return [
    {
      name: 'home',
      path: '/dashboard',
      ready: async (p) => {
        await shown('home-hero')(p);
        await expect(p.getByTestId('dashboard-rail-on-now').locator('[data-now-tile]').first()).toBeVisible();
      },
    },
    { name: 'home with games', path: '/dashboard', stored: { 'tsrust.sportsOnHome': '1' }, ready: (p) => expect(p.getByTestId('sports-home-game').first()).toBeAttached() },
    {
      name: 'live',
      path: `/s/${id}/live`,
      ready: async (p) => {
        await shown('live-hero-watch')(p);
        await listed(p);
      },
    },
    { name: 'live as a list', path: `/s/${id}/live`, stored: { 'live.layout': 'list' }, ready: listed },
    { name: 'live, one group', path: `/s/${id}/live/${encodeURIComponent(groupId)}`, ready: listed },
    { name: 'live, one group as a list', path: `/s/${id}/live/${encodeURIComponent(groupId)}`, stored: { 'live.layout': 'list' }, ready: listed },
    { name: 'radio', path: `/s/${id}/radio`, ready: shown('radio-page') },
    { name: 'archive', path: `/live/archive/${encodeURIComponent(id)}/${encodeURIComponent(archived.ref.itemId)}`, ready: shown('archive-page') },
    { name: 'guide', path: `/epg?source=${encodeURIComponent(id)}`, ready: shown('epg-grid') },
    { name: 'movies', path: `/s/${id}/movies`, ready: shown('vod-landing-movie') },
    { name: 'all movies', path: `/s/${id}/movies/c/all`, ready: (p) => expect(p.getByTestId('vod-grid').getByRole('option').first()).toBeVisible() },
    { name: 'shows', path: `/s/${id}/series`, ready: shown('vod-landing-series') },
    { name: 'all shows', path: `/s/${id}/series/c/all`, ready: (p) => expect(p.getByTestId('vod-grid').getByRole('option').first()).toBeVisible() },
    { name: 'actor', path: `/s/${id}/actor/1`, ready: shown('vod-actor') },
    { name: 'streaming without a service', path: '/streaming', ready: (p) => expect(p.getByRole('main').getByRole('heading').first()).toBeAttached() },
    { name: 'game day', path: '/sports', ready: shown('sports-hero') },
    { name: 'my list', path: '/my-list', ready: shown('mylist-page') },
    { name: 'my list as a list', path: '/my-list', stored: { 'mylist.view': 'list' }, ready: shown('mylist-row') },
    { name: 'favorites', path: '/favorites', ready: shown('favorites-page') },
    { name: 'favorites of one source', path: `/s/${id}/favorites`, ready: shown('favorites-page') },
    { name: 'a channel list', path: `/lists/${listId}`, ready: shown('list-channels') },
    { name: 'recently watched', path: '/recent', ready: shown('recent-page') },
    { name: 'recently watched of one source', path: `/s/${id}/recent`, ready: shown('recent-page') },
    { name: 'downloads', path: '/downloads', ready: shown('downloads-list') },
    { name: 'my videos', path: '/my-videos', ready: shown('my-videos-list') },
    { name: 'a video that is gone', path: '/my-videos/999999', ready: (p) => expect(p.getByRole('main').getByRole('heading', { level: 2 }).first()).toBeVisible() },
    { name: 'scheduled', path: '/scheduled', ready: shown('upcoming-row') },
    { name: 'watch stats', path: '/stats', ready: shown('stats-chart') },
    { name: 'search', path: '/search', ready: shown('vod-search') },
    { name: 'search with results', path: '/search?q=harbor', ready: shown('vod-search-results') },
    { name: 'search in one source', path: `/s/${id}/search`, ready: shown('vod-search-source') },
    { name: 'sources', path: '/sources', ready: shown('source-card') },
    { name: 'multi-view', path: '/multiview', ready: shown('multiview-page') },
    { name: 'multi-view with two channels', path: '/multiview', stored: { 'tsrust.multiview': twoTileWall(channels) }, ready: (p) => expect(p.getByTestId('multiview-tile')).toHaveCount(2) },
    { name: 'a page there is not', path: '/definitely-missing', ready: (p) => expect(p.getByRole('main').getByRole('heading').first()).toBeAttached() },
    { name: 'player in the window', path: `/s/${id}/live`, ready: watchLive, leave: closePlayer },
    {
      name: 'player in the strip',
      path: `/s/${id}/live`,
      ready: async (p) => {
        await watchLive(p);
        await p.keyboard.press('Escape');
        await expect(p.locator('[data-player-mini]')).toBeVisible();
      },
      leave: closePlayer,
    },
  ];
}

/** Presses one after another, and waits for the last of `hooks` (test ids) to show. */
const opens =
  (...hooks: [string, ...string[]]) =>
  async (page: Page) => {
    for (const hook of hooks.slice(0, -1)) await page.getByTestId(hook).first().click();
    await shown(hooks.at(-1)!)(page);
  };

/** Types into the page's own search. The guide's is as narrow as its icon until it is pressed. */
async function searchFor(page: Page, words: string): Promise<void> {
  const field = page.locator('[data-page-search]').first();
  await field.click();
  await field.fill(words);
}

/** What opens over the pages. */
export function panelScreens({ sourceId: id }: Filled): Screen[] {
  const live = `/s/${id}/live`;
  const movies = `/s/${id}/movies`;
  const guide = `/epg?source=${encodeURIComponent(id)}`;
  /** `key`: the control that opens it. */
  const inPlayer = (key: string): Screen => ({
    name: `the player's panel: ${key}`,
    path: live,
    ready: async (p) => {
      await watchLive(p);
      const panel = p.getByTestId('player-panel');
      // For half a second after Watch the player takes a press for the second click of a double click.
      await expect(async () => {
        if (!(await panel.isVisible())) await fullWindow(p).locator(`[data-ctl="${key}"]`).click({ timeout: 3000 });
        await expect(panel).toBeVisible({ timeout: 1000 });
      }).toPass({ timeout: 15_000 });
    },
    leave: async (p) => {
      const panel = p.getByTestId('player-panel');
      // The pointer rests where the key was: a tooltip it brought up there takes the first Escape.
      await expect(async () => {
        if (await panel.isVisible()) await p.keyboard.press('Escape');
        await expect(panel).toBeHidden({ timeout: 1000 });
      }).toPass({ timeout: 15_000 });
      await closePlayer(p);
    },
  });
  return [
    {
      name: 'an open poster',
      path: movies,
      desktop: true,
      ready: async (p) => {
        await p.getByTestId('vod-landing-movie').locator('[data-open-art]').first().hover();
        await shown('open-title-play')(p);
      },
    },
    {
      name: 'an open channel',
      path: live,
      desktop: true,
      ready: async (p) => {
        await p.getByTestId('channel-list').locator('[data-open-art]').first().hover();
        await shown('open-live-card')(p);
      },
    },
    {
      name: 'a menu',
      path: live,
      ready: async (p) => {
        await p.getByTestId('live-hero-more').click();
        await expect(p.getByRole('menu')).toBeVisible();
      },
    },
    { name: "Live's groups", path: live, ready: opens('live-groups-toggle', 'live-groups-panel') },
    { name: 'hidden channels', path: live, ready: opens('live-groups-toggle', 'hidden-channels-button', 'hidden-channel-row') },
    {
      name: 'renaming a channel',
      path: live,
      desktop: true,
      ready: async (p) => {
        await p.getByTestId('channel-list').locator('[data-row-index]').first().focus();
        await p.keyboard.press('F2');
        await shown('channel-rename-dialog')(p);
      },
    },
    {
      name: "Live's search",
      path: live,
      ready: async (p) => {
        await searchFor(p, 'news');
        await shown('live-found')(p);
      },
    },
    {
      name: "the guide's search",
      path: guide,
      ready: async (p) => {
        await searchFor(p, 'news');
        await expect(p.getByTestId('guide-search-panel')).toHaveAttribute('data-state', 'results');
      },
      onPhone: async (p) => {
        const field = p.getByTestId('top-bar').getByRole('searchbox');
        await field.click();
        await field.fill('news');
        await expect(p.getByTestId('guide-search-panel')).toHaveAttribute('data-state', 'results');
      },
    },
    {
      name: 'another time in the guide',
      path: guide,
      ready: opens('guide-window', 'guide-jump'),
      onPhone: async (p) => {
        await p.getByTestId('top-bar').locator('[aria-haspopup="menu"]').last().click();
        await p.getByRole('menuitem').first().click();
        await shown('guide-jump')(p);
      },
    },
    {
      name: 'a programme in the guide',
      path: guide,
      ready: async (p) => {
        // The top is about the first channel until another programme is pressed.
        const cell = p.locator('button[data-cell-row="1"][data-when="now"]').first();
        const title = (await cell.getAttribute('title')) ?? '';
        await cell.click();
        await expect(p.getByTestId('guide-top-title')).toHaveText(title);
      },
    },
    { name: 'every category of movies', path: movies, ready: opens('vod-category-picker', 'vod-category-list') },
    { name: 'games side by side', path: '/sports', ready: opens('sports-share', 'sports-side-by-side') },
    { name: 'choosing teams', path: '/sports', ready: opens('sports-my-teams', 'sports-pick-team') },
    { name: 'adding a source by hand', path: '/sources', ready: opens('sources-add', 'add-source-dialog') },
    {
      name: 'the command palette',
      path: '/dashboard',
      desktop: true,
      ready: async (p) => {
        // The page is there, and with it who listens for the keys.
        await shown('home-hero')(p);
        await p.keyboard.press('Control+k');
        await expect(p.getByTestId('command-palette').getByRole('option').first()).toBeVisible();
      },
    },
    { name: 'a channel for Multi-view', path: '/multiview', ready: opens('multiview-add', 'multiview-picker-row') },
    // Opened by hand: the ones that open by themselves are marked seen for this run.
    { name: 'the tour, step 1', path: '/settings/about', ready: opens('about-tour', 'tour-progress') },
    { name: 'the tour, step 2', path: '/settings/about', ready: opens('about-tour', 'tour-next', 'tour-progress') },
    { name: 'the tour, step 3', path: '/settings/about', ready: opens('about-tour', 'tour-next', 'tour-next', 'tour-progress') },
    { name: "what's new", path: '/settings/about', ready: opens('about-whats-new', 'whats-new-item') },
    ...['channels', 'next', 'sound', 'options'].map(inPlayer),
  ];
}

/**
 * Opens one screen after another and hands it to `check` once it has come to rest. Everything found is
 * collected under the screen's name, also that one did not open: no fault hides the ones after it.
 */
export async function walk(page: Page, screens: readonly Screen[], check: (screen: Screen) => Promise<readonly string[] | void>): Promise<string[]> {
  await answerEspn(page);
  // A button that is not there costs its own page the time, not every page after it.
  page.setDefaultTimeout(15_000);
  const images = trackImages(page);
  const found: string[] = [];
  const touch = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
  for (const screen of screens) {
    const { name, path, stored } = screen;
    if (touch && screen.desktop) continue;
    try {
      await page.goto(path);
      if (stored) {
        await page.evaluate((all) => Object.entries(all).forEach(([k, v]) => localStorage.setItem(k, v)), stored);
        await page.reload();
      }
      await (touch && screen.onPhone ? screen.onPhone(page) : screen.ready(page));
      await atRest(page);
      for (const f of (await check(screen)) ?? []) found.push(`${name}: ${f}`);
      await images.settled();
      await screen.leave?.(page);
    } catch (err) {
      found.push(`${name}: ${(err instanceof Error ? err.message : String(err)).replace(/\u001b\[[0-9;]*m/g, '').split('\n').filter((l) => l.trim()).slice(0, 4).join(' ')}`);
    }
    if (stored) await page.evaluate((keys) => keys.forEach((k) => localStorage.removeItem(k)), Object.keys(stored)).catch(() => undefined);
  }
  return found;
}

/**
 * Waits until the page has come to rest: nothing in it is loading, the pictures in the window are drawn and
 * nothing comes, goes or changes colour any more (the live dot's few slow pulses do not count), all of that
 * for a moment, since one thing follows another. A page may keep a part busy for good (a player without a
 * stream), so after ten seconds it is taken as it is.
 */
export async function atRest(page: Page): Promise<void> {
  await page.waitForLoadState('domcontentloaded');
  await page
    .waitForFunction(
      () => {
        const inWindow = (el: Element) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
        };
        const still =
          !document.querySelector('main [aria-busy="true"], [data-testid="shell-skeleton"], [data-testid="app-loading"]') &&
          ![...document.images].some((img) => !img.complete && inWindow(img)) &&
          !document.getAnimations().some((a) => a.playState === 'running' && Number(a.effect?.getComputedTiming().endTime) < 3000);
        const w = window as unknown as { __stillSince?: number | undefined };
        if (!still) w.__stillSince = undefined;
        else w.__stillSince ??= performance.now();
        return w.__stillSince !== undefined && performance.now() - w.__stillSince > 250;
      },
      undefined,
      { timeout: 10_000, polling: 50 },
    )
    .catch(() => undefined);
}

/**
 * The page's picture requests still in flight. These walks open some forty pages full of posters in one
 * test; leaving one while posters still load aborts those requests and their connections, and over a full
 * suite run that piles up sockets until Windows refuses new ones (`net::ERR_NO_BUFFER_SPACE`).
 */
function trackImages(page: Page): { settled(): Promise<void> } {
  const inFlight = new Set<Request>();
  page.on('request', (r) => {
    if (r.resourceType() === 'image') inFlight.add(r);
  });
  // What the last page still had under way ends as the next one arrives, and not every one of those says so.
  page.on('response', (r) => {
    if (r.request().isNavigationRequest() && r.frame() === page.mainFrame()) inFlight.clear();
  });
  const done = (r: Request) => inFlight.delete(r);
  page.on('requestfinished', done);
  page.on('requestfailed', done);
  /** Nor does one always whose picture has left the page: the page itself says what it still waits for. */
  const awaited = () =>
    inFlight.size === 0
      ? 0
      : page.evaluate((asked) => [...document.images].filter((img) => !img.complete && asked.includes(img.currentSrc)).length, [...inFlight].map((r) => r.url()));
  return { settled: () => expect.poll(awaited, { timeout: 15_000, message: 'pictures still loading' }).toBe(0) };
}
