/**
 * The Streaming page's data rules in the shell: how long its answers stay fresh, which events
 * refetch them (imports, source changes, parental locks, My List writes, an English-only flip and a
 * change to the groups left out), and the requests a cold start or a navigation to it starts early.
 */

import { hashKey, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { Outlet } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_EVENT_INVALIDATION, invalidationPrefixes, queryClient, queryDefaultsFor, rpcKey, type RpcCommand } from '@/api/query';
import type { AppEvent, ServiceId, ServiceKind, Settings } from '@/api/types';
import { useServiceRows } from '@/features/streaming/hooks/queries';

import { renderRoutes, rpcMock, settings } from './harness';

const bus = vi.hoisted(() => ({
  any: new Set<(e: AppEvent) => void>(),
  typed: new Map<string, Set<(p: unknown) => void>>(),
}));

vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<typeof import('@/api/transport')>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  isDesktop: false,
}));
vi.mock('@/api/events', () => ({
  onAppEvent: (type: string, h: (p: unknown) => void) => {
    const set = bus.typed.get(type) ?? new Set();
    bus.typed.set(type, set);
    set.add(h);
    return () => set.delete(h);
  },
  onAnyAppEvent: (h: (e: AppEvent) => void) => {
    bus.any.add(h);
    return () => bus.any.delete(h);
  },
  onConnectionState: () => () => undefined,
}));

const { EVENT_INVALIDATION, excludedGroupsKey, useShellEvents } = await import('../effects');
const { prefetchScreenData, serviceRowsArgs } = await import('@/api/bootPrefetch');

function emit(type: string, payload: unknown): void {
  act(() => {
    for (const h of bus.any) h({ type, payload } as AppEvent);
    for (const h of bus.typed.get(type) ?? []) h(payload);
  });
}

function Layout() {
  useShellEvents();
  return <Outlet />;
}

const MINUTE = 60_000;
const SERVICE_KEYS = [
  ['services.list', undefined],
  ['services.rows', { service: 'netflix' }],
  ['services.titles', { service: 'netflix' }],
  ['services.myList', { service: 'netflix' }],
] as const;
const seed = () => {
  for (const [cmd, args] of SERVICE_KEYS) queryClient.setQueryData(rpcKey(cmd, args), []);
};
const stale = (cmd: RpcCommand, args?: unknown) => queryClient.getQueryState(rpcKey(cmd, args as never))?.isInvalidated ?? false;
const allStale = () => SERVICE_KEYS.every(([cmd, args]) => stale(cmd, args));

beforeEach(() => {
  rpcMock.reset();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  queryClient.clear();
});

describe('timings', () => {
  it('keeps the tab list and groups 5 minutes, rows and titles 2 (10 cached), resume points and My List 15 seconds', () => {
    expect(queryDefaultsFor('services.list').staleTime).toBe(5 * MINUTE);
    expect(queryDefaultsFor('services.groups').staleTime).toBe(5 * MINUTE);
    expect(queryDefaultsFor('services.rows')).toEqual({ staleTime: 2 * MINUTE, gcTime: 10 * MINUTE });
    expect(queryDefaultsFor('services.titles')).toEqual({ staleTime: 2 * MINUTE, gcTime: 10 * MINUTE });
    expect(queryDefaultsFor('services.continueWatching').staleTime).toBe(15_000);
    expect(queryDefaultsFor('services.myList').staleTime).toBe(15_000);
  });
});

describe('invalidation tables', () => {
  it('refetches the tabs after a catalog change or a finished import with changes, not after a status change', () => {
    expect(invalidationPrefixes({ type: 'sources.changed', payload: { reason: 'catalog' } }, EVENT_INVALIDATION)).toContain('services.');
    expect(invalidationPrefixes({ type: 'sources.changed', payload: { reason: 'removed' } }, EVENT_INVALIDATION)).toContain('services.');
    expect(invalidationPrefixes({ type: 'sources.changed', payload: { reason: 'config' } }, EVENT_INVALIDATION)).toContain('services.');
    expect(invalidationPrefixes({ type: 'sources.changed', payload: { reason: 'status' } }, EVENT_INVALIDATION)).not.toContain('services.');
    expect(invalidationPrefixes({ type: 'import.progress', payload: { phase: 'done' } })).toContain('services.');
    expect(invalidationPrefixes({ type: 'import.progress', payload: { phase: 'done', message: 'unchanged' } })).not.toContain('services.');
  });

  it('a parental change refetches every tab, a My List write only the tabs\' My List', () => {
    expect(invalidationPrefixes({ type: 'parental.changed', payload: {} }, EVENT_INVALIDATION)).toEqual(['services.']);
    expect(DEFAULT_EVENT_INVALIDATION['watchlist.changed']).toEqual(['watchlist.', 'services.myList']);
  });
});

describe('settings.changed', () => {
  it('an English-only flip refetches the tabs', async () => {
    renderRoutes([{ path: '/', element: <Layout /> }], '/');
    queryClient.setQueryData(rpcKey('settings.get'), settings({ englishOnly: true }));
    seed();
    emit('settings.changed', settings({ englishOnly: true, lastRoute: '/live' }));
    expect(allStale()).toBe(false);
    emit('settings.changed', settings({ englishOnly: false }));
    await vi.waitFor(() => expect(allStale()).toBe(true));
  });

  it('a change to the groups left out refetches the tabs; other streaming settings do not', async () => {
    renderRoutes([{ path: '/', element: <Layout /> }], '/');
    const base = settings();
    queryClient.setQueryData(rpcKey('settings.get'), base);
    seed();
    const withStreaming = (patch: Partial<Settings['streaming']>) => settings({ streaming: { ...base.streaming, ...patch } });
    emit('settings.changed', withStreaming({ hidden: ['hulu'], heroMotion: false }));
    expect(allStale()).toBe(false);
    emit('settings.changed', withStreaming({ hidden: ['hulu'], excludedGroups: ['s1|movie|7'] }));
    await vi.waitFor(() => expect(allStale()).toBe(true));
  });

  it('reads the groups left out as one key', () => {
    expect(excludedGroupsKey(settings())).toBe('');
    expect(excludedGroupsKey(settings({ streaming: { ...settings().streaming, excludedGroups: ['a|movie|1', 'b|series|2'] } }))).toBe('a|movie|1|b|series|2');
  });
});

describe('boot and navigation prefetch', () => {
  const asked = () => rpcMock.calls.map((c) => [c.cmd, c.args]);

  beforeEach(() => {
    rpcMock.handlers['services.list'] = () => [];
    rpcMock.handlers['services.rows'] = () => [];
  });

  it('asks for the tab list on the index, and a tab\'s rows under the page\'s own arguments', async () => {
    prefetchScreenData('/streaming');
    await vi.waitFor(() => expect(asked()).toEqual([['services.list', undefined]]));
    rpcMock.calls.length = 0;
    queryClient.clear();
    localStorage.setItem('tsrust.streaming.lang.netflix', 'fr');
    prefetchScreenData('/streaming/netflix/series');
    await vi.waitFor(() =>
      expect(asked()).toEqual([
        ['services.list', undefined],
        ['services.rows', { service: 'netflix', kind: 'series', lang: 'fr' }],
      ]),
    );
    // Under the key the page reads.
    await vi.waitFor(() => expect(queryClient.getQueryData(rpcKey('services.rows', serviceRowsArgs('netflix', 'series', 'fr')))).toEqual([]));
  });

  it('builds row arguments without absent fields, and asks nothing more for search, See all or titles', async () => {
    expect(serviceRowsArgs('hulu')).toEqual({ service: 'hulu' });
    expect(serviceRowsArgs('hulu', 'movie')).toEqual({ service: 'hulu', kind: 'movie' });
    prefetchScreenData('/streaming/hulu/search?q=x');
    prefetchScreenData('/streaming/hulu/browse/new');
    prefetchScreenData('/streaming/hulu/movie/s1/2');
    await vi.waitFor(() => expect(asked().length).toBeGreaterThan(0));
    expect(asked().every(([cmd]) => cmd === 'services.list')).toBe(true);
  });

  const withClient = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;

  /** The hash of the `services.rows` key a tab's hook settles on for these inputs. */
  function hookRowsHash(service: ServiceId, kind?: ServiceKind, lang?: string): string {
    const view = renderHook(() => useServiceRows(service, { kind, lang }), { wrapper: withClient });
    const query = queryClient
      .getQueryCache()
      .getAll()
      .find((q) => q.queryKey[0] === 'services.rows');
    view.unmount();
    queryClient.clear();
    return query!.queryHash;
  }

  it.each<[ServiceId, ServiceKind | undefined, string | undefined]>([
    ['netflix', undefined, undefined],
    ['netflix', 'series', undefined],
    ['hulu', 'movie', 'fr'],
    ['peacock', undefined, 'pt-BR'],
    // An empty language is no language, on both sides.
    ['viaplay', 'series', ''],
  ])('prefetches %s %s %s under the key the hook asks with', (service, kind, lang) => {
    expect(hashKey(rpcKey('services.rows', serviceRowsArgs(service, kind, lang)))).toBe(hookRowsHash(service, kind, lang));
  });

  it('lets a tab opened on a cold start read the prefetched rows instead of asking again', async () => {
    localStorage.setItem('tsrust.streaming.lang.hulu', 'fr');
    prefetchScreenData('/streaming/hulu/movies');
    await vi.waitFor(() => expect(queryClient.getQueryData(rpcKey('services.rows', serviceRowsArgs('hulu', 'movie', 'fr')))).toEqual([]));
    const view = renderHook(() => useServiceRows('hulu', { kind: 'movie', lang: 'fr' }), { wrapper: withClient });
    await vi.waitFor(() => expect(view.result.current.data).toEqual([]));
    expect(asked().filter(([cmd]) => cmd === 'services.rows')).toHaveLength(1);
    view.unmount();
  });
});
