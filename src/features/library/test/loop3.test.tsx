/** Loop 3 fixes on the library pages (L3-visual-6, L3-visual-11). */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_SETTINGS, type Recording } from '@/api/types';

import { DownloadsPage } from '../pages/DownloadsPage';
import { MyVideosPage } from '../pages/MyVideosPage';
import { RecentPage } from '../pages/RecentPage';
import { ScheduledPage } from '../pages/ScheduledPage';
import { makeDownload, makeRecent } from './fixtures';
import { atWidth, fakePlayer, installDomStubs, renderAt } from './harness';

const rpcMock = vi.hoisted(() => ({ current: null as null | ReturnType<typeof import('./harness')['createRpcMock']> }));

vi.mock('@/api/transport', () => {
  class RpcError extends Error {
    code = 'internal';
    static from(err: unknown) {
      return err instanceof RpcError ? err : Object.assign(new RpcError(err instanceof Error ? err.message : String(err)), {});
    }
  }
  return {
    rpc: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
    rpcRaw: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
    isDesktop: false,
    RpcError,
    proxiedUrl: (s: { url: string }) => s.url,
  };
});
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/shell', async () => (await import('./harness')).shellModule);
vi.mock('@/features/player', async () => (await import('./harness')).playerModule);

const harness = await import('./harness');
rpcMock.current = harness.createRpcMock();
const rpc = rpcMock.current;

const ref = { sourceId: 's1', contentType: 'live' as const, itemId: '7' };
const at = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
const rec = (over: Partial<Recording>): Recording => ({
  id: 'r1',
  ref,
  channelName: 'Alpha',
  title: 'Film',
  kind: 'programme',
  start: at(60),
  end: at(120),
  paddingBeforeMinutes: 1,
  paddingAfterMinutes: 5,
  status: 'scheduled',
  fileNames: [],
  bytes: 0,
  ...over,
});

const originalMatchMedia = window.matchMedia;
beforeAll(installDomStubs);
beforeEach(() => {
  rpc.reset();
  rpc.handlers['sources.list'] = () => [];
  rpc.handlers['downloads.dir'] = () => ({ path: 'D:/Videos' });
  rpc.handlers['recordings.capabilities'] = () => ({ supported: true, mpv: true });
  rpc.handlers['recordings.library'] = () => [];
  fakePlayer.usePlayerStore.setState({ source: undefined, positionSeconds: 0 });
});
afterEach(() => {
  cleanup();
  window.matchMedia = originalMatchMedia;
});

describe('empty Scheduled page has one empty state (L3-visual-11)', () => {
  beforeEach(() => {
    rpc.handlers['reminders.list'] = () => [];
    rpc.handlers['recordings.list'] = () => [];
    rpc.handlers['sources.list'] = () => [{ id: 'src', kind: 'm3u', name: 'Main' }];
  });

  it('leaves out the empty series panel and its second guide button, and names Record series instead', async () => {
    rpc.handlers['recordings.rules'] = () => [];
    renderAt('/scheduled', [{ path: '/scheduled', element: <ScheduledPage /> }]);
    expect(await screen.findByText('Nothing scheduled')).toBeTruthy();
    expect(screen.getByText(/Record series on a programme/)).toBeTruthy();
    await waitFor(() => expect(rpc.callsOf('recordings.rules')).toHaveLength(1));
    expect(screen.queryByTestId('recording-rules')).toBeNull();
    expect(screen.getAllByRole('link').filter((a) => a.getAttribute('href') === '/epg')).toHaveLength(1);
  });

  it('still shows the panel when there is a rule, or when the rules failed to load', async () => {
    rpc.handlers['recordings.rules'] = () => [
      { id: 'rule1', ref, channelName: 'Alpha', title: 'Film', enabled: true, createdAt: at(-1000), upcoming: 0 },
    ];
    const view = renderAt('/scheduled', [{ path: '/scheduled', element: <ScheduledPage /> }]);
    expect(await within(await screen.findByTestId('recording-rules')).findByText('Film')).toBeTruthy();
    view.unmount();

    rpc.handlers['recordings.rules'] = () => {
      throw new Error('down');
    };
    renderAt('/scheduled', [{ path: '/scheduled', element: <ScheduledPage /> }]);
    expect(await screen.findByText('Nothing scheduled')).toBeTruthy();
    expect(await within(screen.getByTestId('recording-rules')).findByRole('alert')).toBeTruthy();
  });

  it('keeps the panel on a page with items, even with no rules', async () => {
    rpc.handlers['recordings.list'] = () => [rec({ id: 'next' })];
    rpc.handlers['recordings.rules'] = () => [];
    renderAt('/scheduled', [{ path: '/scheduled', element: <ScheduledPage /> }]);
    expect(await screen.findByTestId('scheduled-upcoming')).toBeTruthy();
    expect(screen.getByTestId('recording-rules')).toBeTruthy();
  });
});

describe('the tools of My videos (L3-visual-11)', () => {
  it('has none for an empty library instead of chips of zeros', async () => {
    rpc.handlers['myvideos.list'] = () => [];
    rpc.handlers['recordings.library'] = () => [];
    renderAt('/my-videos', [{ path: '/my-videos', element: <MyVideosPage /> }]);
    await screen.findByText('No offline videos yet');
    expect(screen.queryAllByRole('tab')).toEqual([]);
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('counts a library that has titles', async () => {
    rpc.handlers['myvideos.list'] = () => [makeDownload({ id: 1, status: 'completed', title: 'Heat', fileAvailable: true, completedAt: '2026-10-14T00:00:00Z' })];
    rpc.handlers['recordings.library'] = () => [];
    renderAt('/my-videos', [{ path: '/my-videos', element: <MyVideosPage /> }]);
    expect((await screen.findByRole('tab')).textContent).toBe('Movies1');
    expect(screen.getByRole('searchbox', { name: 'Search My videos' })).toBeTruthy();
  });
});

describe('phone headers (L3-visual-6)', () => {
  it('Downloads: the speed button keeps a short visible label in a narrow window, the full one named (v-phone-02)', async () => {
    rpc.handlers['downloads.list'] = () => [];
    rpc.handlers['myvideos.list'] = () => [];
    rpc.handlers['settings.get'] = () => ({ ...DEFAULT_SETTINGS, downloadRateLimitBps: 0 });
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);
    const speed = await screen.findByTestId('downloads-speed');
    await waitFor(() => expect(speed.getAttribute('aria-label')).toBe('Default speed: Unlimited'));
    expect(within(speed).getByText('Default: Unlimited').className).toContain('xl:hidden');
    expect(within(speed).getByText('Default speed: Unlimited').className).toContain('max-xl:hidden');
    // The path gets its own line under its label on a phone.
    expect((await screen.findByTestId('downloads-dir')).className).toContain('max-sm:basis-full');
  });

  it('Downloads: the folder stands in the row of tools, and on a phone in the page, under the speed', async () => {
    rpc.handlers['downloads.list'] = () => [];
    for (const phone of [true, false]) {
      atWidth(phone ? 390 : 1280);
      renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);
      const folder = await screen.findByTestId('downloads-folder');
      expect(folder.closest('[data-page-tools]') === null).toBe(phone);
      expect((await screen.findByTestId('downloads-speed')).closest('[data-page-tools]')).not.toBeNull();
      cleanup();
    }
  });

  it('Recent: on a phone the chips say how much there is, and Clear history stands beside them, named', async () => {
    atWidth(390);
    rpc.handlers['recent.list'] = () => [makeRecent('a', new Date().toISOString()), makeRecent('b', '2025-01-01T00:00:00Z')];
    rpc.handlers['positions.continueWatching'] = () => [];
    rpc.handlers['recent.clear'] = () => undefined;
    renderAt('/recent', [{ path: '/recent', element: <RecentPage /> }]);
    await screen.findAllByTestId('entry-row');
    expect(screen.getByRole('tab', { name: /Movies/ }).textContent).toContain('2');
    expect(within(screen.getByTestId('fake-header')).queryByRole('button', { name: 'Clear history' })).toBeNull();
    // The bin alone, with its words for a screen reader and in the tooltip.
    const clear = screen.getByRole('button', { name: 'Clear history' });
    expect(clear.getAttribute('title')).toBe('Clear history');
    expect(within(clear).getByText('Clear history').className).toContain('hidden');
    fireEvent.click(clear);
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear history' }));
    await waitFor(() => expect(rpc.callsOf('recent.clear')).toEqual([{}]));
  });

  it("Recent: the page's search is in the bar on a phone, and in the page's row of tools on a wider screen", async () => {
    rpc.handlers['recent.list'] = () => [makeRecent('a', new Date().toISOString())];
    rpc.handlers['positions.continueWatching'] = () => [];
    for (const phone of [true, false]) {
      atWidth(phone ? 390 : 1280);
      renderAt('/recent', [{ path: '/recent', element: <RecentPage /> }]);
      await screen.findAllByTestId('entry-row');
      expect(screen.queryAllByTestId('page-search')).toHaveLength(phone ? 1 : 0);
      expect(screen.queryAllByRole('searchbox', { name: 'Search history' })).toHaveLength(phone ? 0 : 1);
      cleanup();
    }
  });
});
