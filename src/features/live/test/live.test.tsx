import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Channel, Page, PageQuery } from '@/api/types';

import { EpgGridPage } from '../components/EpgGridPage';
import { LivePage } from '../components/LivePage';
import { MINUTE } from '../lib/epgTime';
import { findCell, installDomStubs, makeChannel, program, renderAt, settings } from './harness';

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
vi.mock('@/api/events', () => ({
  onAppEvent: () => () => undefined,
  onAnyAppEvent: () => () => undefined,
}));
vi.mock('@/ui', async (orig) => ({ ...(await orig<object>()), ...(await import('./fakes')) }));
vi.mock('@/shell', async () => await import('./fakes'));
vi.mock('@/features/player', async () => await import('./fakes'));
vi.mock('@/features/player/remote', async () => await import('./fakes'));

const fakes = await import('./fakes');

const TOTAL = 50_000;
const channels = (offset: number, limit: number): Channel[] =>
  Array.from({ length: Math.max(0, Math.min(limit, TOTAL - offset)) }, (_, i) => makeChannel(offset + i));

function baseHandlers() {
  const h = rpcMock.handlers;
  for (const k of Object.keys(h)) delete h[k];
  rpcMock.calls.length = 0;
  h['sources.get'] = () => ({ id: 'src1', kind: 'xtream', name: 'Demo portal', epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } });
  h['sources.list'] = () => [h['sources.get']!({})];
  h['settings.get'] = () => settings();
  h['settings.update'] = () => settings();
  h['catalog.categories'] = () => [{ id: 'g1', sourceId: 'src1', contentType: 'live', name: 'News', hidden: false, itemCount: TOTAL, position: 0 }];
  h['catalog.channels'] = (a) => {
    const q = (a as { query: PageQuery }).query;
    return { items: channels(q.offset, q.limit), total: TOTAL, offset: q.offset, limit: q.limit } satisfies Page<Channel>;
  };
  h['epg.nowNext'] = () => ({});
  h['epg.programs'] = () => [];
  h['epg.grid'] = () => ({});
  h['favorites.contains'] = () => [];
  h['remote.status'] = () => ({ running: false, port: 7310 });
  h['catalog.item'] = (a) => makeChannel(Number((a as { ref: { itemId: string } }).ref.itemId.slice(1)));
}

beforeAll(installDomStubs);
beforeEach(() => {
  baseHandlers();
  fakes.usePlayerStore.setState({ source: undefined, zapContext: undefined });
  fakes.recorded.playItem.length = 0;
  fakes.recorded.playSource.length = 0;
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('LivePage', () => {
  it('renders a 50k-channel list virtualized and pages it from the core', async () => {
    renderAt('/s/src1/live', [{ path: '/s/:sourceId/live', element: <LivePage /> }]);
    await screen.findAllByText('Channel 0');
    expect(screen.getByText('50,000 channels')).toBeTruthy();

    const rows = document.querySelectorAll('[data-testid="channel-list"] [role="listitem"]');
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.length).toBeLessThan(60);
    // whole page stays small: far below one node per channel
    expect(document.querySelectorAll('*').length).toBeLessThan(2500);

    const pageCalls = rpcMock.calls.filter((c) => c.cmd === 'catalog.channels');
    expect(pageCalls.length).toBeGreaterThan(0);
    for (const c of pageCalls) expect((c.args as { query: PageQuery }).query.limit).toBeLessThanOrEqual(120);
    // the list only ever asked for the first page
    expect(new Set(pageCalls.map((c) => (c.args as { query: PageQuery }).query.offset))).toEqual(new Set([0]));
    // zap context registered for useChannelZap
    expect(fakes.usePlayerStore.getState().zapContext).toEqual({ sourceId: 'src1', categoryId: undefined });
  });

  it('digit entry commits after the pause and zaps through catalog.channelByNumber', async () => {
    rpcMock.handlers['catalog.channelByNumber'] = (a) => makeChannel((a as { number: number }).number - 1);
    renderAt('/s/src1/live', [{ path: '/s/:sourceId/live', element: <LivePage /> }]);
    await screen.findAllByText('Channel 0');

    act(() => {
      fireEvent.keyDown(window, { key: '1' });
      fireEvent.keyDown(window, { key: '2' });
    });
    expect((await screen.findByTestId('digit-osd')).textContent).toContain('12');
    expect(rpcMock.calls.some((c) => c.cmd === 'catalog.channelByNumber')).toBe(false);

    await waitFor(() => expect(rpcMock.calls.find((c) => c.cmd === 'catalog.channelByNumber')).toBeTruthy(), { timeout: 3000 });
    expect(rpcMock.calls.find((c) => c.cmd === 'catalog.channelByNumber')!.args).toEqual({ sourceId: 'src1', number: 12, contentType: 'live' });
    await waitFor(() => expect(fakes.recorded.playItem.length).toBe(1));
    expect(fakes.recorded.playItem[0]).toMatchObject({ title: 'Channel 11', isLive: true, sourceKind: 'xtream' });
  });

  it('Enter commits the pending digits at once', async () => {
    rpcMock.handlers['catalog.channelByNumber'] = (a) => makeChannel((a as { number: number }).number - 1);
    renderAt('/s/src1/live', [{ path: '/s/:sourceId/live', element: <LivePage /> }]);
    await screen.findAllByText('Channel 0');
    // focus sits on a channel row: Enter must commit the number, not play the row
    (document.querySelector('[data-row-index="0"]') as HTMLButtonElement).focus();
    act(() => {
      fireEvent.keyDown(window, { key: '4' });
    });
    await screen.findByTestId('digit-osd');
    const t0 = Date.now();
    act(() => {
      fireEvent.keyDown(document.activeElement ?? window, { key: 'Enter' });
    });
    await waitFor(() => expect(fakes.recorded.playItem.length).toBe(1));
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(rpcMock.calls.filter((c) => c.cmd === 'catalog.channelByNumber')).toHaveLength(1);
    expect(fakes.recorded.playItem[0]).toMatchObject({ title: 'Channel 3' });
  });

  it('radio digit zap asks for the radio station with that number', async () => {
    rpcMock.handlers['catalog.channelByNumber'] = (a) => ({ ...makeChannel(2), name: 'Radio Three', isRadio: true, ref: { sourceId: 'src1', contentType: 'radio', itemId: 'r3' }, number: (a as { number: number }).number });
    renderAt('/s/src1/radio', [{ path: '/s/:sourceId/radio', element: <LivePage mode="radio" /> }]);
    await within(await screen.findByTestId('channel-list')).findByText('Channel 0');
    act(() => {
      fireEvent.keyDown(window, { key: '3' });
    });
    await screen.findByTestId('digit-osd');
    act(() => {
      fireEvent.keyDown(window, { key: 'Enter' });
    });
    await waitFor(() => expect(rpcMock.calls.find((c) => c.cmd === 'catalog.channelByNumber')).toBeTruthy());
    expect(rpcMock.calls.find((c) => c.cmd === 'catalog.channelByNumber')!.args).toEqual({ sourceId: 'src1', number: 3, contentType: 'radio' });
    await waitFor(() => expect(fakes.recorded.playItem[0]).toMatchObject({ title: 'Radio Three' }));
  });

  it('applies stripCountryPrefix and epgOffsetMinutes to the channel list', async () => {
    const now = Date.now();
    rpcMock.handlers['settings.get'] = () => ({ ...settings(), stripCountryPrefix: true, epgOffsetMinutes: 60 });
    rpcMock.handlers['catalog.channels'] = (a) => {
      const q = (a as { query: PageQuery }).query;
      const items = [{ ...makeChannel(0), name: 'UK: BBC One' }];
      return { items, total: 1, offset: q.offset, limit: q.limit };
    };
    rpcMock.handlers['epg.nowNext'] = () => ({ 'src1|live|c0': { now: program('Breakfast', now - 70 * MINUTE, now + 20 * MINUTE) } });
    renderAt('/s/src1/live', [{ path: '/s/:sourceId/live', element: <LivePage /> }]);
    const list = await screen.findByTestId('channel-list');
    expect(await within(list).findByText('BBC One')).toBeTruthy();
    expect(screen.queryByText('UK: BBC One')).toBeNull();
    // +60 min: the programme now ends in 80 minutes, on the list as at the top of the page.
    await within(list).findByText('Breakfast');
    expect(within(list).getByText('1h 20m left')).toBeTruthy();
    expect(within(await screen.findByTestId('live-hero')).getByText('1h 20m left')).toBeTruthy();
  });

  it('hides the archive icon when an M3U channel cannot play its catch-up', async () => {
    localStorage.setItem('live.layout', 'list');
    rpcMock.handlers['sources.get'] = () => ({ id: 'src1', kind: 'm3u', name: 'List', epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } });
    rpcMock.handlers['catalog.channels'] = (a) => {
      const q = (a as { query: PageQuery }).query;
      const items = [
        { ...makeChannel(0), name: 'Usable', url: 'http://l/a.m3u8', catchup: { type: 'append', source: '?utc={utc}' } },
        { ...makeChannel(1), name: 'Broken', url: 'http://l/b.m3u8', catchup: { type: 'append' } },
      ];
      return { items, total: 2, offset: q.offset, limit: q.limit };
    };
    renderAt('/s/src1/live', [{ path: '/s/:sourceId/live', element: <LivePage /> }]);
    const list = await screen.findByTestId('channel-list');
    await within(list).findByText('Broken');
    await waitFor(() => expect(screen.getAllByLabelText('Catch-up available')).toHaveLength(1));
    expect(list.querySelector('[aria-posinset="1"] [aria-label="Catch-up available"]')).toBeTruthy();
  });

  it('shows the empty state when the source has no channels', async () => {
    rpcMock.handlers['catalog.categories'] = () => [];
    rpcMock.handlers['catalog.channels'] = () => ({ items: [], total: 0, offset: 0, limit: 120 });
    renderAt('/s/src1/live', [{ path: '/s/:sourceId/live', element: <LivePage /> }]);
    expect(await screen.findByText('No channels in this source')).toBeTruthy();
  });

  it('offers to unhide groups when every group is hidden', async () => {
    rpcMock.handlers['catalog.categories'] = (a) =>
      (a as { includeHidden?: boolean }).includeHidden
        ? [{ id: 'g1', sourceId: 'src1', contentType: 'live', name: 'News', hidden: true, itemCount: 4, position: 0 }]
        : [];
    rpcMock.handlers['catalog.channels'] = () => ({ items: [], total: 0, offset: 0, limit: 120 });
    renderAt('/s/src1/live', [{ path: '/s/:sourceId/live', element: <LivePage /> }]);
    expect((await screen.findAllByText('Every group is hidden. Show some groups to see their channels.')).length).toBeGreaterThan(0);
  });

  it('lists the stations on the radio page, under a station at its top', async () => {
    renderAt('/s/src1/radio', [{ path: '/s/:sourceId/radio', element: <LivePage mode="radio" /> }]);
    await within(await screen.findByTestId('channel-list')).findByText('Channel 0');
    expect(await within(screen.getByTestId('radio-page')).findByTestId('live-hero')).toBeTruthy();
    const call = rpcMock.calls.find((c) => c.cmd === 'catalog.channels');
    expect(call?.args).toMatchObject({ radio: true });
  });
});

describe('EpgGridPage', () => {
  it('renders virtualized rows and requests the grid in row chunks', async () => {
    const now = Date.now();
    rpcMock.handlers['epg.grid'] = (a) => {
      const refs = (a as { refs: { sourceId: string; contentType: string; itemId: string }[] }).refs;
      return Object.fromEntries(refs.map((r) => [`${r.sourceId}|${r.contentType}|${r.itemId}`, [program(`Show ${r.itemId}`, now - 10 * MINUTE, now + 50 * MINUTE)]]));
    };
    renderAt('/epg?source=src1', [{ path: '/epg', element: <EpgGridPage /> }]);
    expect(await findCell('Show c0')).toBeTruthy();
    const rows = document.querySelectorAll('[data-testid="epg-grid"] [role="row"]');
    expect(rows.length).toBeLessThan(60);
    const gridCalls = rpcMock.calls.filter((c) => c.cmd === 'epg.grid');
    for (const c of gridCalls) expect((c.args as { refs: unknown[] }).refs.length).toBeLessThanOrEqual(40);

    // A press on a programme brings it to the top of the page, with what can be done about it.
    fireEvent.click(screen.getByRole('button', { name: /^Show c1,/ }));
    await waitFor(() => expect(screen.getByTestId('guide-top-title').textContent).toBe('Show c1'));
    expect(within(screen.getByTestId('guide-top')).getByRole('button', { name: 'Watch live' })).toBeTruthy();
  });
});
