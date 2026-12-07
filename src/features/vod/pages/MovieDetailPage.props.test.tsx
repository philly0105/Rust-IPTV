/**
 * Property tests for the shell header on the movie and series detail pages: it names the title,
 * even while the hero's own large title is on screen. The header title is also the window and tab
 * title, so a section name there ("Movies") would label every title's window and history entry.
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { ItemRef, SeriesDetail, VodDetail } from '@/api/types';
import { useShellStore } from '@/shell/store';
import { useToastStore } from '@/ui';

import { forgetSpots } from '../hooks/useScrollMemory';
import { installDomStubs, makeSource, renderAt, settings } from '../test/harness';
import { MovieDetailPage } from './MovieDetailPage';
import { SeriesDetailPage } from './SeriesDetailPage';

vi.setConfig({ testTimeout: 120_000 });

const rpcMock = vi.hoisted(() => {
  const handlers: Record<string, (args: unknown) => unknown> = {};
  const call = async (cmd: string) => {
    const h = handlers[cmd];
    if (!h) throw new Error(`unmocked rpc ${cmd}`);
    return h(undefined);
  };
  return { handlers, call };
});

vi.mock('@/api/transport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/transport')>();
  return { ...actual, rpc: (cmd: string) => rpcMock.call(cmd), rpcRaw: (cmd: string) => rpcMock.call(cmd) };
});
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/features/player', async () => (await import('../test/harness')).playerModule);

/** An IntersectionObserver that reports every observed element on screen at once: the hero's h1 is in view. */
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

const mref: ItemRef = { sourceId: 'src1', contentType: 'movie', itemId: 'm7' };
const sref: ItemRef = { sourceId: 'src1', contentType: 'series', itemId: 's1' };

function reset() {
  cleanup();
  forgetSpots();
  localStorage.clear();
  useToastStore.setState({ toasts: [] });
  useShellStore.setState({ header: undefined } as never);
  const h = rpcMock.handlers;
  for (const k of Object.keys(h)) delete h[k];
  const a = makeSource('src1', 'xtream', 'Northwind');
  h['sources.get'] = () => a;
  h['sources.list'] = () => [a];
  h['settings.get'] = () => settings();
  h['parental.status'] = () => ({ enabled: false, mode: 'hide', autoAdult: false, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
  h['positions.continueWatching'] = () => [];
  h['positions.watchedContains'] = () => [];
  h['watchlist.list'] = () => [];
  h['favorites.contains'] = () => [];
  h['catalog.sameTitle'] = () => [];
  h['catalog.categories'] = () => [];
  h['positions.get'] = () => null;
  h['positions.forSeries'] = () => [];
  h['downloads.list'] = () => [];
}

beforeAll(() => {
  installDomStubs();
  vi.stubGlobal('IntersectionObserver', EagerObserver);
});
afterEach(cleanup);

/** A title as a catalogue names one: one to four capitalised words. */
const title = fc.array(fc.stringMatching(/^[A-Z][a-z]{2,9}$/), { minLength: 1, maxLength: 4 }).map((w) => w.join(' '));
const headerTitle = () => useShellStore.getState().header?.title;

async function expectHeaderStays(name: string) {
  await screen.findByRole('heading', { name, level: 1 });
  await waitFor(() => expect(headerTitle()).toBe(name));
  // Still the title after the observers had their say, not the section.
  await new Promise((r) => setTimeout(r, 30));
  expect(headerTitle()).toBe(name);
}

describe('detail page header', () => {
  it('a movie page keeps the movie title in the header while the hero shows it', async () => {
    await fc.assert(
      fc.asyncProperty(title, async (name) => {
        reset();
        const detail: VodDetail = { item: { ref: mref, title: name, categoryId: 'c1', durationSeconds: 3600 }, cast: [], backdrops: [], providerDetailsUnavailable: false };
        rpcMock.handlers['xtream.vodDetail'] = () => detail;
        renderAt('/s/src1/movie/m7', [{ path: '/s/:sourceId/movie/:itemId', element: <MovieDetailPage /> }]);
        await expectHeaderStays(name);
      }),
      { numRuns: 8, examples: [['Dune Part Two']] },
    );
  });

  it('a series page keeps the series title in the header while the hero shows it', async () => {
    await fc.assert(
      fc.asyncProperty(title, async (name) => {
        reset();
        const ep = { id: 'e1', seriesRef: sref, season: 1, episode: 1, title: 'Episode 1', durationSeconds: 2520 };
        const series: SeriesDetail = { item: { ref: sref, title: name, categoryId: 'c1' }, seasons: [{ number: 1, episodes: [ep] }], cast: [], backdrops: [], providerDetailsUnavailable: false };
        rpcMock.handlers['xtream.seriesDetail'] = () => series;
        renderAt('/s/src1/series/s1', [{ path: '/s/:sourceId/series/:itemId', element: <SeriesDetailPage /> }]);
        await expectHeaderStays(name);
      }),
      { numRuns: 8, examples: [['Severance']] },
    );
  });
});
