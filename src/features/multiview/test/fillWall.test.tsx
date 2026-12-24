/** Several channels at once on the wall, and how many streams an account still allows: what Game Day asks for. */

import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { queryClient } from '@/api/query';

const gate = vi.hoisted(() => ({ lets: (_title: string): boolean => true }));
const core = vi.hoisted(() => ({ limits: [] as object[], asked: [] as string[] }));
vi.mock('../parentalGate', () => ({
  ensureUnlocked: async ([item]: { title: string }[]) => gate.lets(item!.title),
  requestPin: async () => true,
}));
vi.mock('@/api/transport', async (orig) => {
  const answer = async (cmd: string) => {
    core.asked.push(cmd);
    return core.limits;
  };
  return { ...(await orig<typeof import('@/api/transport')>()), rpc: answer, rpcRaw: answer };
});
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));

const { fillWall } = await import('../fillWall');
const { restoreWall, useMultiviewStore } = await import('../store');
const { useAccountRoom } = await import('../streamRoom');
const { input, resetWall } = await import('./harness');

const titles = () => useMultiviewStore.getState().tiles.map((t) => t.title);

beforeEach(() => {
  resetWall();
  gate.lets = () => true;
  core.limits = [];
  core.asked.length = 0;
});
afterEach(() => cleanup());

describe('fillWall', () => {
  it('puts the channels up in place of what was there, in their order, and gives that back', async () => {
    useMultiviewStore.getState().add(input(9));
    const before = await fillWall([input(1), input(2), input(3)]);
    expect(titles()).toEqual(['Channel 1', 'Channel 2', 'Channel 3']);
    // The first of them has the sound.
    const { audioKey, tiles } = useMultiviewStore.getState();
    expect(audioKey).toBe(tiles[0]!.key);
    act(() => restoreWall(before!));
    expect(titles()).toEqual(['Channel 9']);
  });

  it('leaves out what the PIN prompt refuses, and leaves the wall alone when that is all of them', async () => {
    useMultiviewStore.getState().add(input(9));
    gate.lets = (title) => title !== 'Channel 1';
    expect(await fillWall([input(1), input(2)])).not.toBeNull();
    expect(titles()).toEqual(['Channel 2']);
    gate.lets = () => false;
    expect(await fillWall([input(3), input(4)])).toBeNull();
    expect(titles()).toEqual(['Channel 2']);
  });
});

describe('useAccountRoom', () => {
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;

  it('has the limit each account reported, or the one learned, and the recordings that hold a stream', async () => {
    core.limits = [
      { sourceId: 'a', reported: 3, learned: 2, recordingConnections: 1 },
      { sourceId: 'b', reported: 0, learned: 2 },
      { sourceId: 'c', reported: 0, learned: 0 },
    ];
    const { result } = renderHook(() => useAccountRoom(), { wrapper });
    await waitFor(() => expect(result.current.size).toBe(2));
    expect(result.current.get('a')).toEqual({ max: 3, busy: 1 });
    expect(result.current.get('b')).toEqual({ max: 2, busy: 0 });
    // Nobody knows a limit of the third, so it has none.
    expect(result.current.has('c')).toBe(false);
    // Only what the core keeps: no provider is asked.
    expect(core.asked).toEqual(['downloads.connectionLimits']);
  });

  it('asks nothing until there is something to open', async () => {
    renderHook(() => useAccountRoom(false), { wrapper });
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(core.asked).toEqual([]);
  });
});
