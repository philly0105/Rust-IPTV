/**
 * Movies opens where it was left, once its categories are here (IDX-M1): they bring the rows that
 * make the page long enough. That is the page the app starts with; one that is opened from another
 * starts at its top, and so does the page of the next source, which is the same page still mounted.
 *
 * jsdom has no scrolling: scrollTop is backed with a store per element, so offsets can be written
 * and read.
 */
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { useNavigate } from 'react-router';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Category } from '@/api/types';

import { forgetSpots, recallSpot, rememberSpot } from '../hooks/useScrollMemory';
import { VodLandingPage } from '../pages/VodLandingPage';
import { currentLocation, installDomStubs, makeSource, pageScroller, renderAt, scrollPageTo, settings } from './harness';

const rpcMock = vi.hoisted(() => {
  const handlers: Record<string, (args: unknown) => unknown> = {};
  const call = async (cmd: string, args?: unknown) => {
    const h = handlers[cmd];
    if (!h) throw new Error(`unmocked rpc ${cmd}`);
    return h(args);
  };
  return { handlers, call };
});

vi.mock('@/api/transport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/transport')>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/features/player', async () => (await import('./harness')).playerModule);

const cats: Category[] = Array.from({ length: 40 }, (_, i) => ({
  id: `c${i}`,
  sourceId: 'src1',
  contentType: 'movie',
  name: `Category ${i}`,
  hidden: false,
  itemCount: 10,
  position: i,
}));

const scrollTops = new WeakMap<Element, number>();
const originalScrollTop = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
beforeAll(() => {
  installDomStubs();
  Object.defineProperty(Element.prototype, 'scrollTop', {
    configurable: true,
    get(this: Element) {
      return scrollTops.get(this) ?? 0;
    },
    set(this: Element, v: number) {
      scrollTops.set(this, v);
    },
  });
});
afterAll(() => {
  if (originalScrollTop) Object.defineProperty(Element.prototype, 'scrollTop', originalScrollTop);
});
beforeEach(() => {
  forgetSpots();
  localStorage.clear();
  const h = rpcMock.handlers;
  for (const k of Object.keys(h)) delete h[k];
  h['sources.get'] = (a) => makeSource((a as { id: string }).id, 'xtream', 'Alpha IPTV');
  h['settings.get'] = () => settings({});
  h['parental.status'] = () => ({ enabled: false, mode: 'hide', autoAdult: false, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
  h['parental.locks'] = () => [];
  h['catalog.categories'] = () => cats;
  h['catalog.recentlyAdded'] = () => [];
  h['positions.continueWatching'] = () => [];
  h['positions.watchedContains'] = () => [];
  h['watchlist.list'] = () => [];
});
afterEach(() => cleanup());

const frames = () => new Promise((r) => setTimeout(r, 50));

describe('where Movies opens', () => {
  it('at the place it was left when the app starts with it, once its categories are here', async () => {
    rememberSpot('/s/src1/movies', { scrollTop: 1500 });
    let release: () => void = () => undefined;
    rpcMock.handlers['catalog.categories'] = () => new Promise<Category[]>((resolve) => (release = () => resolve(cats)));
    renderAt('/s/src1/movies', [{ path: '/s/:sourceId/movies', element: <VodLandingPage kind="movie" /> }]);
    await screen.findByTestId('vod-landing-movie');
    await frames();
    expect(pageScroller().scrollTop).toBe(0);
    release();
    await screen.findAllByTestId('vod-category-chip');
    await waitFor(() => expect(pageScroller().scrollTop).toBe(1500));
  });

  it("at the top for the next source, whose own place is kept apart from this one's", async () => {
    // One route for every source, so React Router keeps the page mounted from one landing to the next.
    let go: (to: string | number) => void = () => undefined;
    function NavProbe() {
      const navigate = useNavigate();
      go = (to) => void navigate(to as string);
      return null;
    }
    renderAt('/s/src1/movies', [
      {
        path: '/s/:sourceId/movies',
        element: (
          <>
            <NavProbe />
            <VodLandingPage kind="movie" />
          </>
        ),
      },
    ]);
    await screen.findAllByTestId('vod-category-chip');
    const page = screen.getByTestId('vod-landing-movie');
    scrollPageTo(300);
    await waitFor(() => expect(recallSpot('/s/src1/movies')?.scrollTop).toBe(300));
    act(() => go('/s/src2/movies'));
    await waitFor(() => expect(currentLocation).toBe('/s/src2/movies'));
    expect(screen.getByTestId('vod-landing-movie')).toBe(page);
    await frames();
    expect(pageScroller().scrollTop).toBe(0);
    scrollPageTo(900);
    await waitFor(() => expect(recallSpot('/s/src2/movies')?.scrollTop).toBe(900));
    expect(recallSpot('/s/src1/movies')?.scrollTop).toBe(300);
    // Back brings the first one's place back, not the second's.
    act(() => go(-1));
    await waitFor(() => expect(currentLocation).toBe('/s/src1/movies'));
    await waitFor(() => expect(pageScroller().scrollTop).toBe(300));
  });
});
