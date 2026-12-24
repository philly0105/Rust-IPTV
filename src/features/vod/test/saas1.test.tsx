/**
 * Movies, series and search as a whole: the landing of rows with every category one press away
 * (CB-VOD-LANDING, VL-landing-index), the title page's one main button and its menu (VL-hero-actions), offline
 * play (VL-offline-play), "More in <category>" without TMDB (VL-detail-empty-no-tmdb), TMDB titles
 * resolved against the catalog (VL-tmdb-deadend), the search zero state and search locks.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Category, Download, ItemRef, Page, PageQuery, PlaybackPosition, VodDetail, VodItem } from '@/api/types';
import { useToastStore } from '@/ui';

import { matchBrief } from '../hooks/useCatalogMatches';
import { forgetSpots } from '../hooks/useScrollMemory';
import { clearSearches, forgetSearch, rememberSearch, RECENT_SEARCHES_KEY, resetRecentSearchCache, useRecentSearches } from '../lib/recentSearches';
import { MovieDetailPage } from '../pages/MovieDetailPage';
import { SearchPage } from '../pages/SearchPage';
import { CATEGORY_RAIL_LIMIT, VodLandingPage } from '../pages/VodLandingPage';
import { currentLocation, i18n, installDomStubs, makeSource, openHeroMenu, renderAt, settings } from './harness';

const rpcMock = vi.hoisted(() => {
  const handlers: Record<string, (args: unknown) => unknown> = {};
  const calls: { cmd: string; args: unknown }[] = [];
  const call = async (cmd: string, args?: unknown) => {
    calls.push({ cmd, args });
    const h = handlers[cmd];
    if (!h) throw new Error(`unmocked rpc ${cmd}`);
    return h(args);
  };
  return { handlers, calls, call };
});
const played = vi.hoisted(() => ({ sources: [] as unknown[], items: [] as unknown[] }));

vi.mock('@/api/transport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/transport')>();
  return {
    ...actual,
    rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
    rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  };
});
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/shell/playFromShell', () => ({ playFromShell: async (item: unknown) => void played.items.push(item) }));
vi.mock('@/features/player', async () => {
  const h = await import('./harness');
  return {
    ...h.playerModule,
    playSource: async (src: unknown) => {
      played.sources.push(src);
    },
  };
});

/** An IntersectionObserver that reports every observed element as on screen at once. */
class EagerObserver {
  constructor(private cb: IntersectionObserverCallback) {}
  observe(el: Element) {
    this.cb([{ isIntersecting: true, target: el } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
  }
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

const cat = (id: string, name: string, itemCount: number, position = 0): Category => ({ id, sourceId: 'src1', contentType: 'movie', name, hidden: false, itemCount, position });
const movie = (i: number, categoryId = 'c1'): VodItem => ({ ref: { sourceId: 'src1', contentType: 'movie', itemId: `m${i}` }, title: `Movie ${i}`, categoryId, year: 2020 });
const callsOf = (cmd: string) => rpcMock.calls.filter((c) => c.cmd === cmd).map((c) => c.args);

beforeAll(installDomStubs);
beforeEach(() => {
  forgetSpots();
  localStorage.clear();
  resetRecentSearchCache();
  played.sources.length = 0;
  played.items.length = 0;
  rpcMock.calls.length = 0;
  useToastStore.setState({ toasts: [] });
  const h = rpcMock.handlers;
  for (const k of Object.keys(h)) delete h[k];
  const src = makeSource('src1', 'xtream', 'Alpha IPTV');
  h['sources.get'] = () => src;
  h['sources.list'] = () => [src];
  h['settings.get'] = () => settings();
  h['parental.status'] = () => ({ enabled: false, mode: 'hide', autoAdult: false, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
  h['catalog.categories'] = () => [cat('c1', 'Action', 12), cat('c2', 'Drama', 30, 1)];
  h['catalog.recentlyAdded'] = () => [movie(1)];
  h['positions.continueWatching'] = () => [];
  h['positions.watchedContains'] = () => [];
  h['watchlist.list'] = () => [];
  h['catalog.movies'] = (a) => {
    const q = (a as { query: PageQuery; categoryId?: string }).query;
    const categoryId = (a as { categoryId?: string }).categoryId ?? 'all';
    return { items: [movie(100 + q.offset, categoryId), movie(101 + q.offset, categoryId)], total: 2, offset: q.offset, limit: q.limit } satisfies Page<VodItem>;
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
afterAll(() => localStorage.clear());

const landing = () => renderAt('/s/src1/movies', [{ path: '/s/:sourceId/movies', element: <VodLandingPage kind="movie" /> }]);

describe('CB-VOD-LANDING / VL-landing-index: rows first, every category one press away', () => {
  it('has the list of all categories behind the button beside the chips, and behind "All categories" after the last row', async () => {
    landing();
    const opener = await screen.findByRole('button', { name: 'All categories, 2 categories' });
    expect(screen.queryByRole('dialog')).toBeNull();
    const names = () => within(screen.getByRole('list', { name: 'Categories' })).getAllByRole('link').map((a) => a.textContent);
    fireEvent.click(opener);
    const dialog = await screen.findByRole('dialog', { name: 'All categories' });
    expect(names()).toEqual(['All movies42', 'Action12', 'Drama30']);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const last = screen.getByTestId('vod-all-categories');
    expect(last.textContent).toBe('All categories2');
    const rows = screen.getAllByRole('heading', { level: 2 }).map((h) => h.closest('section')).filter(Boolean);
    expect(rows.at(-1)!.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(last);
    await screen.findByRole('dialog', { name: 'All categories' });
    expect(names()).toHaveLength(3);
  });

  it('shows Continue watching for this source and section only, and a press on a card goes on with it', async () => {
    const at = (ref: ItemRef, positionSeconds: number, extra: Partial<PlaybackPosition> = {}): PlaybackPosition => ({
      ref,
      positionSeconds,
      durationSeconds: 6000,
      updatedAt: '2026-10-19T00:00:00Z',
      watched: false,
      snapshot: { title: `T ${ref.itemId}`, contentType: ref.contentType },
      ...extra,
    });
    rpcMock.handlers['positions.continueWatching'] = () => [
      at({ sourceId: 'src1', contentType: 'movie', itemId: 'a' }, 600),
      at({ sourceId: 'src2', contentType: 'movie', itemId: 'b' }, 600),
      at({ sourceId: 'src1', contentType: 'series', itemId: 'c' }, 600),
      at({ sourceId: 'src1', contentType: 'movie', itemId: 'd' }, 600, { watched: true }),
    ];
    landing();
    const row = (await screen.findByRole('heading', { name: 'Continue watching' })).closest('section')!;
    const cards = within(row).getAllByRole('button', { name: /Resume / });
    // 600 of 6000 seconds: the card says how long it still runs. (Each part of a name is isolated for its direction.)
    expect(cards.map((c) => c.getAttribute('aria-label')!.replace(/[\u2068\u2069]/g, ''))).toEqual(['Resume T a, 1h 30m left']);
    fireEvent.click(cards[0]!);
    await waitFor(() => expect(played.items).toHaveLength(1));
    expect(played.items[0]).toMatchObject({ ref: { sourceId: 'src1', contentType: 'movie', itemId: 'a' }, sourceKind: 'xtream' });
    expect(currentLocation).toBe('/s/src1/movies');
  });

  it('mounts a rail per category as it nears the screen, with the grid arguments, and See all to the grid', async () => {
    vi.stubGlobal('IntersectionObserver', EagerObserver);
    landing();
    await screen.findByRole('heading', { name: /^Action/ });
    await waitFor(() => expect(callsOf('catalog.movies').some((a) => (a as { categoryId?: string }).categoryId === 'c2')).toBe(true));
    const action = callsOf('catalog.movies').find((a) => (a as { categoryId?: string }).categoryId === 'c1') as { query: PageQuery };
    expect(action.query).toMatchObject({ offset: 0, sort: 'added', dir: 'desc' });
    // Top rated: the whole section by rating.
    expect(callsOf('catalog.movies').some((a) => !(a as { categoryId?: string }).categoryId && (a as { query: PageQuery }).query.sort === 'rating')).toBe(true);
    const actionRail = screen.getByRole('heading', { name: /^Action/ }).closest('section')!;
    expect(within(actionRail).getByRole('link', { name: /See all/ }).getAttribute('href')).toBe('/s/src1/movies/c/c1');
    expect(await within(actionRail).findByRole('link', { name: /^Movie 100/ })).toBeTruthy();
  });

  it(`stops at ${CATEGORY_RAIL_LIMIT} categories' rows and asks for none before they near the screen`, async () => {
    rpcMock.handlers['catalog.categories'] = () => Array.from({ length: 20 }, (_, i) => cat(`k${i}`, `Group ${i}`, 5, i));
    landing();
    await screen.findByRole('heading', { name: /^Group 0/ });
    expect(screen.getAllByTestId('vod-rail-placeholder')).toHaveLength(CATEGORY_RAIL_LIMIT + 1); // + Top rated
    expect(screen.queryByRole('heading', { name: /^Group 12/ })).toBeNull();
    // The title at the top may read the best rated ones, which is the page Top rated shows.
    expect(callsOf('catalog.movies').filter((a) => (a as { categoryId?: string }).categoryId)).toEqual([]);
    expect(callsOf('catalog.movies').length).toBeLessThanOrEqual(1);
  });
});

describe('VL-hero-actions / VL-offline-play / VL-detail-empty-no-tmdb: the movie detail page', () => {
  const mref: ItemRef = { sourceId: 'src1', contentType: 'movie', itemId: 'm7' };
  const detail: VodDetail = { item: { ref: mref, title: 'Dune: Part Two', categoryId: 'c1', containerExtension: 'mkv', added: '2026-10-01T00:00:00Z' }, cast: [], backdrops: [], providerDetailsUnavailable: false };
  const route = [{ path: '/s/:sourceId/movie/:itemId', element: <MovieDetailPage /> }];
  beforeEach(() => {
    const h = rpcMock.handlers;
    h['xtream.vodDetail'] = () => detail;
    h['favorites.contains'] = () => [];
    h['downloads.list'] = () => [];
    h['catalog.sameTitle'] = () => [];
    h['positions.get'] = () => null;
  });

  it('has one main button and My List; what is pressed less often waits in the menu after them', async () => {
    renderAt('/s/src1/movie/m7', route);
    const actions = await screen.findByTestId('vod-hero-actions');
    const buttons = within(actions).getAllByRole('button');
    const [play, myList, more] = buttons as [HTMLElement, HTMLElement, HTMLElement];
    expect(buttons).toHaveLength(3);
    // The one that is pressed most is the only one in the accent; the other two say what they are too.
    expect(play.textContent).toBe('Play');
    expect(play.className).toContain('bg-accent-solid');
    expect(myList.dataset['testid']).toBe('mylist-button');
    expect(myList.textContent).toBe('My List');
    expect(more.getAttribute('aria-label')).toBe('More actions for Dune: Part Two');
    for (const b of [myList, more]) expect(b.className).not.toContain('bg-accent-solid');
    // Nothing else to offer: no Start over (no saved spot), no other copies, no lock.
    expect(within(await openHeroMenu()).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Add to favorites', 'Mark as watched', 'Download']);
    // The provider's facts are under the hero with TMDB off.
    const about = screen.getByTestId('vod-about');
    expect(within(about).getByText('Alpha IPTV')).toBeTruthy();
    expect(within(about).getByText('MKV')).toBeTruthy();
    // ...and only there: the format is not among the facts under the title (vod-detail-17).
    expect(screen.queryByTestId('vod-detail-meta')?.textContent?.toLowerCase() ?? '').not.toContain('mkv');
  });

  it('a downloaded copy plays from the file, says so, and still offers the stream', async () => {
    const d: Download = {
      id: 42,
      ref: mref,
      title: 'Dune: Part Two',
      url: 'http://provider/m7.mkv',
      status: 'completed',
      bytesDownloaded: 10,
      totalBytes: 10,
      createdAt: '2026-10-10T00:00:00Z',
      updatedAt: '2026-10-10T00:00:00Z',
      fileAvailable: true,
      positionSeconds: 754,
    };
    rpcMock.handlers['downloads.list'] = () => [d];
    rpcMock.handlers['myvideos.playSource'] = () => ({ url: 'http://local/files/42', title: 'Dune: Part Two', isLive: false });
    renderAt('/s/src1/movie/m7', route);
    // The line over the buttons says Play takes the file (downloads-recording-12).
    expect(await screen.findByText('Plays the downloaded copy')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: /^Resume/ }));
    await waitFor(() => expect(callsOf('myvideos.playSource')).toEqual([{ id: 42 }]));
    await waitFor(() => expect(played.sources).toHaveLength(1));
    expect(played.sources[0]).toMatchObject({ url: 'http://local/files/42', resumeSeconds: 754 });
    // Said once among the facts, as the way to its own page in the Library, drawn as the file on disk
    // and not a second tick beside Watched's (vod-detail-02).
    const downloaded = screen.getByRole('link', { name: 'Downloaded' });
    expect(screen.getByTestId('vod-detail-meta').contains(downloaded)).toBe(true);
    expect(downloaded.getAttribute('href')).toBe('/my-videos/42');
    expect(downloaded.querySelector('svg')!.getAttribute('class')).toContain('hard-drive-download');
    expect(within(await openHeroMenu()).getByRole('menuitem', { name: 'Stream instead' })).toBeTruthy();
  });

  it('shows "More in <category>" from the catalog, without the title itself', async () => {
    vi.stubGlobal('IntersectionObserver', EagerObserver);
    // The rail names the category as the grid it opens does, without the section word (v-vod-05).
    rpcMock.handlers['catalog.categories'] = () => [cat('c1', 'Movies | Action', 12)];
    rpcMock.handlers['catalog.movies'] = (a) => {
      const q = (a as { query: PageQuery }).query;
      return { items: [{ ...movie(7), ref: mref, title: 'Dune: Part Two' }, movie(8)], total: 2, offset: q.offset, limit: q.limit };
    };
    renderAt('/s/src1/movie/m7', route);
    const rail = (await screen.findByRole('heading', { name: 'More in Action' })).closest('section')!;
    expect(await within(rail).findByRole('link', { name: /^Movie 8/ })).toBeTruthy();
    expect(within(rail).queryByRole('link', { name: /^Dune/ })).toBeNull();
    expect(callsOf('catalog.movies')[0]).toMatchObject({ sourceId: 'src1', categoryId: 'c1' });
  });

  it('keeps the title in the header, so the window and tab title name it while the hero shows it', async () => {
    // Every observed element reports on screen at once: the hero's h1 is in view.
    vi.stubGlobal('IntersectionObserver', EagerObserver);
    const { useShellStore } = await import('@/shell/store');
    renderAt('/s/src1/movie/m7', route);
    await screen.findByRole('heading', { name: 'Dune: Part Two', level: 1 });
    // The shell's document title follows the header title, so the section name there would put
    // "Movies" on every movie's window, tab and history entry.
    await waitFor(() => expect(useShellStore.getState().header?.title).toBe('Dune: Part Two'));
    await new Promise((r) => setTimeout(r, 50));
    expect(useShellStore.getState().header?.title).toBe('Dune: Part Two');
  });
});

describe('VL-tmdb-deadend: TMDB titles match catalog titles', () => {
  const hit = (title: string, year?: number, tmdbId?: number): VodItem => ({
    ref: { sourceId: 's', contentType: 'movie', itemId: title },
    title,
    categoryId: 'c',
    ...(year ? { year } : {}),
    ...(tmdbId ? { tmdbId } : {}),
  });

  it('by TMDB id first, then by name with years at most one apart', () => {
    expect(matchBrief({ tmdbId: 9, title: 'Other name' }, [hit('X', 2000, 9)])?.title).toBe('X');
    expect(matchBrief({ tmdbId: 1, title: 'Amélie', year: 2001 }, [hit('amelie', 2002)])?.title).toBe('amelie');
    expect(matchBrief({ tmdbId: 1, title: 'Heat', year: 1995 }, [hit('Heat', 1986)])).toBeUndefined();
    expect(matchBrief({ tmdbId: 1, title: 'Heat' }, [hit('Heat', 1995)])?.title).toBe('Heat');
    expect(matchBrief({ tmdbId: 1, title: 'Heat', year: 1995 }, [hit('Heated', 1995)])).toBeUndefined();
  });
});

describe('Search zero state (critique: search; CB "Search zero state")', () => {
  it('keeps the last eight searches, newest first, one entry per query', () => {
    for (let i = 0; i < 10; i++) rememberSearch(`query ${i}`);
    rememberSearch('Query   3');
    const stored = JSON.parse(localStorage.getItem(RECENT_SEARCHES_KEY)!) as string[];
    expect(stored[0]).toBe('Query 3');
    expect(stored).toHaveLength(8);
    expect(stored.filter((q) => q.toLowerCase() === 'query 3')).toHaveLength(1);
    forgetSearch('query 9');
    expect((JSON.parse(localStorage.getItem(RECENT_SEARCHES_KEY)!) as string[]).includes('query 9')).toBe(false);
    clearSearches();
    expect(localStorage.getItem(RECENT_SEARCHES_KEY)).toBeNull();
    // The hook reads the same store.
    void useRecentSearches;
  });

  it('offers recent searches before a query; one press searches it again', async () => {
    rpcMock.handlers['recent.list'] = () => [];
    rpcMock.handlers['catalog.search'] = () => ({ live: [], movies: [], series: [] });
    rpcMock.handlers['epg.search'] = () => [];
    rememberSearch('harbor');
    renderAt('/search', [{ path: '/search', element: <SearchPage /> }]);
    expect(screen.getByRole('searchbox', { name: 'Search everything' })).toBeTruthy();
    const start = await screen.findByTestId('vod-search-start');
    expect(within(start).getByRole('heading', { name: 'Recent searches' })).toBeTruthy();
    fireEvent.click(within(start).getByRole('button', { name: 'harbor' }));
    await waitFor(() => expect(currentLocation).toBe('/search?q=harbor'));
  });

  it('removes one recent search with its X', async () => {
    rpcMock.handlers['recent.list'] = () => [];
    rememberSearch('harbor');
    rememberSearch('copper');
    renderAt('/search', [{ path: '/search', element: <SearchPage /> }]);
    fireEvent.click(await screen.findByRole('button', { name: i18n.t('vod:removeRecentSearch', { query: 'copper' }) }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'copper' })).toBeNull());
    expect(screen.getByRole('button', { name: 'harbor' })).toBeTruthy();
  });
});

describe('VL-search-locks: search results carry the parental lock', () => {
  it('marks a title whose category is locked in Ask mode', async () => {
    rpcMock.handlers['parental.status'] = () => ({ enabled: true, mode: 'ask', autoAdult: false, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
    rpcMock.handlers['parental.locks'] = () => [{ sourceId: 'src1', contentType: 'movie', kind: 'category', targetId: 'late', name: 'Late', createdAt: '2026-10-01T00:00:00Z' }];
    rpcMock.handlers['catalog.search'] = () => ({ live: [], movies: [movie(1), movie(2, 'late'), movie(3)], series: [] });
    rpcMock.handlers['epg.search'] = () => [];
    renderAt('/search?q=movie', [{ path: '/search', element: <SearchPage /> }]);
    const grid = await screen.findByTestId('vod-search-movies');
    const locked = await within(grid).findByRole('group', { name: /^Movie 2/ });
    await waitFor(() => expect(locked.getAttribute('aria-label')).toContain('Locked'));
    expect(within(locked).getByTestId('poster-locked')).toBeTruthy();
    expect(within(grid).getByRole('group', { name: /^Movie 3/ }).getAttribute('aria-label')).not.toContain('Locked');
  });

  it('a locked title is never the best answer, whose picture and name the PIN keeps', async () => {
    rpcMock.handlers['parental.status'] = () => ({ enabled: true, mode: 'ask', autoAdult: false, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
    rpcMock.handlers['parental.locks'] = () => [{ sourceId: 'src1', contentType: 'movie', kind: 'category', targetId: 'late', name: 'Late', createdAt: '2026-10-01T00:00:00Z' }];
    // It fits what was typed best of all.
    rpcMock.handlers['catalog.search'] = () => ({ live: [], movies: [{ ...movie(2, 'late'), title: 'Movie' }, movie(1)], series: [] });
    rpcMock.handlers['epg.search'] = () => [];
    renderAt('/search?q=movie', [{ path: '/search', element: <SearchPage /> }]);
    const best = await screen.findByTestId('search-best');
    await waitFor(() => expect(within(best.isConnected ? best : screen.getByTestId('search-best')).getByRole('heading').textContent).toBe('Movie 1'));
  });
});
