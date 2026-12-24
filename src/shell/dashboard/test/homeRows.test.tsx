/** Home's rows on the page: what is on each, that nothing is on two, their menus, and what they ask for. */

import { act, cleanup, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { itemKey, type ItemRef } from '@/api/types';

import { installDomStubs, makeSource, playerMock, renderRoutes, rpcMock, settings } from '../../test/harness';
import { asked, cardNames, channel, favorite, film, half, hero, heroTitle, homeRoutes, live, mockHome, movie, onAir, radio, row, saved, says, seen, series, show, spoken, type HomeData } from './fixtures';

configure({ asyncUtilTimeout: 4000 });

const queueSeriesFrom = vi.hoisted(() => vi.fn(async (_args: unknown) => undefined));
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
  getConnectionState: () => 'closed',
}));
vi.mock('@/features/player', () => ({
  playItem: (...a: unknown[]) => (playerMock.playItem as (...x: unknown[]) => Promise<void>)(...a),
  restorePlayback: async () => false,
  PlayerDock: () => null,
  ExternalPlaybackFooter: () => null,
}));
vi.mock('@/features/vod/lib/episodeQueue', () => ({ queueSeriesFrom }));

const { ShellLayout } = await import('../../ShellLayout');
const { shellRoutes } = await import('../../routes');
// The card menus load in a chunk of their own on the first open: here before a test waits for one.
await import('../ChannelMenuBody');
const { queryClient } = await import('@/api/query');
const { useConnectionStore } = await import('../../connection');
const { usePlaying } = await import('../../playing');
const { forgetHomePicks } = await import('../useHomePicks');
const { trendingMatch } = await import('../homeRows');
const { useToastStore } = await import('@/ui');

function open(data?: HomeData) {
  if (data) mockHome(data);
  queryClient.clear();
  forgetHomePicks();
  return renderRoutes(homeRoutes(<ShellLayout />, shellRoutes), '/dashboard');
}
const settle = (ms = 50) => act(() => new Promise((r) => setTimeout(r, ms)));

beforeAll(installDomStubs);
beforeEach(() => {
  localStorage.clear();
  playerMock.playItem.mockClear();
  queueSeriesFrom.mockClear();
  usePlaying.setState({ item: null, movable: false, inHero: false });
  useToastStore.setState({ toasts: [] });
  useConnectionStore.setState({ offline: false, backOnline: false });
});
afterEach(cleanup);

const harbor = half(series('v1'), 'Harbor Nine', { episodeId: 'e4', snapshot: { title: 'Harbor Nine', subtitle: 'S2 E4 · Calm Before', contentType: 'series' } });
const signal = half(movie('m1'), 'The Long Signal');

describe('Up next', () => {
  it('half-watched titles and favorite channels take turns, each with what it is and how long is left', async () => {
    open({
      off: ['hero'],
      half: [signal, harbor],
      favorites: [favorite(live('c1'), 'News 24'), favorite(radio('r1'), 'Jazz FM')],
      nowNext: { 's1|live|c1': onAir('Morning Bulletin') },
    });
    const next = await row('up-next');
    await waitFor(() =>
      expect(cardNames(next)).toEqual(['Resume The Long Signal, 1h left', 'Play News 24, Morning Bulletin', 'Resume Harbor Nine, S2 E4 · Calm Before, 1h left', 'Play Jazz FM']),
    );
    const card = within(next).getByRole('button', { name: says(/^Resume Harbor Nine/) });
    expect(within(card).getByText('S2 E4 · Calm Before')).toBeTruthy();
    expect(within(card).getByText('1h left')).toBeTruthy();
    expect(within(within(next).getByRole('button', { name: says(/^Play News 24/) })).getByText('30m left')).toBeTruthy();
    expect(within(next).getByRole('link', { name: /^See all/ }).getAttribute('href')).toBe('/recent');
  });

  it('leaves out what fills the top; with nothing else there is no row', async () => {
    open({ half: [signal, harbor] });
    await screen.findByTestId('home-hero');
    expect(heroTitle()).toBe('The Long Signal');
    expect(cardNames(await row('up-next'))).toEqual([expect.stringMatching(/^Resume Harbor Nine/)]);
    cleanup();
    open({ half: [signal] });
    await screen.findByTestId('home-hero');
    await settle();
    expect(screen.queryByTestId('dashboard-rail-up-next')).toBeNull();
  });

  it('has them all again when an error stands in for the picture', async () => {
    open({ half: [signal, harbor] });
    await row('up-next');
    // The server is gone for a moment: every list fails the same way, and what they had stays.
    for (const cmd of ['positions.continueWatching', 'favorites.list', 'recent.list', 'catalog.recentlyAdded']) {
      rpcMock.handlers[cmd] = () => {
        throw { code: 'network', message: 'down' };
      };
    }
    await act(() => queryClient.refetchQueries());
    await screen.findByTestId('dashboard-error');
    expect(screen.queryByTestId('home-hero')).toBeNull();
    expect(cardNames(await row('up-next'))).toEqual([expect.stringMatching(/^Resume The Long Signal/), expect.stringMatching(/^Resume Harbor Nine/)]);
  });

  it('each of its two halves goes with its own switch', async () => {
    const data: HomeData = { half: [signal, harbor], favorites: [favorite(live('c1'), 'News 24')] };
    open({ ...data, off: ['hero', 'continueWatching'] });
    expect(cardNames(await row('up-next'))).toEqual(['Play News 24']);
    expect(within(await row('up-next')).getByRole('link', { name: /^See all/ }).getAttribute('href')).toBe('/favorites');
    cleanup();
    open({ ...data, off: ['hero', 'liveFavorites'] });
    expect(cardNames(await row('up-next'))).toHaveLength(2);
    cleanup();
    open({ ...data, off: ['hero', 'liveFavorites', 'continueWatching'] });
    await screen.findByTestId('dashboard');
    await settle();
    expect(screen.queryByTestId('dashboard-rail-up-next')).toBeNull();
  });

  it('shows the half that came when the other failed, with a way to try again', async () => {
    mockHome({ off: ['hero'], favorites: [favorite(live('c1'), 'News 24')] });
    let broken = true;
    rpcMock.handlers['positions.continueWatching'] = () => {
      if (broken) throw new Error('busy');
      return [signal];
    };
    open();
    const next = await row('up-next');
    expect(cardNames(next)).toEqual(['Play News 24']);
    broken = false;
    fireEvent.click(within(next).getByTestId('up-next-retry'));
    await waitFor(() => expect(cardNames(next)).toHaveLength(2));
    expect(within(next).queryByTestId('up-next-retry')).toBeNull();
    // Only the one that failed was asked again.
    expect(asked('favorites.list')).toHaveLength(1);
  });

  it('plays in the full window, stays on Home, and an episode gets the queue of its series', async () => {
    const { router } = open({ off: ['hero'], half: [signal, harbor] });
    const next = await row('up-next');
    fireEvent.click(within(next).getByRole('button', { name: says(/^Resume Harbor Nine/) }));
    await waitFor(() => expect(queueSeriesFrom).toHaveBeenCalledTimes(1));
    expect(playerMock.playItem).toHaveBeenCalledWith(expect.objectContaining({ ref: series('v1'), episodeId: 'e4', fill: true }));
    expect(queueSeriesFrom).toHaveBeenCalledWith({ ref: series('v1'), sourceKind: 'xtream', title: 'Harbor Nine', episodeId: 'e4' });
    fireEvent.click(within(next).getByRole('button', { name: says(/^Resume The Long Signal/) }));
    await waitFor(() => expect(playerMock.playItem).toHaveBeenCalledTimes(2));
    expect(queueSeriesFrom).toHaveBeenCalledTimes(1);
    expect(router.state.location.pathname).toBe('/dashboard');
  });

  describe('the menu of a half-watched title', () => {
    const openMenu = async (name: string) => {
      const card = within(await row('up-next')).getByRole('button', { name: says(new RegExp(`^Resume ${name}`)) });
      fireEvent.contextMenu(card, { clientX: 30, clientY: 40 });
      return screen.findByRole('menu', { name });
    };
    const items = (menu: HTMLElement) => within(menu).getAllByRole('menuitem').map((m) => m.textContent);
    const toast = (title: string) =>
      waitFor(() => {
        const found = useToastStore.getState().toasts.find((x) => x.title === title);
        expect(found).toBeTruthy();
        return found!;
      });

    it('opens on a right click, from the keyboard and from the button beside the card', async () => {
      const { router } = open({ off: ['hero'], half: [signal, harbor] });
      await row('up-next');
      expect(items(await openMenu('The Long Signal'))).toEqual(['Go to details', 'Mark as watched', 'Remove from continue watching']);
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      expect(screen.queryByRole('menu')).toBeNull();
      const card = within(await row('up-next')).getByRole('button', { name: says(/^Resume The Long Signal/) });
      act(() => card.focus());
      fireEvent.keyDown(card, { key: 'F10', shiftKey: true });
      await screen.findByRole('menu', { name: 'The Long Signal' });
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      fireEvent.click(within(await row('up-next')).getByRole('button', { name: 'More actions for The Long Signal' }));
      fireEvent.click(within(await screen.findByRole('menu', { name: 'The Long Signal' })).getByRole('menuitem', { name: 'Go to details' }));
      await waitFor(() => expect(router.state.location.pathname).toBe('/s/s1/movie/m1'));
    });

    it('Remove takes every unfinished episode of a show, and its Undo puts them back', async () => {
      mockHome({ off: ['hero'], half: [signal, harbor] });
      rpcMock.handlers['positions.forSeries'] = () => [harbor, half(series('v1'), 'Harbor Nine', { episodeId: 'e3' })];
      rpcMock.handlers['positions.remove'] = () => null;
      rpcMock.handlers['positions.set'] = () => null;
      open();
      fireEvent.click(within(await openMenu('Harbor Nine')).getByRole('menuitem', { name: 'Remove from continue watching' }));
      await waitFor(() => expect(asked('positions.remove')).toEqual([{ ref: series('v1'), allEpisodes: true }]));
      const { action } = await toast('Removed Harbor Nine from continue watching');
      act(() => action!.onClick());
      await waitFor(() => expect(asked('positions.set')).toHaveLength(2));
    });

    it('Mark as watched marks the episode the card resumes, not the whole show', async () => {
      mockHome({ off: ['hero'], half: [signal, harbor] });
      rpcMock.handlers['userstate.setWatched'] = () => null;
      open();
      fireEvent.click(within(await openMenu('Harbor Nine')).getByRole('menuitem', { name: 'Mark as watched' }));
      await waitFor(() => expect(asked('userstate.setWatched')).toEqual([{ ref: series('v1'), episodeId: 'e4', watched: true }]));
      await toast('Harbor Nine marked watched');
    });

    it('is the same one at the top of the page', async () => {
      mockHome({ half: [signal, harbor] });
      rpcMock.handlers['positions.remove'] = () => null;
      open();
      await screen.findByTestId('home-hero');
      const more = within(hero()).getByRole('button', { name: 'More actions for The Long Signal' });
      expect(more.getAttribute('aria-haspopup')).toBe('menu');
      fireEvent.click(more);
      const menu = await screen.findByRole('menu', { name: 'The Long Signal' });
      expect(items(menu)).toEqual(['Go to details', 'Mark as watched', 'Remove from continue watching']);
      fireEvent.click(within(menu).getByRole('menuitem', { name: 'Remove from continue watching' }));
      await waitFor(() => expect(asked('positions.remove')).toEqual([{ ref: movie('m1') }]));
    });
  });
});

describe('On now, and the channels after it', () => {
  const c = (n: number, name: string) => channel(live(`c${n}`), name);

  it("the user's own channels first, then the source's; none that another row shows; one question to the guide", async () => {
    open({
      half: [signal],
      favorites: [favorite(live('c1'), 'News 24')],
      recent: [seen(live('c3'), 'Weather Now'), seen(live('c1'), 'News 24'), seen(live('c4'), 'Quiet Channel')],
      channels: [c(1, 'News 24'), c(2, 'Sport 1'), c(3, 'Weather Now')],
      nowNext: { 's1|live|c1': onAir('Morning Bulletin'), 's1|live|c2': onAir('Match Day'), 's1|live|c3': onAir('Forecast') },
    });
    const now = await row('on-now');
    await waitFor(() => expect(cardNames(now)).toEqual(['Play Weather Now, Forecast, 30m left', 'Play Sport 1, Match Day, 30m left']));
    expect(cardNames(await row('up-next'))).toEqual(['Play News 24, Morning Bulletin']);
    // What neither of them shows, of the channels watched lately.
    expect(cardNames(await row('recent-live'))).toEqual(['Play Quiet Channel']);
    // Titles and times are all the rows show: the descriptions stay off the wire (L3-serve-ui-8).
    expect(asked('epg.nowNext')).toEqual([expect.objectContaining({ withDescription: false })]);
  });

  it('leaves out the channel that fills the top', async () => {
    open({
      recent: [seen(live('c3'), 'Weather Now')],
      channels: [c(2, 'Sport 1')],
      nowNext: { 's1|live|c2': onAir('Match Day'), 's1|live|c3': onAir('Forecast') },
    });
    const now = await row('on-now');
    await waitFor(() => expect(cardNames(now)).toEqual([expect.stringMatching(/^Play Sport 1/)]));
    expect(heroTitle()).toBe('Forecast');
    expect(screen.queryByTestId('dashboard-rail-recent-live')).toBeNull();
  });

  it('one that comes to the top after the rows have drawn takes no card away from them', async () => {
    mockHome({ channels: [c(1, 'News 24'), c(2, 'Sport 1')], nowNext: { 's1|live|c1': onAir('Morning Bulletin'), 's1|live|c2': onAir('Match Day') } });
    let answer: () => void = () => undefined;
    const added = new Promise<unknown>((r) => (answer = () => r([])));
    rpcMock.handlers['catalog.recentlyAdded'] = () => added;
    open();
    const now = await row('on-now');
    await waitFor(() => expect(cardNames(now)).toHaveLength(2));
    expect(screen.getByTestId('hero-skeleton')).toBeTruthy();
    await act(async () => answer());
    await screen.findByTestId('home-hero');
    expect(heroTitle()).toBe('Morning Bulletin');
    expect(cardNames(now)).toHaveLength(2);
  });

  it('a press watches in the full window and stays on Home; the ways into Game Day and the guide are in its heading', async () => {
    const { router } = open({ off: ['hero'], channels: [c(1, 'News 24')], nowNext: { 's1|live|c1': onAir('Morning Bulletin', 'https://img.test/b.jpg') } });
    const now = await row('on-now');
    const tile = await within(now).findByRole('button', { name: says(/^Play News 24/) });
    expect(tile.innerHTML).toContain(encodeURIComponent('https://img.test/b.jpg'));
    expect(within(now).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/sports', '/epg']);
    fireEvent.click(tile);
    await waitFor(() => expect(playerMock.playItem).toHaveBeenCalledWith(expect.objectContaining({ ref: live('c1'), isLive: true, fill: true })));
    expect(router.state.location.pathname).toBe('/dashboard');
  });

  it('a card with nothing known to be on says so, and names its source once there are several', async () => {
    const data: HomeData = { off: ['hero'], recent: [seen(live('c4'), 'Quiet Channel', { snapshot: { title: 'Quiet Channel', subtitle: 'Old Show', contentType: 'live' } })] };
    open(data);
    const card = await within(await row('recent-live')).findByRole('button', { name: says('Play Quiet Channel') });
    // Not the programme seen back then, which the snapshot still has, and no progress.
    expect(card.textContent).toContain('No guide information');
    expect(card.textContent).not.toMatch(/Old Show|Night Portal/);
    expect(card.querySelector('[role="progressbar"]')).toBeNull();
    cleanup();
    open({ ...data, sources: [makeSource('s1', { name: 'Night Portal' }), makeSource('s2', { name: 'Backup' })] });
    const named = await within(await row('recent-live')).findByRole('button', { name: says('Play Quiet Channel, Night Portal') });
    expect(within(named).getByText('Night Portal')).toBeTruthy();
  });

  it('without any guide and with nothing watched yet, the channels of the source themselves', async () => {
    open({ channels: [c(1, 'News 24'), c(2, 'Sport 1')] });
    const channels = await row('source-channels');
    expect(within(channels).getByRole('heading', { name: 'Channels in Night Portal' })).toBeTruthy();
    expect(within(channels).getByRole('button', { name: says(/^Play Sport 1/) })).toBeTruthy();
    expect(within(channels).getByRole('link', { name: /^See all/ }).getAttribute('href')).toBe('/s/s1/live');
    expect(screen.queryByTestId('dashboard-rail-on-now')).toBeNull();
    expect(screen.queryByTestId('dashboard-quiet')).toBeNull();
  });

  it('the guide is only asked while a row shows what is on, and again only once a programme has ended', async () => {
    open({ off: ['liveFavorites'], channels: [c(1, 'News 24')], favorites: [favorite(live('c2'), 'Sport 1')], nowNext: { 's1|live|c1': onAir('Morning Bulletin') } });
    await screen.findByTestId('dashboard');
    await waitFor(() => expect(asked('favorites.list')).toHaveLength(1));
    await settle();
    expect(asked('epg.nowNext')).toEqual([]);
    cleanup();

    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    try {
      open({ off: ['hero'], channels: [c(1, 'News 24')], nowNext: { 's1|live|c1': onAir('Morning Bulletin') } });
      const now = await row('on-now');
      await waitFor(() => expect(cardNames(now)).toEqual(['Play News 24, Morning Bulletin, 30m left']));
      act(() => void vi.advanceTimersByTime(5 * 60_000));
      // The minute goes by on the page alone.
      expect(cardNames(now)).toEqual(['Play News 24, Morning Bulletin, 25m left']);
      expect(asked('epg.nowNext')).toHaveLength(1);
      act(() => void vi.advanceTimersByTime(25 * 60_000));
      await waitFor(() => expect(asked('epg.nowNext')).toHaveLength(2));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the rows of titles', () => {
  it('new movies as posters and new shows by their names, with whole names for a screen reader', async () => {
    open({
      off: ['hero'],
      sources: [makeSource('s1', { name: 'Night Portal' }), makeSource('s2', { name: 'Backup' })],
      movies: [film(movie('m1'), 'Open Water (2023) [MULTI]', { titleBase: 'Open Water', year: 2023, rating: 7.1 })],
      shows: [show(series('v1', 's2'), 'Harbor Nine', { year: 2021 })],
      favorites: [favorite(movie('m2'), 'EN - Heat (1995)'), favorite(series('v2'), 'Paper Moons')],
      saved: [saved(movie('m3'), 'Far Shore', { watched: true, snapshot: { title: 'Far Shore', subtitle: '2019', contentType: 'movie' } }), saved(series('v3'), 'Cold Harbor')],
    });
    // Once each: the year, the source.
    await waitFor(async () => expect(cardNames(await row('new-movies'))).toEqual(['Open Water (2023), Night Portal, rated 7.1 of 10']));
    expect(cardNames(await row('new-shows'))).toEqual(['Harbor Nine, Show, 2021, Backup']);
    // A mixed row says what each of them is.
    expect(cardNames(await row('favorite-vod'))).toEqual(['Heat (1995), Movie', 'Paper Moons, Show']);
    await waitFor(async () => expect(cardNames(await row('my-list'))).toEqual(['Far Shore (2019), Movie, Watched', 'Cold Harbor, Show']));
    expect(within(await row('new-movies')).getAllByRole('link').map((a) => a.getAttribute('href'))).toContain('/s/s1/movie/m1');
    // A poster is its picture: the title is in its name, written nowhere under it and not said again by the picture.
    expect(within(await row('new-movies')).queryByText(/Open Water/)).toBeNull();
    expect([...(await row('new-movies')).querySelectorAll('img')].map((i) => i.getAttribute('alt'))).toEqual(['']);
  });

  it('what an older version saved with the provider\'s tags is named as its page names it (L2-visual-3)', async () => {
    open({
      off: ['hero'],
      half: [half(movie('m5'), '|EN| 4K - Night Train [MULTI-SUB] (2019)')],
      favorites: [favorite(live('c1'), 'US: Harbor News'), favorite(series('v5'), 'EN: Quiet Coast - 2021')],
    });
    // A channel's tag is part of its name and stays, after it.
    expect(cardNames(await row('up-next'))).toEqual(['Resume Night Train, 1h left', 'Play Harbor News (US)']);
    expect((await row('up-next')).textContent).not.toMatch(/MULTI-SUB|\|EN\|/);
    expect(cardNames(await row('favorite-vod'))).toEqual(['Quiet Coast (2021), Show']);
  });
});

describe('what asks for the PIN (Ask mode)', () => {
  const ask = { enabled: true, mode: 'ask' as const };
  const lock = (...refs: ItemRef[]) => {
    const keys = new Set(refs.map(itemKey));
    rpcMock.handlers['parental.check'] = (a) => (a as { items: { ref: ItemRef }[] }).items.map((i) => i.ref).filter((ref) => keys.has(itemKey(ref)));
  };
  const nameOf = (row: HTMLElement, name: RegExp) => within(row).findByRole('button', { name: says(name) });

  it('a channel keeps what is on to itself, in every row of channels', async () => {
    mockHome({
      parental: ask,
      off: ['hero'],
      favorites: [favorite(live('c1'), 'Late Club'), favorite(live('c2'), 'News 24')],
      recent: [seen(live('c3'), 'Night Cinema'), seen(live('c4'), 'Weather Now')],
      channels: [channel(live('c5'), 'Private One'), channel(live('c6'), 'Sport 1')],
      nowNext: Object.fromEntries(['c1', 'c2', 'c3', 'c4', 'c5', 'c6'].map((id) => [`s1|live|${id}`, onAir(`On ${id}`, `https://img.test/${id}.jpg`)])),
    });
    lock(live('c1'), live('c3'), live('c5'));
    open();
    const next = await row('up-next');
    await waitFor(() => expect(cardNames(next)).toEqual(['Play Late Club, Locked', 'Play News 24, On c2']));
    expect((await nameOf(next, /^Play Late Club/)).textContent).toContain('Locked');
    // The channels of the row that says what is on, and those of the source it fills up with.
    expect(cardNames(await row('on-now'))).toEqual(['Play Weather Now, On c4, 30m left', 'Play Sport 1, On c6, 30m left']);
    expect(cardNames(await row('recent-live'))).toEqual(['Play Night Cinema, Locked']);
    const page = screen.getByTestId('dashboard').innerHTML;
    for (const id of ['c1', 'c3', 'c5']) expect(page).not.toMatch(new RegExp(`On ${id}|${id}\\.jpg`));
  });

  it('while that is being asked, no row says what is on', async () => {
    mockHome({ parental: ask, off: ['hero'], favorites: [favorite(live('c1'), 'Late Club')], channels: [channel(live('c5'), 'Private One')], nowNext: { 's1|live|c1': onAir('Behind it'), 's1|live|c5': onAir('Behind that') } });
    let answer: () => void = () => undefined;
    rpcMock.handlers['parental.check'] = () => new Promise((r) => (answer = () => r([live('c1'), live('c5')])));
    open();
    await nameOf(await row('up-next'), /^Play Late Club/);
    await waitFor(() => expect(asked('epg.nowNext')).toHaveLength(1));
    await settle();
    const rows = screen.getByTestId('dashboard');
    expect(rows.textContent).not.toMatch(/Behind|Private One/);
    await act(async () => answer());
    await waitFor(() => expect(cardNames(rows)).toContain('Play Late Club, Locked'));
    expect(rows.textContent).not.toMatch(/Behind|Private One/);
  });

  it('without a guide, the channels of the source themselves are only those that are open', async () => {
    mockHome({ parental: ask, channels: [channel(live('c1'), 'Late Club'), channel(live('c2'), 'News 24')] });
    lock(live('c1'));
    open();
    expect(cardNames(await row('source-channels'))).toEqual([expect.stringMatching(/^Play News 24/)]);
  });

  it('a title has the lock on it and does not open in place', async () => {
    mockHome({ parental: ask, off: ['hero'], half: [signal, half(movie('m9'), 'After Dark')], movies: [film(movie('m3'), 'Late Film'), film(movie('m2'), 'Open Water')], shows: [show(series('v1'), 'Late Show'), show(series('v2'), 'Harbor Nine')] });
    lock(movie('m3'), movie('m9'), series('v1'));
    open();
    const movies = await row('new-movies');
    const late = await within(movies).findByRole('link', { name: says(/^Late Film.*Locked$/) });
    expect(within(late).getByTestId('poster-locked')).toBeTruthy();
    const water = within(movies).getByRole('link', { name: says(/^Open Water/) });
    expect(water.getAttribute('aria-label')).not.toContain('Locked');
    // Only a poster with this opens in place (VirtualGrid, OpenCards).
    expect([late, water].map((poster) => poster.querySelector('[data-open-art]') !== null)).toEqual([false, true]);
    expect(await within(await row('new-shows')).findByRole('link', { name: says(/^Late Show.*Locked$/) })).toBeTruthy();
    expect(await nameOf(await row('up-next'), /^Resume After Dark.*Locked$/)).toBeTruthy();
    expect(screen.getAllByTestId('card-locked')).toHaveLength(2);
  });

  it('a trending title that a source has asks for itself', async () => {
    mockHome({ parental: ask, settings: { tmdb: { ...settings().tmdb, enabled: true } } });
    rpcMock.handlers['tmdb.trending'] = () => [{ tmdbId: 1, mediaType: 'movie', title: 'Far Shore', year: 2026, rating: 8 }];
    rpcMock.handlers['catalog.search'] = () => ({ live: [], movies: [film(movie('fs'), 'Far Shore (2026)', { titleBase: 'Far Shore', year: 2026 })], series: [] });
    lock(movie('fs'));
    open();
    expect(await within(await row('tmdb-trending')).findByRole('link', { name: says(/^Far Shore \(2026\).*Locked$/) })).toBeTruthy();
  });
});

describe('without anything to show', () => {
  it('there are ways into the source: its channels, or the titles of one without any', async () => {
    open({ off: ['liveFavorites'] });
    const quiet = await screen.findByTestId('dashboard-quiet');
    expect(within(quiet).getAllByRole('link').map((a) => a.getAttribute('href'))).toContain('/s/s1/live');
    cleanup();
    const { router } = open({ sources: [makeSource('vod', { name: 'Films Only', channelCount: 0, movieCount: 30 })] });
    fireEvent.click(await screen.findByRole('link', { name: /^Browse movies/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/s/vod/movies'));
  });

  it('a list of their own on Home is something to show', async () => {
    mockHome({ off: ['liveFavorites'] });
    rpcMock.handlers['lists.list'] = () => [{ id: 'l1', name: 'Weekend', position: 0, onDashboard: true, itemCount: 2, createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z' }];
    rpcMock.handlers['lists.items'] = () => [];
    open();
    await screen.findByTestId('dashboard');
    await waitFor(() => expect(asked('lists.list').length).toBeGreaterThan(0));
    await settle();
    expect(screen.queryByTestId('dashboard-quiet')).toBeNull();
  });
});

describe('trending', () => {
  const trending = (over: object[]) => {
    mockHome({ settings: { tmdb: { ...settings().tmdb, enabled: true } } });
    rpcMock.handlers['tmdb.trending'] = () => over;
    rpcMock.handlers['catalog.search'] = () => ({ live: [], movies: [], series: [] });
  };
  const far = { tmdbId: 1, mediaType: 'movie', title: 'Far Shore', year: 2026, rating: 8 };
  const elsewhere = { tmdbId: 2, mediaType: 'tv', title: 'Elsewhere', year: 2025 };
  const has = (a: unknown) =>
    (a as { query: string }).query === 'Far Shore'
      ? { live: [], movies: [film(movie('fs'), 'Far Shore (2026) [4K]', { titleBase: 'Far Shore', year: 2026 })], series: [] }
      : { live: [], movies: [], series: [] };

  it('a title no source has leads to a search and says so; one they have leads to its page', async () => {
    trending([far, elsewhere]);
    rpcMock.handlers['catalog.search'] = has;
    open();
    const list = await row('tmdb-trending');
    const found = await within(list).findByRole('link', { name: says('Far Shore (2026), rated 8.0 of 10') });
    expect(found.getAttribute('href')).toBe('/s/s1/movie/fs');
    expect(found.querySelector('svg.lucide-search')).toBeNull();
    const other = within(list).getByRole('link', { name: says('Elsewhere (2025), Find in your sources') });
    expect(other.getAttribute('href')).toBe('/search?q=Elsewhere');
    expect(other.querySelector('svg.lucide-search')).toBeTruthy();
    expect(asked('catalog.search')).toEqual([
      { query: 'Far Shore', contentTypes: ['movie'], limit: 8 },
      { query: 'Elsewhere', contentTypes: ['series'], limit: 8 },
    ]);
  });

  it('is the same link before and after it is found, so the focus stays on it', async () => {
    trending([far]);
    let answer: () => void = () => undefined;
    rpcMock.handlers['catalog.search'] = (a) => new Promise((r) => (answer = () => r(has(a))));
    open();
    const link = await within(await row('tmdb-trending')).findByRole('link', { name: says(/Find in your sources$/) });
    act(() => link.focus());
    await waitFor(() => expect(asked('catalog.search')).toHaveLength(1));
    await act(async () => answer());
    await waitFor(() => expect(link.getAttribute('href')).toBe('/s/s1/movie/fs'));
    expect(document.activeElement).toBe(link);
  });

  it('is matched by name and kind, with the year give or take one', () => {
    const found = { live: [], movies: [film(movie('1'), 'Far Shore 2', { year: 2026 }), film(movie('2'), 'FAR SHORE!', { year: 2025 }), film(movie('3'), 'Far Shore', { year: 2019 })], series: [] };
    const match = (title: string, year?: number, mediaType: 'movie' | 'tv' = 'movie', all = found) => trendingMatch({ tmdbId: 1, mediaType, title, ...(year ? { year } : {}) }, all);
    expect(match('Far Shore', 2026)?.title).toBe('FAR SHORE!');
    expect(match('Far Shore', 2010)).toBeUndefined();
    expect(match('Far Shore', 2026, 'tv')).toBeUndefined();
    expect(match('Amélie', undefined, 'movie', { live: [], movies: [film(movie('4'), 'Amelie (2001)', { titleBase: 'Amelie', year: 2001 })], series: [] })?.titleBase).toBe('Amelie');
  });
});

describe('what a card asks for by itself waits until it is near the view', () => {
  /** An IntersectionObserver that reports only what the test says is in view. */
  function stubObserver() {
    const observers: { report: IntersectionObserverCallback; targets: Set<Element> }[] = [];
    vi.stubGlobal(
      'IntersectionObserver',
      vi.fn(function (this: object, report: IntersectionObserverCallback) {
        const o = { report, targets: new Set<Element>() };
        observers.push(o);
        return Object.assign(this, {
          observe: (el: Element) => o.targets.add(el),
          unobserve: (el: Element) => o.targets.delete(el),
          disconnect: () => o.targets.clear(),
          takeRecords: () => [],
        });
      }),
    );
    return (el: Element) =>
      act(() => {
        for (const o of observers) if (o.targets.has(el)) o.report([{ target: el, isIntersecting: true } as unknown as IntersectionObserverEntry], {} as IntersectionObserver);
      });
  }
  afterEach(() => vi.unstubAllGlobals());

  it('a trending title its place in the sources, after the page went idle', async () => {
    const inView = stubObserver();
    mockHome({ settings: { tmdb: { ...settings().tmdb, enabled: true } } });
    rpcMock.handlers['tmdb.trending'] = () => ['Far Shore', 'Elsewhere', 'Third Light'].map((title, i) => ({ tmdbId: i, mediaType: 'movie', title, year: 2024 }));
    rpcMock.handlers['catalog.search'] = () => ({ live: [], movies: [], series: [] });
    open();
    const list = await row('tmdb-trending');
    // Past the idle wait (whenIdle falls back to 200 ms here): nothing near, nothing asked.
    await settle(400);
    expect(asked('catalog.search')).toEqual([]);
    inView(within(list).getByRole('link', { name: says(/^Elsewhere/) }));
    await waitFor(() => expect(asked('catalog.search')).toEqual([{ query: 'Elsewhere', contentTypes: ['movie'], limit: 8 }]));
  });

  it('a half-watched title its wide picture', async () => {
    const inView = stubObserver();
    open({ off: ['hero'], half: [signal, harbor], items: { v1: show(series('v1'), 'Harbor Nine', { backdropUrl: 'https://img.test/w.jpg' }) } });
    const card = await within(await row('up-next')).findByRole('button', { name: says(/^Resume Harbor Nine/) });
    await settle(100);
    expect(asked('catalog.item')).toEqual([]);
    inView(card);
    await waitFor(() => expect(card.innerHTML).toContain(encodeURIComponent('https://img.test/w.jpg')));
    expect(asked('catalog.item')).toEqual([{ ref: series('v1') }]);
  });
});

describe('without the server', () => {
  it('Home waits quietly behind the strip that says so', async () => {
    mockHome();
    rpcMock.handlers['sources.list'] = () => {
      throw { code: 'network', message: 'server unreachable', details: { transport: 'unreachable' } };
    };
    act(() => useConnectionStore.setState({ offline: true }));
    open();
    expect(await screen.findByText('Waiting for the server')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

it('every name on Home is one a person can hear: no marks, no blanks', async () => {
  open({ half: [signal], favorites: [favorite(live('c1'), 'US| News 24')], nowNext: { 's1|live|c1': onAir('Morning Bulletin') }, movies: [film(movie('m9'), 'Open Water')] });
  await row('up-next');
  for (const el of screen.getByTestId('dashboard').querySelectorAll('button, a')) expect(spoken(el.getAttribute('aria-label') ?? el.textContent).trim(), el.outerHTML.slice(0, 120)).not.toBe('');
});
