/**
 * The phone's way around (TabBar.tsx, CB-PHONE-NAV): the tab bar, where Live leads, the More sheet
 * and what is marked in both. Then the palette's empty view and the quieter shortcut reference, the
 * one-time notice for a server reached over plain HTTP (SR-4), and a page that could not load while
 * the server is away. From 640 px up the way around is the top bar (topBar.test.tsx).
 */

import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PlaybackPosition, RecentEntry } from '@/api/types';

import { installDomStubs, makeSource, Page, renderRoutes, rpcMock, settings } from './harness';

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
const { useShellStore } = await import('../store');
const { isLiveRoute, liveTabTarget, rememberRouteSource, readLastSource } = await import('../navigation');
const { SECURE_NOTICE_DELAY_MS } = await import('../SecureContextNotice');
const { useToastStore } = await import('@/ui');
const { TOAST_AVOID_SELECTOR } = await import('@/ui/Toast');

function routes() {
  return [
    {
      path: '/',
      element: <ShellLayout />,
      children: [
        { path: 'dashboard', element: <Page>home page</Page> },
        { path: 'favorites', element: <Page>favorites page</Page> },
        { path: 'my-list', element: <Page>my list page</Page> },
        { path: 'downloads', element: <Page>downloads page</Page> },
        { path: 'stats', element: <Page>stats page</Page> },
        { path: 'sources', element: <Page>sources page</Page> },
        { path: 'search', element: <Page>search page</Page> },
        { path: 'epg', element: <Page>guide page</Page> },
        { path: 's/:sourceId/*', element: <Page>source page</Page> },
      ],
    },
  ];
}

function handlers(sources = [makeSource('s1', { name: 'Night Portal' }), makeSource('s2', { name: 'Backup', position: 1 })]) {
  rpcMock.reset();
  const h = rpcMock.handlers;
  h['settings.get'] = () => settings();
  h['settings.update'] = (a) => settings((a as { patch: object }).patch);
  h['sources.list'] = () => sources;
  h['parental.status'] = () => ({ enabled: false, mode: 'hide', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
  h['recent.list'] = (): RecentEntry[] => [];
  h['positions.continueWatching'] = (): PlaybackPosition[] => [];
  h['favorites.list'] = () => [];
}

let matchMedia: typeof window.matchMedia;
/** Matches the given media queries only. */
function media(...queries: string[]) {
  window.matchMedia = ((query: string) => ({ ...matchMedia(query), matches: queries.includes(query) })) as typeof window.matchMedia;
}
const PHONE = ['(max-width: 639px)'];

beforeAll(installDomStubs);
beforeEach(() => {
  matchMedia = window.matchMedia;
  handlers();
  localStorage.clear();
  useShellStore.setState({ paletteOpen: false, helpOpen: false, panelOpen: false, navPeek: false });
  useToastStore.setState({ toasts: [] });
});
afterEach(() => {
  cleanup();
  window.matchMedia = matchMedia;
  vi.useRealTimers();
});

describe('phone tab bar (CB-PHONE-NAV)', () => {
  it('stands in for the places below sm, exposes its height to overlays, and leaves the top to the page', async () => {
    media(...PHONE);
    renderRoutes(routes(), '/dashboard');
    const bar = await screen.findByTestId('tab-bar');
    expect(screen.getAllByRole('navigation', { name: 'Main navigation' })).toEqual([bar]);
    expect(screen.queryByTestId('top-nav')).toBeNull();
    expect(within(bar).getAllByRole('link').map((l) => l.textContent)).toEqual(['Home', 'Live', 'Guide', 'Search']);
    expect(within(bar).getByRole('link', { name: 'Home' }).getAttribute('aria-current')).toBe('page');
    // The bar at the top holds the app's mark and nothing to choose from.
    expect(within(screen.getByTestId('top-bar')).getAllByRole('link').map((l) => l.getAttribute('href'))).toEqual(['/dashboard']);
    expect(document.documentElement.style.getPropertyValue('--shell-bottom-inset')).toContain('safe-area-inset-bottom');
    // Toasts lift above the bar instead of covering its labels (ui/Toast.tsx measures it).
    expect(bar.matches(TOAST_AVOID_SELECTOR)).toBe(true);
    cleanup();
    expect(document.documentElement.style.getPropertyValue('--shell-bottom-inset')).toBe('');
  });

  it("holds the tour's Live and Search steps, once each", async () => {
    media(...PHONE);
    renderRoutes(routes(), '/favorites');
    const bar = await screen.findByTestId('tab-bar');
    expect([...document.querySelectorAll('[data-tour="live"]')]).toEqual([within(bar).getByRole('link', { name: 'Live' })]);
    expect([...document.querySelectorAll('[data-tour="search"]')]).toEqual([within(bar).getByRole('link', { name: 'Search' })]);
  });

  it('the tabs have short labels of their own that fit a 360 px phone in every locale', async () => {
    // Measured at 360 px (scratch shots): eleven letters fit a tab at its text size, and the
    // pages' longer names (Programmführer, Telewizja na żywo) were cut off.
    const { LANGUAGES } = await import('@/i18n');
    const fs = await import('node:fs');
    const path = await import('node:path');
    for (const { code } of LANGUAGES) {
      const shell = JSON.parse(fs.readFileSync(path.join(__dirname, '../../i18n', code, 'shell.json'), 'utf8')) as Record<string, string>;
      for (const key of ['tabHome', 'tabLive', 'tabGuide', 'navSearch', 'tabMore']) {
        expect([...shell[key]!].length, `${code} ${key} "${shell[key]}"`).toBeLessThanOrEqual(11);
      }
    }
  });

  it('Live opens the source last opened, else the first that imported cleanly with channels', () => {
    const a = makeSource('a', { channelCount: 0, movieCount: 10 });
    const b = makeSource('b', { channelCount: 50, lastError: 'timeout' });
    const c = makeSource('c', { channelCount: 80 });
    expect(liveTabTarget([a, b, c], null)).toBe('/s/c/live');
    expect(liveTabTarget([a, b, c], 'b')).toBe('/s/b/live');
    // The last source has no channels: the best one with channels instead.
    expect(liveTabTarget([a, b, c], 'a')).toBe('/s/c/live');
    expect(liveTabTarget([a], null)).toBe('/s/a/movies');
    expect(liveTabTarget([], null)).toBeNull();
    expect(isLiveRoute('/s/x/live/12')).toBe(true);
    expect(isLiveRoute('/s/x/radio')).toBe(true);
    expect(isLiveRoute('/live/archive/x/1')).toBe(true);
    expect(isLiveRoute('/s/x/movies')).toBe(false);
    rememberRouteSource('/s/b/movies');
    expect(readLastSource()).toBe('b');
    rememberRouteSource('/favorites');
    expect(readLastSource()).toBe('b');
  });

  it('follows the source the user opened, and More holds the Watch pages without a tab, the Library, the sources and Settings', async () => {
    media(...PHONE);
    const { router } = renderRoutes(routes(), '/s/s2/movies');
    const bar = await screen.findByTestId('tab-bar');
    await waitFor(() => expect(within(bar).getByRole('link', { name: 'Live' }).getAttribute('href')).toBe('/s/s2/live'));
    // Movies of a source is under More: its icon sits in the pale pill, and the tab keeps its own name.
    const more = within(bar).getByRole('button', { name: 'More' });
    expect(more.firstElementChild!.className).toContain('on-pale');
    expect(more.querySelector('.truncate')?.textContent).toBe('More');
    expect(more.getAttribute('aria-current')).toBe('true');
    fireEvent.click(more);
    const sheet = await screen.findByRole('dialog', { name: 'More' });
    expect(more.getAttribute('aria-expanded')).toBe('true');
    // The places the bar has no tab for lead the sheet: Movies and Shows of the source on show,
    // marked by the top bar's rule, then Game Day and Multi-view.
    const watch = within(sheet).getByRole('region', { name: 'Watch' });
    const tiles = within(watch).getAllByRole('link');
    expect(tiles.map((l) => [l.textContent, l.getAttribute('href')])).toEqual([
      ['Movies', '/s/s2/movies'],
      ['Shows', '/s/s2/series'],
      ['Game Day', '/sports'],
      ['Multi-view', '/multiview'],
    ]);
    expect(tiles.map((l) => l.getAttribute('aria-current'))).toEqual(['page', null, null, null]);
    expect(within(sheet).getByRole('link', { name: 'My List' })).toBeTruthy();
    expect(within(sheet).getByRole('link', { name: 'Manage sources' }).getAttribute('href')).toBe('/sources');
    expect(within(sheet).getByRole('link', { name: 'Settings' })).toBeTruthy();
    const backup = within(sheet).getByRole('list', { name: 'Backup' });
    // What the source holds; its favourites and history are in Library above.
    const links = within(backup).getAllByRole('link').map((l) => l.textContent);
    expect(links).toEqual(['Live TV', 'Radio', 'Movies', 'Shows']);
    fireEvent.click(within(sheet).getByRole('link', { name: 'My List' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/my-list'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'More' })).toBeNull());
  });
});

describe('activity marks for downloads and recordings', () => {
  const running = () => {
    rpcMock.handlers['downloads.list'] = () => [{ id: 1, status: 'downloading', createdAt: '2026-01-01', updatedAt: '2026-01-01', title: 'A' }];
    rpcMock.handlers['recordings.list'] = () => [{ id: 'r1', status: 'recording', start: '2026-01-01T00:00:00Z', end: '2026-01-01T01:00:00Z' }];
  };

  it('marks the phone More tab', async () => {
    running();
    media(...PHONE);
    renderRoutes(routes(), '/dashboard');
    const bar = await screen.findByTestId('tab-bar');
    await within(bar).findByRole('button', { name: 'More, 1 downloading, Recording now' });
  });

  it('shows nothing while nothing runs', async () => {
    rpcMock.handlers['downloads.list'] = () => [];
    rpcMock.handlers['recordings.list'] = () => [];
    media(...PHONE);
    renderRoutes(routes(), '/favorites');
    const bar = await screen.findByTestId('tab-bar');
    await waitFor(() => expect(rpcMock.calls.some((c) => c.cmd === 'downloads.list')).toBe(true));
    expect(within(bar).getByRole('button', { name: 'More' }).querySelector('[data-activity-mark]')).toBeNull();
  });
});

describe('phone tab bar on a page in no tab and no tile', () => {
  it('marks no tab, and More keeps its own name', async () => {
    media(...PHONE);
    renderRoutes(routes(), '/s/s1/search');
    const bar = await screen.findByTestId('tab-bar');
    const more = await within(bar).findByRole('button', { name: 'More' });
    expect(more.getAttribute('aria-current')).toBeNull();
    expect(within(bar).queryAllByRole('link').filter((l) => l.getAttribute('aria-current'))).toEqual([]);
  });

  it('marks More on the settings pages, under its own name', async () => {
    media(...PHONE);
    renderRoutes([{ ...routes()[0]!, children: [...routes()[0]!.children, { path: 'settings/*', element: <Page>settings page</Page> }] }], '/settings/playback');
    const bar = await screen.findByTestId('tab-bar');
    const more = await within(bar).findByRole('button', { name: 'More' });
    expect(more.getAttribute('aria-current')).toBe('true');
  });
});

describe('phone tab bar with no sources', () => {
  it('Live leads to the Sources page and stays the current tab there', async () => {
    media(...PHONE);
    handlers([]);
    const { router } = renderRoutes(routes(), '/favorites');
    const bar = await screen.findByTestId('tab-bar');
    const live = within(bar).getByRole('link', { name: 'Live' });
    await waitFor(() => expect(live.getAttribute('href')).toBe('/sources?for=live'));
    fireEvent.click(live);
    await waitFor(() => expect(router.state.location.pathname).toBe('/sources'));
    expect(live.getAttribute('aria-current')).toBe('page');
    expect(within(bar).getByRole('button', { name: /More$/ }).getAttribute('aria-current')).toBeNull();
    // Nor does the sheet's Manage sources row say it is current, as it is not drawn so.
    fireEvent.click(within(bar).getByRole('button', { name: /More$/ }));
    const sheet = await screen.findByRole('dialog', { name: 'More' });
    const manage = within(sheet).getByRole('link', { name: 'Manage sources' });
    expect(manage.getAttribute('aria-current')).toBeNull();
    expect(manage.className).not.toContain('on-pale');
  });
});

describe('phone More sheet with one source', () => {
  it("is one row to the Sources page, its Radio, Movies and Shows Watch tiles, and no chips", async () => {
    media(...PHONE);
    handlers([makeSource('s1', { name: 'Night Portal', radioCount: 4 })]);
    const { router } = renderRoutes(routes(), '/s/s1/series');
    const bar = await screen.findByTestId('tab-bar');
    fireEvent.click(within(bar).getByRole('button', { name: /More$/ }));
    const sheet = await screen.findByRole('dialog', { name: 'More' });
    const watch = within(sheet).getByRole('region', { name: 'Watch' });
    await waitFor(() => expect(within(watch).getAllByRole('link').map((l) => l.textContent)).toEqual(['Radio', 'Movies', 'Shows', 'Game Day', 'Multi-view']));
    expect(within(watch).getByRole('link', { name: 'Radio' }).getAttribute('href')).toBe('/s/s1/radio');
    expect(within(watch).getByRole('link', { name: 'Shows' }).getAttribute('aria-current')).toBe('page');
    // The source's row stands for Manage sources; a card of chips would repeat the tiles and the Live tab.
    const row = within(sheet).getByRole('link', { name: 'Night Portal, Manage sources' });
    expect(row.getAttribute('href')).toBe('/sources');
    expect(within(sheet).queryByRole('list', { name: 'Night Portal' })).toBeNull();
    expect(within(sheet).getAllByRole('link', { name: /Manage sources/ })).toEqual([row]);
    fireEvent.click(row);
    await waitFor(() => expect(router.state.location.pathname).toBe('/sources'));
  });

  it("says the Movies tile is current on a movie's detail page, as it draws it", async () => {
    media(...PHONE);
    handlers([makeSource('s1', { name: 'Night Portal' })]);
    renderRoutes(routes(), '/s/s1/movie/9');
    const bar = await screen.findByTestId('tab-bar');
    fireEvent.click(within(bar).getByRole('button', { name: /More$/ }));
    const sheet = await screen.findByRole('dialog', { name: 'More' });
    const watch = within(sheet).getByRole('region', { name: 'Watch' });
    const movies = await within(watch).findByRole('link', { name: 'Movies' });
    expect(movies.getAttribute('href')).toBe('/s/s1/movies');
    // The path is not under /s/s1/movies: only the section's own rule makes the tile current.
    expect(movies.className).toContain('on-pale');
    expect(movies.getAttribute('aria-current')).toBe('page');
    expect(within(watch).getByRole('link', { name: 'Shows' }).getAttribute('aria-current')).toBeNull();
  });
});

describe('the Sources page a tab or tile led to, once a source exists', () => {
  // `for` outlives the first add (the Sources page keeps it when its dialog closes), but once there
  // is a source the page is the sources' own again: one mark, never two.
  const currentLinks = (el: HTMLElement) => within(el).queryAllByRole('link').filter((l) => l.getAttribute('aria-current') === 'page');

  it("marks only the lone source's row on a phone, under More", async () => {
    media(...PHONE);
    handlers([makeSource('s1', { name: 'Night Portal' })]);
    renderRoutes(routes(), '/sources?for=live');
    const bar = await screen.findByTestId('tab-bar');
    await waitFor(() => expect(within(bar).getByRole('link', { name: 'Live' }).getAttribute('href')).toBe('/s/s1/live'));
    expect(currentLinks(bar)).toEqual([]);
    const more = within(bar).getByRole('button', { name: /More$/ });
    expect(more.getAttribute('aria-current')).toBe('true');
    fireEvent.click(more);
    const sheet = await screen.findByRole('dialog', { name: 'More' });
    expect(currentLinks(sheet)).toEqual([within(sheet).getByRole('link', { name: 'Night Portal, Manage sources' })]);
  });

  it('marks Manage sources in the sheet, not the Movies tile, with two sources', async () => {
    media(...PHONE);
    renderRoutes(routes(), '/sources?for=movies');
    const bar = await screen.findByTestId('tab-bar');
    fireEvent.click(within(bar).getByRole('button', { name: /More$/ }));
    const sheet = await screen.findByRole('dialog', { name: 'More' });
    await within(sheet).findByRole('list', { name: 'Backup' });
    expect(currentLinks(sheet)).toEqual([within(sheet).getByRole('link', { name: 'Manage sources' })]);
    expect(within(within(sheet).getByRole('region', { name: 'Watch' })).getByRole('link', { name: 'Movies' }).className).not.toContain('on-pale');
  });
});

describe('palette and shortcut reference polish', () => {
  it('opens on recent channels, titles to resume and suggestions; sources and settings wait for a query', async () => {
    rpcMock.handlers['recent.list'] = (): RecentEntry[] => [
      { ref: { sourceId: 's1', contentType: 'live', itemId: '1' }, viewedAt: '2026-10-11T08:00:00Z', snapshot: { title: 'Harbor News', contentType: 'live' } },
    ];
    rpcMock.handlers['positions.continueWatching'] = (): PlaybackPosition[] => [
      { ref: { sourceId: 's1', contentType: 'movie', itemId: '9' }, positionSeconds: 10, durationSeconds: 100, updatedAt: '2026-10-11T08:00:00Z', watched: false, snapshot: { title: 'Long Signal', contentType: 'movie' } },
    ];
    renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    act(() => useShellStore.getState().setPaletteOpen(true));
    const palette = await screen.findByTestId('command-palette');
    const headings = () => [...palette.querySelectorAll('[cmdk-group-heading]')].map((h) => h.textContent);
    await waitFor(() => expect(headings()).toEqual(['Recent channels', 'Continue watching', 'Suggested', 'Go to']));
    expect(within(palette).getByText('Harbor News')).toBeTruthy();
    expect(within(palette).getByText('Switch to light theme')).toBeTruthy();
    expect(within(palette).queryByText('Settings: Recording')).toBeNull();
    fireEvent.change(within(palette).getByPlaceholderText('Type a command or search'), { target: { value: 'recording' } });
    // The section, and as their detail the single settings it holds ("Recordings folder").
    expect((await within(palette).findAllByText('Settings: Recording')).length).toBeGreaterThan(0);
    expect(within(palette).queryByText('Recent channels')).toBeNull();
  });

  it('labels the shortcut groups in the quiet heading style, not the accent', async () => {
    renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    act(() => useShellStore.getState().setHelpOpen(true));
    const overlay = await screen.findByTestId('shortcut-overlay');
    const heading = within(overlay).getByRole('heading', { name: 'Everywhere' });
    expect(heading.className).toContain('text-fg-subtle');
    expect(heading.className).not.toContain('text-accent');
  });
});

describe('plain HTTP notice (SR-4)', () => {
  it('says once which features the browser turned off, with the HTTPS docs a click away', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const was = window.isSecureContext;
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: false });
    try {
      renderRoutes(routes(), '/favorites');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(SECURE_NOTICE_DELAY_MS + 50);
      });
      const notice = useToastStore.getState().toasts.find((t) => t.id === 'insecure-context');
      expect(notice?.title).toBe('Some features need HTTPS');
      expect(String(notice?.description)).toContain('ClearKey');
      expect(notice?.action?.label).toBe('How to set up HTTPS');
      expect(localStorage.getItem('tsrust.insecureNoticeShown')).toBe('1');

      cleanup();
      useToastStore.setState({ toasts: [] });
      renderRoutes(routes(), '/favorites');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(SECURE_NOTICE_DELAY_MS + 50);
      });
      expect(useToastStore.getState().toasts.find((t) => t.id === 'insecure-context')).toBeUndefined();
    } finally {
      Object.defineProperty(window, 'isSecureContext', { configurable: true, value: was });
    }
  });
});

describe('a page that could not load behind the offline strip (SH-offline-stack)', () => {
  function Boom(): never {
    throw new Error('Failed to fetch dynamically imported module: /assets/stats.js');
  }

  it('waits quietly: no second error title or Try again under the strip, and no error in the header', async () => {
    const { RouteErrorPage, resetChunkFailureForTests } = await import('@/routes');
    const { useConnectionStore } = await import('../connection');
    act(() => useConnectionStore.setState({ offline: true }));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      render(<RouterProvider router={createMemoryRouter([{ path: '/', element: <Boom />, errorElement: <RouteErrorPage /> }])} />);
      expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Waiting for the server');
      expect(screen.getByText('This page opens as soon as the server answers.')).toBeTruthy();
      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
      expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
      expect(useShellStore.getState().header?.title).toBe('');
      // Back online but not reloaded yet (or the strip went for another reason): the full error and its Try again.
      act(() => useConnectionStore.setState({ offline: false }));
      expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
      expect(useShellStore.getState().header?.title).toBe("Couldn't reach the server");
    } finally {
      spy.mockRestore();
      act(() => useConnectionStore.setState({ offline: false, backOnline: false }));
      resetChunkFailureForTests();
    }
  });
});
