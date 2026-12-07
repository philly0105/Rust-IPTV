/**
 * A channel picker in Favorites or Recently watched knows its rows' refs before their channels
 * arrive, and asks the guide once for them. It keyed the guide request on the channels as they
 * came in, so each wave of answers (some rows cached, the rest read) asked again and blanked the
 * titles in between.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { rpcKey } from '@/api/query';
import type { ItemRef } from '@/api/types';

import { i18n, makeChannel, settings } from '../test/harness';
import { SCOPE_FAVORITES, SCOPE_RECENT, useChannelBrowse } from './useChannelBrowse';

const rpcMock = vi.hoisted(() => {
  const handlers: Record<string, (args: unknown) => unknown> = {};
  const calls: { cmd: string; args: unknown }[] = [];
  const call = async (cmd: string, args?: unknown) => {
    calls.push({ cmd, args });
    const h = handlers[cmd];
    if (!h) throw new Error(`unmocked rpc ${cmd}`);
    return h(args);
  };
  return { handlers, calls, call };
});

vi.mock('@/api/transport', () => ({
  rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  isDesktop: false,
  RpcError: class RpcError extends Error {},
  proxiedUrl: (s: { url: string }) => s.url,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));

vi.setConfig({ testTimeout: 120_000 });
afterEach(cleanup);

const callsOf = (cmd: string) => rpcMock.calls.filter((c) => c.cmd === cmd).map((c) => c.args);

describe('channel pickers in Favorites and Recently watched (property)', () => {
  it('ask the guide once for the page, however the rows’ channels come in', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 60 }).chain((n) => fc.tuple(fc.constant(n), fc.subarray(Array.from({ length: n }, (_, i) => i)))),
        fc.constantFrom(SCOPE_FAVORITES, SCOPE_RECENT),
        async ([n, cached], scope) => {
          cleanup();
          for (const k of Object.keys(rpcMock.handlers)) delete rpcMock.handlers[k];
          rpcMock.calls.length = 0;
          const at = (i: number) => new Date(2026, 0, 1, 0, i).toISOString();
          const entries = Array.from({ length: n }, (_, i) => ({ ref: makeChannel(i).ref, snapshot: { title: `Channel ${i}`, contentType: 'live' } }));
          rpcMock.handlers['favorites.list'] = () => entries.map((e, i) => ({ ...e, position: i, addedAt: at(i) }));
          rpcMock.handlers['recent.list'] = () => entries.map((e, i) => ({ ...e, viewedAt: at(60 - i) }));
          rpcMock.handlers['settings.get'] = () => settings();
          rpcMock.handlers['epg.nowNext'] = () => ({});
          // The rows not already cached come in one held-back catalog.items answer.
          const waits: (() => void)[] = [];
          rpcMock.handlers['catalog.items'] = (a) =>
            new Promise((resolve) => {
              const refs = (a as { refs: ItemRef[] }).refs;
              waits.push(() => resolve(refs.map((ref) => ({ item: makeChannel(Number(ref.itemId.slice(1))) }))));
            });
          const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
          // Rows another reader (the player, the guide) has already read.
          for (const i of cached) client.setQueryData(rpcKey('catalog.item', { ref: makeChannel(i).ref }), makeChannel(i));
          const wrapper = ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={client}>
              <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
            </QueryClientProvider>
          );
          const { result } = renderHook(() => useChannelBrowse({ enabled: true, sourceId: 'src1', scope, query: '', limit: 60 }), { wrapper });
          if (cached.length < n) {
            await waitFor(() => expect(waits).toHaveLength(1));
            await waitFor(() => expect(callsOf('epg.nowNext').length).toBeGreaterThan(0));
            await act(async () => waits[0]!());
          }
          await waitFor(() => expect(result.current.channels).toHaveLength(n));
          await new Promise((r) => setTimeout(r, 20));
          const asked = callsOf('epg.nowNext') as { refs: ItemRef[] }[];
          const label = `${scope}, ${cached.length} of ${n} cached`;
          expect(asked, label).toHaveLength(1);
          expect(asked[0]!.refs.map((r) => r.itemId).sort(), label).toEqual(entries.map((e) => e.ref.itemId).sort());
        },
      ),
      { numRuns: 20, examples: [[[6, [0, 1, 2]], SCOPE_FAVORITES]] },
    );
  });
});
