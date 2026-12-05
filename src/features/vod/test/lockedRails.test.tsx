/**
 * Locked categories get no rail on the Movies or Series landing in parental Ask mode.
 *
 * A category rail shows its first posters as soon as the page opens. For a locked category that
 * would show what the lock is there to hold back before anyone entered the PIN, so the landing
 * leaves it out of the rails (the chips and the category index still list it, with a lock), and
 * never even asks the catalog for its titles. Both landings are covered: a series lock is its own
 * content type ('series') and the series rails page through `catalog.series`.
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Category, Page, PageQuery, ParentalLock, SeriesItem, VodItem } from '@/api/types';

import { forgetSpots } from '../hooks/useScrollMemory';
import { VodLandingPage } from '../pages/VodLandingPage';
import { createRpcMock, installDomStubs, makeSource, renderAt, settings } from './harness';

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
    const askedFor = rpc()
      .calls.filter((c) => c.cmd === cmd)
      .map((c) => (c.args as { categoryId?: string }).categoryId);
    expect(askedFor).toContain('c1');
    expect(askedFor).not.toContain('c2');
  });

  it('a session unlock gives the category its rail back (the lock alone keeps it out)', async () => {
    serve(kind, cmd);
    rpc().handlers['parental.status'] = () => ({ enabled: true, mode: 'ask', autoAdult: false, unlockMinutes: 15, unlocked: true, failedAttempts: 0 });
    open(kind, section);
    expect(await screen.findByText('c2 title 0', {}, { timeout: 5000 })).toBeTruthy();
    expect(railHeadings().some((t) => /Late night/.test(t))).toBe(true);
  });
});
