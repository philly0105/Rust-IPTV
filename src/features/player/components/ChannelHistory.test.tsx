import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import '@/i18n';
import { DEFAULT_SETTINGS, itemKey, type ItemRef } from '@/api/types';

const calls = vi.hoisted((): { cmd: string; args: unknown }[] => []);
vi.mock('@/api/transport', () => {
  const call = async (cmd: string, args?: unknown) => {
    calls.push({ cmd, args });
    return cmd === 'settings.get' ? DEFAULT_SETTINGS : cmd === 'epg.nowNext' ? {} : undefined;
  };
  return { rpc: call, rpcRaw: call, isDesktop: false, proxiedUrl: (s: { url: string }) => s.url };
});
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined }));

const { useHistoryStore } = await import('../history');
const { ChannelHistory } = await import('./ChannelHistory');

afterEach(() => {
  cleanup();
  useHistoryStore.setState({ entries: [], open: false });
});

it('the channel history asks the guide for titles only (L3-serve-ui-9)', async () => {
  const ref: ItemRef = { sourceId: 's1', contentType: 'live', itemId: 'c1' };
  act(() => useHistoryStore.setState({ entries: [{ key: itemKey(ref), ref, title: 'Channel 1', isRadio: false }], open: true }));
  render(<ChannelHistory />);
  await waitFor(() => expect(calls.some((c) => c.cmd === 'epg.nowNext')).toBe(true));
  expect(calls.find((c) => c.cmd === 'epg.nowNext')?.args).toMatchObject({ refs: [ref], withDescription: false });
});
