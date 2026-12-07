/**
 * In parental Ask mode a custom list keeps a locked channel's programme back. Before the lock list
 * and the adult groups arrived it showed every channel's programme for a moment, locked ones
 * included: the hook reported no locks rather than "still loading". And it read the lock list only
 * while no session unlock ran, so when an unlock ended the locked channel showed its programme until
 * a new read answered.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Channel, ContentType, ParentalLock } from '@/api/types';
import { STATUS_KEY } from '@/features/parental/status';

const transport = vi.hoisted(() => ({ handlers: {} as Record<string, (args: unknown) => unknown>, calls: [] as string[] }));
vi.mock('@/api/transport', async (orig) => {
  const call = async (cmd: string, args?: unknown) => {
    transport.calls.push(cmd);
    const h = transport.handlers[cmd];
    if (!h) throw new Error(`unmocked rpc ${cmd}`);
    return h(args);
  };
  return { ...(await orig<object>()), rpc: call, rpcRaw: call };
});
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));

const { useListLocks } = await import('./useListLocks');

vi.setConfig({ testTimeout: 120_000 });
afterEach(cleanup);

const SOURCES = ['src1', 'src2', 'src3'];
const GROUPS = ['news', 'sport', 'adult'];

interface Case {
  channels: Channel[];
  locks: ParentalLock[];
  autoAdult: boolean;
  /** Adult groups by source. */
  adult: Record<string, string[]>;
}

const channelArb = fc
  .record({ source: fc.constantFrom(...SOURCES), kind: fc.constantFrom<ContentType>('live', 'radio'), group: fc.constantFrom(...GROUPS) })
  .map(({ source, kind, group }) => ({ source, kind, group }));

const caseArb: fc.Arbitrary<Case> = fc
  .uniqueArray(channelArb, { minLength: 1, maxLength: 6, selector: (c) => `${c.source}|${c.kind}|${c.group}` })
  .chain((specs) => {
    const channels = specs.map(
      (s, i): Channel => ({ ref: { sourceId: s.source, contentType: s.kind, itemId: String(i) }, name: `Ch ${i}`, categoryId: s.group }) as Channel,
    );
    const lockOf = (c: Channel, kind: 'item' | 'category'): ParentalLock => ({
      sourceId: c.ref.sourceId,
      contentType: c.ref.contentType,
      kind,
      targetId: kind === 'item' ? c.ref.itemId : c.categoryId!,
      name: c.name,
      createdAt: '2026-01-01T00:00:00Z',
    });
    return fc.record({
      channels: fc.constant(channels),
      locks: fc.subarray(channels).chain((picked) => fc.tuple(...picked.map((c) => fc.constantFrom<'item' | 'category'>('item', 'category').map((k) => lockOf(c, k))))),
      autoAdult: fc.boolean(),
      adult: fc.record(Object.fromEntries(SOURCES.map((s) => [s, fc.subarray(GROUPS)]))) as fc.Arbitrary<Record<string, string[]>>,
    });
  });

/** What the parental gate asks the PIN for, by the rule `parental.check` applies. */
function expected(c: Case, ch: Channel): boolean {
  const mine = c.locks.filter((l) => l.sourceId === ch.ref.sourceId && l.contentType === ch.ref.contentType);
  if (mine.some((l) => l.kind === 'item' && l.targetId === ch.ref.itemId)) return true;
  if (mine.some((l) => l.kind === 'category' && l.targetId === ch.categoryId)) return true;
  return c.autoAdult && (c.adult[ch.ref.sourceId] ?? []).includes(ch.categoryId!);
}

const status = (autoAdult: boolean, unlocked: boolean) => ({ enabled: true, mode: 'ask', autoAdult, unlockMinutes: 15, unlocked, failedAttempts: 0 });

function setup(c: Case, unlocked: boolean) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  transport.calls.length = 0;
  transport.handlers = {
    'parental.status': () => status(c.autoAdult, unlocked),
    'parental.locks': async () => {
      await gate;
      return c.locks;
    },
    'parental.adultCategories': async (a) => {
      await gate;
      return c.adult[(a as { sourceId: string }).sourceId] ?? [];
    },
  };
  const hook = renderHook(() => useListLocks(c.channels), { wrapper });
  return { hook, client, release: () => act(async () => release()) };
}

describe('useListLocks (property)', () => {
  it('is pending, so the page holds every title, until the lock list and adult groups are in', async () => {
    await fc.assert(
      fc.asyncProperty(caseArb, async (c) => {
        const { hook, release } = setup(c, false);
        // The status has answered and the lock list read is held back.
        await waitFor(() => expect(transport.calls).toContain('parental.locks'));
        await new Promise((r) => setTimeout(r, 10));
        expect(hook.result.current.pending, 'while the lock state loads').toBe(true);
        await release();
        await waitFor(() => expect(hook.result.current.pending).toBe(false));
        for (const ch of c.channels) expect(hook.result.current.locks.channelLocked(ch), ch.name).toBe(expected(c, ch));
        hook.unmount();
      }),
      { numRuns: 40 },
    );
  });

  it('marks the locked channels as soon as a session unlock ends', async () => {
    await fc.assert(
      fc.asyncProperty(caseArb, async (c) => {
        const { hook, client, release } = setup(c, true);
        await waitFor(() => expect(transport.calls).toContain('parental.status'));
        await release();
        await waitFor(() => expect(client.isFetching()).toBe(0));
        // From here no read answers: the marks must come from the reads made during the unlock.
        transport.handlers['parental.locks'] = () => new Promise(() => {});
        transport.handlers['parental.adultCategories'] = () => new Promise(() => {});
        act(() => client.setQueryData(STATUS_KEY, status(c.autoAdult, false)));
        await waitFor(() => expect(hook.result.current.pending).toBe(false));
        for (const ch of c.channels) expect(hook.result.current.locks.channelLocked(ch), ch.name).toBe(expected(c, ch));
        hook.unmount();
      }),
      { numRuns: 40 },
    );
  });
});
