/**
 * In parental Ask mode a locked category gets no rail on the Movies or Series landing, and its titles
 * are never asked for, because a rail shows its posters as the page opens, before anyone enters the PIN.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { rpcKey } from '@/api/query';
import type { Category, Page, PageQuery, ParentalLock, ParentalStatus, SeriesItem, VodItem } from '@/api/types';

import { forgetSpots, rememberSpot } from '../hooks/useScrollMemory';
import { VodLandingPage } from '../pages/VodLandingPage';
import { createRpcMock, i18n, installDomStubs, makeSource, renderAt, settings } from './harness';

// The harness's recorder, made fresh for each test (the mock factories below run before imports).
const rpcMock = vi.hoisted(() => ({ current: undefined as ReturnType<typeof createRpcMock> | undefined }));
const rpc = () => rpcMock.current!;

vi.mock('@/api/transport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/transport')>();
  return {
    ...actual,
    rpc: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
    rpcRaw: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  };
});
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/features/player', async () => (await import('./harness')).playerModule);

/** Every rail counts as near the screen at once, so each one asks for its titles. */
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

type Kind = 'movie' | 'series';

/** What differs between the two landings: the route, the content type the lock and categories carry, and the catalog command. */
const LANDINGS = [
  { kind: 'movie', section: 'movies', cmd: 'catalog.movies' },
  { kind: 'series', section: 'series', cmd: 'catalog.series' },
] as const;

const catsOf = (kind: Kind): Category[] => [
  { id: 'c1', sourceId: 'src1', contentType: kind, name: 'Action', hidden: false, itemCount: 8, position: 0 },
  { id: 'c2', sourceId: 'src1', contentType: kind, name: 'Late night', hidden: false, itemCount: 6, position: 1 },
  { id: 'c3', sourceId: 'src1', contentType: kind, name: 'Drama', hidden: false, itemCount: 4, position: 2 },
];
const title = (kind: Kind, categoryId: string, i: number): VodItem | SeriesItem => ({
  ref: { sourceId: 'src1', contentType: kind, itemId: `${categoryId}-${i}` },
  title: `${categoryId} title ${i}`,
  categoryId,
});
const titlesOf = (kind: Kind, categoryId: string) =>
  Array.from({ length: catsOf(kind).find((c) => c.id === categoryId)?.itemCount ?? 0 }, (_, i) => title(kind, categoryId, i));
const lockOf = (kind: Kind): ParentalLock => ({
  sourceId: 'src1',
  contentType: kind,
  kind: 'category',
  targetId: 'c2',
  name: 'Late night',
  createdAt: '2026-11-01T00:00:00Z',
});

beforeAll(installDomStubs);
beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', EagerObserver);
  forgetSpots();
  localStorage.clear();
  rpcMock.current = createRpcMock();
  const h = rpc().handlers;
  h['sources.get'] = () => makeSource('src1', 'xtream', 'Alpha IPTV');
  h['sources.list'] = () => [makeSource('src1', 'xtream', 'Alpha IPTV')];
  h['settings.get'] = () => settings({});
  h['parental.status'] = () => ({ enabled: true, mode: 'ask', autoAdult: false, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
  // No Recently added: every category with titles would get its own rail.
  h['catalog.recentlyAdded'] = () => [];
  h['catalog.yearFacets'] = () => [];
  h['positions.continueWatching'] = () => [];
  h['positions.watchedContains'] = () => [];
  h['watchlist.list'] = () => [];
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Serves one landing's lock, categories and catalog pages. */
function serve(kind: Kind, cmd: string) {
  const h = rpc().handlers;
  h['parental.locks'] = () => [lockOf(kind)];
  h['catalog.categories'] = () => catsOf(kind);
  h[cmd] = (a) => {
    const { categoryId, query: q } = a as { categoryId?: string; query: PageQuery };
    // Top rated (every category) stays empty, so a Late night poster could only come from its own rail.
    const all = categoryId && categoryId !== 'all' ? titlesOf(kind, categoryId) : [];
    return { items: all.slice(q.offset, q.offset + q.limit), total: all.length, offset: q.offset, limit: q.limit } satisfies Page<VodItem | SeriesItem>;
  };
}

const railHeadings = () => screen.getAllByRole('heading').map((h) => h.textContent ?? '');
/** The categories whose titles the landing asked for. */
const askedFor = (cmd: string) =>
  rpc()
    .calls.filter((c) => c.cmd === cmd)
    .map((c) => (c.args as { categoryId?: string }).categoryId);
/** Holds `parental.locks` back until the returned function runs. */
function holdLocks(): () => void {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => (release = r));
  const answer = rpc().handlers['parental.locks']!;
  rpc().handlers['parental.locks'] = async (a) => {
    await gate;
    return answer(a);
  };
  return () => release();
}
/** The landing has asked for the lock list and the categories, and the categories are in. */
async function categoriesInLocksOut() {
  await waitFor(() => expect(rpc().calls.some((c) => c.cmd === 'parental.locks')).toBe(true));
  await waitFor(() => expect(rpc().calls.some((c) => c.cmd === 'catalog.categories')).toBe(true));
  await new Promise((r) => setTimeout(r, 100));
}
const askStatus = (unlocked: boolean): ParentalStatus => ({ enabled: true, mode: 'ask', autoAdult: false, unlockMinutes: 15, unlocked, failedAttempts: 0 });
const open = (kind: Kind, section: string) =>
  renderAt(`/s/src1/${section}`, [{ path: `/s/:sourceId/${section}`, element: <VodLandingPage kind={kind} /> }]);

describe.each(LANDINGS)('locked categories get no rail on the $section landing in Ask mode', ({ kind, section, cmd }) => {
  it('leaves the locked category out of the rails and never asks for its titles', async () => {
    serve(kind, cmd);
    open(kind, section);
    // The open categories' rails are up with their posters.
    expect(await screen.findByText('c1 title 0', {}, { timeout: 5000 })).toBeTruthy();
    expect(await screen.findByText('c3 title 0')).toBeTruthy();
    await waitFor(() => expect(rpc().calls.some((c) => c.cmd === 'parental.locks')).toBe(true));

    expect(railHeadings().some((t) => /Action/.test(t))).toBe(true);
    expect(railHeadings().some((t) => /Late night/.test(t))).toBe(false);
    expect(screen.queryByText(/^c2 title/)).toBeNull();
    expect(askedFor(cmd)).toContain('c1');
    expect(askedFor(cmd)).not.toContain('c2');
  });

  it('mounts no category rail while the lock list is still loading', async () => {
    serve(kind, cmd);
    const release = holdLocks();
    open(kind, section);
    // The categories are in before the locks: no rail may ask for a category's titles yet.
    await categoriesInLocksOut();
    expect(askedFor(cmd).filter((id) => id?.startsWith('c'))).toEqual([]);
    release();
    expect(await screen.findByText('c1 title 0', {}, { timeout: 5000 })).toBeTruthy();
    expect(askedFor(cmd)).not.toContain('c2');
  });

  it('restores the scroll once the category rails are in, not on the shorter page before', async () => {
    // jsdom has no scrolling: back scrollTop with a per-element store.
    const tops = new WeakMap<Element, number>();
    const original = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')!;
    Object.defineProperty(Element.prototype, 'scrollTop', {
      configurable: true,
      get(this: Element) {
        return tops.get(this) ?? 0;
      },
      set(this: Element, v: number) {
        tops.set(this, v);
      },
    });
    try {
      serve(kind, cmd);
      rememberSpot(`/s/src1/${section}`, { scrollTop: 900 });
      const release = holdLocks();
      open(kind, section);
      await categoriesInLocksOut();
      const scroller = screen.getByTestId(`vod-landing-${kind}`);
      expect(scroller.scrollTop).toBe(0);
      release();
      await waitFor(() => expect(scroller.scrollTop).toBe(900));
    } finally {
      Object.defineProperty(Element.prototype, 'scrollTop', original);
    }
  });

  it('keeps the open rails mounted when a session unlock ends', async () => {
    serve(kind, cmd);
    rpc().handlers['parental.status'] = () => askStatus(true);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    render(
      <QueryClientProvider client={client}>
        <I18nextProvider i18n={i18n}>
          <MemoryRouter initialEntries={[`/s/src1/${section}`]}>
            <Routes>
              <Route path={`/s/:sourceId/${section}`} element={<VodLandingPage kind={kind} />} />
            </Routes>
          </MemoryRouter>
        </I18nextProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('c2 title 0', {}, { timeout: 5000 })).toBeTruthy();
    const action = () => screen.getAllByRole('heading').find((h) => /Action/.test(h.textContent ?? ''));
    const before = action();
    // The unlock runs out: the lock list read during it marks Late night at once, and no rail goes
    // away while a list read only now loads.
    act(() => client.setQueryData(rpcKey('parental.status', undefined), askStatus(false)));
    await waitFor(() => expect(railHeadings().some((t) => /Late night/.test(t))).toBe(false));
    expect(action()).toBe(before);
  });

  it('a session unlock gives the category its rail back (the lock alone keeps it out)', async () => {
    serve(kind, cmd);
    rpc().handlers['parental.status'] = () => ({ enabled: true, mode: 'ask', autoAdult: false, unlockMinutes: 15, unlocked: true, failedAttempts: 0 });
    open(kind, section);
    expect(await screen.findByText('c2 title 0', {}, { timeout: 5000 })).toBeTruthy();
    expect(railHeadings().some((t) => /Late night/.test(t))).toBe(true);
  });
});
