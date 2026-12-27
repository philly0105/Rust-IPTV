/** The logos of a list's channels come in one request, each channel asked for once, and survive a dropped one. */
import { cleanup, render, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { queryClient } from '@/api/query';
import { RpcError, rpcRaw } from '@/api/transport';
import type { ItemRef } from '@/api/types';

import { ChannelShot } from '../components/ChannelShot';

vi.mock('@/api/transport', async (orig) => ({ ...(await orig<object>()), rpcRaw: vi.fn() }));

const raw = vi.mocked(rpcRaw);
const ref = (itemId: string): ItemRef => ({ sourceId: 's1', contentType: 'live', itemId });
const answer = (refs: ItemRef[]) => refs.map((r) => ({ item: { ref: r, name: r.itemId, categoryId: 'g', isRadio: false, logoUrl: `http://logos/${r.itemId}.png` } }));
const asked = () => raw.mock.calls.filter(([cmd]) => String(cmd).startsWith('catalog.item')).map(([cmd, args]) => [cmd, args]);

beforeEach(() => {
  queryClient.clear();
  raw.mockReset();
  raw.mockImplementation(async (cmd, args) => (cmd === 'catalog.items' ? answer((args as { refs: ItemRef[] }).refs) : new Promise(() => undefined)));
});
afterEach(cleanup);

const lines = (channels: readonly string[]) =>
  render(
    <QueryClientProvider client={queryClient}>
      {channels.map((id, i) => (
        <ChannelShot key={i} name={id} channel={ref(id)} />
      ))}
    </QueryClientProvider>,
  );

it('asks once for the channels of all lines that mount together, each channel once', async () => {
  const { container } = lines(Array.from({ length: 30 }, (_, i) => `c${i % 3}`));
  await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(30));
  expect(asked()).toEqual([['catalog.items', { refs: [ref('c0'), ref('c1'), ref('c2')] }]]);
});

it('asks again after a dropped connection', async () => {
  raw.mockRejectedValueOnce(new RpcError('network', 'unreachable', true));
  const { container } = lines(['c0', 'c1']);
  await waitFor(() => expect(asked()).toHaveLength(1));
  expect(container.querySelector('img')).toBeNull();
  await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(2), { timeout: 4000 });
});
