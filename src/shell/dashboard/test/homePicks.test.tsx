/** The top of Home on the page: what stays there, what goes, and what never shows, as the lists behind it change. */

import { act, cleanup, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ItemRef } from '@/api/types';

import { installDomStubs, makeSource, playerMock, renderRoutes, rpcMock } from '../../test/harness';
import { asked, channel, favorite, film, half, hero, heroTitle, homeRoutes, live, mockHome, movie, onAir, says, seen, stills } from './fixtures';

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
  getConnectionState: () => 'closed',
}));
vi.mock('@/features/player', () => ({
  playItem: (...a: unknown[]) => (playerMock.playItem as (...x: unknown[]) => Promise<void>)(...a),
  restorePlayback: async () => false,
  PlayerDock: () => null,
  ExternalPlaybackFooter: () => null,
}));

const { ShellLayout } = await import('../../ShellLayout');
const { shellRoutes } = await import('../../routes');
await import('../ChannelMenuBody');
const { invalidate, queryClient } = await import('@/api/query');
const { applyStatus } = await import('@/features/parental/status');
const { usePendingRemovals } = await import('@/features/sources/lib/pendingRemoval');
const { usePlaying } = await import('../../playing');
const { forgetHomePicks } = await import('../useHomePicks');
const { PARENTAL_OFF } = await import('./fixtures');

const open = () => renderRoutes(homeRoutes(<ShellLayout />, shellRoutes), '/dashboard');
/** Every heading, skeleton or gap the top showed since the last call, in order. */
function watchTop() {
  const seenStates: string[] = [];
  const look = () => {
    const now = screen.queryByTestId('home-hero') ? heroTitle() : screen.queryByTestId('hero-skeleton') ? '(skeleton)' : '(nothing)';
    if (seenStates.at(-1) !== now) seenStates.push(now);
  };
  const o = new MutationObserver(look);
  look();
  o.observe(document.body, { childList: true, subtree: true, characterData: true });
  return { states: seenStates, stop: () => o.disconnect() };
}

beforeAll(installDomStubs);
beforeEach(() => {
  queryClient.clear();
  localStorage.clear();
  forgetHomePicks();
  playerMock.playItem.mockClear();
  usePendingRemovals.setState({ ids: new Set() });
  usePlaying.setState({ item: null, movable: false, inHero: false });
});
afterEach(cleanup);

describe('Ask mode at the top of Home', () => {
  const ask = { enabled: true, mode: 'ask' as const };

  it('leaves out what asks for the PIN, its name in the stills included', async () => {
    mockHome({ parental: ask, half: [half(movie('m1'), 'Behind the PIN'), half(movie('m2'), 'Open Water')], movies: [film(movie('m3'), 'New Here')] });
    rpcMock.handlers['parental.check'] = () => [movie('m1')];
    open();
    await screen.findByTestId('home-hero');
    expect(heroTitle()).toBe('Open Water');
    await waitFor(() => expect(stills()).toEqual(['Open Water', 'New Here']));
  });

  it('keeps the picture while a list that changed is checked again', async () => {
    const data = mockHome({
      parental: ask,
      favorites: [favorite(live('c1'), 'News 24')],
      nowNext: { 's1|live|c1': onAir('Morning Bulletin') },
      movies: [film(movie('m3'), 'New Here')],
    });
    open();
    await screen.findByTestId('home-hero');
    expect(heroTitle()).toBe('Morning Bulletin');
    const heart = await within(hero()).findByTestId('home-hero-favorite');
    act(() => heart.focus());
    const top = watchTop();
    // Another favorite comes in, from the other window say: its check takes a moment.
    let answer: (v: ItemRef[]) => void = () => undefined;
    rpcMock.handlers['parental.check'] = () => new Promise<ItemRef[]>((r) => (answer = r));
    data.favorites = [...data.favorites!, favorite(live('c2'), 'Sport 1')];
    await act(() => invalidate('favorites.'));
    await waitFor(() => expect(asked('parental.check').length).toBeGreaterThan(1));
    await act(async () => answer([]));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    top.stop();
    expect(top.states).toEqual(['Morning Bulletin']);
    expect(document.activeElement).toBe(within(hero()).getByTestId('home-hero-favorite'));
  });

  it('shows the rows when the check fails, and nothing at the top', async () => {
    mockHome({ parental: ask, half: [half(movie('m1'), 'The Long Signal'), half(movie('m2'), 'Open Water')] });
    rpcMock.handlers['parental.check'] = () => {
      throw new Error('broken');
    };
    open();
    const row = await screen.findByTestId('dashboard-rail-up-next');
    expect(await within(row).findByRole('button', { name: says(/^Resume The Long Signal/) })).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId('hero-skeleton')).toBeNull());
    expect(screen.queryByTestId('home-hero')).toBeNull();
  });
});

describe('what goes from the top of Home', () => {
  const hiding = { enabled: true, mode: 'hide' as const };

  it('what Hide mode hides, although it filled the window', async () => {
    const data = mockHome({
      parental: { ...hiding, unlocked: true },
      movies: [film(movie('m1'), 'After Dark', { backdropUrl: 'https://img.test/w1.jpg' }), film(movie('m2'), 'Open Water')],
      items: { m1: film(movie('m1'), 'After Dark'), m2: film(movie('m2'), 'Open Water') },
    });
    open();
    await screen.findByTestId('home-hero');
    expect(heroTitle()).toBe('After Dark');
    // The unlock runs out: the core drops it from every list and answers no more for it.
    data.movies = [film(movie('m2'), 'Open Water')];
    delete data.items!['m1'];
    act(() => applyStatus({ ...PARENTAL_OFF, ...hiding, unlocked: false }));
    await waitFor(() => expect(heroTitle()).toBe('Open Water'));
    expect(document.body.textContent).not.toContain('After Dark');
  });

  it('a source waiting out its delete-undo window, until the undo brings it back', async () => {
    mockHome({
      sources: [makeSource('s1', { name: 'Night Portal' }), makeSource('s2', { name: 'Backup' })],
      half: [half(movie('m1', 's2'), 'Leaving Soon'), half(movie('m2'), 'Open Water')],
      favorites: [favorite(live('c1', 's2'), 'News 24')],
      nowNext: { 's2|live|c1': onAir('Morning Bulletin') },
    });
    open();
    await waitFor(() => expect(stills()).toHaveLength(3));
    fireEvent.click(within(hero()).getAllByRole('tab').find((b) => b.getAttribute('aria-label')!.includes('Morning Bulletin'))!);
    expect(heroTitle()).toBe('Morning Bulletin');
    act(() => usePendingRemovals.setState({ ids: new Set(['s2']) }));
    await waitFor(() => expect(heroTitle()).toBe('Open Water'));
    expect(within(hero()).queryAllByRole('tab')).toHaveLength(0);
  });

  it('a channel they hide, from its own menu', async () => {
    const data = mockHome({
      favorites: [favorite(live('c1'), 'News 24')],
      nowNext: { 's1|live|c1': onAir('Morning Bulletin') },
      movies: [film(movie('m1'), 'Open Water')],
      items: { c1: channel(live('c1'), 'News 24'), m1: film(movie('m1'), 'Open Water') },
    });
    rpcMock.handlers['channels.setHidden'] = () => {
      data.favorites = [];
      rpcMock.handlers['channels.edits'] = () => [{ ref: live('c1'), hidden: true }];
      return null;
    };
    open();
    await screen.findByTestId('home-hero');
    expect(heroTitle()).toBe('Morning Bulletin');
    fireEvent.click(await within(hero()).findByTestId('home-hero-more'));
    fireEvent.click(await within(await screen.findByRole('menu')).findByRole('menuitem', { name: /Hide channel/ }));
    await waitFor(() => expect(heroTitle()).toBe('Open Water'));
  });
});

describe('what stays at the top of Home', () => {
  it('a favorite whose heart was just pressed there, so a second press can put it back', async () => {
    const data = mockHome({
      favorites: [favorite(live('c1'), 'News 24')],
      nowNext: { 's1|live|c1': onAir('Morning Bulletin') },
      movies: [film(movie('m1'), 'Open Water')],
      items: { c1: channel(live('c1'), 'News 24') },
    });
    rpcMock.handlers['favorites.toggle'] = () => {
      const isFavorite = data.favorites!.length === 0;
      data.favorites = isFavorite ? [favorite(live('c1'), 'News 24')] : [];
      return { isFavorite };
    };
    open();
    const heart = await screen.findByTestId('home-hero-favorite');
    await waitFor(() => expect(heart.getAttribute('aria-pressed')).toBe('true'));
    act(() => heart.focus());
    fireEvent.click(heart);
    await waitFor(() => expect(screen.getByTestId('home-hero-favorite').getAttribute('aria-pressed')).toBe('false'));
    expect(within(hero()).getByRole('heading', { level: 2 }).textContent).toMatch(/Morning Bulletin|News 24/);
    expect(document.activeElement).toBe(screen.getByTestId('home-hero-favorite'));
  });

  it('a new title that newer ones pushed out of the list: the picture never changes by itself', async () => {
    const data = mockHome({ movies: [film(movie('m1'), 'Open Water', { backdropUrl: 'https://img.test/w1.jpg' })], items: { m1: film(movie('m1'), 'Open Water') } });
    open();
    await screen.findByTestId('home-hero');
    data.movies = [film(movie('m2'), 'Newer Still', { backdropUrl: 'https://img.test/w2.jpg' })];
    await act(() => invalidate('catalog.recentlyAdded'));
    await waitFor(() => expect(stills()).toEqual(['Open Water', 'Newer Still']));
    expect(heroTitle()).toBe('Open Water');
  });

  it('what is on a channel, while the guide is asked again after a visit elsewhere', async () => {
    const data = mockHome({
      favorites: [favorite(live('c1'), 'News 24')],
      nowNext: { 's1|live|c1': onAir('Morning Bulletin'), 's1|live|c2': onAir('Match Day') },
      items: { c1: channel(live('c1'), 'News 24') },
    });
    const { router } = open();
    await screen.findByTestId('home-hero');
    expect(heroTitle()).toBe('Morning Bulletin');
    await act(() => router.navigate('/recent'));
    // Another channel was watched meanwhile, so the next guide call is a new one, and slow.
    data.recent = [seen(live('c2'), 'Sport 1')];
    await act(() => invalidate('recent.'));
    let answer: () => void = () => undefined;
    rpcMock.handlers['epg.nowNext'] = () => new Promise((r) => (answer = () => r(data.nowNext)));
    await act(() => router.navigate('/dashboard'));
    const top = watchTop();
    await screen.findByTestId('home-hero');
    await waitFor(() => expect(asked('epg.nowNext')).toHaveLength(2));
    expect(heroTitle()).toBe('Morning Bulletin');
    await act(async () => answer());
    top.stop();
    expect(top.states.filter((s) => s !== '(skeleton)' && s !== '(nothing)')).toEqual(['Morning Bulletin']);
  });
});

describe('the first screen and the top picture', () => {
  it('shows the rows before the new titles have answered, also with nothing half-watched and nothing on', async () => {
    mockHome({ favorites: [favorite(live('c1'), 'News 24')], channels: [channel(live('c2'), 'Sport 1')] });
    rpcMock.handlers['catalog.recentlyAdded'] = () => new Promise(() => undefined);
    open();
    const row = await screen.findByTestId('dashboard-rail-up-next');
    expect(await within(row).findByRole('button', { name: says(/^Play News 24/) })).toBeTruthy();
    expect(screen.getByTestId('hero-skeleton')).toBeTruthy();
    cleanup();
    // Someone new: only the source's channels, of which some are on.
    queryClient.clear();
    mockHome({ channels: [channel(live('c2'), 'Sport 1')], nowNext: { 's1|live|c2': onAir('Match Day') } });
    rpcMock.handlers['catalog.recentlyAdded'] = () => new Promise(() => undefined);
    open();
    expect(await screen.findByRole('button', { name: says(/^Play Sport 1/) })).toBeTruthy();
  });

  it('keeps the place of the stills until it is known whether there are any', async () => {
    let answer: (v: unknown) => void = () => undefined;
    mockHome({ half: [half(movie('m1'), 'The Long Signal')] });
    rpcMock.handlers['favorites.list'] = () => new Promise((r) => (answer = r));
    open();
    await screen.findByTestId('home-hero');
    expect(within(hero()).queryAllByRole('tab')).toHaveLength(0);
    expect(within(hero()).getByTestId('home-picks-skeleton')).toBeTruthy();
    await act(async () => answer([]));
    // Nothing else to offer after all: the place goes.
    await waitFor(() => expect(within(hero()).queryByTestId('home-picks-skeleton')).toBeNull());
  });
});
