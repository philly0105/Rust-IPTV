import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';

import { itemKey, type Channel, type ItemRef, type RecentEntry } from '@/api/types';

vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<typeof import('@/api/transport')>()),
  rpc: async (cmd: string) => {
    throw new Error(`unmocked rpc ${cmd}`);
  },
  isDesktop: false,
}));
vi.mock('@/api/events', () => ({
  onAppEvent: () => () => undefined,
  onAnyAppEvent: () => () => undefined,
  onConnectionState: () => () => undefined,
  getConnectionState: () => 'closed',
}));
vi.mock('@/features/player', () => ({ playItem: async () => undefined, restorePlayback: async () => false, PlayerDock: () => null, ExternalPlaybackFooter: () => null }));

const { liveCandidates } = await import('./DashboardPage');

const ref = (id: number, contentType: ItemRef['contentType'] = 'live'): ItemRef => ({ sourceId: 's1', contentType, itemId: `c${id}` });
const seen = (r: ItemRef): RecentEntry => ({ ref: r, viewedAt: '2026-10-12T00:00:00Z', snapshot: { title: `Ch ${r.itemId}`, contentType: r.contentType } });
const channel = (r: ItemRef): Channel => ({ ref: r, name: `Ch ${r.itemId}`, categoryId: 'c', isRadio: false }) as Channel;

const refs = fc.array(fc.record({ id: fc.integer({ min: 1, max: 30 }), radio: fc.boolean() }), { maxLength: 20 }).map((xs) => xs.map((x) => ref(x.id, x.radio ? 'radio' : 'live')));

describe('liveCandidates props (01fef3a5: On now opened with the favourites rail\'s own cards, in the same order)', () => {
  it('On now asks about no channel another live rail shows, each channel once, live only, history before the source fill', () => {
    const run = (skip: ItemRef[], recent: ItemRef[], fill: ItemRef[], limit: number) => {
      const out = liveCandidates(
        skip.map((r) => ({ ref: r })),
        recent.map(seen),
        fill.map(channel),
        limit,
      );
      const skipped = new Set(skip.map(itemKey));
      const keys = out.map((c) => itemKey(c.ref));
      for (const k of keys) expect(skipped.has(k), k).toBe(false);
      expect(new Set(keys).size).toBe(keys.length);
      expect(out.every((c) => c.ref.contentType === 'live')).toBe(true);
      expect(out.length).toBeLessThanOrEqual(limit);
      const firstFill = out.findIndex((c) => c.fill);
      if (firstFill >= 0) expect(out.slice(firstFill).every((c) => c.fill)).toBe(true);
      // Nothing left out that could have come: every live, unskipped channel is there up to the limit.
      const want = [...new Set([...recent, ...fill].filter((r) => r.contentType === 'live').map(itemKey))].filter((k) => !skipped.has(k));
      expect(keys).toEqual(want.slice(0, limit));
    };
    // The concrete case: News is a favourite; Weather and News were watched; the source fills Sport.
    run([ref(1)], [ref(3), ref(1)], [ref(1), ref(2), ref(3)], 48);
    fc.assert(fc.property(refs, refs, refs, fc.integer({ min: 1, max: 48 }), run));
  });
});
