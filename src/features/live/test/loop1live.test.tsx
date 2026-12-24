/**
 * Campaign loop 1 (live area): no second player on the radio page (L1-live-6), the number readout
 * leaving the channel name to the zap banner (L1-live-12), Ask-mode lock marks with programme titles
 * kept back (L1-live-13, L1-settings-4) and focus back on the channel after a round trip (L1-live-18).
 */
import { act, cleanup, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Channel, Page, PageQuery, ParentalLock } from '@/api/types';

import { LivePage } from '../components/LivePage';
import { MINUTE } from '../lib/epgTime';
import { resetChannelGridMemory } from '../page/ChannelGrid';
import { installDomStubs, makeChannel, program, renderAt, settings } from './harness';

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
  isParentalLocked: () => false,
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

const ROUTE = [{ path: '/s/:sourceId/live', element: <LivePage /> }];
/** The button of the channel at place `i` of the list, once it is there. */
const channelAt = (i: number) =>
  waitFor(() => {
    const el = document.querySelector<HTMLButtonElement>(`[data-testid="channel-list"] button[data-row-index="${i}"]`);
    expect(el).toBeTruthy();
    return el!;
  });

function serve(all: Channel[]) {
  return (a: unknown) => {
    const q = (a as { query: PageQuery }).query;
    return { items: all.slice(q.offset, q.offset + q.limit), total: all.length, offset: q.offset, limit: q.limit } satisfies Page<Channel>;
  };
}

function baseHandlers(total = 40) {
  const h = rpcMock.handlers;
  for (const k of Object.keys(h)) delete h[k];
  rpcMock.calls.length = 0;
  h['sources.get'] = () => ({ id: 'src1', kind: 'xtream', name: 'Demo portal', epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } });
  h['sources.list'] = () => [h['sources.get']!({})];
  h['settings.get'] = () => settings();
  h['settings.update'] = () => settings();
  h['catalog.categories'] = () => [
    { id: 'g1', sourceId: 'src1', contentType: 'live', name: 'News', hidden: false, itemCount: total, position: 0 },
    { id: 'g2', sourceId: 'src1', contentType: 'live', name: 'Sports', hidden: false, itemCount: 0, position: 1 },
  ];
  h['catalog.channels'] = serve(Array.from({ length: total }, (_, i) => makeChannel(i)));
  h['epg.nowNext'] = () => ({});
  h['epg.programs'] = () => [];
  h['favorites.contains'] = () => [];
  h['remote.status'] = () => ({ running: false, port: 7310 });
  h['catalog.item'] = (a) => makeChannel(Number((a as { ref: { itemId: string } }).ref.itemId.slice(1)));
}

const askMode = (locks: ParentalLock[]) => {
  rpcMock.handlers['parental.status'] = () => ({ enabled: true, mode: 'ask', autoAdult: false, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
  rpcMock.handlers['parental.locks'] = () => locks;
};
const lock = (kind: 'item' | 'category', targetId: string): ParentalLock => ({
  sourceId: 'src1',
  contentType: 'live',
  kind,
  targetId,
  name: targetId,
  createdAt: '2026-10-15T00:00:00Z',
});

beforeAll(() => {
  configure({ asyncUtilTimeout: 3000 });
  installDomStubs();
});
beforeEach(() => {
  baseHandlers();
  localStorage.clear();
  resetChannelGridMemory();
  fakes.usePlayerStore.setState({ source: undefined, zapContext: undefined });
  fakes.recorded.playItem.length = 0;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('parental Ask mode marks what is locked (L1-live-13, L1-settings-4)', () => {
  it('marks locked groups and the channels in them, without their programme titles', async () => {
    const now = Date.now();
    askMode([lock('category', 'g1')]);
    rpcMock.handlers['epg.nowNext'] = (a) =>
      Object.fromEntries(
        (a as { refs: { sourceId: string; contentType: string; itemId: string }[] }).refs.map((r) => [
          `${r.sourceId}|${r.contentType}|${r.itemId}`,
          { now: program(`Show on ${r.itemId}`, now - 10 * MINUTE, now + 20 * MINUTE) },
        ]),
      );
    renderAt('/s/src1/live', ROUTE);
    await waitFor(() => expect(screen.getAllByTestId('row-locked').length).toBeGreaterThan(0));
    fireEvent.click(screen.getByTestId('live-groups-toggle'));
    const groups = within(screen.getByTestId('live-groups-panel')).getAllByTestId('group-locked');
    expect(groups).toHaveLength(1);
    expect(groups[0]!.getAttribute('aria-label')).toBe('Locked');
    expect(groups[0]!.closest('[data-group-row]')?.textContent).toContain('News');
    expect(screen.queryByText('Show on c0')).toBeNull();
    expect((await channelAt(0)).getAttribute('aria-label')).toContain('Locked');
  });

  it('marks nothing outside Ask mode', async () => {
    rpcMock.handlers['parental.status'] = () => ({ enabled: true, mode: 'hide', autoAdult: false, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
    rpcMock.handlers['parental.locks'] = () => [lock('category', 'g1')];
    renderAt('/s/src1/live', ROUTE);
    await channelAt(0);
    fireEvent.click(screen.getByTestId('live-groups-toggle'));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryAllByTestId('row-locked')).toHaveLength(0);
    expect(screen.queryAllByTestId('group-locked')).toHaveLength(0);
  });
});

describe('Live page', () => {
  it('a number that tunes leaves the readout to the zap banner (L1-live-12)', async () => {
    rpcMock.handlers['catalog.channelByNumber'] = (a) => makeChannel((a as { number: number }).number - 1);
    renderAt('/s/src1/live', ROUTE);
    await channelAt(0);
    act(() => {
      fireEvent.keyDown(window, { key: '7' });
    });
    expect((await screen.findByTestId('digit-osd')).textContent).toContain('7');
    act(() => {
      fireEvent.keyDown(window, { key: 'Enter' });
    });
    await waitFor(() => expect(fakes.recorded.playItem.length).toBe(1));
    await waitFor(() => expect(screen.queryByTestId('digit-osd')).toBeNull());
  });

  it('a missing number still says so', async () => {
    rpcMock.handlers['catalog.channelByNumber'] = () => null;
    renderAt('/s/src1/live', ROUTE);
    await channelAt(0);
    act(() => {
      fireEvent.keyDown(window, { key: '9' });
      fireEvent.keyDown(window, { key: 'Enter' });
    });
    await waitFor(() => expect(screen.getByTestId('digit-osd').textContent).toContain('9'));
  });

  // LG-03 replaced the fixed archive slot of L1-visual-15 with a mark beside the number: a line without
  // catch-up keeps no room for it, and the button at a line's end lies over it.
  it('marks catch-up in the line, leaves no empty slot, and keeps red off the progress bars (L1-visual-15, LG-03)', async () => {
    const now = Date.now();
    rpcMock.handlers['epg.nowNext'] = (a) =>
      Object.fromEntries(
        (a as { refs: { sourceId: string; contentType: string; itemId: string }[] }).refs.map((r) => [
          `${r.sourceId}|${r.contentType}|${r.itemId}`,
          { now: program(`Show on ${r.itemId}`, now - 10 * MINUTE, now + 20 * MINUTE) },
        ]),
      );
    renderAt('/s/src1/live', ROUTE);
    await waitFor(() => expect(screen.getAllByTestId('channel-progress').length).toBeGreaterThan(4));
    for (const bar of screen.getAllByTestId('channel-progress')) expect(bar.className).not.toContain('bg-live');
    // makeChannel gives channels 0-2 an archive; channel 4 has none.
    const archived = await channelAt(0);
    expect(within(archived).getByTestId('row-archive').getAttribute('aria-label')).toBeTruthy();
    const plain = await channelAt(4);
    expect(within(plain).queryByTestId('row-archive')).toBeNull();
    expect(plain.className).toBe(archived.className);
    expect(within(plain.parentElement!).getByTestId('line-more').className.split(' ')).toContain('absolute');
  });

  it('the radio page draws no player of its own: what plays keeps the one it has (L1-live-6)', async () => {
    rpcMock.handlers['catalog.item'] = () => ({ ...makeChannel(1), name: 'Radio One', isRadio: true, ref: { sourceId: 'src1', contentType: 'radio', itemId: 'r1' } });
    fakes.usePlayerStore.setState({
      source: { url: 'http://x/r.mp3', title: 'Radio One', isLive: true, isRadio: true, ref: { sourceId: 'src1', contentType: 'radio', itemId: 'r1' } },
    } as never);
    renderAt('/s/src1/radio', [{ path: '/s/:sourceId/radio', element: <LivePage mode="radio" /> }]);
    const top = await screen.findByTestId('live-hero');
    expect(within(top).getByRole('heading', { level: 2 }).textContent).toBe('Radio One');
    expect(screen.queryByTestId('player-stage')).toBeNull();
    expect(document.querySelector('audio, video')).toBeNull();
    act(() => fakes.usePlayerStore.setState({ source: undefined } as never));
  });

  it('focus returns to the row you left after a round trip (L1-live-18)', async () => {
    const first = renderAt('/s/src1/live', ROUTE);
    const row0 = await channelAt(0);
    row0.focus();
    fireEvent.keyDown(row0, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    await waitFor(() => expect(document.activeElement?.getAttribute('data-row-index')).toBe('2'));
    first.unmount();
    expect(document.activeElement).toBe(document.body);

    renderAt('/s/src1/live', ROUTE);
    await channelAt(2);
    await waitFor(() => expect(document.activeElement?.getAttribute('data-row-index')).toBe('2'));
  });

  it('a first visit does not take focus', async () => {
    renderAt('/s/src1/live', ROUTE);
    await channelAt(0);
    await new Promise((r) => setTimeout(r, 50));
    expect(document.activeElement).toBe(document.body);
  });
});
