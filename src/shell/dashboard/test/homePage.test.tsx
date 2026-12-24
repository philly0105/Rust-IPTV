/**
 * Home as one page: its rows in their order and the switches of Settings, what holds a place while it
 * loads, and what the page says when something fails. What is on each row is homeRows.test.tsx's.
 */

import { act, cleanup, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CustomList, CustomListEntry, DashboardRails } from '@/api/types';
import nba from '@/features/sports/test/fixtures/nba.json';

import { installDomStubs, makeSource, playerMock, renderRoutes, rpcMock, settings } from '../../test/harness';
import { asked, cardNames, channel, favorite, film, half, hero, heroTitle, homeRoutes, live, mockHome, movie, onAir, row, saved, says, seen, series, show, type HomeData } from './fixtures';

// The whole shell renders here: a cold first render under a loaded full-suite run can pass the 1 s default.
configure({ asyncUtilTimeout: 4000 });

vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<typeof import('@/api/transport')>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  isDesktop: false,
}));
vi.mock('@/api/events', () => ({
  onAppEvent: () => () => undefined,
  onAnyAppEvent: () => () => undefined,
  onConnectionState: () => () => undefined,
}));
vi.mock('@/features/player', () => ({
  playItem: (...a: unknown[]) => (playerMock.playItem as (...x: unknown[]) => Promise<void>)(...a),
  restorePlayback: async () => false,
  PlayerDock: () => null,
  ExternalPlaybackFooter: () => null,
}));
/** Whether the code of the games row was loaded. */
const games = vi.hoisted(() => ({ loaded: false }));
vi.mock('@/features/sports/home/HomeGames', (orig) => {
  games.loaded = true;
  return orig();
});

// The rows of the lists are loaded on their own; here they are in from the start.
await import('@/features/lists/components/ListRails');
const { ShellLayout } = await import('../../ShellLayout');
const { shellRoutes } = await import('../../routes');
const { queryClient } = await import('@/api/query');
const { RpcError } = await import('@/api/transport');
const { usePendingRemovals } = await import('@/features/sources/lib/pendingRemoval');
const { forgetPrefsForTests, setPref } = await import('@/features/sports/hooks/usePrefs');
const { useToastStore } = await import('@/ui');
const { sharedRailError } = await import('../DashboardPage');
const { bindRailEmptySync, railsWithContent, readRailEmpty, writeRailEmpty } = await import('../railEmpty');
const { forgetHomePicks } = await import('../useHomePicks');

/** Something in every row. */
const full = (): HomeData => ({
  sources: [makeSource('s1', { name: 'Night Portal' }), makeSource('s2', { name: 'Backup', position: 1 })],
  half: [half(movie('10'), 'The Long Signal')],
  favorites: [favorite(live('1'), 'Harbor News'), favorite(series('7'), 'Quiet Coast')],
  recent: [seen(live('3', 's2'), 'Metro Sport')],
  saved: [saved(movie('50'), 'Saved Film')],
  movies: [film(movie('99'), 'Fresh Arrival')],
  shows: [show(series('98'), 'Fresh Show')],
  channels: [channel(live('7'), 'City One')],
  nowNext: { 's1|live|1': onAir('Morning Bulletin'), 's1|live|7': onAir('Match Day') },
  settings: { tmdb: { ...settings().tmdb, enabled: true } },
});
const ROWS = ['up-next', 'on-now', 'list-weekend', 'new-movies', 'new-shows', 'my-list', 'recent-live', 'favorite-vod', 'tmdb-trending', 'recent-sources'];

/** Home with `data`; `answers` stand in for the usual ones. */
function open(data: HomeData = full(), answers: Record<string, (args: unknown) => unknown> = {}) {
  mockHome(data);
  const h = rpcMock.handlers;
  h['lists.list'] = (): CustomList[] => [{ id: 'weekend', name: 'Weekend', position: 0, onDashboard: true, itemCount: 1, createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z' }];
  h['lists.items'] = (): CustomListEntry[] => [{ ref: live('8'), position: 0, addedAt: '2026-10-01T00:00:00Z', snapshot: { title: 'Weekend One', contentType: 'live' }, available: true, channel: channel(live('8'), 'Weekend One') }];
  h['tmdb.trending'] = () => [{ tmdbId: 1, mediaType: 'movie', title: 'Far Shore', year: 2026 }];
  h['catalog.search'] = () => ({ live: [], movies: [], series: [] });
  Object.assign(h, answers);
  queryClient.clear();
  forgetHomePicks();
  return renderRoutes(homeRoutes(<ShellLayout />, shellRoutes), '/dashboard');
}
/** The rows on the page, from the top. */
const rows = () => [...document.querySelectorAll('[data-dash-rail], [data-dash-grid]')].map((r) => r.getAttribute('data-testid')!.replace('dashboard-rail-', ''));
const settle = (ms = 30) => act(() => new Promise((r) => setTimeout(r, ms)));
const fail = (message = 'down', code = 'network') => () => {
  throw { code, message };
};
const pending = () => new Promise(() => undefined);

beforeAll(installDomStubs);
beforeEach(() => {
  localStorage.clear();
  playerMock.playItem.mockClear();
  useToastStore.setState({ toasts: [] });
  usePendingRemovals.setState({ ids: new Set() });
});
afterEach(cleanup);

describe('the page', () => {
  it('has every row in its order under the picture', async () => {
    open();
    await waitFor(() => expect(rows()).toEqual(ROWS));
    for (const id of ROWS) await row(id);
    expect(heroTitle()).toBe('The Long Signal');
    expect(hero().compareDocumentPosition(screen.getByTestId('dashboard-rail-up-next')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The picture stands in for the page's head: a screen reader still finds the page's name.
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Home');
    // The source used last comes first (the first link is the heading's Manage sources).
    expect(within(await row('recent-sources')).getAllByRole('link')[1]!.textContent).toContain('Backup');
    // Nothing moves by itself, the dot of a card's Live mark included: an endless pulse on every card kept
    // an idle Home compositing (L3-perf-desktop-1).
    expect((await row('up-next')).querySelector('[data-live-pill]')).toBeTruthy();
    const moving = [...screen.getByTestId('dashboard').querySelectorAll('[class*="animate-"]:not([aria-busy] *, [data-poster-placeholder])')].map((el) => el.className);
    // But for the picture at the top, which comes in once.
    expect(moving.filter((name) => !name.includes('animate-dissolve'))).toEqual([]);
  });

  it('each row goes with its switch in Settings, the picture with its own', async () => {
    const gone: Record<keyof DashboardRails, string[]> = {
      hero: [],
      // The first row has its favorites left (the picture takes one of them), On now goes with them.
      continueWatching: [],
      liveFavorites: ['up-next', 'on-now'],
      recentlyAdded: ['new-movies', 'new-shows'],
      myList: ['my-list'],
      recentlyWatchedLive: ['recent-live'],
      favoriteMoviesAndSeries: ['favorite-vod'],
      tmdbTrending: ['tmdb-trending'],
      recentSources: ['recent-sources'],
    };
    for (const [key, ids] of Object.entries(gone) as [keyof DashboardRails, string[]][]) {
      open({ ...full(), favorites: [...full().favorites!, favorite(live('2'), 'Night News')], off: [key] });
      const left = ROWS.filter((id) => !ids.includes(id));
      await waitFor(() => expect(rows(), key).toEqual(left));
      await settle();
      expect(rows(), key).toEqual(left);
      expect(!!screen.queryByTestId('home-hero'), key).toBe(key !== 'hero');
      cleanup();
    }
  });

  it('with Continue watching switched off, the picture offers nothing half-watched either', async () => {
    const top = async () => within(await screen.findByTestId('home-hero')).getAllByRole('tab').map((tab) => tab.getAttribute('aria-label')!);
    open();
    await waitFor(async () => expect(await top()).toContain('The Long Signal'));
    cleanup();
    open({ ...full(), off: ['continueWatching'] });
    await waitFor(async () => expect((await top()).length).toBeGreaterThan(1));
    await settle();
    expect(await top()).not.toContain('The Long Signal');
    expect(screen.getByTestId('home-hero').textContent).not.toContain('The Long Signal');
  });

  it('plays with the kind of the source, from the top and from a row; of a source that is gone it says so', async () => {
    open({ ...full(), favorites: [favorite(live('1'), 'Harbor News'), favorite(live('2', 'gone'), 'Lost News')] });
    const next = await row('up-next');
    fireEvent.click(screen.getByTestId('home-hero-play'));
    await waitFor(() => expect(playerMock.playItem).toHaveBeenCalledTimes(1));
    expect(playerMock.playItem).toHaveBeenLastCalledWith(expect.objectContaining({ ref: movie('10'), title: 'The Long Signal', isLive: false, sourceKind: 'xtream', fill: true }));
    fireEvent.click(within(next).getByRole('button', { name: says(/^Play Harbor News/) }));
    await waitFor(() => expect(playerMock.playItem).toHaveBeenCalledTimes(2));
    expect(playerMock.playItem).toHaveBeenLastCalledWith(expect.objectContaining({ ref: live('1'), isLive: true, sourceKind: 'xtream', fill: true }));
    fireEvent.click(within(next).getByRole('button', { name: says(/^Play Lost News/) }));
    await waitFor(() => expect(useToastStore.getState().toasts.map((x) => x.title)).toEqual(['That source is gone']));
    expect(playerMock.playItem).toHaveBeenCalledTimes(2);
  });

  it('the arrow keys go from row to row, and from the first one to the main button at the top', async () => {
    open({ ...full(), nowNext: {} });
    const first = within(await row('up-next')).getByRole('button', { name: says(/^Play Harbor News/) });
    // The row of the list follows: without a guide there is no On now between them.
    await row('list-weekend');
    await waitFor(() => expect(rows()).not.toContain('on-now'));
    act(() => first.focus());
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    expect(document.activeElement!.closest('[data-dash-rail]')?.getAttribute('data-dash-rail')).toBe('list-weekend');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(first);
    // A row ends at its first card.
    fireEvent.keyDown(first, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(screen.getByTestId('home-hero-play'));
  });

  it('a source waiting out its delete-undo window takes along all that is from it, and Undo brings it back', async () => {
    usePendingRemovals.setState({ ids: new Set(['s1']) });
    open({ ...full(), off: ['hero', 'tmdbTrending'] });
    // With one source left its card goes too: it would repeat what the bar opens.
    await waitFor(() => expect(rows()).toEqual(['recent-live']));
    await settle();
    expect(rows()).toEqual(['recent-live']);
    expect(cardNames(await row('recent-live'))).toEqual(['Play Metro Sport']);
    act(() => usePendingRemovals.setState({ ids: new Set() }));
    await waitFor(() => expect(rows()).toEqual(ROWS.filter((id) => id !== 'tmdb-trending')));
    expect(within(await row('recent-sources')).getByText('Night Portal')).toBeTruthy();
  });

  it('warms the playback engines at idle once there is something to play (XB2-14)', async () => {
    const { __setEngineLoadersForTests } = await import('@/features/player/enginePreload');
    const hls = vi.fn(async () => ({}));
    const mpegts = vi.fn(async () => ({}));
    __setEngineLoadersForTests({ hls, mpegts });
    try {
      open({ sources: [] });
      await screen.findByTestId('dashboard-welcome');
      // jsdom has no requestIdleCallback: the preload falls back to a 300 ms timer.
      await settle(400);
      expect(hls).not.toHaveBeenCalled();
      cleanup();
      open();
      await screen.findByTestId('home-hero');
      await waitFor(() => expect(hls).toHaveBeenCalledTimes(1));
      expect(mpegts).toHaveBeenCalledTimes(1);
    } finally {
      __setEngineLoadersForTests(null);
    }
  });
});

describe("today's games", () => {
  /** Stands in for ESPN: games in one league. */
  function espn() {
    const web = vi.fn(async (url: string) => Response.json(url.includes('/nba/') ? nba : { events: [] }));
    vi.stubGlobal('fetch', web);
    return web;
  }
  afterEach(() => {
    vi.unstubAllGlobals();
    forgetPrefsForTests();
  });

  it('are on Home for those who switched them on, and for the others nothing outside is asked', async () => {
    const web = espn();
    open();
    await waitFor(() => expect(rows()).toEqual(ROWS));
    await settle();
    expect(rows()).toEqual(ROWS);
    expect(web).not.toHaveBeenCalled();
    expect(games.loaded).toBe(false);

    // The switch at the foot of Game Day.
    act(() => setPref('onHome', true));
    await waitFor(() => expect(rows()).toEqual([...ROWS.slice(0, 2), 'game-day', ...ROWS.slice(2)]));
    // Its code comes only now, which takes a test a moment.
    const cards = await screen.findAllByTestId('sports-home-game', {}, { timeout: 15_000 });
    expect(new Set(cards.map((card) => card.closest('[data-dash-rail]')))).toEqual(new Set([screen.getByTestId('dashboard-rail-game-day')]));
    for (const card of cards) expect(card.getAttribute('href')).toMatch(/^\/sports\b/);
    // Each league once for today and once for yesterday, whose last games run past midnight.
    const urls = web.mock.calls.map(([url]) => url);
    expect(urls.filter((url) => !url.startsWith('https://site.api.espn.com/'))).toEqual([]);
    expect([urls.length, new Set(urls).size]).toEqual([8, 8]);

    act(() => setPref('onHome', false));
    expect(rows()).toEqual(ROWS);
    // Nobody reads the scores any more, so they are not refreshed either.
    expect(queryClient.getQueryCache().findAll({ queryKey: ['sports.espn'] }).filter((q) => q.getObserversCount() > 0)).toEqual([]);
  }, 25_000);

  it('wait for the first source, as every row does', async () => {
    const web = espn();
    setPref('onHome', true);
    open({ sources: [] });
    await screen.findByTestId('dashboard-welcome');
    await settle();
    expect(rows()).toEqual([]);
    expect(web).not.toHaveBeenCalled();
  });
});

describe('while it loads', () => {
  it('nothing shows below the first row still loading', async () => {
    let answer: () => void = () => undefined;
    open({ ...full(), off: ['tmdbTrending'] }, { 'recent.list': () => new Promise((r) => (answer = () => r([seen(live('3', 's2'), 'Metro Sport')]))) });
    for (const id of ['up-next', 'list-weekend', 'new-movies', 'new-shows', 'my-list']) await row(id);
    await settle();
    // Above it: what has come, and On now's placeholder, which waits for the same answer.
    expect(rows()).toEqual(['up-next', 'on-now', 'list-weekend', 'new-movies', 'new-shows', 'my-list', 'recent-live']);
    for (const id of ['on-now', 'recent-live']) expect(screen.getByTestId(`dashboard-rail-${id}`).querySelector('[aria-busy="true"]'), id).toBeTruthy();
    await act(async () => answer());
    await waitFor(() => expect(rows().slice(-2)).toEqual(['favorite-vod', 'recent-sources']));
    expect(cardNames(await row('recent-live'))).toEqual(['Play Metro Sport, Backup']);
  });

  it('a row still loading stands as tall as with its cards (L3-visual-14)', async () => {
    let answer: () => void = () => undefined;
    open({ ...full(), off: ['liveFavorites'] }, { 'recent.list': () => new Promise((r) => (answer = () => r([seen(live('3', 's2'), 'Metro Sport')]))) });
    const recent = await screen.findByTestId('dashboard-rail-recent-live');
    /** What sets the height: the paddings and margins, the picture's shape and the height of the lines under it. */
    const room = (el: Element) => el.className.split(' ').filter((c) => /^-?(m[ty]|p[tby]?)-/.test(c)).sort();
    const line = (el: Element) => ({ room: room(el), tall: /(?:^| )(?:h|leading)-([\d.]+)(?: |$)/.exec(el.className)?.[1] });
    const busy = recent.querySelector('[aria-busy="true"]')!;
    const [art, ...bars] = busy.querySelector('[data-rail-skeleton-card]')!.children;
    const held = { track: room(busy), lines: bars.map(line) };
    expect(Number((art as HTMLElement).style.aspectRatio)).toBeCloseTo(16 / 9);
    await act(async () => answer());
    await row('recent-live');
    const [picture, ...captions] = within(recent).getByRole('button', { name: says(/^Play Metro Sport/) }).children;
    expect(picture!.className).toContain('aspect-video');
    expect({ track: room(recent.querySelector('ul')!), lines: captions.map(line) }).toEqual(held);
    expect(held.lines).toHaveLength(2);
    expect(held.lines.every((l) => l.tall)).toBe(true);
  });

  describe('what was empty last time', () => {
    it('has no placeholder: the picture (SH-hero-skeleton-flash)', async () => {
      open({});
      expect(await screen.findByTestId('hero-skeleton')).toBeTruthy();
      await waitFor(() => expect(readRailEmpty('hero')).toBe(true));
      expect(screen.queryByTestId('home-hero')).toBeNull();
      cleanup();
      open({}, { 'positions.continueWatching': pending });
      await screen.findByTestId('dashboard');
      expect(screen.queryByTestId('hero-skeleton')).toBeNull();
    });

    it('nor a row, and the ones below wait for its answer', async () => {
      const none = { ...full(), favorites: [], nowNext: {} };
      open(none);
      await waitFor(() => expect(['up-next', 'on-now', 'favorite-vod'].filter((id) => !readRailEmpty(id))).toEqual([]));
      cleanup();
      let answer: () => void = () => undefined;
      open(none, { 'favorites.list': () => new Promise((r) => (answer = () => r([]))) });
      await screen.findByTestId('home-hero');
      await settle();
      // The list's row has its own query and comes when it comes.
      expect(rows()).toEqual(['list-weekend']);
      await act(async () => answer());
      await waitFor(() => expect(rows()).toEqual(ROWS.filter((id) => !['up-next', 'on-now', 'favorite-vod'].includes(id))));
    });

    it('is not what failed, nor what another row says the error of', async () => {
      open(full(), { 'favorites.list': fail('locked', 'db') });
      await within(await screen.findByTestId('dashboard-rail-up-next')).findByRole('alert');
      await settle();
      expect(['up-next', 'on-now', 'favorite-vod'].filter(readRailEmpty)).toEqual([]);
    });

    it('is nothing while the server is gone', async () => {
      const down = Object.fromEntries(['positions.continueWatching', 'favorites.list', 'recent.list', 'watchlist.list', 'catalog.recentlyAdded', 'catalog.channels', 'tmdb.trending'].map((cmd) => [cmd, fail()]));
      open(full(), down);
      await screen.findByTestId('dashboard-error');
      // The last to be asked: On now's channels, once the history has failed.
      await waitFor(() => expect(asked('catalog.channels').length).toBeGreaterThan(0));
      await settle();
      expect(['hero', ...ROWS].filter(readRailEmpty)).toEqual([]);
    });

    it('is not the picture when what only it asks for failed', async () => {
      for (const [off, cmd] of [
        [[], 'catalog.channels'],
        [['recentlyAdded'], 'catalog.recentlyAdded'],
      ] as const) {
        open({ off: [...off] }, { 'lists.list': () => [], [cmd]: fail() });
        // Nothing is asked any more, and no row has anything.
        await screen.findByTestId('dashboard-quiet');
        await settle();
        expect(screen.queryByTestId('hero-skeleton'), cmd).toBeNull();
        expect(readRailEmpty('hero'), cmd).toBe(false);
        cleanup();
      }
    });

    it('is forgotten once an answer anywhere in the app has something for it', () => {
      const of = (...types: string[]) => types.map((contentType) => ({ ref: { contentType } }));
      // The picture offers something of every list but the favorite titles, so each of them clears its flag too.
      expect(railsWithContent('favorites.list', of('live', 'movie'))).toEqual(['up-next', 'hero', 'favorite-vod']);
      expect(railsWithContent('favorites.list', of('radio'))).toEqual(['up-next', 'hero']);
      expect(railsWithContent('favorites.list', of('movie'))).toEqual(['favorite-vod']);
      expect(railsWithContent('recent.list', of('live'))).toEqual(['recent-live', 'hero']);
      expect(railsWithContent('recent.list', of('movie'))).toEqual([]);
      expect(railsWithContent('positions.continueWatching', of('movie'))).toEqual(['up-next', 'hero']);
      expect(railsWithContent('watchlist.list', of('movie'))).toEqual(['my-list', 'hero']);
      expect(railsWithContent('catalog.recentlyAdded', of('movie'))).toEqual(['new-movies', 'hero']);
      expect(railsWithContent('catalog.recentlyAdded', of('series'))).toEqual(['new-shows', 'hero']);
      expect(railsWithContent('favorites.list', [])).toEqual([]);
      expect(railsWithContent('sources.list', of('movie'))).toEqual([]);

      const off = bindRailEmptySync(queryClient);
      writeRailEmpty('up-next', true);
      writeRailEmpty('favorite-vod', true);
      // The Favorites page, say, after the first favorite channel.
      queryClient.setQueryData(['favorites.list', null], of('live'));
      expect([readRailEmpty('up-next'), readRailEmpty('favorite-vod')]).toEqual([false, true]);
      off();
      queryClient.setQueryData(['favorites.list', {}], of('series'));
      expect(readRailEmpty('favorite-vod')).toBe(true);
    });
  });
});

describe('when something fails', () => {
  it('a row says so in its own place, where the data is, and tries again', async () => {
    let down = true;
    open(full(), { 'favorites.list': () => (down ? fail()() : full().favorites) });
    const next = await screen.findByTestId('dashboard-rail-up-next');
    expect(await within(next).findByText("Couldn't reach the server")).toBeTruthy();
    // The browser build: the data lives on the server (SH-kind-labels-copy), not on "this computer".
    expect(within(next).getByText(/stored on your Tsrust server/)).toBeTruthy();
    // In the room of one card, beside its words: the page keeps its height when it comes and goes.
    const room = within(next).getByTestId('dashboard-rail-error').querySelector<HTMLElement>('[data-rail-error-spacer]')!;
    expect(room.className).toContain('invisible');
    expect(room.getAttribute('aria-hidden')).toBe('true');
    const width = (room.firstElementChild as HTMLElement).style.width;
    expect(within(next).getByRole('alert').className).toContain('flex-row');
    // Two rows read the favorites, one of them says it.
    expect(screen.queryByTestId('dashboard-rail-favorite-vod')).toBeNull();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    down = false;
    fireEvent.click(within(next).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(rows()).toEqual(ROWS));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(within(next).getAllByRole('listitem')[0]!.style.width).toBe(width);
  });

  it('with the live rows off, the row of favorite titles says that the favorites failed', async () => {
    open({ ...full(), off: ['liveFavorites'] }, { 'favorites.list': fail('locked', 'db') });
    expect(await within(await screen.findByTestId('dashboard-rail-favorite-vod')).findByRole('alert')).toBeTruthy();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('rows that fail differently each say their own', async () => {
    open(full(), { 'favorites.list': fail(), 'recent.list': fail('database is locked', 'internal') });
    const own = async (id: string) => (await within(await screen.findByTestId(`dashboard-rail-${id}`)).findByRole('alert')).textContent;
    expect(await own('up-next')).toContain("Couldn't reach the server");
    expect(await own('recent-live')).not.toContain("Couldn't reach the server");
    expect(screen.queryByTestId('dashboard-error')).toBeNull();
  });

  describe('all of them alike', () => {
    const down = () => Object.fromEntries(['positions.continueWatching', 'favorites.list', 'recent.list', 'catalog.recentlyAdded', 'tmdb.trending'].map((cmd) => [cmd, fail()]));

    it('one error stands for them, in the place of the picture, and what did load stays below it', async () => {
      open(full(), down());
      const error = await screen.findByTestId('dashboard-error');
      expect(within(error).getByRole('heading', { name: "Couldn't load your dashboard" })).toBeTruthy();
      // What to do about it is about their own data, not about the provider.
      expect(within(error).getByText(/stored on your Tsrust server/)).toBeTruthy();
      expect(within(error).queryByText(/provider/)).toBeNull();
      expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1);
      expect(screen.queryByTestId('home-hero')).toBeNull();
      expect(rows().filter((id) => !['list-weekend', 'my-list', 'recent-sources'].includes(id))).toEqual([]);
      expect(rows()).toContain('recent-sources');
      // In the flow, never over what is below, in one cell with an unseen picture: as tall as that at least.
      const slot = screen.getByTestId('dashboard-error-slot');
      const spacer = slot.querySelector('[data-hero-spacer]')!;
      expect(slot.className).toContain('grid');
      for (const c of ['invisible', 'col-start-1', 'row-start-1']) expect(spacer.classList).toContain(c);
      expect(spacer.getAttribute('aria-hidden')).toBe('true');
      for (const c of ['col-start-1', 'row-start-1']) expect(error.classList).toContain(c);
      expect(error.className).not.toMatch(/\babsolute\b/);
      expect(slot.compareDocumentPosition(screen.getByTestId('dashboard-rail-recent-sources')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('its button also asks again for what On now is made of, which has no row to say that it failed', async () => {
      // No channels of one's own: the source's first ones fill On now, once the guide knows them.
      const data: HomeData = { ...full(), favorites: [], recent: [], off: ['tmdbTrending'] };
      for (const alsoGone of ['catalog.channels', 'epg.nowNext']) {
        mockHome(data);
        const usual = { ...rpcMock.handlers };
        let gone = true;
        const cmds = ['positions.continueWatching', 'favorites.list', 'recent.list', 'catalog.recentlyAdded', alsoGone];
        open(data, Object.fromEntries(cmds.map((cmd) => [cmd, (a: unknown) => (gone ? fail()() : usual[cmd]!(a))])));
        const error = await screen.findByTestId('dashboard-error');
        await waitFor(() => expect(asked(alsoGone).length).toBeGreaterThan(0));
        await settle();
        gone = false;
        fireEvent.click(within(error).getByRole('button', { name: 'Try again' }));
        expect(cardNames(await row('on-now')), alsoGone).toEqual([expect.stringMatching(/^Play City One, Match Day,/)]);
        cleanup();
      }
    });

    it('with the picture switched off it takes no more room than it needs', async () => {
      open({ ...full(), off: ['hero'] }, down());
      const slot = await screen.findByTestId('dashboard-error-slot');
      expect(slot.querySelector('[data-hero-spacer]')).toBeNull();
      expect(slot.compareDocumentPosition(screen.getByTestId('dashboard-rail-recent-sources')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('two or more, and every one of them: not when one loaded, still loads or failed another way', () => {
      const gone = new RpcError('network', 'server unreachable');
      expect(sharedRailError([gone, new RpcError('network', 'server unreachable'), { code: 'network', message: 'server unreachable' }])).toBe(gone);
      for (const errors of [[], [gone], [gone, null], [null, gone], [gone, new RpcError('network', 'other')], [gone, new RpcError('timeout', 'server unreachable')]]) {
        expect(sharedRailError(errors), JSON.stringify(errors)).toBeUndefined();
      }
    });
  });
});
