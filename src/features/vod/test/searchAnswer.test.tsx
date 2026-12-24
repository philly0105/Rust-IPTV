/**
 * What the Search page answers with: the likeliest result large with the button most people want,
 * what is on TV beside it, one source at a time; and what it offers before anything is typed and
 * when nothing was found.
 */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { itemKey, type Category, type Channel, type EpgProgram, type GuideSearchHit, type SeriesItem, type Source, type VodItem } from '@/api/types';
import guide from '@/i18n/en/guide.json';
import library from '@/i18n/en/library.json';
import live from '@/i18n/en/live.json';
import mylist from '@/i18n/en/mylist.json';
import shell from '@/i18n/en/shell.json';

import { forgetSpots } from '../hooks/useScrollMemory';
import { SearchPage } from '../pages/SearchPage';
import { currentLocation, i18n, installDomStubs, makeSource, played, renderAt, settings } from './harness';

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

vi.mock('@/api/transport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/transport')>();
  return { ...actual, rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args), rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args) };
});
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/features/player', async () => (await import('./harness')).playerModule);

for (const [ns, texts] of Object.entries({ guide, library, live, mylist, shell })) i18n.addResourceBundle('en', ns, texts);

const film = (i: number, title: string, over: Partial<VodItem> = {}): VodItem => ({ ref: { sourceId: 'src1', contentType: 'movie', itemId: `m${i}` }, title, categoryId: 'c1', ...over });
const show = (i: number, title: string): SeriesItem => ({ ref: { sourceId: 'src1', contentType: 'series', itemId: `s${i}` }, title, categoryId: 'c1' });
const channel = (i: number, name: string): Channel => ({ ref: { sourceId: 'src1', contentType: 'live', itemId: `c${i}` }, name, number: i, categoryId: 'g', categoryName: 'Sports', isRadio: false });
/** A programme that starts in `minutes` and runs for an hour. */
const airing = (title: string, minutes: number): EpgProgram => {
  const start = Date.now() + minutes * 60_000;
  return { channelId: 'x', title, start: new Date(start).toISOString(), end: new Date(start + 3_600_000).toISOString() };
};
const hit = (i: number, channelName: string, program: EpgProgram): GuideSearchHit => ({ ref: { sourceId: 'src1', contentType: 'live', itemId: `c${i}` }, channelName, program });
const callsOf = (cmd: string) => rpcMock.calls.filter((c) => c.cmd === cmd).map((c) => c.args);

const routes = [
  { path: '/search', element: <SearchPage /> },
  { path: '/s/:sourceId/search', element: <SearchPage scoped /> },
];
let sources: Source[] = [];

beforeAll(installDomStubs);
beforeEach(() => {
  forgetSpots();
  localStorage.clear();
  played.length = 0;
  rpcMock.calls.length = 0;
  sources = [makeSource('src1', 'xtream', 'Northwind'), makeSource('src2', 'm3u', 'Harbor Lights')];
  const h = rpcMock.handlers;
  for (const k of Object.keys(h)) delete h[k];
  h['sources.list'] = () => sources;
  h['sources.get'] = (a) => sources.find((s) => s.id === (a as { id: string }).id);
  h['settings.get'] = () => settings();
  h['catalog.search'] = () => ({ live: [], movies: [], series: [] });
  h['catalog.categories'] = () => [];
  h['epg.search'] = () => [];
  h['epg.nowNext'] = () => ({});
  h['epg.programs'] = () => [];
  h['recent.list'] = () => [];
  h['watchlist.list'] = () => [];
  h['favorites.contains'] = () => [];
  h['positions.watchedContains'] = () => [];
  h['positions.continueWatching'] = () => [];
  h['positions.get'] = () => null;
  h['positions.forSeries'] = () => [];
  h['reminders.list'] = () => [];
  h['recordings.list'] = () => [];
  h['recordings.rules'] = () => [];
  h['recordings.capabilities'] = () => ({ supported: false });
  h['parental.status'] = () => ({ enabled: false, mode: 'hide', autoAdult: false, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
  h['parental.locks'] = () => [];
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const best = () => screen.findByTestId('search-best');
/** The words as they read, without the marks that keep names of another direction apart. */
const words = (el: HTMLElement) => el.textContent!.replace(/[\u2068\u2069]/g, '');

describe('the best answer', () => {
  it('goes on with a film from where it was left, and says how long that is', async () => {
    rpcMock.handlers['catalog.search'] = () => ({ live: [], movies: [film(1, 'Harbor Nine'), film(2, 'The Harbor')], series: [] });
    rpcMock.handlers['positions.get'] = (a) => {
      const { ref } = a as { ref: VodItem['ref'] };
      return ref.itemId === 'm1' ? { ref, positionSeconds: 4500, durationSeconds: 5520, updatedAt: '2026-12-01T00:00:00Z' } : null;
    };
    renderAt('/search?q=harbor', routes);
    const button = await within(await best()).findByRole('button', { name: /^Resume · .*17.*: Harbor Nine$/ });
    fireEvent.click(button);
    await waitFor(() => expect(played).toHaveLength(1));
    expect(played[0]).toMatchObject({ ref: { itemId: 'm1' } });
    expect(within(await best()).getByRole('link', { name: 'Details: Harbor Nine' }).getAttribute('href')).toBe('/s/src1/movie/m1');
  });

  it('a series says Resume from its saved place, before its seasons are known', async () => {
    rpcMock.handlers['catalog.search'] = () => ({ live: [], movies: [], series: [show(1, 'Harbor Nine')] });
    rpcMock.handlers['positions.forSeries'] = () => [
      { ref: show(1, '').ref, episodeId: 'e4', positionSeconds: 1500, durationSeconds: 2520, updatedAt: '2026-12-01T00:00:00Z' },
      { ref: show(1, '').ref, episodeId: 'e3', positionSeconds: 2500, durationSeconds: 2520, updatedAt: '2026-11-01T00:00:00Z' },
    ];
    renderAt('/search?q=harbor', routes);
    expect(await within(await best()).findByRole('button', { name: /^Resume · .*17/ })).toBeTruthy();
    // Nobody asked the provider for the seasons.
    expect(rpcMock.calls.filter((c) => c.cmd.startsWith('xtream.'))).toEqual([]);
  });

  it('a channel is watched, with what it airs now among its facts and what comes next beside it', async () => {
    rpcMock.handlers['catalog.search'] = () => ({ live: [channel(20, 'Apex Sports 1')], movies: [], series: [] });
    const now = airing('Gales at Harbors', -20);
    rpcMock.handlers['epg.nowNext'] = (a) => Object.fromEntries((a as { refs: Channel['ref'][] }).refs.map((ref) => [itemKey(ref), { now }]));
    rpcMock.handlers['epg.programs'] = () => [now, airing('Film Session', 40), airing('Cut Day', 100)];
    renderAt('/search?q=apex sports 1', routes);
    const card = await best();
    expect(await within(card).findByText('Gales at Harbors')).toBeTruthy();
    expect(within(card).getByText('Channel 20')).toBeTruthy();
    const next = await screen.findByRole('region', { name: 'Next on Apex Sports 1' });
    expect(within(next).getAllByTestId('search-programme').map((r) => within(r).getAllByRole('button')[0]!.textContent)).toEqual([
      expect.stringMatching(/^20?Film Session/),
      expect.stringMatching(/^20?Cut Day/),
    ]);
    fireEvent.click(within(card).getByRole('button', { name: 'Watch live: Apex Sports 1' }));
    await waitFor(() => expect(played).toHaveLength(1));
    expect(played[0]).toMatchObject({ ref: { itemId: 'c20' }, isLive: true, fill: true });
  });
});

describe('on TV beside it', () => {
  beforeEach(() => {
    rpcMock.handlers['catalog.search'] = () => ({ live: [], movies: [film(1, 'Harbor Nine')], series: [] });
    rpcMock.handlers['epg.search'] = (a) =>
      (a as { sourceId: string }).sourceId === 'src1' ? [hit(1, 'Encore Hall', airing('Harbor City Philharmonic', -10)), hit(2, 'Vantage', airing('Harbor Nine', 120))] : [];
  });

  it('is watched while it is on, and remembered for later', async () => {
    rpcMock.handlers['reminders.add'] = (a) => ({ id: 'r1', status: 'pending', ...(a as object) });
    renderAt('/search?q=harbor', routes);
    const side = await screen.findByRole('region', { name: 'On TV' });
    const rows = within(side).getAllByTestId('search-programme');
    // What was typed is the beginning of both names: the one that is on leads.
    const on = rows.find((r) => within(r).queryByText('Harbor City Philharmonic'))!;
    const later = rows.find((r) => r !== on)!;
    expect(words(on)).toMatch(/On now on Encore Hall, .*left/);
    expect(words(within(later).getByTestId('search-programme-line'))).toMatch(/^Vantage, (today|tomorrow) at /);
    expect(within(later).queryByTestId('programme-watch')).toBeNull();
    fireEvent.click(within(on).getByRole('button', { name: /^Watch: .*Harbor City Philharmonic/ }));
    await waitFor(() => expect(played).toHaveLength(1));
    expect(played[0]).toMatchObject({ ref: { itemId: 'c1' }, isLive: true });
    fireEvent.click(within(later).getByRole('button', { name: /^Remind me: .*Harbor Nine/ }));
    await waitFor(() => expect(callsOf('reminders.add')).toHaveLength(1));
  });

  it('says that the guide could not be searched, with a way to try again, and keeps the rest', async () => {
    rpcMock.handlers['epg.search'] = () => {
      throw new Error('guide is locked');
    };
    renderAt('/search?q=harbor', routes);
    expect(within(await best()).getByRole('heading', { name: 'Harbor Nine' })).toBeTruthy();
    const side = screen.getByRole('region', { name: 'On TV' });
    expect(await within(side).findByRole('button', { name: i18n.t('common:retry') })).toBeTruthy();
  });

  it('waits a moment for a slow guide with the first results, and then no longer', async () => {
    rpcMock.handlers['epg.search'] = () => new Promise(() => undefined);
    renderAt('/search?q=harbor', routes);
    await waitFor(() => expect(callsOf('catalog.search').length).toBeGreaterThan(0));
    expect(screen.queryByTestId('search-best')).toBeNull();
    await best();
    // Its place is kept while it goes on.
    expect(document.querySelector('[data-search-section="waiting"]')).toBeTruthy();
  });
});

describe('what asks for the PIN (Ask mode)', () => {
  const lock = (kind: 'item' | 'category', contentType: string, targetId: string) => ({ sourceId: 'src1', contentType, kind, targetId, name: targetId, createdAt: '2026-10-01T00:00:00Z' });
  beforeEach(() => {
    rpcMock.handlers['parental.status'] = () => ({ enabled: true, mode: 'ask', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
    rpcMock.handlers['parental.adultCategories'] = (a) => ((a as { contentType: string }).contentType === 'live' ? ['late'] : []);
    rpcMock.handlers['parental.locks'] = () => [lock('item', 'live', 'c1')];
    rpcMock.handlers['catalog.search'] = () => ({ live: [channel(1, 'Harbor'), channel(2, 'Harbor Two'), { ...channel(3, 'Harbor Late'), categoryId: 'late' }], movies: [], series: [] });
    rpcMock.handlers['epg.nowNext'] = (a) => Object.fromEntries((a as { refs: Channel['ref'][] }).refs.map((ref) => [itemKey(ref), { now: airing(`On ${ref.itemId}`, -20) }]));
    rpcMock.handlers['epg.search'] = (a) =>
      (a as { sourceId: string }).sourceId === 'src1' ? [hit(1, 'Harbor', airing('Harbor Uncut', -10)), { ...hit(3, 'Harbor Late', airing('Harbor After Dark', -5)), categoryId: 'late' }, hit(2, 'Harbor Two', airing('Harbor News', 60))] : [];
  });

  it('is no best answer, says so in its tile, and what is on it is left out', async () => {
    renderAt('/search?q=harbor', routes);
    // "Harbor" itself fits best, and is locked.
    expect(within(await best()).getByRole('heading', { name: 'Harbor Two' })).toBeTruthy();
    const tiles = within(screen.getByRole('region', { name: /^Channels/ })).getAllByRole('button');
    expect(tiles.map((b) => words(b))).toEqual([expect.stringMatching(/HarborLocked/), expect.stringMatching(/Harbor LateLocked/)]);
    expect(tiles.map((b) => b.getAttribute('aria-label')!.replace(/[\u2066-\u2069]/g, ''))).toEqual([expect.stringMatching(/^Harbor, Locked/), expect.stringMatching(/^Harbor Late, Locked/)]);
    expect(document.body.textContent).toContain('Harbor News');
    expect(document.body.textContent).not.toMatch(/Uncut|After Dark|On c[13]/);
    // Nor was the guide asked about them.
    expect(callsOf('epg.nowNext').flatMap((a) => (a as { refs: Channel['ref'][] }).refs.map((r) => r.itemId))).toEqual(['c2']);
  });

  it('nothing is shown while that is being asked', async () => {
    const waiting: ((locks: unknown) => void)[] = [];
    rpcMock.handlers['parental.locks'] = () => new Promise((r) => waiting.push(r));
    renderAt('/search?q=harbor', routes);
    await waitFor(() => expect(callsOf('epg.search').length).toBeGreaterThan(0));
    await act(() => new Promise((r) => setTimeout(r, 260)));
    expect(screen.queryByTestId('search-best')).toBeNull();
    expect(document.body.textContent).not.toMatch(/Uncut|Harbor Two/);
    await act(async () => waiting.forEach((answer) => answer([lock('item', 'live', 'c1')])));
    expect(within(await best()).getByRole('heading', { name: 'Harbor Two' })).toBeTruthy();
  });
});

describe('one source at a time', () => {
  it('a source of its own offers the others and all of them', async () => {
    rpcMock.handlers['catalog.search'] = () => ({ live: [], movies: [film(1, 'Harbor Nine')], series: [show(1, 'Harbor')] });
    renderAt('/s/src1/search?q=harbor', routes);
    const menu = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Filter by source' });
    expect(menu.value).toBe('src1');
    expect([...menu.options].map((o) => o.text)).toEqual(['All sources', 'Northwind', 'Harbor Lights']);
    fireEvent.change(menu, { target: { value: 'src2' } });
    await waitFor(() => expect(currentLocation).toBe('/s/src2/search?q=harbor'));
    fireEvent.change(await screen.findByRole('combobox', { name: 'Filter by source' }), { target: { value: '' } });
    await waitFor(() => expect(currentLocation).toBe('/search?q=harbor'));
  });
});

describe('before anything is typed', () => {
  const category = (id: string, name: string, itemCount = 5): Category => ({ id, sourceId: 'src1', contentType: 'movie', name, itemCount, hidden: false }) as Category;
  /** Everything counts as near the screen. */
  class NearIO {
    constructor(private readonly cb: (entries: { isIntersecting: boolean }[]) => void) {}
    observe() {
      setTimeout(() => act(() => this.cb([{ isIntersecting: true }])));
    }
    unobserve() {}
    disconnect() {}
  }
  beforeEach(() => {
    vi.stubGlobal('IntersectionObserver', NearIO);
    rpcMock.handlers['catalog.categories'] = (a) => ((a as { contentType: string }).contentType === 'movie' ? [category('late', 'Late night'), category('film', 'Film club'), category('none', 'Empty', 0)] : []);
    rpcMock.handlers['catalog.movies'] = () => ({ items: [film(1, 'Harbor Nine', { posterUrl: 'http://cdn.example/1.jpg' })], total: 1, offset: 0, limit: 6 });
  });

  it('offers categories to walk into, each with a picture from the library on this device', async () => {
    renderAt('/search', routes);
    const tile = await screen.findByRole('link', { name: 'Film club' });
    expect(tile.getAttribute('href')).toBe('/s/src1/movies/c/film');
    expect(screen.queryByRole('link', { name: 'Empty' })).toBeNull();
    await waitFor(() => expect(tile.querySelector('img')).toBeTruthy());
    expect(callsOf('catalog.movies')).toContainEqual({ sourceId: 'src1', categoryId: 'film', query: { offset: 0, limit: 6, sort: 'rating', dir: 'desc' } });
  });

  it("asks for no pictures of a locked category, whose titles the PIN keeps, or a portal's, which are not on this device", async () => {
    rpcMock.handlers['parental.status'] = () => ({ enabled: true, mode: 'ask', autoAdult: false, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
    rpcMock.handlers['parental.locks'] = () => [{ sourceId: 'src1', contentType: 'movie', kind: 'category', targetId: 'late', name: 'Late night', createdAt: '2026-10-01T00:00:00Z' }];
    renderAt('/search', routes);
    const locked = await screen.findByRole('link', { name: /^Late night, Locked/ });
    await waitFor(() => expect(screen.getByRole('link', { name: 'Film club' }).querySelector('img')).toBeTruthy());
    expect(locked.querySelector('img')).toBeNull();
    expect(callsOf('catalog.movies').map((a) => (a as { categoryId: string }).categoryId)).toEqual(['film']);
    cleanup();

    rpcMock.calls.length = 0;
    sources = [makeSource('src2', 'stalker', 'Portal')];
    renderAt('/search', routes);
    await screen.findByRole('link', { name: 'Film club' });
    expect(callsOf('catalog.movies')).toEqual([]);
  });
});

describe('nothing found', () => {
  it('offers the names a slip away, and searches the one that is pressed', async () => {
    rpcMock.handlers['catalog.search'] = (a) => {
      const { query } = a as { query: string };
      return 'harbor nine'.startsWith(query.toLowerCase()) ? { live: [], movies: [film(1, 'Harbor Nine')], series: [] } : { live: [], movies: [], series: [] };
    };
    renderAt('/search?q=harbr', routes);
    await screen.findByText('No results for "harbr"');
    const near = await screen.findByTestId('search-near-miss');
    expect(screen.getByText('Did you mean:')).toBeTruthy();
    expect(near.textContent).toBe('Harbor');
    fireEvent.click(near);
    await waitFor(() => expect(currentLocation).toBe('/search?q=Harbor'));
    expect(within(await best()).getByRole('heading', { name: 'Harbor Nine' })).toBeTruthy();
  });
});
