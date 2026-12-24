/**
 * In parental Ask mode Live shows no programme title anywhere while the lock list is still
 * loading: the list, the top of the page, the channel menu, the guide ribbon and the idle card wait
 * for it, because any channel may be locked until it is in. Once it lands, the locked channel gets
 * its mark and the open ones their titles, in the same rows. A locked channel's titles never show.
 */
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { itemKey, type Channel, type ItemRef, type Page, type PageQuery, type ParentalLock } from '@/api/types';
import { CATCHUP_RESUME_KEY } from '@/features/player/catchupResume';

import { ArchivePage } from '../components/ArchivePage';
import { EpgRibbon } from '../components/EpgRibbon';
import { LivePage } from '../components/LivePage';
import { StageIdle } from '../components/StageIdle';
import { HOUR, MINUTE } from '../lib/epgTime';
import { resetChannelGridMemory } from '../page/ChannelGrid';
import { i18n, installDomStubs, makeChannel, program, renderAt, settings } from './harness';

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

const LIVE = [{ path: '/s/:sourceId/live', element: <LivePage /> }];
const TOTAL = 40;
/** Any channel's programme, in the rows (now/next) or the ribbon (its programme list). */
const ANY_TITLE = /Show on c\d|Ribbon c\d/;
/** The locked channel's programme; c30 to c39 are other channels. */
const LOCKED_TITLE = /Show on c3(?!\d)|Ribbon c3(?!\d)/;

function baseHandlers() {
  const h = rpcMock.handlers;
  for (const k of Object.keys(h)) delete h[k];
  rpcMock.calls.length = 0;
  const now = Date.now();
  h['sources.get'] = () => ({ id: 'src1', kind: 'xtream', name: 'Demo portal', epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } });
  h['sources.list'] = () => [h['sources.get']!({})];
  h['settings.get'] = () => settings();
  h['settings.update'] = () => settings();
  h['catalog.categories'] = () => [{ id: 'g1', sourceId: 'src1', contentType: 'live', name: 'News', hidden: false, itemCount: TOTAL, position: 0 }];
  h['catalog.channels'] = (a) => {
    const q = (a as { query: PageQuery }).query;
    const items = Array.from({ length: Math.max(0, Math.min(q.limit, TOTAL - q.offset)) }, (_, i) => makeChannel(q.offset + i));
    return { items, total: TOTAL, offset: q.offset, limit: q.limit } satisfies Page<Channel>;
  };
  h['catalog.item'] = (a) => makeChannel(Number((a as { ref: ItemRef }).ref.itemId.slice(1)));
  h['epg.nowNext'] = (a) =>
    Object.fromEntries((a as { refs: ItemRef[] }).refs.map((r) => [itemKey(r), { now: program(`Show on ${r.itemId}`, now - 10 * MINUTE, now + 20 * MINUTE) }]));
  h['epg.programs'] = (a) => [program(`Ribbon ${(a as { ref: ItemRef }).ref.itemId}`, now - 10 * MINUTE, now + 20 * MINUTE)];
  h['epg.grid'] = (a) => Object.fromEntries((a as { refs: ItemRef[] }).refs.map((r) => [itemKey(r), []]));
  h['favorites.contains'] = () => [];
  h['remote.status'] = () => ({ running: false, port: 7310 });
  h['lists.list'] = () => [];
  // Channel 3 was watched last: the top of the page is about it.
  h['recent.list'] = () => [{ ref: makeChannel(3).ref, snapshot: { title: 'Channel 3', contentType: 'live' }, viewedAt: new Date().toISOString() }];
  // Ask mode, no session unlock, with channel 3 locked by itself.
  h['parental.status'] = () => ({ enabled: true, mode: 'ask', autoAdult: false, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
  h['parental.locks'] = () =>
    [{ sourceId: 'src1', contentType: 'live', kind: 'item', targetId: 'c3', name: 'Channel 3', createdAt: '2026-10-15T00:00:00Z' }] satisfies ParentalLock[];
}

/** Holds `parental.locks` back, whatever its arguments, until the returned function runs. */
function holdLocks(): () => Promise<void> {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => (release = r));
  const answer = rpcMock.handlers['parental.locks']!;
  rpcMock.handlers['parental.locks'] = async (a) => {
    await gate;
    return answer(a);
  };
  return () => act(async () => release());
}

const called = (cmd: string) => rpcMock.calls.some((c) => c.cmd === cmd);
/** Waits until every command has been asked, then a little longer, so their answers are in. */
async function afterCalls(...cmds: string[]) {
  await waitFor(() => expect(cmds.filter((c) => !called(c))).toEqual([]));
  await new Promise((r) => setTimeout(r, 100));
}
const rowAt = (i: number) => document.querySelector<HTMLElement>(`[data-testid="channel-list"] button[data-row-index="${i}"]`)!;
async function menuHeaderOn(i: number) {
  fireEvent.contextMenu(rowAt(i), { clientX: 40, clientY: 40 });
  const menu = await screen.findByRole('menu');
  return within(menu).getByTestId('context-menu-header');
}
async function closeMenu() {
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
}

vi.setConfig({ testTimeout: 20_000 });
beforeAll(() => {
  configure({ asyncUtilTimeout: 4000 });
  installDomStubs();
});
beforeEach(() => {
  baseHandlers();
  localStorage.clear();
  resetChannelGridMemory();
  fakes.usePlayerStore.setState({ source: undefined, zapContext: undefined });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Live while the lock list loads', () => {
  it('Live keeps every programme title back while the lock list loads, then marks only the locked channel', async () => {
    const release = holdLocks();
    renderAt('/s/src1/live', LIVE);
    await screen.findByText('Channel 0');
    await afterCalls('parental.locks', 'epg.nowNext', 'catalog.item');

    // Covers text, `title` and aria-label attributes alike.
    expect(document.body.innerHTML).not.toMatch(ANY_TITLE);
    expect(screen.queryByTestId('row-locked')).toBeNull();
    // The top of the page holds its place with its shapes.
    expect(screen.getByTestId('live-hero-skeleton')).toBeTruthy();
    const row0 = rowAt(0);

    await release();
    await waitFor(() => expect(rowAt(0).textContent).toContain('Show on c0'));
    // The same row, filled in: nothing unmounted while the lock list loaded.
    expect(rowAt(0)).toBe(row0);
    const marks = screen.getAllByTestId('row-locked');
    expect(marks).toHaveLength(1);
    expect(marks[0]!.closest('[data-row-index]')?.getAttribute('data-row-index')).toBe('3');
    // The top is about channel 3, the locked one.
    const top = await screen.findByTestId('live-hero');
    expect(within(top).getByRole('heading', { level: 2 }).textContent).toBe('Channel 3');
    expect(top.textContent).toContain('Locked. Enter the PIN to see what is on.');
    expect(document.body.innerHTML).not.toMatch(LOCKED_TITLE);
  });

  it('what was left half-way on a locked channel is offered without its title', async () => {
    const start = Date.now() - 26 * HOUR;
    const locked: Channel = { ...makeChannel(3), archive: { enabled: true, durationHours: 48 } };
    rpcMock.handlers['catalog.item'] = () => locked;
    localStorage.setItem(CATCHUP_RESUME_KEY, JSON.stringify({ ref: locked.ref, program: program('Show on c3 yesterday', start, start + HOUR), positionSeconds: 1800 }));
    renderAt('/s/src1/live', LIVE);
    const button = await screen.findByTestId('live-hero-resume');
    expect(button.textContent).toBe('Resume Channel 3');
    expect(document.body.innerHTML).not.toMatch(LOCKED_TITLE);
  });

  it("a locked channel's catch-up page says so, with the way to the PIN, and lists no programme", async () => {
    const locked: Channel = { ...makeChannel(3), archive: { enabled: true, durationHours: 48 } };
    rpcMock.handlers['catalog.item'] = () => locked;
    renderAt('/live/archive/src1/c3', [{ path: '/live/archive/:sourceId/:channelId', element: <ArchivePage /> }]);
    expect(await screen.findByText('Locked. Enter the PIN to see what is on.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Unlock' })).toBeTruthy();
    expect(screen.queryByTestId('archive-panel')).toBeNull();
    expect(called('epg.programs')).toBe(false);
  });

  it('the channel menu header shows no programme while the lock list loads', async () => {
    const release = holdLocks();
    renderAt('/s/src1/live', LIVE);
    await waitFor(() => expect(rowAt(3)).toBeTruthy());
    await afterCalls('parental.locks', 'epg.nowNext');

    expect((await menuHeaderOn(3)).textContent).not.toContain('Show on c3');
    await closeMenu();

    await release();
    await waitFor(() => expect(within(rowAt(3)).queryByTestId('row-locked')).toBeTruthy());
    expect((await menuHeaderOn(3)).textContent).not.toContain('Show on c3');
    await closeMenu();
    // Once the lock state is in, an open channel's menu names what is on.
    expect((await menuHeaderOn(0)).textContent).toContain('Show on c0');
  });

  describe('the ribbon shows its loading skeleton, not the programmes, while the lock list loads', () => {
    const ribbon = (channel: Channel) => (
      <EpgRibbon channel={channel} sourceKind="xtream" watchingLive={false} onPlayLive={() => undefined} onMapEpg={() => undefined} />
    );

    it('an open channel: its programmes come once the lock list is in', async () => {
      const release = holdLocks();
      renderAt('/', [{ path: '/', element: ribbon(makeChannel(5)) }]);
      await afterCalls('epg.programs', 'parental.locks');
      expect(screen.queryAllByText('Ribbon c5')).toHaveLength(0);
      expect(screen.getByLabelText('Loading guide')).toBeTruthy();

      await release();
      expect((await screen.findAllByText('Ribbon c5')).length).toBeGreaterThan(0);
      expect(screen.queryByTestId('ribbon-locked')).toBeNull();
    });

    it('a locked channel: its programmes never show, and the lock note comes once the lock list is in', async () => {
      const release = holdLocks();
      renderAt('/', [{ path: '/', element: ribbon(makeChannel(3)) }]);
      await afterCalls('epg.programs', 'parental.locks');
      expect(screen.queryAllByText('Ribbon c3')).toHaveLength(0);
      expect(screen.queryByTestId('ribbon-locked')).toBeNull();

      await release();
      expect(await screen.findByTestId('ribbon-locked')).toBeTruthy();
      expect(screen.queryAllByText('Ribbon c3')).toHaveLength(0);
    });
  });

  it('the idle card names no programme, and no lock yet, while the lock list loads', () => {
    const now = Date.now();
    const props = {
      kind: 'live' as const,
      now,
      last: { channel: makeChannel(2), nowNext: { now: program('Late Match', now - 10 * MINUTE, now + 50 * MINUTE) } },
      resumeProgram: { title: 'Early Match', positionSeconds: 600 },
    };
    const view = render(
      <I18nextProvider i18n={i18n}>
        <StageIdle {...props} locksPending />
      </I18nextProvider>,
    );
    expect(document.body.innerHTML).not.toMatch(/Late Match|Early Match/);
    expect(screen.queryByTestId('stage-idle-locked')).toBeNull();
    expect(screen.getByTestId('stage-resume').getAttribute('aria-label')).toBe('Resume Channel 2');

    view.rerender(
      <I18nextProvider i18n={i18n}>
        <StageIdle {...props} />
      </I18nextProvider>,
    );
    expect(screen.getByTestId('stage-idle-catchup').textContent).toContain('Early Match');
    expect(screen.getByTestId('stage-resume').getAttribute('aria-label')).toBe('Resume Early Match');
  });
});
