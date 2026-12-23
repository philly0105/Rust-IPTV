import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { queryClient } from '@/api/query';
import type { Category, Channel, PlayerSource, Source } from '@/api/types';
import { DEFAULT_SETTINGS } from '@/api/types';
import i18n from '@/i18n';
import { installDomStubs } from '@/features/live/test/harness';
import { makeSource } from '@/features/sources/test/harness';

import type { NativePlayRequest, TsrustNative } from './bridge';
import { TvPage } from './TvPage';

// The /tv page, driven by keys, playing through the app's bridge or the web player.

const rpcMock = vi.hoisted(() => {
  const handlers: Record<string, (args: unknown) => unknown> = {};
  const calls: { cmd: string; args: unknown }[] = [];
  return {
    handlers,
    calls,
    call: async (cmd: string, args?: unknown) => {
      calls.push({ cmd, args });
      const h = handlers[cmd];
      if (!h) throw new Error(`unmocked rpc ${cmd}`);
      return h(args);
    },
  };
});
vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<typeof import('@/api/transport')>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined, onConnectionState: () => () => undefined }));

const playback = vi.hoisted(() => ({
  open: vi.fn<(channel: Channel) => Promise<PlayerSource | null>>(),
  play: vi.fn<(channel: Channel) => Promise<void>>(),
}));
vi.mock('@/features/live/lib/playback', () => ({
  openChannelSource: (channel: Channel) => playback.open(channel),
  playChannel: (channel: Channel) => playback.play(channel),
}));

function channel(i: number, categoryId = 'news', sourceId = 'src1'): Channel {
  return {
    ref: { sourceId, contentType: 'live', itemId: `c${i}` },
    name: `Channel ${i}`,
    number: i + 1,
    categoryId,
    categoryName: categoryId,
    isRadio: false,
  };
}

function category(id: string, name: string, itemCount: number, hidden = false): Category {
  return { id, sourceId: 'src1', contentType: 'live', name, hidden, itemCount, position: 0 };
}

const NEWS = Array.from({ length: 5 }, (_, i) => channel(i, 'news'));
const SPORT = Array.from({ length: 3 }, (_, i) => channel(10 + i, 'sport'));

let sources: Source[];
let played: NativePlayRequest[];

function installBridge(): void {
  const bridge: TsrustNative = {
    play: (json) => played.push(JSON.parse(json) as NativePlayRequest),
    stop: () => undefined,
    version: () => 'test',
  };
  window.TsrustNative = bridge;
}

function renderTv() {
  queryClient.clear();
  queryClient.setDefaultOptions({ queries: { retry: false, gcTime: 0 } });
  const router = createMemoryRouter(
    [
      { path: '/tv', element: <TvPage /> },
      { path: '/s/:sourceId/live/*', element: <p data-testid="live-page">live</p> },
    ],
    { initialEntries: ['/tv'] },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <RouterProvider router={router} />
      </I18nextProvider>
    </QueryClientProvider>,
  );
  return router;
}

const focusedRow = (column: string) => screen.getByTestId(`tv-column-${column}`).querySelector('[data-focused="true"]');
const press = (key: string) => act(() => void fireEvent.keyDown(window, { key }));

beforeAll(installDomStubs);
beforeEach(() => {
  rpcMock.calls.length = 0;
  played = [];
  playback.open.mockReset().mockImplementation(async (c) => ({ url: `http://provider.example/${c.ref.itemId}.ts`, kind: 'direct', title: c.name, isLive: true, isRadio: false, ref: c.ref }));
  playback.play.mockReset().mockResolvedValue(undefined);
  sources = [makeSource('src1', { name: 'Home IPTV', channelCount: 8 })];
  rpcMock.handlers['settings.get'] = () => ({ ...DEFAULT_SETTINGS });
  rpcMock.handlers['sources.list'] = () => sources;
  rpcMock.handlers['catalog.categories'] = () => [category('news', 'News', 5), category('sport', 'Sport', 3), category('empty', 'Empty', 0), category('gone', 'Hidden', 4, true)];
  rpcMock.handlers['catalog.channels'] = (a) => {
    const { categoryId, query } = a as { categoryId?: string; query: { offset: number; limit: number } };
    const all = categoryId === 'news' ? NEWS : categoryId === 'sport' ? SPORT : [...NEWS, ...SPORT];
    return { items: all.slice(query.offset, query.offset + query.limit), total: all.length, offset: query.offset, limit: query.limit };
  };
  rpcMock.handlers['epg.nowNext'] = () => ({ 'src1|live|c1': { now: { channelId: 'x', title: 'Evening News', start: '2026-12-05T18:00:00Z', end: '2026-12-05T19:00:00Z' } } });
  rpcMock.handlers['favorites.contains'] = () => [];
  installBridge();
});
afterEach(() => {
  cleanup();
  delete window.TsrustNative;
});

describe('TV mode', () => {
  it('lists the shown groups and every channel, with focus on the first channel', async () => {
    renderTv();
    await waitFor(() => expect(screen.getAllByTestId('tv-channels-row')).toHaveLength(8));
    const groups = screen.getAllByTestId('tv-groups-row').map((r) => r.textContent);
    expect(groups).toEqual(['All channels', 'News', 'Sport']);
    expect(focusedRow('channels')?.textContent).toContain('Channel 0');
    // One source: no sources column.
    expect(screen.queryByTestId('tv-column-sources')).toBeNull();
  });

  it('shows the programme on now under the channel name', async () => {
    renderTv();
    expect(await screen.findByText('Evening News')).toBeTruthy();
  });

  it('plays the focused channel in the native player through the server proxy', async () => {
    renderTv();
    await waitFor(() => expect(focusedRow('channels')?.textContent).toContain('Channel 0'));
    press('ArrowDown');
    expect(focusedRow('channels')?.textContent).toContain('Channel 1');
    press('Enter');
    await waitFor(() => expect(played).toHaveLength(1));
    const req = played[0]!;
    expect(req.title).toBe('Channel 1');
    expect(req.subtitle).toBe('Evening News');
    expect(req.channelNumber).toBe(2);
    expect(req.kind).toBe('direct');
    const url = new URL(req.url);
    expect(url.origin).toBe(window.location.origin);
    expect(url.pathname).toBe('/api/proxy');
    expect(url.searchParams.get('url')).toBe('http://provider.example/c1.ts');
    expect(url.searchParams.get('sourceId')).toBe('src1');
  });

  it('switches the channel list when a group is chosen', async () => {
    renderTv();
    await waitFor(() => expect(screen.getAllByTestId('tv-channels-row')).toHaveLength(8));
    press('ArrowLeft');
    expect(focusedRow('groups')?.textContent).toBe('All channels');
    press('ArrowDown');
    press('ArrowDown');
    expect(focusedRow('groups')?.textContent).toBe('Sport');
    await waitFor(() => expect(screen.getAllByTestId('tv-channels-row')).toHaveLength(3));
    expect(rpcMock.calls.some((c) => c.cmd === 'catalog.channels' && (c.args as { categoryId?: string }).categoryId === 'sport')).toBe(true);
    press('Enter');
    expect(focusedRow('channels')?.textContent).toContain('Channel 10');
  });

  it('zaps through the list from the app, wrapping at the ends', async () => {
    renderTv();
    await waitFor(() => expect(screen.getAllByTestId('tv-channels-row')).toHaveLength(8));
    press('Enter');
    await waitFor(() => expect(played.map((p) => p.title)).toEqual(['Channel 0']));
    act(() => window.tsrustTv!.zap(-1));
    await waitFor(() => expect(played.map((p) => p.title)).toEqual(['Channel 0', 'Channel 12']));
    act(() => window.tsrustTv!.zap(1));
    await waitFor(() => expect(played.at(-1)?.title).toBe('Channel 0'));
    expect(focusedRow('channels')?.textContent).toContain('Channel 0');
  });

  it('answers Back from the app: one column left, then lets the app close', async () => {
    renderTv();
    await waitFor(() => expect(focusedRow('channels')).toBeTruthy());
    let used = false;
    act(() => void (used = window.tsrustTv!.back()));
    expect(used).toBe(true);
    expect(focusedRow('groups')).toBeTruthy();
    act(() => void (used = window.tsrustTv!.back()));
    expect(used).toBe(false);
  });

  it('refuses a locked channel and says so', async () => {
    playback.open.mockResolvedValue(null);
    renderTv();
    await waitFor(() => expect(focusedRow('channels')).toBeTruthy());
    press('Enter');
    const notice = await screen.findByTestId('tv-notice');
    expect(notice.dataset.kind).toBe('locked');
    expect(played).toHaveLength(0);
  });

  it('shows a player error the app reports', async () => {
    renderTv();
    await waitFor(() => expect(focusedRow('channels')).toBeTruthy());
    act(() => window.tsrustTv!.onPlayer({ state: 'error', message: 'Source error' }));
    expect((await screen.findByTestId('tv-notice')).textContent).toContain('Source error');
  });

  it('plays in the web player on the Live page in a browser', async () => {
    delete window.TsrustNative;
    const router = renderTv();
    await waitFor(() => expect(focusedRow('channels')).toBeTruthy());
    press('Enter');
    await waitFor(() => expect(router.state.location.pathname).toBe('/s/src1/live'));
    expect(playback.play).toHaveBeenCalledWith(NEWS[0]);
    expect(playback.open).not.toHaveBeenCalled();
  });

  it('adds a sources column when there are several live sources', async () => {
    sources = [makeSource('src1', { name: 'Home IPTV', channelCount: 8 }), makeSource('src2', { name: 'Radio only', channelCount: 0 }), makeSource('src3', { name: 'Backup', channelCount: 2 })];
    renderTv();
    await waitFor(() => expect(screen.getAllByTestId('tv-sources-row').map((r) => r.textContent)).toEqual(['Home IPTV', 'Backup']));
  });

  it('says when there is no live source', async () => {
    sources = [makeSource('src2', { channelCount: 0 })];
    renderTv();
    expect((await screen.findByTestId('tv-no-sources')).textContent).toMatch(/No live TV sources/);
  });
});
