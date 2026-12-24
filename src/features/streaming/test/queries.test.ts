import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ServiceRow, ServiceTitlesArgs } from '@/api/types';
import { DEFAULT_SETTINGS, SERVICE_FACETS, SERVICE_IDS } from '@/api/types';

import {
  rowFromId,
  rowTitlesArgs,
  useServiceContinue,
  useServiceGroups,
  useServiceMyList,
  useServiceRows,
  useServices,
  useServiceTitles,
  useServiceTitlesPage,
  useVisibleServices,
  visibleServices,
} from '../hooks/queries';
import { makeGroups, makeRows, makeServiceTitle, makeStreamingSettings, makeSummary, makeTitles } from './fixtures';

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

let client: QueryClient;

function wrapper({ children }: { children: ReactNode }) {
  return createElement(QueryClientProvider, { client }, children);
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  rpcMock.calls.length = 0;
  for (const key of Object.keys(rpcMock.handlers)) delete rpcMock.handlers[key];
});

afterEach(() => {
  cleanup();
  client.clear();
});

const keys = () => client.getQueryCache().getAll().map((q) => q.queryKey);
const callsOf = (cmd: string) => rpcMock.calls.filter((c) => c.cmd === cmd).map((c) => c.args);

describe('visibleServices', () => {
  const list = [makeSummary('netflix'), makeSummary('hulu'), makeSummary('peacock'), makeSummary('viaplay')];

  it('keeps the core order with no settings', () => {
    expect(visibleServices(list, makeStreamingSettings()).map((s) => s.id)).toEqual(['netflix', 'hulu', 'peacock', 'viaplay']);
  });

  it('puts the user order first, then the rest as returned', () => {
    const out = visibleServices(list, makeStreamingSettings({ order: ['viaplay', 'hulu'] }));
    expect(out.map((s) => s.id)).toEqual(['viaplay', 'hulu', 'netflix', 'peacock']);
  });

  it('drops hidden services, wherever they sit in the order', () => {
    const out = visibleServices(list, makeStreamingSettings({ hidden: ['hulu', 'netflix'], order: ['hulu', 'peacock'] }));
    expect(out.map((s) => s.id)).toEqual(['peacock', 'viaplay']);
  });

  it('ignores ordered ids with no titles, unknown ids and repeats', () => {
    const out = visibleServices(list, makeStreamingSettings({ order: ['crunchyroll', 'videoland', 'peacock', 'peacock'], hidden: ['videoland'] }));
    expect(out.map((s) => s.id)).toEqual(['peacock', 'netflix', 'hulu', 'viaplay']);
  });

  it('is empty before the list answers', () => {
    expect(visibleServices(undefined, makeStreamingSettings())).toEqual([]);
    expect(visibleServices([], makeStreamingSettings({ order: ['netflix'] }))).toEqual([]);
  });

  it('returns each listed, unhidden service exactly once', () => {
    const id = fc.constantFrom(...SERVICE_IDS);
    fc.assert(
      fc.property(fc.uniqueArray(id), fc.array(id), fc.array(id), (listed, hidden, order) => {
        const out = visibleServices(listed.map((s) => makeSummary(s)), makeStreamingSettings({ hidden, order }));
        const expected = listed.filter((s) => !hidden.includes(s));
        expect([...out.map((s) => s.id)].sort()).toEqual([...expected].sort());
        // Ordered ones lead, in the user's order.
        const leading = [...new Set(order)].filter((s) => expected.includes(s));
        expect(out.slice(0, leading.length).map((s) => s.id)).toEqual(leading);
      }),
    );
  });
});

describe('rowFromId', () => {
  it('parses every row form', () => {
    expect(rowFromId('new')).toEqual({ id: 'new', sort: 'added' });
    expect(rowFromId('top')).toEqual({ id: 'top', sort: 'rating' });
    expect(rowFromId('new-series')).toEqual({ id: 'new-series', kind: 'series', sort: 'added' });
    expect(rowFromId('new-movies')).toEqual({ id: 'new-movies', kind: 'movie', sort: 'added' });
    expect(rowFromId('facet-kids')).toEqual({ id: 'facet-kids', facet: 'kids', sort: 'added' });
    expect(rowFromId('facet-uhd')).toEqual({ id: 'facet-uhd', facet: 'uhd', sort: 'added' });
    expect(rowFromId('facet-star-wars')).toEqual({ id: 'facet-star-wars', facet: 'star-wars', sort: 'added' });
    expect(rowFromId('facet-adult-animation')).toEqual({ id: 'facet-adult-animation', facet: 'adult-animation', sort: 'added' });
    expect(rowFromId('year-2024')).toEqual({ id: 'year-2024', year: 2024, sort: 'added' });
    expect(rowFromId('year-1900')).toEqual({ id: 'year-1900', year: 1900, sort: 'added' });
  });

  it('gives a row for every facet that can have one', () => {
    const rowless = ['dolby-vision', 'hevc', 'dolby-audio'];
    for (const facet of SERVICE_FACETS) {
      const row = rowFromId(`facet-${facet}`);
      if (rowless.includes(facet)) expect(row, facet).toBeNull();
      else expect(row?.facet, facet).toBe(facet);
    }
  });

  it('rejects ids the core never gives', () => {
    for (const id of ['', 'NEW', 'old', 'new-live', 'facet-', 'facet-horror', 'facet-hevc', 'facet-dolby-vision', 'year-', 'year-24', 'year-20245', 'year-1899', 'year-2101', 'year-abcd', ' new', 'new ']) {
      expect(rowFromId(id), id).toBeNull();
    }
  });

  it('parses back every row the fixtures list', () => {
    for (const row of makeRows()) {
      const { count: _count, ...shape } = row;
      expect(rowFromId(row.id)).toEqual(shape);
    }
  });
});

describe('rowTitlesArgs', () => {
  const scope = { service: 'netflix' as const };

  it('maps each row form to its titles query', () => {
    const forms: [string, ServiceTitlesArgs][] = [
      ['new', { service: 'netflix', sort: 'added' }],
      ['top', { service: 'netflix', sort: 'rating' }],
      ['new-series', { service: 'netflix', kind: 'series', sort: 'added' }],
      ['new-movies', { service: 'netflix', kind: 'movie', sort: 'added' }],
      ['facet-kids', { service: 'netflix', facet: 'kids', sort: 'added' }],
      ['facet-uhd', { service: 'netflix', facet: 'uhd', sort: 'added' }],
      ['year-2025', { service: 'netflix', yearFrom: 2025, yearTo: 2025, sort: 'added' }],
    ];
    for (const [id, args] of forms) {
      const row = rowFromId(id);
      expect(row, id).not.toBeNull();
      if (row) expect(rowTitlesArgs(row, scope), id).toEqual(args);
    }
  });

  it('carries the scope kind and language, and lets a row kind win', () => {
    const top = rowFromId('top');
    const movies = rowFromId('new-movies');
    expect(top && rowTitlesArgs(top, { service: 'hulu', kind: 'series', lang: 'fr' })).toEqual({ service: 'hulu', kind: 'series', lang: 'fr', sort: 'rating' });
    expect(movies && rowTitlesArgs(movies, { service: 'hulu', kind: 'series' })).toEqual({ service: 'hulu', kind: 'movie', sort: 'added' });
  });

  it('leaves out every field it has no value for', () => {
    const row: Pick<ServiceRow, 'id' | 'sort'> = { id: 'new', sort: 'added' };
    expect(Object.keys(rowTitlesArgs(row, { service: 'hulu', kind: undefined, lang: undefined }))).toEqual(['service', 'sort']);
  });
});

describe('hooks', () => {
  it('reads services.list under its own key', async () => {
    rpcMock.handlers['services.list'] = () => [makeSummary('netflix')];
    const { result } = renderHook(() => useServices(), { wrapper });
    await waitFor(() => expect(result.current.data).toHaveLength(1));
    expect(rpcMock.calls).toEqual([{ cmd: 'services.list', args: undefined }]);
    expect(keys()).toEqual([['services.list', null]]);
  });

  it('shows the visible tabs once the list and settings answered', async () => {
    let answer: (v: unknown) => void = () => undefined;
    rpcMock.handlers['services.list'] = () => new Promise((resolve) => (answer = resolve));
    rpcMock.handlers['settings.get'] = () => ({ ...DEFAULT_SETTINGS, streaming: makeStreamingSettings({ hidden: ['hulu'], order: ['peacock'] }) });
    const { result } = renderHook(() => useVisibleServices(), { wrapper });
    expect(result.current).toEqual({ services: [], ready: false });
    answer([makeSummary('netflix'), makeSummary('hulu'), makeSummary('peacock')]);
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.services.map((s) => s.id)).toEqual(['peacock', 'netflix']);
  });

  it('stays not ready while services.list fails', async () => {
    rpcMock.handlers['services.list'] = () => {
      throw new Error('down');
    };
    rpcMock.handlers['settings.get'] = () => DEFAULT_SETTINGS;
    const { result } = renderHook(() => useVisibleServices(), { wrapper });
    await waitFor(() => expect(client.getQueryState(['services.list', null])?.status).toBe('error'));
    expect(result.current).toEqual({ services: [], ready: false });
  });

  it('asks for groups, rows, continue watching and My List with the contract arguments', async () => {
    rpcMock.handlers['services.groups'] = () => makeGroups('disney-plus');
    rpcMock.handlers['services.rows'] = () => makeRows();
    rpcMock.handlers['services.continueWatching'] = () => [];
    rpcMock.handlers['services.myList'] = () => [];
    const { result } = renderHook(
      () => ({
        groups: useServiceGroups('disney-plus'),
        rows: useServiceRows('disney-plus'),
        scoped: useServiceRows('disney-plus', { kind: 'series', lang: 'fr' }),
        cont: useServiceContinue('disney-plus'),
        cont5: useServiceContinue('disney-plus', 5),
        list: useServiceMyList('disney-plus'),
      }),
      { wrapper },
    );
    await waitFor(() => expect(Object.values(result.current).every((q) => q.isSuccess)).toBe(true));
    expect(callsOf('services.groups')).toEqual([{ service: 'disney-plus' }]);
    expect(callsOf('services.rows')).toEqual([{ service: 'disney-plus' }, { service: 'disney-plus', kind: 'series', lang: 'fr' }]);
    expect(callsOf('services.continueWatching')).toEqual([{ service: 'disney-plus' }, { service: 'disney-plus', limit: 5 }]);
    expect(callsOf('services.myList')).toEqual([{ service: 'disney-plus' }]);
    for (const key of keys()) {
      expect(typeof key[0]).toBe('string');
      expect(String(key[0]).startsWith('services.')).toBe(true);
    }
  });

  it('hands out the same argument object across renders and readers', async () => {
    rpcMock.handlers['services.rows'] = () => [];
    const { result, rerender } = renderHook(() => [useServiceRows('hulu', { lang: 'en' }), useServiceRows('hulu', { lang: 'en' })], { wrapper });
    await waitFor(() => expect(result.current[0]?.isSuccess).toBe(true));
    rerender();
    expect(callsOf('services.rows')).toHaveLength(1);
    const cached = client.getQueryCache().getAll();
    expect(cached).toHaveLength(1);
    expect(cached[0]?.queryKey).toEqual(['services.rows', { service: 'hulu', lang: 'en' }]);
  });

  it('reads a row through services.titles', async () => {
    const page = { items: makeTitles(3), total: 3, offset: 0, limit: 40 };
    rpcMock.handlers['services.titles'] = () => page;
    const row = rowFromId('facet-kids');
    const args = row ? rowTitlesArgs(row, { service: 'netflix' }) : { service: 'netflix' as const };
    const { result } = renderHook(() => useServiceTitles(args), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual(page));
    expect(keys()).toEqual([['services.titles', { service: 'netflix', facet: 'kids', sort: 'added' }]]);
  });

  it('pages grids sparsely and keeps the slot through a new sort', async () => {
    rpcMock.handlers['services.titles'] = (a) => {
      const args = a as ServiceTitlesArgs;
      return { items: [makeServiceTitle({ item: { title: `${args.sort} ${args.offset}` } })], total: 100, offset: args.offset ?? 0, limit: args.limit ?? 40 };
    };
    const byName: ServiceTitlesArgs = { service: 'viaplay', kind: 'movie', sort: 'name' };
    const byRating: ServiceTitlesArgs = { service: 'viaplay', kind: 'movie', sort: 'rating' };
    let held: { resolve: (v: unknown) => void } | undefined;
    const { result, rerender } = renderHook(({ args, page }: { args: ServiceTitlesArgs; page: number }) => useServiceTitlesPage(args, page, 24), {
      wrapper,
      initialProps: { args: byName, page: 2 },
    });
    await waitFor(() => expect(result.current.data?.items[0]?.item.title).toBe('name 48'));
    expect(callsOf('services.titles')).toEqual([{ service: 'viaplay', kind: 'movie', sort: 'name', offset: 48, limit: 24 }]);

    rpcMock.handlers['services.titles'] = () => new Promise((resolve) => (held = { resolve }));
    rerender({ args: byRating, page: 2 });
    // Same slot: the old titles stay while the new sort loads.
    expect(result.current.data?.items[0]?.item.title).toBe('name 48');
    expect(result.current.isPlaceholderData).toBe(true);
    held?.resolve({ items: [makeServiceTitle({ item: { title: 'rating 48' } })], total: 100, offset: 48, limit: 24 });
    await waitFor(() => expect(result.current.data?.items[0]?.item.title).toBe('rating 48'));

    rpcMock.handlers['services.titles'] = () => new Promise(() => undefined);
    rerender({ args: byRating, page: 3 });
    // Another slot: nothing borrowed from page 2.
    expect(result.current.data).toBeUndefined();
  });

  it('holds a page request while fetchNow is false', async () => {
    rpcMock.handlers['services.titles'] = () => ({ items: [], total: 0, offset: 0, limit: 24 });
    const args: ServiceTitlesArgs = { service: 'hulu' };
    const { rerender } = renderHook(({ now }: { now: boolean }) => useServiceTitlesPage(args, 0, 24, now), { wrapper, initialProps: { now: false } });
    await Promise.resolve();
    expect(callsOf('services.titles')).toEqual([]);
    rerender({ now: true });
    await waitFor(() => expect(callsOf('services.titles')).toEqual([{ service: 'hulu', offset: 0, limit: 24 }]));
  });

  it('shares one cache entry between a page and a plain read of the same arguments', async () => {
    rpcMock.handlers['services.titles'] = () => ({ items: [], total: 0, offset: 0, limit: 10 });
    const { result } = renderHook(
      () => [useServiceTitlesPage({ service: 'hulu', sort: 'added' }, 0, 10), useServiceTitles({ service: 'hulu', sort: 'added', offset: 0, limit: 10 })],
      { wrapper },
    );
    await waitFor(() => expect(result.current.every((q) => q.isSuccess)).toBe(true));
    expect(callsOf('services.titles')).toHaveLength(1);
  });
});

describe('fixtures', () => {
  it('are deterministic for a seed and differ between seeds', () => {
    expect(makeTitles(30, 4)).toEqual(makeTitles(30, 4));
    expect(makeTitles(30, 4)).not.toEqual(makeTitles(30, 5));
  });

  it('cover movies and series with and without year, rating, backdrop and plot', () => {
    const items = makeTitles(42).map((t) => t.item);
    expect(new Set(items.map((i) => i.ref.contentType))).toEqual(new Set(['movie', 'series']));
    for (const field of ['year', 'rating', 'backdropUrl', 'plot'] as const) {
      expect(items.some((i) => i[field] !== undefined), field).toBe(true);
      expect(items.some((i) => i[field] === undefined), field).toBe(true);
    }
    expect(new Set(items.map((i) => i.ref.itemId)).size).toBe(items.length);
    expect(new Set(items.map((i) => i.title)).size).toBe(items.length);
  });

  it('draw artwork inline, with no host to fetch from', () => {
    for (const t of makeTitles(12)) {
      expect(t.item.posterUrl?.startsWith('data:image/svg+xml,')).toBe(true);
      if (t.item.backdropUrl) expect(t.item.backdropUrl.startsWith('data:image/svg+xml,')).toBe(true);
    }
  });

  it('build a series when asked', () => {
    expect(makeServiceTitle({ kind: 'series' }).item.ref.contentType).toBe('series');
    expect(makeServiceTitle().item.ref.contentType).toBe('movie');
  });

  it('list groups in services.groups order', () => {
    const order = { series: 0, movie: 1, live: 2 };
    for (const id of SERVICE_IDS) {
      const groups = makeGroups(id);
      const ranks = groups.map((g) => order[g.contentType]);
      expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
      expect(groups.some((g) => g.excluded)).toBe(true);
      expect(groups.some((g) => g.hidden)).toBe(true);
    }
    expect(makeGroups('disney-plus').some((g) => g.facets.includes('marvel'))).toBe(true);
  });
});
