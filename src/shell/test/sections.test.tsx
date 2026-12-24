/**
 * Live, Movies and Shows as places of the app rather than of one source: which source each one
 * opens, the pages each one stands for, the list the top bar, the phone's sheet and the palette
 * read, what the top bar makes of it, and the palette's Go to group.
 */

import { act, cleanup, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PlaybackPosition, RecentEntry, Source } from '@/api/types';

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
const { barCurrent, barLinks, libraryLink, sectionCurrent, sectionTarget, vodTarget, watchLinks } = await import('../navigation');

function routes() {
  return [
    {
      path: '/',
      element: <ShellLayout />,
      children: [
        { path: 'dashboard', element: <Page>home page</Page> },
        { path: 'favorites', element: <Page>favorites page</Page> },
        { path: 's/:sourceId/*', element: <Page>source page</Page> },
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

function handlers(sources: Source[]) {
  rpcMock.reset();
  const h = rpcMock.handlers;
  h['settings.get'] = () => settings();
  h['settings.update'] = (a) => settings((a as { patch: object }).patch);
  h['sources.list'] = () => sources;
  h['parental.status'] = () => ({ enabled: false, mode: 'hide', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
  h['recent.list'] = (): RecentEntry[] => [];
  h['positions.continueWatching'] = (): PlaybackPosition[] => [];
  h['favorites.list'] = () => [];
  h['catalog.channels'] = () => ({ items: [], total: 0 });
}

beforeAll(installDomStubs);
beforeEach(() => {
  handlers([night, backup]);
  localStorage.clear();
  useShellStore.setState({ paletteOpen: false, helpOpen: false, panelOpen: false, navPeek: false });
});
afterEach(cleanup);

describe('section targets', () => {
  it("vodTarget: the preferred source when it has the section, else the first that has it, by a source's own rules", () => {
    expect(vodTarget([night, backup], 'movies', 's2')).toBe('/s/s1/movies');
    expect(vodTarget([night, backup], 'series', null)).toBe('/s/s2/series');
    const more = imported('s3', { movieCount: 7 });
    expect(vodTarget([night, more], 'movies', 's3')).toBe('/s/s3/movies');
    expect(vodTarget([night, more], 'movies', 'gone')).toBe('/s/s1/movies');
    // A portal keeps both (its totals may be missing), and an account not imported yet has every section.
    expect(vodTarget([night, imported('p', { kind: 'stalker', movieCount: 0 })], 'series', null)).toBe('/s/p/series');
    expect(vodTarget([night, makeSource('new', { movieCount: 0 })], 'series', null)).toBe('/s/new/series');
    // An M3U playlist only by its counts.
    expect(vodTarget([makeSource('m', { kind: 'm3u', movieCount: 0, seriesCount: 0 })], 'movies', 'm')).toBeNull();
    expect(vodTarget([night], 'series', 's1')).toBeNull();
    expect(vodTarget(undefined, 'movies', null)).toBeNull();
    // Ids are encoded in the path.
    expect(vodTarget([imported('a b', { movieCount: 1 })], 'movies', null)).toBe('/s/a%20b/movies');
  });

  it('sectionTarget: Live as the phone tab, the Sources page while there are no sources', () => {
    expect(sectionTarget('live', [night, backup], 's2')).toBe('/s/s2/live');
    expect(sectionTarget('live', [night, backup], null)).toBe('/s/s1/live');
    // A VOD-only account opens on its movies, as from the phone tab.
    expect(sectionTarget('live', [imported('v', { channelCount: 0, movieCount: 3 })], null)).toBe('/s/v/movies');
    expect(sectionTarget('movies', [night, backup], 's2')).toBe('/s/s1/movies');
    expect(sectionTarget('series', [night], null)).toBeNull();
    // The Sources page, saying which place led there, so that place stays current on it.
    for (const section of ['live', 'movies', 'series'] as const) {
      expect(sectionTarget(section, [], null)).toBe(`/sources?for=${section}`);
      expect(sectionTarget(section, undefined, null)).toBe(`/sources?for=${section}`);
      expect(sectionCurrent(section, '/sources', `?for=${section}`)).toBe(true);
    }
    expect(sectionCurrent('live', '/sources', '?for=movies')).toBe(false);
    expect(sectionCurrent('live', '/sources', '')).toBe(false);
    expect(sectionCurrent('live', '/favorites', '?for=live')).toBe(false);
  });

  it("sectionCurrent: a section's pages in any source, with the pages beside them", () => {
    expect(sectionCurrent('live', '/s/x/live')).toBe(true);
    // Radio has a link of its own in the phone's sheet and the palette (the top bar has none: barCurrent).
    expect(sectionCurrent('live', '/s/x/radio/4')).toBe(false);
    expect(sectionCurrent('live', '/live/archive/x/ch1')).toBe(true);
    expect(sectionCurrent('live', '/s/x/movies')).toBe(false);
    expect(sectionCurrent('movies', '/s/x/movies')).toBe(true);
    expect(sectionCurrent('movies', '/s/x/movies/c/7')).toBe(true);
    expect(sectionCurrent('movies', '/s/a%20b/movie/9')).toBe(true);
    expect(sectionCurrent('movies', '/s/x/series/4')).toBe(false);
    expect(sectionCurrent('series', '/s/x/series/4')).toBe(true);
    expect(sectionCurrent('series', '/s/x/seriesx')).toBe(false);
    expect(sectionCurrent('series', '/s/x')).toBe(false);
    for (const section of ['live', 'movies', 'series'] as const) expect(sectionCurrent(section, '/dashboard')).toBe(false);
  });

  it('watchLinks: one order everywhere, a section no source has left out, and stepped back with no sources', () => {
    const labels = (links: { labelKey: string }[]) => links.map((l) => l.labelKey);
    const all = watchLinks([night, backup], 's1');
    expect(labels(all)).toEqual(['navDashboard', 'navSearch', 'railLive', 'navGuide', 'railMovies', 'railSeries', 'sports:title', 'navMultiview']);
    expect(all.filter((l) => l.section).map((l) => l.to)).toEqual(['/s/s1/live', '/s/s1/movies', '/s/s2/series']);
    expect(all.some((l) => l.dim)).toBe(false);
    expect(labels(watchLinks([night], 's1'))).not.toContain('railSeries');
    const none = watchLinks([], null).filter((l) => l.section);
    expect(none.map((l) => [l.to, l.dim])).toEqual([
      ['/sources?for=live', true],
      ['/sources?for=movies', true],
      ['/sources?for=series', true],
    ]);
    // One rule for the rest: a page that needs a source steps back, Home, Search and Game Day do not.
    expect(watchLinks([], null).filter((l) => l.dim).map((l) => l.labelKey)).toEqual(['railLive', 'navGuide', 'railMovies', 'railSeries', 'navMultiview']);
    // Still loading: every place holds its room, at full strength.
    expect(watchLinks(undefined, null).some((l) => l.dim)).toBe(false);
    // Streaming shows only when told it does, right after Shows, and steps back with no sources.
    expect(labels(watchLinks([night, backup], 's1', true))).toEqual([
      'navDashboard',
      'navSearch',
      'railLive',
      'navGuide',
      'railMovies',
      'railSeries',
      'navStreaming',
      'sports:title',
      'navMultiview',
    ]);
    expect(watchLinks([], null, true).find((l) => l.labelKey === 'navStreaming')?.dim).toBe(true);
  });
});

describe('the top bar', () => {
  const sources = [night, backup];

  it('barLinks: the everyday places, one word each, Library and Search last', () => {
    const ids = (streaming: boolean) => barLinks(sources, 's1', streaming).map((l) => l.id);
    expect(ids(false)).toEqual(['home', 'live', 'guide', 'movies', 'series', 'sports', 'library', 'search']);
    // Streaming comes after what it draws on, only while it has a tab to open.
    expect(ids(true)).toEqual(['home', 'live', 'guide', 'movies', 'series', 'streaming', 'sports', 'library', 'search']);
    // Multi-view is opened from Live, Game Day and the player.
    expect(barLinks(sources, 's1', true).some((l) => l.to === '/multiview')).toBe(false);
    // The bar's words are short; the pages keep their own longer titles.
    expect(barLinks(sources, 's1', false).slice(0, 3).map((l) => l.labelKey)).toEqual(['tabHome', 'tabLive', 'tabGuide']);
    // Library is where My List is, and shows what runs on its pages.
    expect(barLinks(sources, 's1', false).find((l) => l.id === 'library')).toMatchObject({ to: '/my-list', activity: 'any' });
    expect(barLinks([], null, false).filter((l) => l.dim).map((l) => l.id)).toEqual(['live', 'guide', 'movies', 'series']);
  });

  it('barCurrent: a page belongs to the place above it, whichever source it is in', () => {
    const at = (path: string, search = '', state: unknown = null) => barCurrent(path, search, state);
    expect([at('/dashboard'), at('/epg'), at('/sports'), at('/streaming/netflix'), at('/search')]).toEqual(['home', 'guide', 'sports', 'streaming', 'search']);
    // Live also stands for radio and Multi-view, which have no place of their own in the bar.
    expect([at('/s/x/live/3'), at('/s/x/radio'), at('/multiview'), at('/live/archive/x/c')]).toEqual(['live', 'live', 'live', 'live']);
    expect(at('/live/archive/x/c', '', { from: '/epg?at=1' })).toBe('guide');
    expect(at('/live/archive/x/c', '', { from: '/epgx' })).toBe('live');
    expect([at('/s/x/movie/9'), at('/s/x/movies/c/7'), at('/s/x/series/4')]).toEqual(['movies', 'movies', 'series']);
    expect([at('/stats'), at('/lists/abc'), at('/s/x/favorites'), at('/s/x/recent')]).toEqual(['library', 'library', 'library', 'library']);
    expect(at('/s/x/search')).toBe('search');
    // Sources and Settings are behind their own button, unless a place led to the Sources page.
    expect([at('/sources'), at('/settings/playback'), at('/nowhere'), at('/s/x')]).toEqual([null, null, null, null]);
    expect(at('/sources', '?for=series')).toBe('series');
  });

  it("libraryLink: a list belongs to Lists, one source's favorites and history to Favorites and Recently watched", () => {
    const to = (path: string) => libraryLink(path)?.to;
    expect([to('/my-list'), to('/lists'), to('/lists/abc'), to('/my-videos/7')]).toEqual(['/my-list', '/lists', '/lists', '/my-videos']);
    expect([to('/s/x/favorites'), to('/s/x/recent')]).toEqual(['/favorites', '/recent']);
    expect([to('/my-listed'), to('/s/x/live'), to('/s/x/favoritesx'), to('/dashboard')]).toEqual([undefined, undefined, undefined, undefined]);
  });
});

describe('the palette', () => {
  it('Go to lists the same places in the same order, and they open the source on show', async () => {
    const { router } = renderRoutes(routes(), '/s/s2/live');
    await screen.findByText('source page');
    act(() => useShellStore.getState().setPaletteOpen(true));
    const palette = await screen.findByTestId('command-palette');
    const goTo = () => {
      const group = [...palette.querySelectorAll('[cmdk-group]')].find((g) => g.querySelector('[cmdk-group-heading]')?.textContent === 'Go to');
      return [...(group?.querySelectorAll('[cmdk-item]') ?? [])].map((el) => el.textContent ?? '');
    };
    // Search carries its key hint.
    await waitFor(() => expect(goTo().slice(0, 8)).toEqual(['Home', expect.stringContaining('Search'), 'Live TV', 'TV guide', 'Movies', 'Shows', 'Game Day', 'Multi-view']));
    fireEvent.change(within(palette).getByPlaceholderText('Type a command or search'), { target: { value: 'shows' } });
    fireEvent.click(await within(palette).findByRole('option', { name: 'Shows' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/s/s2/series'));
  });

  it('finds them by the words people use, and leaves out a section no source has', async () => {
    handlers([night]);
    renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Shows' })).toBeNull());
    act(() => useShellStore.getState().setPaletteOpen(true));
    const palette = await screen.findByTestId('command-palette');
    const input = within(palette).getByPlaceholderText('Type a command or search');
    fireEvent.change(input, { target: { value: 'films' } });
    expect(await within(palette).findByRole('option', { name: 'Movies' })).toBeTruthy();
    fireEvent.change(input, { target: { value: 'channels' } });
    expect(await within(palette).findByRole('option', { name: 'Live TV' })).toBeTruthy();
    // Night Portal has no shows: neither Go to nor its own entries offer them.
    fireEvent.change(input, { target: { value: 'series' } });
    await waitFor(() => expect(within(palette).queryByRole('option', { name: 'Shows' })).toBeNull());
  });
});
