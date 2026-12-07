/**
 * The Sports page's guide chunks wait their turn in the page's read limit. On a big account it sent
 * every chunk at once (16 epg.grid calls for 8,000 channels), which took every database connection
 * the core has and left the other pages' reads queued behind it.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Channel, ItemRef } from '@/api/types';

const rpcMock = vi.hoisted(() => ({ current: null as null | { call: (cmd: string, args?: unknown) => Promise<unknown> } }));
vi.mock('@/api/transport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/transport')>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  isDesktop: false,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));

const { toIndexed } = await import('./useChannelIndex');
const { useGuideWindow, GRID_CHUNK } = await import('./useGuideWindow');
const { PAGE_READS } = await import('./sportsRead');

vi.setConfig({ testTimeout: 120_000 });
afterEach(cleanup);

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const source = { id: 's1', kind: 'xtream' as const, name: 'Home' };
const channel = (i: number): Channel => ({ ref: { sourceId: 's1', contentType: 'live', itemId: `b${i}` }, name: `Channel ${i}`, categoryId: 'c', categoryName: 'Sports', isRadio: false });

describe('Sports guide window (property)', () => {
  it(`keeps at most ${PAGE_READS} guide chunks in flight, and asks each once, first chunk first`, async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 6000 }), fc.array(fc.integer({ min: 0, max: 6 }), { minLength: 1, maxLength: 16 }), async (count, delays) => {
        cleanup();
        let inFlight = 0;
        let peak = 0;
        const asked: string[] = [];
        rpcMock.current = {
          call: async (cmd, args) => {
            if (cmd === 'settings.get') return { epgOffsetMinutes: 0 };
            if (cmd !== 'epg.grid') throw new Error(`unmocked rpc ${cmd}`);
            const n = asked.push((args as { refs: ItemRef[] }).refs[0]!.itemId);
            inFlight += 1;
            peak = Math.max(peak, inFlight);
            await tick(delays[(n - 1) % delays.length]);
            inFlight -= 1;
            return {};
          },
        };
        const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
        const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
        const channels = Array.from({ length: count }, (_, i) => toIndexed(channel(i), source, true));
        const chunks = Math.ceil(count / GRID_CHUNK);
        const { result } = renderHook(() => useGuideWindow(channels, Date.parse('2026-10-23T22:30Z'), Date.parse('2026-10-24T03:30Z'), true), { wrapper });
        // Loading is false while the EPG offset is still being read, so wait for the chunks first.
        await waitFor(() => expect(asked.length).toBeGreaterThanOrEqual(chunks), { timeout: 10_000 });
        await waitFor(() => expect(result.current.loading).toBe(false), { timeout: 10_000 });
        const label = `${count} channels, ${chunks} chunks`;
        expect(peak, label).toBeLessThanOrEqual(PAGE_READS);
        expect(peak, label).toBe(Math.min(chunks, PAGE_READS));
        expect(asked, label).toEqual(Array.from({ length: chunks }, (_, k) => `b${k * GRID_CHUNK}`));
      }),
      { numRuns: 15, examples: [[8000, [3]]] },
    );
  });
});
