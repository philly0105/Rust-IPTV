/**
 * What Home does for one change (performance audit SH-1, SH-4, L1-sources-home-14).
 *
 * - SH-4: each row is memoized with stable props, so one answer re-renders the row it belongs to, and
 *   another still under the picture re-renders the picture alone.
 * - SH-1: the shell's router and settings readers live in leaf components, so a navigation (a typed
 *   `?q=` included) and a settings write (the `lastRoute` save) leave ShellLayout, the player dock
 *   under it, and Home's cards alone.
 * - Everything on the page is asked for once.
 */
import { configure, act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { homeRecentArgs } from '@/api/bootPrefetch';
import { queryClient, rpcKey } from '@/api/query';

import { installDomStubs, makeSource, renderRoutes, rpcMock, settings } from '../../test/harness';
import { channel, favorite, film, half, heroTitle, homeRoutes, live, mockHome, movie, onAir, row, saved, seen, series, show, stills } from './fixtures';

// The whole shell renders here, with Home and its lazy overlays (palette, shortcut help): a cold
// first render under a loaded full-suite run can pass the 1 s default.
configure({ asyncUtilTimeout: 4000 });

const counts = vi.hoisted(() => ({ cards: new Map<string, number>(), dock: 0 }));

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
  playItem: async () => undefined,
  restorePlayback: async () => false,
  PlayerDock: () => {
    counts.dock++;
    return null;
  },
  ExternalPlaybackFooter: () => null,
}));
// Counts each card's renders by its name; the real card renders underneath.
vi.mock('../cards', async (orig) => {
  const real = await orig<typeof import('../cards')>();
  const { createElement } = await import('react');
  const one = (name: string) => counts.cards.set(name, (counts.cards.get(name) ?? 0) + 1);
  return {
    ...real,
    RailPoster: (p: Parameters<typeof real.RailPoster>[0]) => (one(p.title), createElement(real.RailPoster, p)),
    ChannelCard: (p: Parameters<typeof real.ChannelCard>[0]) => (one(p.name), createElement(real.ChannelCard, p)),
    ContinueCard: (p: Parameters<typeof real.ContinueCard>[0]) => (one(p.title), createElement(real.ContinueCard, p)),
    NameCard: (p: Parameters<typeof real.NameCard>[0]) => (one(p.show.title), createElement(real.NameCard, p)),
  };
});
vi.mock('../../NowTile', async (orig) => {
  const real = await orig<typeof import('../../NowTile')>();
  const { createElement } = await import('react');
  return {
    ...real,
    NowTile: (p: Parameters<typeof real.NowTile>[0]) => (counts.cards.set(p.name, (counts.cards.get(p.name) ?? 0) + 1), createElement(real.NowTile, p)),
  };
});

const { ShellLayout } = await import('../../ShellLayout');
const { shellRoutes } = await import('../../routes');
const { forgetHomePicks } = await import('../useHomePicks');

const metro = seen(live('3', 's2'), 'Metro Sport', { viewedAt: '2026-10-11T08:00:00Z' });

/** Something in every row, and several stills under the picture. */
async function openHome() {
  mockHome({
    sources: [makeSource('s1', { name: 'Night Portal' }), makeSource('s2', { name: 'Backup', position: 1 })],
    half: ['The Long Signal', 'Paper Moons', 'Cold Harbor'].map((title, i) => half(movie(`h${i}`), title)),
    favorites: [favorite(live('1'), 'Harbor News'), favorite(movie('f1'), 'Loved Film')],
    recent: [metro],
    saved: [saved(movie('50'), 'Saved Film')],
    movies: [film(movie('99'), 'Fresh Arrival')],
    shows: [show(series('98'), 'Fresh Show')],
    channels: [channel(live('7'), 'City One')],
    items: Object.fromEntries([['h0', film(movie('h0'), 'The Long Signal')], ['h1', film(movie('h1'), 'Paper Moons')], ['h2', film(movie('h2'), 'Cold Harbor')], ['50', film(movie('50'), 'Saved Film')], ['1', channel(live('1'), 'Harbor News')], ['7', channel(live('7'), 'City One')]]),
    nowNext: { 's1|live|1': onAir('Morning Bulletin'), 's1|live|7': onAir('Match Day') },
  });
  const view = renderRoutes(homeRoutes(<ShellLayout />, shellRoutes), '/dashboard');
  for (const id of ['up-next', 'on-now', 'recent-live', 'new-movies', 'new-shows', 'my-list', 'favorite-vod']) await row(id);
  await still();
  return view;
}

const flush = () =>
  act(async () => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
  });
/** Until no question is open and no card has rendered for a few rounds: on a busy machine the last answers come late. */
async function still() {
  const now = () => `${queryClient.isFetching()} ${rpcMock.calls.length} ${[...counts.cards.values()].join()}`;
  let last = '';
  while (queryClient.isFetching() > 0 || last !== now()) {
    last = now();
    await flush();
  }
}
/** The cards that rendered again since `before`, by name. */
const again = (before: ReadonlyMap<string, number>) => [...counts.cards].filter(([name, n]) => n !== before.get(name)).map(([name]) => name).sort();

beforeAll(installDomStubs);
beforeEach(() => {
  localStorage.clear();
  forgetHomePicks();
  counts.cards.clear();
  counts.dock = 0;
});
afterEach(cleanup);

describe('Home rows (SH-4)', () => {
  it("one answer re-renders its own row's cards only", async () => {
    await openHome();
    const before = new Map(counts.cards);
    for (const name of ['Paper Moons', 'Harbor News', 'City One', 'Metro Sport', 'Fresh Arrival', 'Fresh Show', 'Saved Film', 'Loved Film']) expect(before.get(name), name).toBeGreaterThan(0);
    await act(async () => {
      queryClient.setQueryData(rpcKey('recent.list', homeRecentArgs()), [seen(live('4', 's2'), 'City FM'), metro]);
    });
    await flush();
    // The row of recent channels, and On now, which puts the channels they watch first.
    expect(again(before)).toEqual(['City FM', 'City One', 'Metro Sport']);
  });

  it('another still under the picture re-renders no card', async () => {
    await openHome();
    const before = new Map(counts.cards);
    const [first, second] = stills();
    expect(heroTitle()).toBe('The Long Signal');
    fireEvent.click(screen.getAllByRole('tab').find((b) => b.getAttribute('aria-selected') === 'false')!);
    await flush();
    expect(heroTitle()).not.toBe('The Long Signal');
    // The stills keep their places too.
    expect(stills().slice(0, 2)).toEqual([first, second]);
    expect(again(before)).toEqual([]);
  });

  it('a minute going by re-renders only what says how long is left', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    try {
      await openHome();
      const before = new Map(counts.cards);
      act(() => void vi.advanceTimersByTime(60_000));
      await flush();
      expect(again(before)).toEqual(['City One', 'Harbor News']);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the shell (SH-1)', () => {
  it('the last screen, saved a moment after they come, renders no card again', async () => {
    await openHome();
    const before = new Map(counts.cards);
    await act(async () => {
      queryClient.setQueryData(rpcKey('settings.get'), settings({ lastRoute: '/dashboard' }));
    });
    await flush();
    expect(again(before)).toEqual([]);
    // A setting they do draw from.
    await act(async () => {
      queryClient.setQueryData(rpcKey('settings.get'), settings({ lastRoute: '/dashboard', coverSize: 'large' }));
    });
    await flush();
    expect(again(before)).toEqual(['Fresh Arrival', 'Loved Film', 'Saved Film']);
  });

  it('a navigation and a settings write leave the shell and the player dock alone', async () => {
    const { router } = await openHome();
    // The first press loads the player module (schedulePlayerLoad).
    fireEvent.pointerDown(window);
    await flush();
    expect(counts.dock).toBeGreaterThan(0);
    const dock = counts.dock;

    // A query-only change on the same screen, as typing in a page's search field writes.
    await act(async () => {
      await router.navigate('/dashboard?q=a');
    });
    await flush();
    // The lastRoute save's answer lands in the settings cache.
    await act(async () => {
      queryClient.setQueryData(rpcKey('settings.get'), settings({ lastRoute: '/dashboard?q=a' }));
    });
    await flush();

    expect(router.state.location.search).toBe('?q=a');
    expect(counts.dock).toBe(dock);
  });
});

describe('what Home asks for (L1-sources-home-14)', () => {
  it('everything once on a cold load, and nothing of a provider', async () => {
    await openHome();
    const asked = new Map<string, number>();
    for (const c of rpcMock.calls) {
      const k = `${c.cmd} ${JSON.stringify(c.args ?? null)}`;
      asked.set(k, (asked.get(k) ?? 0) + 1);
    }
    expect(asked.get('watchlist.list {}')).toBe(1);
    expect([...asked].filter(([, n]) => n > 1).map(([k]) => k)).toEqual([]);
    // A panel counts every connection: opening Home makes none.
    expect([...asked.keys()].filter((k) => /^(xtream|stalker|m3u|sources\.(refresh|test))\b/.test(k))).toEqual([]);
  });
});
