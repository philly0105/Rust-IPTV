/**
 * The top bar (TopBar.tsx), the way around the app from 640 px up: its places and where each one
 * leads, the one the page on show belongs to, what it says about the sources and about downloads
 * and recordings, how it steps down until it fits, the keys that move along it, and how it comes
 * back over a page that took the whole window.
 */

import { act, cleanup, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useEffect, useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { queryClient, rpcKey } from '@/api/query';
import type { PlaybackPosition, RecentEntry, Source } from '@/api/types';

import { actEnvironment, fakeResizeObservers, installDomStubs, makeSource, Page, renderRoutes, rpcMock, settings } from './harness';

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
  playItem: async () => undefined,
  restorePlayback: async () => false,
  PlayerDock: () => null,
  ExternalPlaybackFooter: () => null,
}));

const { ShellLayout } = await import('../ShellLayout');
const { useShell, useShellStore } = await import('../store');
const { BAR_TIGHTEST } = await import('../barFit');
const { resetRouteIntentForTests, setRouteWarmer } = await import('../routeIntent');

/** A page with a main list that takes Tab at its current row, as most pages have. */
function ListPage() {
  return (
    <Page>
      <button type="button">a tool</button>
      <div data-skip-target="">
        <button type="button" tabIndex={-1}>
          first row
        </button>
        <button type="button" tabIndex={0}>
          current row
        </button>
      </div>
    </Page>
  );
}

const onBack = vi.fn();
/** A page deeper in: the window has no browser chrome to leave it by. */
function DetailPage() {
  const shell = useShell();
  useEffect(() => shell.setHeader({ title: 'The Copper Meridian', bare: true, back: { onClick: onBack } }), [shell]);
  return <h1>The Copper Meridian</h1>;
}

/** A page that asks the bar to step aside while `aside` is set (Multi-view on a short window). */
function AsidePage() {
  const [aside, setAside] = useState(true);
  const shell = useShell();
  useEffect(() => shell.setHeader({ title: 'Multi-view', stepAside: aside }), [shell, aside]);
  return (
    <Page>
      aside page
      <button type="button" onClick={() => setAside(false)}>
        back in
      </button>
    </Page>
  );
}

function routes() {
  const pages = ['dashboard', 'favorites', 'my-list', 'lists/*', 'recent', 'downloads', 'my-videos/*', 'scheduled', 'stats', 'sources', 'settings/*', 'search', 'epg', 'sports/*'];
  return [
    {
      path: '/',
      element: <ShellLayout />,
      children: [
        ...pages.map((path) => ({ path, element: <Page>{`${path.replace('/*', '')} page`}</Page> })),
        { path: 'multiview', element: <Page>multiview page</Page> },
        { path: 'streaming/*', element: <Page>streaming page</Page> },
        { path: 'list-page', element: <ListPage /> },
        { path: 's/:sourceId/movie/:id', element: <DetailPage /> },
        { path: 's/:sourceId/*', element: <Page>source page</Page> },
        { path: 'live/archive/:sourceId/:channel', element: <Page>archive page</Page> },
        { path: 'aside', element: <AsidePage /> },
      ],
    },
  ];
}

/** An Xtream account after its first import: its counts are answers, so empty sections drop out. */
const imported = (id: string, over: Partial<Source> = {}) =>
  makeSource(id, { lastRefreshAt: '2026-10-24T10:00:00Z', radioCount: 0, seriesCount: 0, ...over });

/** Movies but no series, and a backup with series but no movies. */
const night = imported('s1', { name: 'Night Portal', movieCount: 40 });
const backup = imported('s2', { name: 'Backup', position: 1, channelCount: 80, movieCount: 0, seriesCount: 5 });

function handlers(sources: Source[] = [night, backup]) {
  rpcMock.reset();
  const h = rpcMock.handlers;
  h['settings.get'] = () => settings();
  h['settings.update'] = (a) => settings((a as { patch: object }).patch);
  h['sources.list'] = () => sources;
  h['parental.status'] = () => ({ enabled: false, mode: 'hide', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
  h['recent.list'] = (): RecentEntry[] => [];
  h['positions.continueWatching'] = (): PlaybackPosition[] => [];
  h['favorites.list'] = () => [];
  h['downloads.list'] = () => [];
  h['recordings.list'] = () => [];
}

const bar = () => screen.findByTestId('top-bar');
const nav = async () => within(await bar()).getByRole('navigation', { name: 'Main navigation' });
const names = (el: HTMLElement) => within(el).getAllByRole('link').map((l) => l.textContent);
const href = (el: HTMLElement, name: string) => within(el).getByRole('link', { name }).getAttribute('href');
/** What the whole bar marks as the place the page belongs to: its places and Sources and settings. */
const current = (el: HTMLElement) =>
  within(el)
    .getAllByRole('link')
    .filter((l) => l.getAttribute('aria-current') === 'page')
    .map((l) => l.textContent);
/** The bar once the sources are in: Live leads to one. */
async function loaded(to = '/s/s1/live') {
  const el = await nav();
  await waitFor(() => expect(href(el, 'Live')).toBe(to));
  return el;
}

beforeAll(installDomStubs);
beforeEach(() => {
  handlers();
  onBack.mockClear();
  localStorage.clear();
  useShellStore.setState({ paletteOpen: false, helpOpen: false, panelOpen: false, navPeek: false, takeover: null, header: null, headerOwner: null });
});
afterEach(() => {
  cleanup();
  resetRouteIntentForTests();
  setRouteWarmer(() => undefined);
  document.documentElement.dir = 'ltr';
  vi.restoreAllMocks();
});

describe('the places', () => {
  it('are one row of links: the app before them, Sources and settings after', async () => {
    renderRoutes(routes(), '/dashboard');
    const places = await loaded();
    expect(names(places)).toEqual(['Home', 'Live', 'Guide', 'Movies', 'Shows', 'Game Day', 'Library', 'Search']);
    expect(within(places).getAllByRole('link').map((l) => l.getAttribute('href'))).toEqual([
      '/dashboard',
      '/s/s1/live',
      '/epg',
      '/s/s1/movies',
      '/s/s2/series',
      '/sports',
      '/my-list',
      '/search',
    ]);
    const header = await bar();
    expect(screen.getAllByRole('banner')).toEqual([header]);
    const all = within(header).getAllByRole('link');
    // The app's own mark, not a drawing in CSS, and its name in words.
    expect(all[0]).toBe(within(header).getByRole('link', { name: 'Tsrust IPTV' }));
    expect(all[0]!.getAttribute('href')).toBe('/dashboard');
    expect(all[0]!.querySelector('svg')).toBeTruthy();
    expect(all[0]!.textContent).toBe('Tsrust IPTV');
    expect(all.at(-1)).toBe(within(header).getByRole('link', { name: 'Sources and settings' }));
    expect(all.at(-1)!.getAttribute('href')).toBe('/sources');
    expect(places.contains(all.at(-1)!)).toBe(false);
  });

  it('thirty sources leave the bar as it is: Sources and settings never moves out of reach', async () => {
    handlers(Array.from({ length: 30 }, (_, i) => imported(`s${i}`, { name: `Source ${i}`, position: i, seriesCount: 5 })));
    renderRoutes(routes(), '/dashboard');
    const places = await loaded('/s/s0/live');
    expect(names(places)).toHaveLength(8);
    expect(within(await bar()).queryByText(/Source \d/)).toBeNull();
    expect(within(await bar()).getByRole('link', { name: 'Sources and settings' })).toBeTruthy();
  });

  it('Live, Movies and Shows open the source on show, else the one last opened, else the first that has them', async () => {
    localStorage.setItem('tsrust.lastSource', 's2');
    const { router } = renderRoutes(routes(), '/dashboard');
    const places = await loaded('/s/s2/live');
    // The last source has no movies: the first that has them.
    expect(href(places, 'Movies')).toBe('/s/s1/movies');
    expect(href(places, 'Shows')).toBe('/s/s2/series');
    // The source on show wins over the remembered one at once, not a navigation later.
    await act(() => router.navigate('/s/s1/movies'));
    expect(href(places, 'Live')).toBe('/s/s1/live');
    expect(href(places, 'Movies')).toBe('/s/s1/movies');
    expect(href(places, 'Shows')).toBe('/s/s2/series');
  });

  it('Live leaves out a first source that failed or has no channels (L3-app-6)', async () => {
    handlers([
      imported('bad', { name: 'Header M3U', position: 1, channelCount: 0, lastError: 'HTTP 404' }),
      imported('empty', { name: 'Films', position: 2, channelCount: 0, movieCount: 9 }),
      imported('good', { name: 'Night Portal', position: 3, channelCount: 120 }),
    ]);
    renderRoutes(routes(), '/dashboard');
    await loaded('/s/good/live');
  });

  it('leaves out Movies and Shows when no source has them', async () => {
    handlers([makeSource('m', { kind: 'm3u', name: 'Playlist', movieCount: 0, seriesCount: 0 })]);
    renderRoutes(routes(), '/dashboard');
    expect(names(await loaded('/s/m/live'))).toEqual(['Home', 'Live', 'Guide', 'Game Day', 'Library', 'Search']);
  });

  it('with no sources, a place that needs one steps back, leads to the Sources page and stays current there', async () => {
    handlers([]);
    const { router } = renderRoutes(routes(), '/dashboard');
    const places = await nav();
    const dim = (name: string) => within(places).getByRole('link', { name }).className.includes('text-fg-subtle');
    await waitFor(() => expect(dim('Live')).toBe(true));
    for (const name of ['Guide', 'Movies', 'Shows']) expect(dim(name), name).toBe(true);
    // Games come from ESPN, and Search, Library and Home have something to say without a source.
    for (const name of ['Game Day', 'Library', 'Search']) expect(dim(name), name).toBe(false);
    for (const [name, section] of [['Live', 'live'], ['Movies', 'movies'], ['Shows', 'series']] as const) {
      expect(href(places, name), name).toBe(`/sources?for=${section}`);
    }
    fireEvent.click(within(places).getByRole('link', { name: 'Movies' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/sources'));
    // The link the user pressed keeps the mark, not Sources and settings.
    expect(current(await bar())).toEqual(['Movies']);
    await act(() => router.navigate('/sources'));
    expect(current(await bar())).toEqual(['Sources and settings']);
  });

  it("once a source exists, the Sources page a place led to is the sources' own again: one mark, never two", async () => {
    renderRoutes(routes(), '/sources?for=movies');
    await loaded();
    expect(current(await bar())).toEqual(['Sources and settings']);
  });

  it("carry the tour's anchors, once each: the places themselves, and Search", async () => {
    renderRoutes(routes(), '/dashboard');
    const places = await loaded();
    const anchors = (step: string) => [...document.querySelectorAll(`[data-tour="${step}"]`)];
    expect(anchors('places')).toEqual([places]);
    expect(anchors('search')).toEqual([within(places).getByRole('link', { name: 'Search' })]);
  });

  it('a rest on one starts its page', async () => {
    const warm = vi.fn();
    setRouteWarmer(warm);
    renderRoutes(routes(), '/s/s2/live');
    const places = await loaded('/s/s2/live');
    fireEvent.pointerEnter(within(places).getByRole('link', { name: 'Movies' }));
    await waitFor(() => expect(warm).toHaveBeenCalledWith('/s/s1/movies'));
  });
});

describe('the place on show', () => {
  it.each([
    ['/dashboard', 'Home'],
    ['/s/s1/live', 'Live'],
    ['/s/s1/live/12', 'Live'],
    // A source's stations and the wall of channels are reached from Live and have no place of their own.
    ['/s/s1/radio', 'Live'],
    ['/multiview', 'Live'],
    ['/live/archive/s1/ch1', 'Live'],
    ['/epg', 'Guide'],
    ['/s/s1/movies/c/7', 'Movies'],
    ['/s/s1/movie/9', 'Movies'],
    ['/s/s2/series/4', 'Shows'],
    ['/sports', 'Game Day'],
    ['/my-list', 'Library'],
    ['/lists/abc', 'Library'],
    ['/downloads', 'Library'],
    ['/s/s1/favorites', 'Library'],
    ['/s/s1/recent', 'Library'],
    ['/search', 'Search'],
    ['/s/s1/search', 'Search'],
    ['/sources', 'Sources and settings'],
    ['/settings/playback', 'Sources and settings'],
  ])('on %s it is %s, and only that', async (path, place) => {
    renderRoutes(routes(), path);
    await loaded(path.startsWith('/s/s2/') ? '/s/s2/live' : '/s/s1/live');
    const header = await bar();
    expect(current(header)).toEqual([place]);
    const link = within(header).getByRole('link', { name: place });
    // Drawn as current too, by a shape and a weight, not by colour alone.
    if (place !== 'Sources and settings') {
      expect(link.className).toContain('bg-selected');
      expect(link.className).toContain('font-semibold');
    } else expect(link.className).toContain('pill-dark-hover');
  });

  it("the guide's own archive stays the guide's, and one opened from Live is Live's", async () => {
    const { router } = renderRoutes(routes(), '/dashboard');
    await loaded();
    await act(() => router.navigate('/live/archive/s1/ch1', { state: { from: '/epg?at=2026-11-16T20:00' } }));
    expect(current(await bar())).toEqual(['Guide']);
    await act(() => router.navigate('/live/archive/s1/ch1', { state: { from: '/s/s1/live' } }));
    expect(current(await bar())).toEqual(['Live']);
  });

  it('a page of a source that is not there belongs to no place', async () => {
    renderRoutes(routes(), '/s/gone/movies');
    await loaded();
    await waitFor(async () => expect(current(await bar())).toEqual([]));
  });
});

describe('what Sources and settings says about the sources', () => {
  const setup = async (name: RegExp | string) => within(await bar()).findByRole('link', { name });

  it('a source whose last refresh failed: named, with a dot, and in full on hover', async () => {
    const name = 'A very long provider name that no bar has room for';
    handlers([night, imported('s2', { name, position: 1, lastError: 'HTTP 404' })]);
    renderRoutes(routes(), '/dashboard');
    const link = await setup(`Sources and settings, ${name}, The last refresh failed`);
    expect(link.querySelector('[data-setup-mark="failed"]')).not.toBeNull();
    fireEvent.mouseEnter(link);
    expect((await screen.findByRole('tooltip')).textContent).toBe(`${name}, The last refresh failed`);
  });

  it('a subscription that ends soon or has ended, without asking the provider', async () => {
    renderRoutes(routes(), '/dashboard');
    await loaded();
    const day = 24 * 60 * 60 * 1000;
    const status = (ms: number) => [{ sourceId: 's2', status: 'Active', expDate: new Date(Date.now() + ms).toISOString(), checkedAt: new Date().toISOString() }];
    // Home and the Sources page ask; the bar reads their answer.
    act(() => void queryClient.setQueryData(rpcKey('account.statusAll'), status(3 * day)));
    const soon = await setup(/^Sources and settings, Backup, Expires/);
    expect(soon.querySelector('[data-setup-mark="soon"]')).not.toBeNull();
    act(() => void queryClient.setQueryData(rpcKey('account.statusAll'), status(-day)));
    const ended = await setup('Sources and settings, Backup, Expired');
    expect(ended.querySelector('[data-setup-mark="failed"]')).not.toBeNull();
    // A month off is nothing to say.
    act(() => void queryClient.setQueryData(rpcKey('account.statusAll'), status(60 * day)));
    expect((await setup('Sources and settings')).querySelector('[data-setup-mark]')).toBeNull();
    expect(rpcMock.calls.some((c) => c.cmd.startsWith('account.'))).toBe(false);
  });

  it('nothing when all is well, and nothing about a source waiting out its delete-undo window', async () => {
    const { usePendingRemovals } = await import('@/features/sources/lib/pendingRemoval');
    handlers([night, imported('s2', { name: 'Backup', position: 1, lastError: 'boom' })]);
    act(() => usePendingRemovals.setState({ ids: new Set(['s2']) }));
    try {
      renderRoutes(routes(), '/dashboard');
      await loaded();
      expect((await setup('Sources and settings')).querySelector('[data-setup-mark]')).toBeNull();
      act(() => usePendingRemovals.setState({ ids: new Set() }));
      await setup('Sources and settings, Backup, The last refresh failed');
    } finally {
      act(() => usePendingRemovals.setState({ ids: new Set() }));
    }
  });
});

describe('what runs away from its page', () => {
  it('marks Library while something downloads or records', async () => {
    rpcMock.handlers['downloads.list'] = () => [{ id: 1, status: 'downloading', createdAt: '2026-01-01', updatedAt: '2026-01-01', title: 'A' }];
    rpcMock.handlers['recordings.list'] = () => [{ id: 'r1', status: 'recording', start: '2026-01-01T00:00:00Z', end: '2026-01-01T01:00:00Z' }];
    renderRoutes(routes(), '/dashboard');
    const library = await within(await nav()).findByRole('link', { name: 'Library, 1 downloading, Recording now' });
    // A still dot: nothing in the bar moves by itself.
    expect(library.querySelector('[data-activity-mark="any"]')).not.toBeNull();
    expect((await bar()).querySelector('[class*="animate-"]')).toBeNull();
  });

  it('shows nothing while nothing runs', async () => {
    renderRoutes(routes(), '/dashboard');
    await loaded();
    await waitFor(() => expect(rpcMock.calls.some((c) => c.cmd === 'downloads.list')).toBe(true));
    expect((await bar()).querySelector('[data-activity-mark]')).toBeNull();
  });
});

describe('fitting', () => {
  /** Lays the bar out: `room` px wide, its parts as wide as the step it is on makes them. Back is so much wider than the app's name. */
  function layOut(room: number, back = 0) {
    const WIDTHS = [900, 760, 640, 560, 420];
    const proto = HTMLElement.prototype;
    vi.spyOn(proto, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      if (!this.hasAttribute('data-bar')) return 0;
      const step = Number(this.closest<HTMLElement>('[data-fit]')?.dataset['fit'] ?? 0);
      if (this.tagName === 'NAV') return WIDTHS[step]!;
      return [180, 180, 44, 44, 44][step]! + (this.querySelector('[data-testid="header-back"]') ? back : 0);
    });
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) {
      return this.matches('[data-testid="top-bar"]') ? room : 0;
    });
  }

  it.each([
    [1440, 0],
    [1150, 1],
    [800, 2],
    [700, 3],
    [520, 4],
    // Narrower than its tightest: it stays there.
    [300, 4],
  ])('%i px of room: step %i, before the first paint', async (room, step) => {
    const observers = fakeResizeObservers();
    try {
      layOut(room);
      renderRoutes(routes(), '/dashboard');
      const header = await bar();
      // The observer's callback runs after layout and before paint: what fits is in the page when
      // it returns, not a render later (act off: updates schedule as in the app).
      actEnvironment(false);
      observers.layOut();
      expect(header.dataset['fit']).toBe(String(step));
      expect(BAR_TIGHTEST).toBe(4);
    } finally {
      actEnvironment(true);
      observers.restore();
    }
  });

  it("is worked out again when Back takes the place of the app's name, and when it gives it back", async () => {
    const observers = fakeResizeObservers();
    try {
      layOut(1300, 60);
      const { router } = renderRoutes(routes(), '/dashboard');
      const header = await bar();
      act(() => observers.layOut());
      expect(header.dataset['fit']).toBe('0');
      await act(() => router.navigate('/s/s1/movie/m1'));
      await within(header).findByTestId('header-back');
      act(() => observers.layOut());
      expect(header.dataset['fit']).toBe('1');
      await act(() => router.navigate('/dashboard'));
      await within(header).findByTestId('bar-mark');
      act(() => observers.layOut());
      expect(header.dataset['fit']).toBe('0');
    } finally {
      observers.restore();
    }
  });

  it('at its tightest the places are icons, with the word of the page on show, and every one keeps its name', async () => {
    const observers = fakeResizeObservers();
    try {
      layOut(520);
      renderRoutes(routes(), '/s/s1/movies');
      const places = await loaded();
      act(() => observers.layOut());
      const all = within(places).getAllByRole('link');
      expect(all.map((l) => l.textContent)).toEqual(['Home', 'Live', 'Guide', 'Movies', 'Shows', 'Game Day', 'Library', 'Search']);
      for (const l of all) {
        expect(l.querySelector('svg'), l.textContent!).not.toBeNull();
        expect(l.querySelector('.sr-only') === null, l.textContent!).toBe(l.getAttribute('aria-current') === 'page');
      }
      const header = await bar();
      const setup = within(header).getByRole('link', { name: 'Sources and settings' });
      expect(setup.querySelector('.sr-only')?.textContent).toBe('Sources and settings');
      expect(within(header).getByRole('link', { name: 'Tsrust IPTV' }).textContent).toBe('');
      // What an icon alone does not say, its tooltip does.
      fireEvent.mouseEnter(within(places).getByRole('link', { name: 'Guide' }));
      expect((await screen.findByRole('tooltip')).textContent).toBe('Guide');
    } finally {
      observers.restore();
    }
  });

  it('a word keeps its width when it becomes the place on show, so the row never jumps', async () => {
    renderRoutes(routes(), '/dashboard');
    const places = await loaded();
    for (const l of within(places).getAllByRole('link')) {
      const word = l.querySelector<HTMLElement>('[data-label]')!;
      expect(word.dataset['label']).toBe(word.textContent);
      // The heavier word takes its room unseen, whichever of the two shows.
      expect(word.className).toContain('after:font-semibold');
      expect(word.className).toContain('after:invisible');
    }
  });
});

describe('keys', () => {
  it('left and right move along the bar, mirrored in a right-to-left language, and stop at its ends', async () => {
    renderRoutes(routes(), '/dashboard');
    const places = await loaded();
    const header = await bar();
    const all = within(header).getAllByRole('link');
    const home = within(places).getByRole('link', { name: 'Home' });
    home.focus();
    fireEvent.keyDown(home, { key: 'ArrowRight' });
    expect(document.activeElement?.textContent).toBe('Live');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(all[0]);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(all[0]);
    document.documentElement.dir = 'rtl';
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(home);
    all.at(-1)!.focus();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(all.at(-1));
    // Every link is a Tab stop of its own, as in any row of links.
    for (const l of all) expect(l.getAttribute('tabindex')).toBeNull();
  });

  it('down goes into the page, at the item of its main list that takes Tab', async () => {
    renderRoutes(routes(), '/list-page');
    const places = await loaded();
    const home = within(places).getByRole('link', { name: 'Home' });
    home.focus();
    expect(fireEvent.keyDown(home, { key: 'ArrowDown' })).toBe(false);
    expect(document.activeElement?.textContent).toBe('current row');
  });

  it('a key held with Ctrl, Alt or Shift is not for moving', async () => {
    renderRoutes(routes(), '/dashboard');
    const home = within(await loaded()).getByRole('link', { name: 'Home' });
    home.focus();
    for (const mod of ['ctrlKey', 'altKey', 'shiftKey', 'metaKey']) fireEvent.keyDown(home, { key: 'ArrowRight', [mod]: true });
    expect(document.activeElement).toBe(home);
  });
});

describe('over the page', () => {
  it('has no edge at the top of a page, and a backing once the page has scrolled under it', async () => {
    renderRoutes(routes(), '/dashboard');
    const header = await bar();
    const main = document.getElementById('main')!;
    expect(header.hasAttribute('data-solid')).toBe(false);
    main.scrollTop = 40;
    fireEvent.scroll(main);
    expect(header.hasAttribute('data-solid')).toBe(true);
    main.scrollTop = 0;
    fireEvent.scroll(main);
    expect(header.hasAttribute('data-solid')).toBe(false);
  });

  it("lets a wheel over it scroll the page, and keeps clear of a phone's status bar", async () => {
    renderRoutes(routes(), '/dashboard');
    const header = await bar();
    const by = vi.fn();
    document.getElementById('main')!.scrollBy = by as never;
    fireEvent.wheel(header, { deltaY: 120 });
    expect(by).toHaveBeenCalledWith({ top: 120 });
    // Ctrl and the wheel are the browser's zoom.
    fireEvent.wheel(header, { deltaY: 120, ctrlKey: true });
    expect(by).toHaveBeenCalledTimes(1);
    expect(header.className).toContain('pt-[env(safe-area-inset-top,0px)]');
    // The gaps between its parts belong to the page under them.
    expect(header.className).toContain('pointer-events-none');
    expect(header.className).toContain('*:pointer-events-auto');
  });

  it("leads with Back on a page deeper in, in the place of the app's name", async () => {
    renderRoutes(routes(), '/s/s1/movie/9');
    const header = await bar();
    const back = await within(header).findByRole('button', { name: 'Back' });
    expect(within(header).queryByRole('link', { name: 'Tsrust IPTV' })).toBeNull();
    const first = within(header).getAllByRole('link')[0]!;
    expect(back.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(back);
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

describe('a page that takes the whole window', () => {
  it('has no bar and no room kept for one, but a round Menu button; the window keeps the title', async () => {
    renderRoutes(routes(), '/aside');
    await screen.findByText('aside page');
    expect(screen.queryByTestId('top-bar')).toBeNull();
    expect(screen.getByTestId('shell').style.getPropertyValue('--top-bar')).toContain('safe-area-inset-top');
    expect(screen.getByTestId('bar-aside').getAttribute('aria-label')).toBe('Show the menu');
    expect(document.title).toBe('Multi-view · Tsrust IPTV');
    fireEvent.click(screen.getByRole('button', { name: 'back in' }));
    expect(await bar()).toBeTruthy();
    expect(screen.queryByTestId('bar-aside')).toBeNull();
    expect(screen.getByTestId('shell').style.getPropertyValue('--top-bar')).toBe('');
  });

  it('Menu opens the bar over the page with focus in it; Escape closes it and hands focus back (v-player-07)', async () => {
    renderRoutes(routes(), '/aside');
    await screen.findByText('aside page');
    fireEvent.click(screen.getByTestId('bar-aside'));
    const header = await bar();
    expect(header.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape', code: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('top-bar')).toBeNull());
    expect(document.activeElement).toBe(screen.getByTestId('bar-aside'));
  });

  it('a press on the page closes it too, and a link in it moves on', async () => {
    const { router } = renderRoutes(routes(), '/aside');
    await screen.findByText('aside page');
    fireEvent.click(screen.getByTestId('bar-aside'));
    await bar();
    // The press must not drop focus on <body>.
    expect(fireEvent.mouseDown(screen.getByTestId('bar-scrim'))).toBe(false);
    await waitFor(() => expect(screen.queryByTestId('top-bar')).toBeNull());
    expect(document.activeElement).toBe(screen.getByTestId('bar-aside'));

    fireEvent.click(screen.getByTestId('bar-aside'));
    fireEvent.click(within(await nav()).getByRole('link', { name: 'Guide' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/epg'));
    expect(useShellStore.getState().navPeek).toBe(false);
    expect(screen.queryByTestId('bar-scrim')).toBeNull();
    expect(await bar()).toBeTruthy();
  });
});

describe('what the bars load', () => {
  it('neither menus nor the player: they are in the first download', () => {
    for (const file of ['TopBar.tsx', 'TabBar.tsx', 'PageHead.tsx']) {
      const src = readFileSync(join(__dirname, '..', file), 'utf8');
      const imports = src.match(/^import[^;]*;/gms) ?? [];
      expect(imports.length, file).toBeGreaterThan(3);
      for (const line of imports) {
        expect(line, `${file}: ${line}`).not.toMatch(/\bMenu\b(?! as MenuIcon)/);
        expect(line, `${file}: ${line}`).not.toMatch(/features\/player/);
      }
    }
  });
});
