/** Loop 2 fixes on the library pages (L2-guide-library-*, L2-visual-*). */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RecordingFile } from '@/api/types';
import { useOutletScrollMemory } from '@/shell/scrollMemory';

import { splitPath } from '../components/FolderBar';
import { DownloadsPage } from '../pages/DownloadsPage';
import { MyVideoDetailPage } from '../pages/MyVideoDetailPage';
import { MyVideosPage } from '../pages/MyVideosPage';
import { scheduledSubtitle } from '../pages/ScheduledPage';
import { makeDownload } from './fixtures';
import { fakePlayer, installDomStubs, renderAt } from './harness';

const rpcMock = vi.hoisted(() => ({ current: null as null | ReturnType<typeof import('./harness')['createRpcMock']> }));

vi.mock('@/api/transport', () => {
  class RpcError extends Error {
    code = 'internal';
    static from(err: unknown) {
      return err instanceof RpcError ? err : Object.assign(new RpcError(String(err)), {});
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

function recording(over: Partial<RecordingFile> = {}): RecordingFile {
  return {
    id: 'r.r1.0',
    fileName: 'Alpha - Evening News - 2026-10-15 1800.ts',
    recordingId: 'r1',
    channelName: 'Alpha',
    title: 'Evening News',
    sizeBytes: 2_500_000,
    date: '2026-10-15T18:00:00Z',
    fileAvailable: true,
    status: 'completed',
    ...over,
  };
}

const movies = [
  makeDownload({ id: 1, status: 'completed', title: 'Heat', fileAvailable: true, completedAt: '2026-10-14T00:00:00Z' }),
  makeDownload({ id: 2, status: 'completed', title: 'Ronin', fileAvailable: true, completedAt: '2026-10-16T00:00:00Z' }),
];

beforeAll(installDomStubs);
beforeEach(() => {
  rpc.reset();
  rpc.handlers['sources.list'] = () => [];
  rpc.handlers['downloads.dir'] = () => ({ path: 'D:/Videos' });
  rpc.handlers['myvideos.list'] = () => movies;
  rpc.handlers['recordings.library'] = () => [];
  fakePlayer.usePlayerStore.setState({ source: undefined, positionSeconds: 0 });
  fakePlayer.played.length = 0;
});
afterEach(cleanup);

const libraryRoutes = [
  { path: '/my-videos', element: <MyVideosPage /> },
  { path: '/my-videos/:id', element: <MyVideoDetailPage /> },
];

/** The window's scroll and focus memory around the pages, which brings Back to its place. */
function Remembering({ children }: { children: ReactNode }) {
  useOutletScrollMemory();
  return children;
}

const linesOf = (list: HTMLElement) => within(list).getAllByRole('listitem').filter((row) => row.querySelector('[data-entry-key]'));
const videos = () => screen.findByTestId('my-videos-list');

describe('Back to My Videos lands on the opened line (L1-guide-library-13 carry-over)', () => {
  const remembering = libraryRoutes.map((r) => ({ ...r, element: <Remembering>{r.element}</Remembering> }));

  it('focuses the line that was opened, after the in-page Back', async () => {
    renderAt('/my-videos?filter=movies', remembering);
    const lines = linesOf(await videos());
    // Newest first: Ronin, then Heat. Open the second line, with the keyboard.
    expect(lines.map((l) => l.querySelector('[data-entry-key]')!.getAttribute('data-entry-key'))).toEqual(['m-2', 'm-1']);
    act(() => lines[1]!.focus());
    fireEvent.keyDown(lines[1]!, { key: 'Enter' });
    expect(await screen.findByTestId('play-offline')).toBeTruthy();
    fireEvent.click(await within(screen.getByTestId('fake-header')).findByRole('button', { name: 'Back' }));
    await waitFor(() => expect(document.activeElement?.getAttribute('href')).toBe('/my-videos/1'));
    // The opened line is the list's tab stop again.
    expect(linesOf(await videos())[1]!.tabIndex).toBe(0);
  });

  it('a fresh visit starts at the top with nothing focused', async () => {
    renderAt('/my-videos', remembering);
    const list = await videos();
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    expect(list.contains(document.activeElement)).toBe(false);
  });
});

describe('My Videos All includes recordings (L2-guide-library-8)', () => {
  it('lists and counts recording files in All, newest first, and plays one from its line', async () => {
    rpc.handlers['recordings.library'] = () => [recording()];
    rpc.handlers['recordings.playSource'] = () => ({ url: 'http://x/r.r1.0', kind: 'vod', title: 'Evening News' });
    renderAt('/my-videos', libraryRoutes);
    const list = await videos();
    // Recordings are TV: a part of their own above the movies, newest first in each.
    expect([...list.querySelectorAll('h2, [data-entry-key]')].map((el) => el.getAttribute('data-entry-key') ?? el.textContent)).toEqual(['Recordings', 'r-r.r1.0', 'Movies', 'm-2', 'm-1']);
    expect(screen.getByRole('tab', { name: /All/ }).textContent).toContain('3');
    expect(screen.getByRole('tab', { name: /Movies/ }).textContent).toContain('2');

    fireEvent.click(within(list).getAllByRole('button', { name: 'Play Evening News' })[0]!);
    await waitFor(() => expect(fakePlayer.played.map((s) => s.url)).toEqual(['http://x/r.r1.0']));
  });

  it('keeps recordings out of Movies, and a missing one counts under Missing', async () => {
    rpc.handlers['recordings.library'] = () => [recording({ fileAvailable: false })];
    renderAt('/my-videos?filter=movies', libraryRoutes);
    const list = await videos();
    expect(within(list).queryByTestId('recording-file')).toBeNull();
    expect(within(list).getAllByTestId('video-line')).toHaveLength(2);
    const missing = await screen.findByRole('tab', { name: /Missing/ });
    expect(missing.textContent).toContain('1');
  });

  it('shows only recordings in All when there are no downloads', async () => {
    rpc.handlers['myvideos.list'] = () => [];
    rpc.handlers['recordings.library'] = () => [recording()];
    renderAt('/my-videos', libraryRoutes);
    expect(linesOf(await videos())).toHaveLength(1);
    // One kind alone has one chip, which says what there is.
    expect(screen.getAllByRole('tab').map((c) => c.textContent)).toEqual(['Recordings1']);
  });

  it('shows the first four recordings above the movies, and the rest behind "See all"', async () => {
    rpc.handlers['recordings.library'] = () => Array.from({ length: 6 }, (_, i) => recording({ id: `f${i}`, title: `News ${i}` }));
    renderAt('/my-videos', libraryRoutes);
    const list = await videos();
    expect(within(list).getAllByTestId('recording-file')).toHaveLength(4);
    fireEvent.click(within(list).getByRole('link', { name: 'See all' }));
    await waitFor(() => expect(within(screen.getByTestId('my-videos-list')).getAllByTestId('recording-file')).toHaveLength(6));
    expect(screen.queryByTestId('video-line')).toBeNull();
    expect(screen.getByRole('tab', { name: /Recordings/ }).getAttribute('aria-selected')).toBe('true');
  });

  it("names a recording's channel as the other library lines do, and dates it without this year (v-vod-07)", async () => {
    rpc.handlers['myvideos.list'] = () => [];
    const thisYear = new Date();
    thisYear.setMonth(0, 5);
    thisYear.setHours(16, 12, 0, 0);
    rpc.handlers['recordings.library'] = () => [
      recording({ channelName: 'UK| BBC One News HD', date: thisYear.toISOString() }),
      recording({ id: 'r.r1.1', channelName: 'Alpha', date: '2024-03-02T18:00:00Z' }),
    ];
    renderAt('/my-videos', libraryRoutes);
    const [recent, old] = await within(await videos()).findAllByTestId('recording-file');
    // The provider's "UK|" follows the name.
    expect(recent!.textContent).toContain('BBC One News HD (UK)');
    expect(recent!.textContent).not.toContain(String(thisYear.getFullYear()));
    expect(recent!.textContent).toContain('Jan 5');
    expect(old!.textContent).toContain('2024');
  });
});

describe('Pause and Resume answer at once (L2-guide-library-11)', () => {
  it('flips the row before the call returns and refetches only the list', async () => {
    let status: 'downloading' | 'paused' = 'downloading';
    rpc.handlers['downloads.list'] = () => [makeDownload({ id: 5, status, title: 'Big', totalBytes: 100, bytesDownloaded: 10 })];
    let release!: () => void;
    rpc.handlers['downloads.pause'] = () =>
      new Promise<null>((r) => {
        release = () => {
          status = 'paused';
          r(null);
        };
      });
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);
    const row = await screen.findByTestId('download-row');
    await waitFor(() => expect(rpc.callsOf('downloads.dir')).toHaveLength(1));
    const listCalls = rpc.callsOf('downloads.list').length;

    fireEvent.click(within(row).getByRole('button', { name: 'Pause Big' }));
    await waitFor(() => expect(screen.getByTestId('download-row').dataset['status']).toBe('paused'));
    expect(within(screen.getByTestId('download-row')).getByRole('button', { name: 'Resume Big' })).toBeTruthy();
    expect(rpc.callsOf('downloads.pause')).toHaveLength(1);

    release();
    await waitFor(() => expect(rpc.callsOf('downloads.list').length).toBe(listCalls + 1));
    expect(rpc.callsOf('downloads.dir')).toHaveLength(1);
    expect(rpc.callsOf('myvideos.list')).toHaveLength(0);
    expect(screen.getByTestId('download-row').dataset['status']).toBe('paused');
  });

  it('puts the row back when the call fails', async () => {
    rpc.handlers['downloads.list'] = () => [makeDownload({ id: 6, status: 'paused', title: 'Gone' })];
    rpc.handlers['downloads.resume'] = () => {
      throw new Error('boom');
    };
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);
    const row = await screen.findByTestId('download-row');
    fireEvent.click(within(row).getByRole('button', { name: 'Resume Gone' }));
    await waitFor(() => expect(rpc.callsOf('downloads.resume')).toHaveLength(1));
    await waitFor(() => expect(screen.getByTestId('download-row').dataset['status']).toBe('paused'));
  });
});

describe('Scheduled header counts (L2-guide-library-13)', () => {
  const t = (key: string, vars?: Record<string, unknown>) =>
    key === 'scheduledSummaryNow' ? `${String(vars?.['count'])} recording in progress` : `${String(vars?.['count'])} items coming up`;
  const subtitle = (now: number, upcoming: number) => scheduledSubtitle({ now, upcoming, lang: 'en', t }).replace(/[⁨⁩]/g, '');

  it('does not count a running recording as coming up', () => {
    expect(subtitle(1, 4)).toBe('1 recording in progress, 4 items coming up');
    expect(subtitle(0, 4)).toBe('4 items coming up');
    expect(subtitle(1, 0)).toBe('1 recording in progress');
    expect(subtitle(0, 0)).toBe('0 items coming up');
  });
});

describe('Downloads folder bar (L2-guide-library-14)', () => {
  it('splits a path before its last folder, for a middle cut', () => {
    expect(splitPath('C:\\Users\\aideo\\Videos\\Tsrust IPTV')).toEqual({ head: 'C:\\Users\\aideo\\Videos\\', tail: 'Tsrust IPTV' });
    expect(splitPath('/home/me/Videos/')).toEqual({ head: '/home/me/', tail: 'Videos' });
    expect(splitPath('Videos')).toEqual({ head: '', tail: 'Videos' });
  });

  it('shows the full path in a tooltip, and says how much waits by the heading alone', async () => {
    rpc.handlers['downloads.dir'] = () => ({ path: 'D:\\Media\\Downloads\\Tsrust' });
    rpc.handlers['downloads.list'] = () => [makeDownload({ id: 7, status: 'queued' }), makeDownload({ id: 8, status: 'paused' })];
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);
    const dir = await screen.findByTestId('downloads-dir');
    // In a browser the tooltip adds that the folder is on the server.
    expect(dir.getAttribute('title')?.split('\n')[0]).toBe('D:\\Media\\Downloads\\Tsrust');
    expect((await screen.findByRole('heading', { name: /^Queue/ })).textContent).toBe('Queue2');
    expect(screen.queryByTestId('page-subtitle')).toBeNull();
  });
});
