import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Channel, ItemRef } from '@/api/types';

const handlers: Record<string, (args: unknown) => unknown> = {};
const rpcMock = vi.fn(async (name: string, args?: unknown) => {
  const h = handlers[name];
  if (!h) throw new Error(`unmocked rpc ${name}`);
  return h(args);
});

vi.mock('@/api/transport', () => ({
  rpc: (name: string, args?: unknown) => rpcMock(name, args),
  isDesktop: false,
  proxiedUrl: (s: { url: string }) => s.url,
}));
vi.mock('./parentalHook', () => ({ ensurePlaybackAllowed: async () => true }));
vi.mock('@/features/vod/lib/watchedQueries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/vod/lib/watchedQueries')>()),
  invalidateWatched: async () => undefined,
}));

const store = await import('./store');
const media = await import('./media');
const { queryClient } = await import('@/api/query');
const { usePlayerStore, playItem, zap } = store;

// Each zap waits out the player's own settle delay (ZAP_SETTLE_MS, 250 ms), so a few dozen runs pass 5 s.
vi.setConfig({ testTimeout: 30_000 });

const calls = (name: string): unknown[] => rpcMock.mock.calls.filter((c) => c[0] === name).map((c) => c[1]);

function channel(n: number): Channel {
  return { ref: { sourceId: 's1', contentType: 'live', itemId: String(100 + n) }, name: `Channel ${n}`, number: n, categoryId: 'news', categoryName: 'News', isRadio: false };
}

/** Fresh store, cache and rpc answers for one generated case. */
function reset(): void {
  for (const k of Object.keys(handlers)) delete handlers[k];
  rpcMock.mockClear();
  queryClient.clear();
  sessionStorage.clear();
  localStorage.clear();
  store.__resetPlayerForTests();
  media.resetMedia();
  handlers['settings.get'] = () => ({ player: 'html5', playerAutoplayNextEpisode: true });
  handlers['recent.add'] = () => undefined;
  handlers['positions.set'] = () => undefined;
  handlers['positions.get'] = () => null;
  handlers['sources.get'] = () => ({ id: 's1', kind: 'xtream' });
  handlers['parental.status'] = () => ({ enabled: false });
}

afterEach(() => {
  store.__resetPlayerForTests();
  queryClient.clear();
});

describe('zap props (00650d65: F-FAVORITES-ZAP, channel up/down from Favorites walked the source instead)', () => {
  it('a channel played from favorites zaps to the next favorite in their stored order, wrapping', async () => {
    const run = async (order: number[], startAt: number, dir: 'up' | 'down') => {
      reset();
      const n = order.length;
      // order[i] is the channel at favorites position i; the catalog orders them by number.
      handlers['xtream.streamUrl'] = (a) => {
        const id = (a as { ref: ItemRef }).ref.itemId;
        return { url: `http://x/live/${id}.m3u8`, kind: 'hls', title: id, isLive: true, isRadio: false };
      };
      handlers['favorites.list'] = () =>
        order.map((num, position) => ({ ref: channel(num).ref, position, addedAt: '2026-01-01T00:00:00Z', snapshot: { title: `Channel ${num}`, contentType: 'live' } }));
      handlers['catalog.item'] = (a) => channel(Number((a as { ref: ItemRef }).ref.itemId) - 100);
      handlers['catalog.neighbors'] = (a) => {
        const num = Number((a as { ref: ItemRef }).ref.itemId) - 100;
        return { prev: channel(((num - 2 + n) % n) + 1), next: channel((num % n) + 1) };
      };
      const start = order[startAt % n]!;
      await playItem({ title: `Channel ${start}`, isLive: true, ref: channel(start).ref, sourceKind: 'xtream' });
      usePlayerStore.setState({ zapContext: { sourceId: 's1', favorites: {} } });
      const played = await zap(dir);
      const want = order[(startAt % n + (dir === 'down' ? 1 : -1) + n) % n]!;
      expect(played?.ref.itemId).toBe(channel(want).ref.itemId);
      expect(calls('catalog.neighbors')).toHaveLength(0);
    };
    // The concrete case: favorites in the order 1, 3, 2; down from 1 is 3, where the catalog's next is 2.
    await run([1, 3, 2], 0, 'down');
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 2, max: 6 }).chain((n) => fc.shuffledSubarray(Array.from({ length: n }, (_, i) => i + 1), { minLength: n, maxLength: n })),
        fc.nat(10),
        fc.constantFrom('up' as const, 'down' as const),
        run,
      ),
      { numRuns: 25 },
    );
  });
});

describe('playItem props (34692ad6: VL-start-over-unwatches, Start over deleted the saved position and watched mark)', () => {
  it('a start over plays from 0 whatever was saved or offered by the server, and leaves the saved row alone', async () => {
    const run = async (saved: number, serverResume: number | null, watched: boolean) => {
      reset();
      const ref = { sourceId: 's1', contentType: 'movie' as const, itemId: '9' };
      handlers['xtream.streamUrl'] = () => ({
        url: 'http://x/movie/9.mkv',
        kind: 'direct',
        title: 'srv',
        isLive: false,
        isRadio: false,
        ...(serverResume === null ? {} : { resumeSeconds: serverResume }),
      });
      handlers['positions.get'] = () => ({ ref, positionSeconds: saved, durationSeconds: 6000, updatedAt: '', watched });
      handlers['positions.remove'] = () => undefined;
      await playItem({ ref, title: 'Film', isLive: false, sourceKind: 'xtream', fromStart: true });
      expect(usePlayerStore.getState().source?.resumeSeconds).toBeUndefined();
      expect(usePlayerStore.getState().positionSeconds).toBe(0);
      expect(calls('positions.remove')).toHaveLength(0);
    };
    // The concrete case: a watched movie with a resume point at 15:00.
    await run(900, 900, true);
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 30, max: 5900 }), fc.option(fc.integer({ min: 30, max: 5900 }), { nil: null }), fc.boolean(), run),
      { numRuns: 40 },
    );
  });
});
