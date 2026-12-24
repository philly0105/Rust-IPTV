/**
 * The tools of Movies, Shows and their categories: a pick on Movies opens the grid of all titles with
 * it, in a grid it stays from one category to the next, a service is its one category or a page of its
 * own, and the "…" menu has the search, Hide watched and Manage categories, which their keys do too.
 */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Category, PageQuery, ServiceGroup, ServiceId, Settings, VodItem } from '@/api/types';
import { SERVICE_NAMES } from '@/api/types';

import { forgetSpots } from '../hooks/useScrollMemory';
import { forgetLeadsForTests } from '../lib/lead';
import { CategoryGridPage } from '../pages/CategoryGridPage';
import { VodLandingPage } from '../pages/VodLandingPage';
import {
  createRpcMock,
  currentLocation,
  fakeResizeObservers,
  findListLink,
  installDomStubs,
  makeSource,
  openToolsMenu,
  pickTool,
  renderAt,
  settings,
} from './harness';

const rpcMock = createRpcMock();
vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<typeof import('@/api/transport')>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/features/player', async () => (await import('./harness')).playerModule);

const film = (i: number): VodItem => ({ ref: { sourceId: 'src1', contentType: 'movie', itemId: `m${i}` }, title: `Movie ${i}`, year: 2020, rating: 7.5, categoryId: 'c1', backdropUrl: `https://pics.example/${i}.jpg` });
const cat = (id: string, name: string, itemCount: number, position: number, hidden = false): Category => ({ id, sourceId: 'src1', contentType: 'movie', name, hidden, itemCount, position });
const CATS = [cat('c1', 'Drama', 40, 0), cat('c2', 'Netflix Movies', 30, 1), cat('c3', 'Netflix Kids', 12, 2), cat('c4', 'HBO Max', 20, 3), cat('c5', 'Late night', 9, 4, true)];
const group = (categoryId: string, patch: Partial<ServiceGroup> = {}): ServiceGroup => ({ sourceId: 'src1', contentType: 'movie', categoryId, name: categoryId, itemCount: 10, facets: [], excluded: false, hidden: false, ...patch });
const GROUPS: Partial<Record<ServiceId, ServiceGroup[]>> = {
  netflix: [group('c2'), group('c3'), group('x1', { sourceId: 'src2' }), group('s1', { contentType: 'series' })],
  'hbo-max': [group('c4')],
  hulu: [group('x2', { sourceId: 'src2' })],
};
const summary = (id: ServiceId) => ({ id, movies: 30, series: 4, liveChannels: 0, groups: 2 });
const OFF = { enabled: false, mode: 'hide', autoAdult: false, unlockMinutes: 15, unlocked: false, failedAttempts: 0 };
const callsOf = (cmd: string) => rpcMock.calls.filter((c) => c.cmd === cmd).map((c) => c.args);

const LANDING = '/s/src1/movies';
const open = (path: string) =>
  renderAt(path, [
    { path: '/s/:sourceId/movies', element: <VodLandingPage kind="movie" /> },
    { path: '/s/:sourceId/movies/c/:categoryId', element: <CategoryGridPage kind="movie" /> },
  ]);
const pick = async (label: string, option: string) => {
  const select = await screen.findByRole<HTMLSelectElement>('combobox', { name: label });
  const value = await waitFor(() => {
    const found = [...select.options].find((o) => o.text === option);
    if (!found) throw new Error(`${label} has no "${option}": ${[...select.options].map((o) => o.text).join(', ')}`);
    return found.value;
  });
  fireEvent.change(select, { target: { value } });
};
const options = (label: string) => [...screen.getByRole<HTMLSelectElement>('combobox', { name: label }).options].map((o) => o.text);
const chip = async (name: string) => within(await screen.findByTestId('vod-category-chips')).findByRole('link', { name: new RegExp(`^${name}`) });

let saved: Settings;
beforeAll(installDomStubs);
beforeEach(() => {
  forgetSpots();
  forgetLeadsForTests();
  localStorage.clear();
  rpcMock.calls.length = 0;
  saved = settings();
  const src = makeSource('src1', 'xtream', 'Alpha IPTV');
  const h = rpcMock.handlers;
  for (const k of Object.keys(h)) delete h[k];
  h['sources.get'] = () => src;
  h['sources.list'] = () => [src];
  h['settings.get'] = () => saved;
  h['settings.update'] = (a) => (saved = { ...saved, ...(a as { patch: Partial<Settings> }).patch });
  h['parental.status'] = () => OFF;
  h['parental.locks'] = () => [];
  h['catalog.categories'] = () => CATS;
  h['catalog.recentlyAdded'] = () => [film(1), film(2)];
  h['catalog.movies'] = (a) => {
    const { query } = a as { query: PageQuery };
    return { items: Array.from({ length: 4 }, (_, i) => film(i + 1)), total: 4, offset: query.offset, limit: query.limit };
  };
  h['catalog.yearFacets'] = () => [
    { year: 2024, count: 5 },
    { year: 2019, count: 3 },
  ];
  h['positions.continueWatching'] = () => [];
  h['positions.watchedContains'] = () => [];
  h['positions.get'] = () => null;
  h['watchlist.list'] = () => [];
  h['services.list'] = () => [];
  h['services.groups'] = (a) => GROUPS[(a as { service: ServiceId }).service] ?? [];
});
afterEach(cleanup);

describe('a pick on Movies opens all titles with it', () => {
  it.each([
    ['Sort by', 'Highest rated', '?sort=rating&dir=desc'],
    ['Rating', '7 and up', '?ratings=7'],
    ['Year', '2024 (5)', '?yf=2024&yt=2024'],
  ])('%s: %s', async (label, option, search) => {
    open(LANDING);
    await pick(label, option);
    await waitFor(() => expect(currentLocation).toBe(`${LANDING}/c/all${search}`));
    // The grid shows it as chosen, and Escape goes back to where it was chosen.
    await waitFor(() => expect(screen.getByRole<HTMLSelectElement>('combobox', { name: label }).selectedOptions[0]!.text).toBe(option));
    await screen.findByRole('option', { name: /^Movie 1/ });
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => expect(currentLocation).toBe(LANDING));
  });
});

describe('from one category to the next', () => {
  const PICKED = '?sort=rating&dir=desc&yf=2024&yt=2024&ratings=7';

  it('the order, the years and the rating go along, in the chips and in the list; words looked for do not', async () => {
    open(`${LANDING}/c/c1${PICKED}&q=harbor`);
    expect((await chip('Netflix Kids')).getAttribute('href')).toBe(`${LANDING}/c/c3${PICKED}`);
    expect((await chip('All movies')).getAttribute('href')).toBe(`${LANDING}/c/all${PICKED}`);
    expect((await findListLink(/^HBO Max/)).getAttribute('href')).toBe(`${LANDING}/c/c4${PICKED}`);
  });

  it('it takes the place of the one before, so Back leaves the categories at once', async () => {
    open(LANDING);
    fireEvent.click(await chip('Drama'));
    await waitFor(() => expect(currentLocation).toBe(`${LANDING}/c/c1`));
    fireEvent.click(await chip('HBO Max'));
    await waitFor(() => expect(currentLocation).toBe(`${LANDING}/c/c4`));
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => expect(currentLocation).toBe(LANDING));
  });
});

describe('the row of categories', () => {
  it('keeps the chip of the one on show in view, also when a pick that comes later takes room beside it', async () => {
    const sizes = fakeResizeObservers();
    try {
      let known: (list: ReturnType<typeof summary>[]) => void = () => undefined;
      rpcMock.handlers['services.list'] = () => new Promise((resolve) => (known = resolve));
      open(`${LANDING}/c/c4`);
      const on = await chip('HBO Max');
      const row = screen.getByTestId('vod-category-chips');
      // The chip ends at 560 px of the row, which shows 600 of its 800 until the services are known.
      let width = 600;
      const box = (left: number, w: number) => ({ left, right: left + w, width: w }) as DOMRect;
      Object.defineProperties(row, { clientWidth: { get: () => width }, scrollWidth: { get: () => 800 } });
      row.getBoundingClientRect = () => box(0, width);
      on.getBoundingClientRect = () => box(480 - row.scrollLeft, 80);
      act(() => sizes.layOut());
      expect(row.scrollLeft).toBe(0);
      width = 400;
      known([summary('netflix'), summary('hbo-max')]);
      await screen.findByRole('combobox', { name: 'Streaming service' });
      act(() => sizes.layOut());
      expect(on.getBoundingClientRect().right).toBeLessThan(400);
    } finally {
      sizes.restore();
    }
  });
});

describe('the services of a source', () => {
  beforeEach(() => {
    rpcMock.handlers['services.list'] = () => [summary('netflix'), summary('hbo-max'), summary('hulu')];
  });

  it('one filed under a single category opens that category', async () => {
    open(LANDING);
    await pick('Streaming service', SERVICE_NAMES['hbo-max']);
    await waitFor(() => expect(currentLocation).toBe(`${LANDING}/c/c4`));
    // There it reads as chosen, and "All services" is the way to every title.
    await waitFor(() => expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Streaming service' }).selectedOptions[0]!.text).toBe('HBO Max'));
    await pick('Streaming service', 'All services');
    await waitFor(() => expect(currentLocation).toBe(`${LANDING}/c/all`));
  });

  it('one with several shows their rows alone under its name, and lets go of them', async () => {
    open(LANDING);
    await pick('Streaming service', 'Netflix');
    await waitFor(() => expect(currentLocation).toBe(`${LANDING}?service=netflix`));
    expect(await screen.findByRole('heading', { name: /^Netflix\s*42$/ })).toBeTruthy();
    const chips = () => within(screen.getByTestId('vod-category-chips')).getAllByRole('link').map((a) => a.textContent);
    await waitFor(() => expect(chips()).toEqual([expect.stringMatching(/^All movies/), 'Netflix Movies', 'Netflix Kids']));
    const rows = () => screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(rows().some((r) => /Recently added|Drama|HBO Max/.test(r ?? ''))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(currentLocation).toBe(LANDING));
    expect(await screen.findByRole('heading', { name: /Recently added/ })).toBeTruthy();
  });

  it('a link to one this source has nothing of shows the whole of Movies', async () => {
    open(`${LANDING}?service=hulu`);
    expect(await screen.findByRole('heading', { name: /Recently added/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  });

  it('beside other sources it offers only what this one has, and nothing where that is a single one', async () => {
    rpcMock.handlers['sources.list'] = () => [makeSource('src1', 'xtream', 'Alpha IPTV'), makeSource('src2', 'xtream', 'Beta IPTV')];
    open(LANDING);
    await screen.findByRole('combobox', { name: 'Streaming service' });
    expect(options('Streaming service')).toEqual(['All services', 'Netflix', 'HBO Max']);
    cleanup();
    rpcMock.handlers['services.list'] = () => [summary('netflix'), summary('hulu')];
    open(LANDING);
    await chip('Drama');
    await waitFor(() => expect(callsOf('services.groups').length).toBeGreaterThan(3));
    expect(screen.queryByRole('combobox', { name: 'Streaming service' })).toBeNull();
  });
});

describe('the "…" menu', () => {
  it('has the search while no field is on the page, Hide watched and Manage categories, with how many are hidden', async () => {
    open(LANDING);
    await screen.findByTestId('vod-lead');
    const names = () => within(screen.getByRole('menu')).getAllByRole('menuitem').map((m) => m.firstElementChild?.nextElementSibling?.textContent ?? m.textContent);
    await openToolsMenu();
    expect(names().map((n) => n!.replace(/(Ctrl|Shift).*$/, '').trim())).toEqual(['Search movies', 'Hide watched', 'Manage categories (1 hidden)']);
    fireEvent.click(screen.getByRole('menuitem', { name: /^Search movies/ }));
    await waitFor(() => expect(currentLocation).toBe('/s/src1/search?type=movies'));
    cleanup();
    // A category has a field of its own, or few enough titles to look through.
    open(`${LANDING}/c/c1`);
    await openToolsMenu();
    expect(screen.queryByRole('menuitem', { name: /^Search/ })).toBeNull();
  });

  it('Hide watched is on for Movies as for its grids, by the menu or Shift+W, and the button says so', async () => {
    open(LANDING);
    await screen.findByTestId('vod-lead');
    await pickTool('Hide watched');
    await waitFor(() => expect(saved.vodHideWatched).toBe(true));
    expect(await screen.findByRole('button', { name: 'More actions, Hide watched' })).toBeTruthy();
    fireEvent.keyDown(document.body, { key: 'W', shiftKey: true });
    await waitFor(() => expect(saved.vodHideWatched).toBe(false));
    expect(await screen.findByRole('button', { name: 'More actions' })).toBeTruthy();
  });

  it('Manage categories opens the list to hide and show them', async () => {
    open(LANDING);
    await pickTool('Manage categories');
    const dialog = await screen.findByRole('dialog', { name: /categories/i });
    expect(within(dialog).getByText('Late night')).toBeTruthy();
  });
});
