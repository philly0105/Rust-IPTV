/**
 * In parental Ask mode a locked category gets no rail on the Movies or Series landing. The landing
 * mounted a rail for every category as soon as the categories arrived, while the lock list could
 * still be loading, so a locked category's rail asked for its titles before anyone entered the PIN.
 * And the lock list was read only while no session unlock ran, so when one ended every rail went
 * away until a new read answered.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { rpcKey } from '@/api/query';
import type { Category, Page, PageQuery, ParentalLock, ParentalStatus, SeriesItem, VodItem } from '@/api/types';

import { forgetSpots } from '../hooks/useScrollMemory';
import { createRpcMock, i18n, installDomStubs, makeSource, renderAt, settings } from '../test/harness';
import { VodLandingPage } from './VodLandingPage';

const rpcMock = vi.hoisted(() => ({ current: undefined as ReturnType<typeof createRpcMock> | undefined }));
const rpc = () => rpcMock.current!;

vi.mock('@/api/transport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/transport')>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/features/player', async () => (await import('../test/harness')).playerModule);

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
const CMD = { movie: 'catalog.movies', series: 'catalog.series' } as const;
const SECTION = { movie: 'movies', series: 'series' } as const;

interface Case {
  kind: Kind;
  /** Titles per category, c1, c2, ... */
  counts: number[];
  /** Which categories are locked. */
  locked: boolean[];
}

const caseArb: fc.Arbitrary<Case> = fc
  .record({ kind: fc.constantFrom<Kind>('movie', 'series'), counts: fc.array(fc.integer({ min: 1, max: 6 }), { minLength: 2, maxLength: 5 }) })
  .chain(({ kind, counts }) =>
    fc.record({
      kind: fc.constant(kind),
      counts: fc.constant(counts),
      locked: fc.array(fc.boolean(), { minLength: counts.length, maxLength: counts.length }).filter((l) => l.some(Boolean) && !l.every(Boolean)),
    }),
  );

const askStatus = (unlocked: boolean): ParentalStatus => ({ enabled: true, mode: 'ask', autoAdult: false, unlockMinutes: 15, unlocked, failedAttempts: 0 });

/** Serves a landing's categories, lock list (held until `gate` resolves) and catalog pages. */
function serve(c: Case, unlocked: boolean, gate: Promise<void>) {
  rpcMock.current = createRpcMock();
  const h = rpc().handlers;
  const cats: Category[] = c.counts.map((n, i) => ({ id: `c${i + 1}`, sourceId: 'src1', contentType: c.kind, name: `Group ${String.fromCharCode(65 + i)}`, hidden: false, itemCount: n, position: i }));
  h['sources.get'] = () => makeSource('src1', 'xtream', 'Alpha IPTV');
  h['sources.list'] = () => [makeSource('src1', 'xtream', 'Alpha IPTV')];
  h['settings.get'] = () => settings({});
  h['parental.status'] = () => askStatus(unlocked);
  h['catalog.recentlyAdded'] = () => [];
  h['catalog.yearFacets'] = () => [];
  h['positions.continueWatching'] = () => [];
  h['positions.watchedContains'] = () => [];
  h['watchlist.list'] = () => [];
  h['catalog.categories'] = () => cats;
  h['parental.locks'] = async () => {
    await gate;
    return cats.filter((_, i) => c.locked[i]).map((cat): ParentalLock => ({ sourceId: 'src1', contentType: c.kind, kind: 'category', targetId: cat.id, name: cat.name, createdAt: '2026-11-01T00:00:00Z' }));
  };
  h[CMD[c.kind]] = (a) => {
    const { categoryId, query: q } = a as { categoryId?: string; query: PageQuery };
    const i = categoryId?.startsWith('c') ? Number(categoryId.slice(1)) - 1 : -1;
    const all = Array.from({ length: c.counts[i] ?? 0 }, (_, k): VodItem | SeriesItem => ({ ref: { sourceId: 'src1', contentType: c.kind, itemId: `${categoryId}-${k}` }, title: `${categoryId} title ${k}`, categoryId: categoryId! }));
    return { items: all.slice(q.offset, q.offset + q.limit), total: all.length, offset: q.offset, limit: q.limit } satisfies Page<VodItem | SeriesItem>;
  };
}

/** The categories whose titles the landing asked for. */
const askedFor = (c: Case) =>
  new Set(
    rpc()
      .calls.filter((x) => x.cmd === CMD[c.kind])
      .map((x) => (x.args as { categoryId?: string }).categoryId)
      .filter((id): id is string => !!id && id.startsWith('c')),
  );
const ids = (c: Case, locked: boolean) => c.counts.map((_, i) => `c${i + 1}`).filter((_, i) => c.locked[i] === locked);
const railHeadings = () => screen.queryAllByRole('heading').map((h) => h.textContent ?? '');

vi.setConfig({ testTimeout: 120_000 });
beforeAll(() => {
  installDomStubs();
  vi.stubGlobal('IntersectionObserver', EagerObserver);
});
afterEach(cleanup);

describe('VOD landing in Ask mode (property)', () => {
  it('asks for no category titles until the lock list is in, then only for the open ones', async () => {
    await fc.assert(
      fc.asyncProperty(caseArb, async (c) => {
        cleanup();
        forgetSpots();
        let release!: () => void;
        serve(c, false, new Promise<void>((r) => (release = r)));
        renderAt(`/s/src1/${SECTION[c.kind]}`, [{ path: `/s/:sourceId/${SECTION[c.kind]}`, element: <VodLandingPage kind={c.kind} /> }]);
        await waitFor(() => expect(rpc().calls.map((x) => x.cmd)).toEqual(expect.arrayContaining(['parental.locks', 'catalog.categories'])));
        await new Promise((r) => setTimeout(r, 100));
        expect([...askedFor(c)], 'asked while the lock list loads').toEqual([]);
        release();
        const open = ids(c, false);
        await waitFor(() => expect([...askedFor(c)].sort()).toEqual(open));
        expect(document.body.textContent).not.toMatch(new RegExp(ids(c, true).map((id) => `${id} title`).join('|')));
      }),
      { numRuns: 8 },
    );
  });

  it('keeps the open rails when a session unlock ends, and drops the locked ones at once', async () => {
    await fc.assert(
      fc.asyncProperty(caseArb, async (c) => {
        cleanup();
        forgetSpots();
        serve(c, true, Promise.resolve());
        const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
        render(
          <QueryClientProvider client={client}>
            <I18nextProvider i18n={i18n}>
              <MemoryRouter initialEntries={[`/s/src1/${SECTION[c.kind]}`]}>
                <Routes>
                  <Route path={`/s/:sourceId/${SECTION[c.kind]}`} element={<VodLandingPage kind={c.kind} />} />
                </Routes>
              </MemoryRouter>
            </I18nextProvider>
          </QueryClientProvider>,
        );
        // During the unlock every category has its rail.
        for (const id of [...ids(c, false), ...ids(c, true)]) expect(await screen.findByText(`${id} title 0`, {}, { timeout: 5000 })).toBeTruthy();
        await waitFor(() => expect(client.isFetching()).toBe(0));
        const name = (id: string) => `Group ${String.fromCharCode(64 + Number(id.slice(1)))}`;
        const firstOpen = () => screen.getAllByRole('heading').find((h) => h.textContent?.includes(name(ids(c, false)[0]!)));
        const before = firstOpen();
        // From here no lock list read answers: the marks must come from the read made during the unlock.
        rpc().handlers['parental.locks'] = () => new Promise(() => {});
        act(() => client.setQueryData(rpcKey('parental.status', undefined), askStatus(false)));
        await waitFor(() => expect(ids(c, true).filter((id) => railHeadings().some((t) => t.includes(name(id))))).toEqual([]));
        expect(firstOpen(), 'the open rail stays mounted').toBe(before);
      }),
      { numRuns: 6 },
    );
  });
});
