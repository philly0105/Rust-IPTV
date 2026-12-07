import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Channel, ItemRef, ParentalStatus } from '@/api/types';

const handlers: Record<string, (args: unknown) => unknown> = {};
const rpcMock = vi.fn(async (name: string, args?: unknown) => {
  const h = handlers[name];
  if (!h) throw new Error(`unmocked rpc ${name}`);
  return h(args);
});

vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined }));
vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<typeof import('@/api/transport')>()),
  rpc: (name: string, args?: unknown) => rpcMock(name, args),
  isDesktop: false,
  proxiedUrl: (s: { url: string }) => s.url,
}));

const store = await import('./store');
const history = await import('./history');
const { queryClient } = await import('@/api/query');
const { registerGateHost, settleGate, useGateStore } = await import('@/features/parental/gate');
const { __resetNowNextForTests } = await import('./nowNext');
const { usePlayerStore, zap } = store;

// Each burst waits out the zap quiet (ZAP_SETTLE_MS) before its tune.
vi.setConfig({ testTimeout: 60_000 });

const ORDER = ['101', '666', '667', '103'];
const LOCKED = new Set(['666', '667']);
const channel = (id: string): Channel => ({ ref: { sourceId: 's1', contentType: 'live', itemId: id }, name: `Ch ${id}`, number: Number(id), categoryId: 'news' }) as Channel;
const status = (): ParentalStatus => ({ enabled: true, mode: 'ask', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });

let unregister: (() => void) | null = null;

function reset(): void {
  unregister?.();
  useGateStore.setState({ queue: [] });
  for (const k of Object.keys(handlers)) delete handlers[k];
  rpcMock.mockClear();
  queryClient.clear();
  sessionStorage.clear();
  store.__resetPlayerForTests();
  history.__resetHistoryForTests();
  __resetNowNextForTests();
  handlers['settings.get'] = () => ({ player: 'html5' });
  handlers['recent.add'] = () => undefined;
  handlers['positions.set'] = () => undefined;
  handlers['positions.get'] = () => null;
  handlers['sources.get'] = () => ({ id: 's1', kind: 'xtream' });
  handlers['xtream.streamUrl'] = (a) => {
    const id = (a as { ref: ItemRef }).ref.itemId;
    return { url: `http://x/live/${id}.m3u8`, kind: 'hls', title: id, isLive: true, isRadio: false };
  };
  handlers['parental.status'] = () => status();
  handlers['parental.check'] = (a) => (a as { items: { ref: ItemRef }[] }).items.map((i) => i.ref).filter((r) => LOCKED.has(r.itemId));
  handlers['catalog.neighbors'] = (a) => {
    const i = ORDER.indexOf((a as { ref: ItemRef }).ref.itemId);
    return { prev: i > 0 ? channel(ORDER[i - 1]!) : null, next: i < ORDER.length - 1 ? channel(ORDER[i + 1]!) : null };
  };
  handlers['epg.nowNext'] = () => ({});
  handlers['account.status'] = () => ({ sourceId: 's1', kind: 'xtream', isTrial: false, maxConnections: 1, checkedAt: new Date().toISOString() });
  unregister = registerGateHost();
}

afterEach(() => {
  unregister?.();
  unregister = null;
  useGateStore.setState({ queue: [] });
  store.__resetPlayerForTests();
  history.__resetHistoryForTests();
});

/** Trips away from 666 and back: down to 667 (and on to 103) or up to 101, then back. */
const DETOURS: readonly (readonly ('up' | 'down')[])[] = [
  ['down', 'up'],
  ['down', 'down', 'up', 'up'],
  ['up', 'down'],
];

describe('holdNowNext props (0c6ffa36: a burst back onto a locked channel left the player on its placeholder)', () => {
  it('on a one-connection account, a burst that ends on a locked channel it passed before plays it once the PIN is accepted', async () => {
    const run = async (detours: number[]) => {
      reset();
      const moves: ('up' | 'down')[] = ['down', ...detours.flatMap((d) => DETOURS[d]!)];
      await store.playChannel(channel('101'));
      await vi.waitFor(() => expect(queryClient.getQueryState(['account.status', { sourceId: 's1' }])?.status).toBe('success'));
      for (const m of moves.slice(0, -1)) void zap(m);
      const pending = zap(moves.at(-1)!);
      await vi.waitFor(() => expect(useGateStore.getState().queue).toHaveLength(1));
      settleGate(useGateStore.getState().queue[0]!.id, true);
      // Without the fix the tune waited forever on a guide answer held for the older hold.
      const played = await Promise.race([pending, new Promise<'stuck'>((r) => setTimeout(() => r('stuck'), 3000))]);
      expect(played === 'stuck' ? played : played?.ref.itemId).toBe('666');
      expect(usePlayerStore.getState().source?.url).toBe('http://x/live/666.m3u8');
    };
    // The concrete case: down, down, up lands on 666 twice.
    await run([0]);
    await fc.assert(fc.asyncProperty(fc.array(fc.integer({ min: 0, max: DETOURS.length - 1 }), { minLength: 1, maxLength: 3 }), run), { numRuns: 12 });
  });
});
