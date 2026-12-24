import { cleanup, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Channel, ItemRef, Page, PageQuery } from '@/api/types';
import { useToastStore } from '@/ui';

import { EpgGridPage } from '../components/EpgGridPage';
import { LivePage } from '../components/LivePage';
import { openDetails } from '../guide/test/harness';
import { HOUR, MINUTE } from '../lib/epgTime';
import { ProgramsSheet } from '../page/ProgramsSheet';
import { installDomStubs, makeChannel, program, renderAt, settings } from './harness';

// Guide slice: the Xtream short-EPG fallback in a channel's programmes, the channel rows and the guide grid,
// and the "Browse catch-up" entry points of the live context menu and the programme dialog.

configure({ asyncUtilTimeout: 10_000 });
vi.setConfig({ testTimeout: 30_000 });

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
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined }));
vi.mock('@/ui', async (orig) => ({ ...(await orig<object>()), ...(await import('./fakes')) }));
vi.mock('@/shell', async () => await import('./fakes'));
vi.mock('@/features/player', async () => await import('./fakes'));
vi.mock('@/features/player/remote', async () => await import('./fakes'));
vi.mock('@/features/parental/gate', async (orig) => ({ ...(await orig<object>()), ensureUnlocked: async () => true }));

const fakes = await import('./fakes');

const TOTAL = 200;
const SOURCE = { id: 'src1', kind: 'xtream', name: 'Panel', epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } };

function handlers(fallback = true) {
  const h = rpcMock.handlers;
  for (const k of Object.keys(h)) delete h[k];
  rpcMock.calls.length = 0;
  h['sources.get'] = () => SOURCE;
  h['sources.list'] = () => [SOURCE];
  h['settings.get'] = () => settings({ epgShortFallback: fallback });
  h['settings.update'] = () => settings();
  h['catalog.categories'] = () => [{ id: 'g1', sourceId: 'src1', contentType: 'live', name: 'News', hidden: false, itemCount: TOTAL, position: 0 }];
  h['catalog.channels'] = (a) => {
    const q = (a as { query: PageQuery }).query;
    const items = Array.from({ length: Math.max(0, Math.min(q.limit, TOTAL - q.offset)) }, (_, i) => makeChannel(q.offset + i));
    return { items, total: TOTAL, offset: q.offset, limit: q.limit } satisfies Page<Channel>;
  };
  h['catalog.item'] = (a) => makeChannel(Number((a as { ref: ItemRef }).ref.itemId.slice(1)));
  h['epg.nowNext'] = () => ({});
  h['epg.programs'] = () => [];
  h['epg.grid'] = (a) => Object.fromEntries((a as { refs: ItemRef[] }).refs.map((r) => [`${r.sourceId}|${r.contentType}|${r.itemId}`, []]));
  h['favorites.contains'] = () => [];
  h['remote.status'] = () => ({ running: false, port: 7310 });
  const now = Date.now();
  h['epg.shortEpg'] = (a) => {
    const id = (a as { ref: ItemRef }).ref.itemId;
    return [program(`Provider ${id}`, now - 10 * MINUTE, now + 20 * MINUTE), program(`Provider next ${id}`, now + 20 * MINUTE, now + HOUR)];
  };
}

const shortCalls = () => rpcMock.calls.filter((c) => c.cmd === 'epg.shortEpg');

beforeAll(installDomStubs);
beforeEach(() => {
  handlers();
  fakes.usePlayerStore.setState({ source: undefined, zapContext: undefined });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** The programmes of channel 0, opened. */
async function programmes() {
  const now = Date.now();
  renderAt('/', [
    {
      path: '/',
      element: (
        <ProgramsSheet
          channel={makeChannel(0)}
          kind="xtream"
          locked={false}
          now={now}
          guideHref="/epg"
          from="/s/src1/live"
          onClose={() => undefined}
          onWatch={() => undefined}
          onMapGuide={() => undefined}
        />
      ),
    },
  ]);
  return screen.findByRole('dialog', { name: 'Programmes on Channel 0' });
}

describe('the programmes of a channel, short-EPG fallback', () => {
  it("are the provider's now and next when XMLTV has nothing airing, and say where they came from", async () => {
    const sheet = await programmes();
    expect((await within(sheet).findByText('Provider c0')).closest('[data-when]')!.getAttribute('data-when')).toBe('now');
    expect(within(sheet).getByText('Provider next c0').closest('[data-when]')!.getAttribute('data-when')).toBe('future');
    expect(within(sheet).getByTestId('programs-from-provider').textContent).toBe("From the provider's guide");
    expect(shortCalls().map((c) => c.args)).toEqual([{ ref: makeChannel(0).ref, limit: 6 }]);
  });

  it('are the ones of XMLTV, and the provider is never asked, when XMLTV has the airing programme', async () => {
    const now = Date.now();
    rpcMock.handlers['epg.programs'] = () => [program('Xml now', now - 10 * MINUTE, now + 20 * MINUTE)];
    const sheet = await programmes();
    expect(await within(sheet).findByText('Xml now')).toBeTruthy();
    expect(shortCalls()).toHaveLength(0);
    expect(within(sheet).queryByTestId('programs-from-provider')).toBeNull();
  });

  it('stay without the provider when the setting is off', async () => {
    handlers(false);
    const sheet = await programmes();
    await within(sheet).findByText(/No guide data/);
    expect(shortCalls()).toHaveLength(0);
  });
});

describe('LivePage short-EPG fallback and archive entry', () => {
  const LIVE = [
    { path: '/s/:sourceId/live', element: <LivePage /> },
    { path: '/live/archive/:sourceId/:channelId', element: <p>archive route</p> },
  ];

  it('fills row now lines from the provider for the visible rows only', async () => {
    renderAt('/s/src1/live', LIVE);
    await screen.findAllByText('Channel 0');
    await waitFor(() => expect(screen.getAllByText(/Provider c0/).length).toBeGreaterThan(0));
    expect(shortCalls().length).toBeGreaterThan(0);
    expect(shortCalls().length).toBeLessThanOrEqual(30);
  });

  it('asks nothing when the setting is off', async () => {
    handlers(false);
    renderAt('/s/src1/live', LIVE);
    await screen.findAllByText('Channel 0');
    await new Promise((r) => setTimeout(r, 50));
    expect(shortCalls()).toHaveLength(0);
  });

  it('offers "Browse catch-up" only on archive channels and opens the archive route', async () => {
    renderAt('/s/src1/live', LIVE);
    await screen.findByText('Channel 5');
    const row = (i: number) => document.querySelector<HTMLElement>(`[data-testid="channel-list"] button[data-row-index="${i}"]`)!;
    fireEvent.contextMenu(row(5), { clientX: 40, clientY: 40 });
    expect(within(await screen.findByRole('menu')).queryByRole('menuitem', { name: 'Browse catch-up' })).toBeNull();
    fireEvent.keyDown(within(screen.getByRole('menu')).getAllByRole('menuitem')[0]!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    fireEvent.contextMenu(row(0), { clientX: 40, clientY: 40 });
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Browse catch-up' }));
    expect(await screen.findByText('archive route')).toBeTruthy();
  });
});

describe('EpgGridPage short-EPG fallback', () => {
  it('offers a past archive programme download from its guide context menu', async () => {
    handlers(false);
    const now = Date.now();
    // An hour that ended a few minutes ago: the guide mounts programmes only from 45 minutes
    // before its left edge, so one that ended an hour ago was missing at :09-:15 past the hour.
    const past = program('Yesterday news', now - HOUR - 5 * MINUTE, now - 5 * MINUTE);
    rpcMock.handlers['epg.grid'] = (a) => Object.fromEntries((a as { refs: ItemRef[] }).refs.map((r) => [
      `${r.sourceId}|${r.contentType}|${r.itemId}`, r.itemId === 'c0' ? [past] : [],
    ]));
    rpcMock.handlers['xtream.catchupUrl'] = () => ({ url: 'http://provider.test/timeshift/news.ts', kind: 'direct' });
    rpcMock.handlers['downloads.start'] = () => ({ id: 42 });
    renderAt('/epg?source=src1', [{ path: '/epg', element: <EpgGridPage /> }]);
    const cell = await screen.findByRole('button', { name: /Yesterday news/ });
    fireEvent.contextMenu(cell, { clientX: 500, clientY: 40 });
    const menu = await screen.findByRole('menu');
    fireEvent.click(within(menu).getByRole('menuitem', { name: /Download Yesterday news/ }));
    await waitFor(() => expect(rpcMock.calls.filter((c) => c.cmd === 'downloads.start')).toHaveLength(1));
    expect(rpcMock.calls.find((c) => c.cmd === 'downloads.start')?.args).toMatchObject({
      episodeId: `catchup:${past.start}`,
      durationSeconds: 3600,
      url: 'http://provider.test/timeshift/news.ts',
    });
  });

  it("offers Download and Copy link in a past archive programme's detail", async () => {
    handlers(false);
    const now = Date.now();
    // Ended a few minutes ago: inside the window the guide opens on.
    const past = program('Yesterday news', now - 40 * MINUTE, now - 5 * MINUTE);
    rpcMock.handlers['epg.grid'] = (a) => Object.fromEntries((a as { refs: ItemRef[] }).refs.map((r) => [
      `${r.sourceId}|${r.contentType}|${r.itemId}`, r.itemId === 'c0' ? [past] : [],
    ]));
    rpcMock.handlers['xtream.catchupUrl'] = () => ({ url: 'http://provider.test/timeshift/news.ts', kind: 'direct' });
    rpcMock.handlers['downloads.start'] = () => ({ id: 42 });
    renderAt('/epg?source=src1', [{ path: '/epg', element: <EpgGridPage /> }]);
    const details = await openDetails(await screen.findByRole('button', { name: /Yesterday news/ }));
    fireEvent.click(within(details).getByTestId('program-download'));
    await waitFor(() => expect(rpcMock.calls.filter((c) => c.cmd === 'downloads.start')).toHaveLength(1));
    // Under the download's own id, so its Downloaded toast replaces this one instead of stacking.
    await waitFor(() => expect(useToastStore.getState().toasts.map((x) => x.id)).toContain('download-42'));

    // The clipboard takes the link at once when it can.
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    fireEvent.click(within(details).getByTestId('program-copy-link'));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('http://provider.test/timeshift/news.ts'));
    expect(screen.queryByTestId('programme-link-field')).toBeNull();
    // Named as the button names it, not as the channel's own stream address (v-guide-08).
    await waitFor(() => expect(useToastStore.getState().toasts.map((x) => x.title)).toContain('Programme link copied'));

    // When it refuses, the link is offered in a field with a Copy button.
    writeText.mockRejectedValue(new Error('denied'));
    fireEvent.click(within(details).getByTestId('program-copy-link'));
    const field = await screen.findByTestId<HTMLInputElement>('programme-link-field');
    expect(field.value).toBe('http://provider.test/timeshift/news.ts');
    expect(screen.getByRole('dialog', { name: 'Copy programme link' })).toBeTruthy();
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  });

  it('fills empty rows from the provider and marks them in the programme dialog', async () => {
    renderAt('/epg?source=src1', [
      { path: '/epg', element: <EpgGridPage /> },
      { path: '/live/archive/:sourceId/:channelId', element: <p>archive route</p> },
    ]);
    const cell = await screen.findByRole('button', { name: /^Provider c0,/ });
    // Rows with programmes are no longer "no guide data anywhere".
    expect(screen.queryByText(/No guide data for these channels yet/)).toBeNull();
    const close = async () => {
      fireEvent.keyDown(window, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    };
    const details = await openDetails(cell);
    expect(within(details).getByTestId('program-from-provider').textContent).toBe("From the provider's guide");
    // K6: one archive action in the dialog.
    expect(within(details).getAllByTestId('program-browse-archive')).toHaveLength(1);
    await close();
    // Not on a programme that has not aired yet: there is nothing of it to catch up on (walkthrough-10).
    const next = await openDetails(screen.getByRole('button', { name: /^Provider next c0,/ }));
    expect(within(next).getByRole('heading', { name: 'Provider next c0' })).toBeTruthy();
    expect(within(next).queryByTestId('program-browse-archive')).toBeNull();
    await close();
    fireEvent.click(within(await openDetails(cell)).getByTestId('program-browse-archive'));
    expect(await screen.findByText('archive route')).toBeTruthy();
  });

  it('keeps the no-guide notice and asks nothing when the setting is off', async () => {
    handlers(false);
    renderAt('/epg?source=src1', [{ path: '/epg', element: <EpgGridPage /> }]);
    expect(await screen.findByText(/No guide data for these channels yet/)).toBeTruthy();
    expect(shortCalls()).toHaveLength(0);
  });
});
