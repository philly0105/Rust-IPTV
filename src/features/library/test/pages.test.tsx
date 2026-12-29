import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_SETTINGS, type DownloadStatus, type Settings, type Source } from '@/api/types';
import live from '@/i18n/en/live.json';

import { DownloadsPage } from '../pages/DownloadsPage';
import { FavoritesPage } from '../pages/FavoritesPage';
import { MyVideoDetailPage } from '../pages/MyVideoDetailPage';
import { MyVideosPage } from '../pages/MyVideosPage';
import { RecentPage } from '../pages/RecentPage';
import { stopTrackingDownloadPosition } from '../lib/positionSync';
import { makeDownload, makeEpisode, makeFavorite, makePosition, makeRecent } from './fixtures';
import { fakePlayer, favoritesAsLines, i18n, installDomStubs, menuWords, openLineMenu, renderAt } from './harness';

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

const sources: Partial<Source>[] = [
  { id: 'src1', kind: 'xtream', name: 'Home portal' },
  { id: 'src2', kind: 'm3u', name: 'Backup list' },
];

beforeAll(() => {
  installDomStubs();
  // The quality filter's note on the empty pages is in Live TV's strings.
  i18n.addResourceBundle('en', 'live', live);
});
beforeEach(() => {
  rpc.reset();
  rpc.handlers['sources.list'] = () => sources;
  rpc.handlers['downloads.dir'] = () => ({ path: 'D:/Videos' });
  rpc.handlers['settings.get'] = () => ({ downloadRateLimitBps: 1024 * 1024 });
  fakePlayer.usePlayerStore.setState({ source: undefined, positionSeconds: 0 });
  fakePlayer.played.length = 0;
  fakePlayer.items.length = 0;
  localStorage.clear();
});
afterEach(() => {
  stopTrackingDownloadPosition();
  cleanup();
});

describe('DownloadsPage', () => {
  const statuses: DownloadStatus[] = ['queued', 'downloading', 'paused', 'completed', 'failed', 'canceled'];
  const list = statuses.map((status, i) =>
    makeDownload({
      id: 10 + i,
      status,
      title: `Title ${status}`,
      bytesDownloaded: status === 'downloading' ? 500 : 0,
      totalBytes: 1000,
      ...(status === 'failed' ? { errorMessage: 'HTTP 403' } : {}),
    }),
  );

  it('renders one queue row per unfinished status with its actions', async () => {
    rpc.handlers['downloads.list'] = () => list;
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);

    const rows = await screen.findAllByTestId('download-row');
    expect(rows.map((r) => r.dataset['status'])).toEqual(['queued', 'downloading', 'paused', 'canceled', 'failed']);
    // One action in words on the line, the rest in its menu.
    const actions = async (status: string) => {
      const buttons = within(rows.find((r) => r.dataset['status'] === status)!).getAllByRole('button').map((b) => b.dataset['action']);
      await openLineMenu(`Title ${status}`);
      const menu = menuWords();
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
      return [buttons, menu];
    };
    expect(await actions('downloading')).toEqual([['pause', 'menu'], ['Speed details', 'Download speed', 'Cancel download']]);
    expect(await actions('queued')).toEqual([['pause', 'menu'], ['Download speed', 'Cancel download', 'Download next']]);
    expect(await actions('paused')).toEqual([['resume', 'menu'], ['Download speed', 'Remove']]);
    expect(await actions('failed')).toEqual([['retry', 'menu'], ['Remove']]);
    expect(await actions('canceled')).toEqual([['retry', 'menu'], ['Remove']]);
    expect(screen.getByText('Queue')).toBeTruthy();
    expect(screen.getByText('Needs attention')).toBeTruthy();
    expect(screen.getByText('HTTP 403')).toBeTruthy();
    // The finished one is listed under the queue, not as a transfer.
    expect(within(screen.getByTestId('finished-row')).getByText('Title completed')).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: 'Download progress for Title downloading' })).toBeTruthy();
  });

  it('edits the global default and each download can override it or inherit again', async () => {
    const mib = 1024 * 1024;
    let globalLimit = mib;
    let download = makeDownload({ id: 51, title: 'News', status: 'paused' });
    rpc.handlers['downloads.list'] = () => [download];
    rpc.handlers['settings.get'] = () => ({ downloadRateLimitBps: globalLimit });
    rpc.handlers['settings.update'] = (args) => {
      globalLimit = (args as { patch: { downloadRateLimitBps: number } }).patch.downloadRateLimitBps;
      return { downloadRateLimitBps: globalLimit };
    };
    rpc.handlers['downloads.setRateLimit'] = (args) => {
      download = { ...download, rateLimitBps: (args as { bytesPerSecond: number | null }).bytesPerSecond ?? undefined };
    };
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);
    fireEvent.click(await screen.findByRole('button', { name: 'Default speed: 1 MB/s' }));
    // 1 MB/s is a preset; any other number is Custom.
    expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('1');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'custom' } });
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '2.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(rpc.callsOf('settings.update')).toEqual([{ patch: { downloadRateLimitBps: 2.5 * mib } }]));
    const openRow = async () => {
      await openLineMenu('News');
      fireEvent.click(screen.getByRole('menuitem', { name: 'Download speed' }));
      await screen.findByRole('dialog');
    };
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // The default is not repeated on the row; its menu says it.
    await openLineMenu('News');
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Download speed' }).textContent).toContain('Default: 2.5 MB/s'));
    expect(screen.queryByTestId('download-speed-limit')).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Download speed' }));
    await screen.findByRole('dialog');
    expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('default');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'custom' } });
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(rpc.callsOf('downloads.setRateLimit')).toEqual([{ id: 51, bytesPerSecond: 4 * mib }]);
    // A limit of its own shows on the row.
    expect((await screen.findByTestId('download-speed-limit')).textContent).toContain('4 MB/s');
    await openRow();
    expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('custom');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(rpc.callsOf('downloads.setRateLimit').at(-1)).toEqual({ id: 51, bytesPerSecond: 10 * mib });
    await openRow();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'unlimited' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(rpc.callsOf('downloads.setRateLimit').at(-1)).toEqual({ id: 51, bytesPerSecond: 0 });
    await openRow();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'default' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(rpc.callsOf('downloads.setRateLimit').at(-1)).toEqual({ id: 51, bytesPerSecond: null });
    await waitFor(() => expect(screen.queryByTestId('download-speed-limit')).toBeNull());
  });

  it('rejects invalid speeds and keeps the editor open when saving fails', async () => {
    rpc.handlers['downloads.list'] = () => [makeDownload({ title: 'News', status: 'paused' })];
    rpc.handlers['downloads.setRateLimit'] = () => { throw new Error('Could not save speed'); };
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);
    await openLineMenu('News');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Download speed' }));
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'custom' } });
    for (const value of ['0', '-1', '1025', '']) {
      fireEvent.change(screen.getByRole('spinbutton'), { target: { value } });
      expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
    }
    expect(rpc.callsOf('downloads.setRateLimit')).toEqual([]);
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(rpc.callsOf('downloads.setRateLimit')).toHaveLength(1));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect((screen.getByRole('spinbutton') as HTMLInputElement).value).toBe('3');
  });

  it('pauses every running row at once, then resumes every paused one', async () => {
    let rows = [
      makeDownload({ id: 61, title: 'One', status: 'downloading' }),
      makeDownload({ id: 62, title: 'Two', status: 'queued' }),
      makeDownload({ id: 63, title: 'Three', status: 'failed' }),
    ];
    rpc.handlers['downloads.list'] = () => rows;
    rpc.handlers['downloads.pause'] = (args) => {
      rows = rows.map((d) => (d.id === (args as { id: number }).id ? { ...d, status: 'paused' } : d));
    };
    rpc.handlers['downloads.resume'] = () => undefined;
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);
    fireEvent.click(await screen.findByRole('button', { name: 'Pause all' }));
    await waitFor(() => expect(rpc.callsOf('downloads.pause').map((a) => (a as { id: number }).id).sort()).toEqual([61, 62]));
    fireEvent.click(await screen.findByRole('button', { name: 'Resume all' }));
    await waitFor(() => expect(rpc.callsOf('downloads.resume').map((a) => (a as { id: number }).id).sort()).toEqual([61, 62]));
  });

  it('calls the matching rpc for row actions', async () => {
    rpc.handlers['downloads.list'] = () => list;
    rpc.handlers['downloads.pause'] = () => undefined;
    rpc.handlers['downloads.retry'] = () => undefined;
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);

    fireEvent.click(await screen.findByRole('button', { name: 'Pause Title downloading' }));
    await waitFor(() => expect(rpc.callsOf('downloads.pause')).toEqual([{ id: 11 }]));
    fireEvent.click(screen.getByRole('button', { name: 'Retry Title failed' }));
    await waitFor(() => expect(rpc.callsOf('downloads.retry')).toEqual([{ id: 14 }]));
  });

  it('moves a queued row to the front of the queue with Download next', async () => {
    rpc.handlers['downloads.list'] = () => list;
    rpc.handlers['downloads.prioritize'] = () => undefined;
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);

    await openLineMenu('Title queued');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Download next' }));
    await waitFor(() => expect(rpc.callsOf('downloads.prioritize')).toEqual([{ id: 10 }]));
  });

  it('watches a catch-up stream while its download continues', async () => {
    const d = makeDownload({
      id: 31,
      ref: { sourceId: 'src1', contentType: 'live', itemId: '3307' },
      episodeId: 'catchup:2026-10-18T20:00:00Z',
      title: 'Channel 1',
      subtitle: 'Evening news · Sun 18 Oct 8:00 PM',
      status: 'downloading',
      durationSeconds: 1800,
      positionSeconds: 300,
    });
    rpc.handlers['downloads.list'] = () => [d];
    rpc.handlers['downloads.playSource'] = () => ({
      url: 'http://provider.test/timeshift/1.ts', kind: 'direct', title: d.title,
      headers: { userAgent: 'Test' }, ref: d.ref, isLive: false, isRadio: false,
    });
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);
    await openLineMenu('Evening news');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Watch while downloading' }));
    await waitFor(() => expect(rpc.callsOf('downloads.playSource')).toEqual([{ id: 31 }]));
    expect(fakePlayer.played.at(-1)).toMatchObject({
      url: 'http://provider.test/timeshift/1.ts',
      headers: { userAgent: 'Test' },
      durationSeconds: 1800,
      catchupProgramStart: '2026-10-18T20:00:00Z',
      resumeSeconds: 300,
      subtitle: 'Evening news',
    });
    // An archived programme is named by the programme, not its channel (four would all read "Channel 1").
    expect(screen.getByRole('button', { name: 'Pause Evening news' })).toBeTruthy();
    expect(screen.getByTestId('download-row').textContent).toContain('Channel 1 · Sun 18 Oct 8:00 PM');
  });

  it('offers Try again on a retryable failure and re-issues the command', async () => {
    const { useToastStore } = await import('@/ui');
    const { RpcError } = await import('@/api/transport');
    useToastStore.getState().clear();
    rpc.handlers['downloads.list'] = () => list;
    let attempts = 0;
    rpc.handlers['downloads.pause'] = () => {
      attempts += 1;
      if (attempts === 1) throw Object.assign(new RpcError('timeout', 'timed out'), { code: 'timeout', retryable: true });
      return undefined;
    };
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);
    fireEvent.click(await screen.findByRole('button', { name: 'Pause Title downloading' }));
    await waitFor(() => expect(useToastStore.getState().toasts).toHaveLength(1));
    const toast = useToastStore.getState().toasts[0]!;
    expect(toast.action?.label).toBe('Try again');
    toast.action!.onClick();
    await waitFor(() => expect(rpc.callsOf('downloads.pause')).toEqual([{ id: 11 }, { id: 11 }]));
  });

  it('shows no Try again when the failure is not retryable', async () => {
    const { useToastStore } = await import('@/ui');
    const { RpcError } = await import('@/api/transport');
    useToastStore.getState().clear();
    rpc.handlers['downloads.list'] = () => list;
    rpc.handlers['downloads.pause'] = () => {
      throw Object.assign(new RpcError('invalid', 'bad'), { code: 'invalid', retryable: false });
    };
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);
    fireEvent.click(await screen.findByRole('button', { name: 'Pause Title downloading' }));
    await waitFor(() => expect(useToastStore.getState().toasts).toHaveLength(1));
    expect(useToastStore.getState().toasts[0]!.action).toBeUndefined();
  });

  it('confirms before canceling a partial download', async () => {
    rpc.handlers['downloads.list'] = () => list;
    rpc.handlers['downloads.cancel'] = () => undefined;
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);

    await openLineMenu('Title downloading');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Cancel download' }));
    expect(rpc.callsOf('downloads.cancel')).toEqual([]);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel download' }));
    await waitFor(() => expect(rpc.callsOf('downloads.cancel')).toEqual([{ id: 11 }]));
  });

  it('offers to delete the partial file of an unfinished download and sends the choice', async () => {
    const paused = makeDownload({ id: 30, status: 'paused', title: 'Half done', bytesDownloaded: 400, totalBytes: 1000 });
    rpc.handlers['downloads.list'] = () => [paused];
    rpc.handlers['downloads.remove'] = () => undefined;
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);

    await openLineMenu('Half done');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));
    const toggle = await screen.findByRole('switch', { name: 'Delete the partial file' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText('Frees the disk space. When off, the partial file stays in the downloads folder.')).toBeTruthy();
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(rpc.callsOf('downloads.remove')).toEqual([{ id: 30, deleteFile: false }]));
  });

  it('hides the partial-file toggle once the download has finished and keeps the finished file', async () => {
    const { invalidate } = await import('@/api/query');
    const paused = makeDownload({ id: 31, status: 'paused', title: 'Almost', bytesDownloaded: 900, totalBytes: 1000 });
    let current = paused;
    rpc.handlers['downloads.list'] = () => [current];
    rpc.handlers['downloads.remove'] = () => undefined;
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);

    await openLineMenu('Almost');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));
    expect(await screen.findByRole('switch', { name: 'Delete the partial file' })).toBeTruthy();
    // Resumed elsewhere and finished while the dialog was open.
    current = { ...paused, status: 'completed', bytesDownloaded: 1000 };
    await invalidate('downloads.');
    await waitFor(() => expect(screen.queryByRole('switch', { name: 'Delete the partial file' })).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(rpc.callsOf('downloads.remove')).toEqual([{ id: 31, deleteFile: false }]));
  });

  it('shows the full error of a failed download in a tooltip', async () => {
    const long = 'HTTP 403 Forbidden: the provider refused this title because the account has reached its connection limit';
    rpc.handlers['downloads.list'] = () => [makeDownload({ id: 32, status: 'failed', title: 'Blocked', errorMessage: long })];
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);

    const detail = within(await screen.findByTestId('download-row')).getByTestId('download-detail');
    expect(detail.textContent).toBe(long);
    expect(detail.getAttribute('title')).toBe(long);
  });

  it('points an empty queue with nothing saved at the catalogue, where downloads start', async () => {
    rpc.handlers['downloads.list'] = () => [];
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);
    expect(await screen.findByText('Nothing is downloading')).toBeTruthy();
    const browse = await screen.findByRole('link', { name: 'Browse movies' });
    expect(browse.getAttribute('href')).toBe(`/s/${sources[0]!.id}/movies`);
  });

  it('opens the first source whose Movies the rail shows, then one with series, then the channels', async () => {
    rpc.handlers['downloads.list'] = () => [];
    // A live-only playlist comes first: the rail has no Movies for it, so the link passes it by.
    const liveOnly = { id: 'live-only', kind: 'm3u', name: 'Live only', movieCount: 0, seriesCount: 0 };
    rpc.handlers['sources.list'] = () => [liveOnly, { id: 'vod', kind: 'm3u', name: 'VOD', movieCount: 12, seriesCount: 3 }];
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);
    expect((await screen.findByRole('link', { name: 'Browse movies' })).getAttribute('href')).toBe('/s/vod/movies');
    cleanup();

    rpc.handlers['sources.list'] = () => [liveOnly, { id: 'shows', kind: 'm3u', name: 'Shows', movieCount: 0, seriesCount: 4 }];
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);
    expect((await screen.findByRole('link', { name: 'Browse shows' })).getAttribute('href')).toBe('/s/shows/series');
    cleanup();

    rpc.handlers['sources.list'] = () => [liveOnly];
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);
    expect((await screen.findByRole('link', { name: 'Browse channels' })).getAttribute('href')).toBe('/s/live-only/live');
    expect(screen.queryByRole('link', { name: 'Browse movies' })).toBeNull();
  });

  it('offers no way in until the sources load, so a deep link never flashes Add a source', async () => {
    rpc.handlers['downloads.list'] = () => [];
    let answer!: (v: unknown) => void;
    rpc.handlers['sources.list'] = () => new Promise((resolve) => (answer = resolve));
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);
    expect(await screen.findByText('Nothing is downloading')).toBeTruthy();
    expect(screen.queryByTestId('library-empty-add-source')).toBeNull();
    expect(screen.queryByTestId('library-empty-movies')).toBeNull();
    answer(sources);
    expect((await screen.findByRole('link', { name: 'Browse movies' })).getAttribute('href')).toBe(`/s/${sources[0]!.id}/movies`);
  });

  it('with no sources, says to add one first, like every other empty page (sources-onboarding-15)', async () => {
    rpc.handlers['downloads.list'] = () => [];
    rpc.handlers['sources.list'] = () => [];
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);
    expect(await screen.findByText(/^Add a source first\. Then use the download button/)).toBeTruthy();
    expect(await screen.findByTestId('library-empty-add-source')).toBeTruthy();
  });

  it('keeps a finished download on the page with Play and its page in My videos', async () => {
    rpc.handlers['downloads.list'] = () => [
      makeDownload({ id: 21, status: 'completed', title: 'Heat', totalBytes: 2048, fileAvailable: true, completedAt: '2026-10-02T00:00:00Z', fileName: 'Heat (1995).mkv', filePath: 'D:\\Videos\\Heat (1995).mkv' }),
      makeDownload({ id: 22, status: 'completed', title: 'Ronin', fileAvailable: false, completedAt: '2026-10-03T00:00:00Z' }),
    ];
    rpc.handlers['myvideos.playSource'] = () => ({ url: 'file:///heat.mkv', kind: 'file' });
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);
    const rows = await screen.findAllByTestId('finished-row');
    expect(screen.queryByText('Nothing is downloading')).toBeNull();
    expect(screen.getByText('Recently finished')).toBeTruthy();
    // Newest first; a file that is gone offers to download it again instead of Play.
    expect(rows.map((r) => r.dataset['entryKey'])).toEqual(['d-22', 'd-21']);
    expect(within(rows[0]!).getByText('File missing')).toBeTruthy();
    fireEvent.click(within(rows[0]!).getByRole('button', { name: 'Download Ronin again' }));
    await waitFor(() => expect(rpc.callsOf('downloads.retry')).toEqual([{ id: 22 }]));
    // The file to look for, with its full path in the tooltip (walkthrough-13).
    const file = within(rows[1]!).getByTestId('finished-file');
    expect(file.textContent).toBe('Heat (1995).mkv');
    expect(file.getAttribute('title')).toBe('D:\\Videos\\Heat (1995).mkv');
    expect(within(rows[0]!).queryByTestId('finished-file')).toBeNull();
    expect(within(rows[1]!).getByRole('link', { name: 'Show Heat in My videos' }).getAttribute('href')).toBe('/my-videos/21');
    fireEvent.click(within(rows[1]!).getByRole('button', { name: 'Play Heat' }));
    await waitFor(() => expect(rpc.callsOf('myvideos.playSource')).toEqual([{ id: 21 }]));
  });

  it('shows the error state', async () => {
    rpc.handlers['downloads.list'] = () => {
      throw new Error('boom');
    };
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.queryByTestId('download-row')).toBeNull();
  });
});

const library = [
  makeDownload({ id: 1, status: 'completed', title: 'Heat', completedAt: '2026-10-01T00:00:00Z', totalBytes: 2048, fileAvailable: true }),
  makeEpisode('s1', 'Severance', 'S01E02 Half Loop', { id: 2, completedAt: '2026-10-03T00:00:00Z' }),
  makeEpisode('s1', 'Severance', 'S01E01 Good News', { id: 3, completedAt: '2026-10-02T00:00:00Z' }),
];

describe('MyVideosPage', () => {
  it('has a line for a movie and one for a show with its episodes', async () => {
    rpc.handlers['myvideos.list'] = () => library;
    rpc.handlers['recordings.library'] = () => [];
    renderAt('/my-videos', [{ path: '/my-videos', element: <MyVideosPage /> }]);
    const lines = await screen.findAllByTestId('video-line');
    expect(lines.map((c) => c.dataset['contentType'])).toEqual(['series', 'movie']);
    expect(lines[0]!.textContent).toContain('2 episodes');
    expect(within(lines[0]!).getByRole('link').getAttribute('href')).toBe('/my-videos/2');
  });

  it('plays a title from its line, a show from the episode that was begun, and fetches again what is gone', async () => {
    rpc.handlers['myvideos.list'] = () => [
      makeEpisode('s1', 'Severance', 'S01E01 Good News', { id: 3 }),
      makeEpisode('s1', 'Severance', 'S01E02 Half Loop', { id: 2, positionSeconds: 600, durationSeconds: 3000 }),
      makeDownload({ id: 1, status: 'completed', title: 'Heat', fileAvailable: false }),
    ];
    rpc.handlers['recordings.library'] = () => [];
    rpc.handlers['myvideos.playSource'] = (args) => ({ url: `file:///${(args as { id: number }).id}.mkv`, kind: 'file' });
    rpc.handlers['downloads.retry'] = () => undefined;
    renderAt('/my-videos', [{ path: '/my-videos', element: <MyVideosPage /> }]);
    const resume = await screen.findByRole('button', { name: 'Continue Severance at 10:00' });
    expect(resume.closest('[data-testid="video-line"]')!.textContent).toContain('S01E02 · 40m left');
    fireEvent.click(resume);
    await waitFor(() => expect(fakePlayer.played.map((s) => [s.url, s.resumeSeconds])).toEqual([['file:///2.mkv', 600]]));
    fireEvent.click(screen.getByRole('button', { name: 'Download Heat again' }));
    await waitFor(() => expect(rpc.callsOf('downloads.retry')).toEqual([{ id: 1 }]));
  });

  it('shows the empty state, pointing at the catalogue where downloads start, with no page search', async () => {
    rpc.handlers['myvideos.list'] = () => [];
    rpc.handlers['recordings.library'] = () => [];
    renderAt('/my-videos', [{ path: '/my-videos', element: <MyVideosPage /> }]);
    expect(await screen.findByText('No offline videos yet')).toBeTruthy();
    const browse = await screen.findByRole('link', { name: 'Browse movies' });
    expect(browse.getAttribute('href')).toBe(`/s/${sources[0]!.id}/movies`);
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('leads an empty library to the queue while a download is paused or failed', async () => {
    rpc.handlers['myvideos.list'] = () => [];
    rpc.handlers['recordings.library'] = () => [];
    for (const status of ['paused', 'failed'] as const) {
      rpc.handlers['downloads.list'] = () => [makeDownload({ id: 40, status, title: 'Waiting' })];
      renderAt('/my-videos', [{ path: '/my-videos', element: <MyVideosPage /> }]);
      expect(await screen.findByText('No offline videos yet')).toBeTruthy();
      expect((await screen.findByRole('link', { name: 'Open download queue' })).getAttribute('href')).toBe('/downloads');
      expect(screen.queryByRole('link', { name: 'Browse movies' })).toBeNull();
      cleanup();
    }
  });

  it('has a search once something is offline, which looks through the episodes too', async () => {
    rpc.handlers['myvideos.list'] = () => library;
    rpc.handlers['recordings.library'] = () => [];
    renderAt('/my-videos', [{ path: '/my-videos', element: <MyVideosPage /> }]);
    await screen.findAllByTestId('video-line');
    const field = screen.getByRole('searchbox', { name: 'Search My videos' });
    fireEvent.change(field, { target: { value: 'half' } });
    await waitFor(() => expect(screen.getAllByTestId('video-line').map((l) => l.dataset['contentType'])).toEqual(['series']));
    fireEvent.change(field, { target: { value: 'nothing like it' } });
    fireEvent.click(await screen.findByTestId('library-clear-search'));
    expect(await screen.findAllByTestId('video-line')).toHaveLength(2);
  });
});

describe('MyVideoDetailPage', () => {
  it('lists the episodes, and says which one plays', async () => {
    rpc.handlers['myvideos.list'] = () => library;
    rpc.handlers['myvideos.playSource'] = (args) => {
      const d = library.find((x) => x.id === (args as { id: number }).id)!;
      return { url: 'file:///severance-1.mkv', kind: 'file', ref: d.ref, episodeId: d.episodeId };
    };
    renderAt('/my-videos/2', [{ path: '/my-videos/:id', element: <MyVideoDetailPage /> }]);

    const rows = await screen.findAllByTestId('episode-row');
    expect(rows).toHaveLength(2);
    expect(screen.getByText('Season 1')).toBeTruthy();
    const play = screen.getByTestId('play-offline');
    fireEvent.click(play);

    await waitFor(() => expect(rpc.callsOf('myvideos.playSource')).toHaveLength(1));
    // It plays in the picture of the page; the main button gives it the window.
    await waitFor(() => expect(play.textContent).toBe('Full window'));
    const playing = screen.getAllByTestId('episode-row').filter((r) => within(r).queryByText('Now playing'));
    expect(playing.map((r) => within(r).getByTestId('line-title').textContent)).toEqual(['Half Loop']);
    expect(fakePlayer.played[0]).toMatchObject({ url: 'file:///severance-1.mkv', title: 'Severance' });
  });

  it('shows not found for an unknown id', async () => {
    rpc.handlers['myvideos.list'] = () => library;
    renderAt('/my-videos/99', [{ path: '/my-videos/:id', element: <MyVideoDetailPage /> }]);
    expect(await screen.findByText('This video is not in My videos')).toBeTruthy();
  });
});

describe('FavoritesPage', () => {
  const favs = [makeFavorite('live', 'c1', 0), makeFavorite('movie', 'v1', 1), makeFavorite('movie', 'v2', 2, 'src2'), makeFavorite('series', 's1', 3)];

  it('has a search only with favorites to search; empty, it shows the heart and no search', async () => {
    rpc.handlers['favorites.list'] = () => [];
    renderAt('/favorites', [{ path: '/favorites', element: <FavoritesPage /> }]);
    expect(await screen.findByText('No favorites yet')).toBeTruthy();
    expect(screen.queryByRole('searchbox')).toBeNull();
    // One icon per idea: a favourite is the rail's heart, and the copy under it no longer says "Star".
    expect(document.querySelector('svg.lucide-heart')).toBeTruthy();
    // It says how to add one, and where a movie for later goes instead (library-01, library-11).
    expect(screen.getByText(/Press the heart on a channel or on a title's page, or S on a channel in Live TV/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'My List' }).getAttribute('href')).toBe('/my-list');
    cleanup();

    rpc.handlers['favorites.list'] = () => favs;
    renderAt('/favorites', [{ path: '/favorites', element: <FavoritesPage /> }]);
    await screen.findByTestId('channel-tile');
    expect(screen.getByRole('searchbox', { name: 'Search favorites' })).toBeTruthy();
  });

  it("groups entries and reorders from a line's menu (every source)", async () => {
    favoritesAsLines();
    rpc.handlers['favorites.list'] = () => favs;
    rpc.handlers['favorites.reorder'] = () => undefined;
    renderAt('/favorites', [{ path: '/favorites', element: <FavoritesPage /> }]);

    expect((await screen.findAllByRole('heading', { level: 2 })).map((h) => h.textContent)).toEqual(['Channels', 'Movies', 'Shows']);
    const rows = screen.getAllByTestId('entry-row');
    expect(rows).toHaveLength(4);
    expect(rows.map((r) => /Backup list|Home portal/.exec(r.textContent ?? '')?.[0])).toEqual(['Home portal', 'Home portal', 'Backup list', 'Home portal']);
    fireEvent.click(screen.getByRole('button', { name: 'Actions for movie v2' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Move up' }));

    await waitFor(() => expect(rpc.callsOf('favorites.reorder')).toHaveLength(1));
    expect(rpc.callsOf('favorites.reorder')[0]).toEqual({ refs: [favs[0]!.ref, favs[2]!.ref, favs[1]!.ref, favs[3]!.ref] });
  });

  it('passes sourceId on the per-source page', async () => {
    favoritesAsLines();
    const own = favs.filter((f) => f.ref.sourceId === 'src1');
    rpc.handlers['favorites.list'] = () => own;
    renderAt('/s/src1/favorites', [{ path: '/s/:sourceId/favorites', element: <FavoritesPage /> }]);

    expect(await screen.findAllByTestId('entry-row')).toHaveLength(3);
    expect(rpc.callsOf('favorites.list')[0]).toEqual({ sourceId: 'src1' });
    expect(await screen.findByRole('heading', { name: 'Favorites in Home portal' })).toBeTruthy();
  });

  it('a channel played from the page zaps through the page favorites (F-FAVORITES-ZAP)', async () => {
    const own = favs.filter((f) => f.ref.sourceId === 'src1');
    rpc.handlers['favorites.list'] = () => own;
    renderAt('/s/src1/favorites', [{ path: '/s/:sourceId/favorites', element: <FavoritesPage /> }]);
    const tile = await screen.findByTestId('channel-tile');
    // The fake player does not change what plays: say the channel is playing once asked.
    fakePlayer.usePlayerStore.setState({ source: { url: 'u', kind: 'hls', title: 't', isLive: true, isRadio: false, ref: favs[0]!.ref } });
    fireEvent.click(within(tile).getByText('live c1'));
    await waitFor(() => expect(fakePlayer.items).toHaveLength(1));
    await waitFor(() =>
      expect((fakePlayer.usePlayerStore.getState() as { zapContext?: unknown }).zapContext).toEqual({ sourceId: 'src1', favorites: { sourceId: 'src1' } }),
    );
  });

  it('shows the empty state', async () => {
    rpc.handlers['favorites.list'] = () => [];
    renderAt('/favorites', [{ path: '/favorites', element: <FavoritesPage /> }]);
    expect(await screen.findByText('No favorites yet')).toBeTruthy();
    expect(screen.queryByTestId('live-quality-note')).toBeNull();
  });

  it('empty while the quality filter is on, says it may be hiding channels and offers every quality again', async () => {
    let stored: Settings = { ...DEFAULT_SETTINGS, liveMinQuality: 'fhd' };
    rpc.handlers['settings.get'] = () => stored;
    rpc.handlers['settings.update'] = (a) => (stored = { ...stored, ...(a as { patch: Partial<Settings> }).patch });
    // As the core: the one favorite is a channel the filter hides.
    rpc.handlers['favorites.list'] = () => (stored.liveMinQuality ? [] : [favs[0]!]);
    renderAt('/favorites', [{ path: '/favorites', element: <FavoritesPage /> }]);
    expect(await screen.findByText('No favorites yet')).toBeTruthy();
    const note = await screen.findByTestId('live-quality-note');
    expect(within(note).getByText('The Live TV quality filter may be hiding channels.')).toBeTruthy();

    fireEvent.click(within(note).getByRole('button', { name: 'Show all qualities' }));
    expect(await screen.findAllByTestId('channel-tile')).toHaveLength(1);
    expect(rpc.callsOf('settings.update')).toEqual([{ patch: { liveMinQuality: null } }]);
  });
});

describe('RecentPage', () => {
  const lineOf = (el: HTMLElement) => el.closest<HTMLElement>('[data-testid="entry-row"]')!;
  /** How much of its title a line's bar says was watched, in percent. */
  const watched = (row: HTMLElement) => row.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow');

  it('renders history, a title stopped part way once with its progress, and clears it', async () => {
    const p1 = makePosition('p1', 600, 2400);
    rpc.handlers['recent.list'] = () => [
      makeRecent('a', new Date().toISOString()),
      { ref: p1.ref, viewedAt: new Date().toISOString(), snapshot: p1.snapshot! },
      makeRecent('b', '2025-01-01T00:00:00Z'),
    ];
    rpc.handlers['positions.continueWatching'] = () => [p1];
    rpc.handlers['recent.clear'] = () => undefined;
    renderAt('/recent', [{ path: '/recent', element: <RecentPage /> }]);

    // No Continue watching cards above the days: the title's own row carries its saved spot.
    const resume = lineOf(await screen.findByRole('button', { name: 'Continue Continue p1 at 10:00' }));
    expect(screen.queryByRole('heading', { name: 'Continue watching' })).toBeNull();
    expect(screen.getAllByTestId('entry-row')).toHaveLength(3);
    expect(screen.getAllByText('Continue p1')).toHaveLength(1);
    expect(watched(resume)).toBe('25');
    expect(within(resume).getByText('30m left')).toBeTruthy();
    expect(screen.getByText('Today')).toBeTruthy();
    expect(screen.getByText('Older')).toBeTruthy();
    expect(rpc.callsOf('recent.list')[0]).toEqual({ limit: 500 });

    fireEvent.click(screen.getByRole('button', { name: 'Clear history' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear history' }));
    await waitFor(() => expect(rpc.callsOf('recent.clear')).toEqual([{}]));
  });

  it('every title stopped part way in the history shows its progress and resumes, past the 20 newest saved spots', async () => {
    // 25 saved spots, newest first as the core answers them; the history lists them the other way
    // round, so its first row holds the oldest spot.
    const spots = Array.from({ length: 25 }, (_, i) => ({ ...makePosition(`p${i}`, 600, 2400), updatedAt: new Date(Date.UTC(2026, 9, 10, 20, 30 - i)).toISOString() }));
    // One time for all: the page sorts by it, newest first.
    const viewedAt = new Date().toISOString();
    rpc.handlers['recent.list'] = () => [...spots].reverse().map((p) => ({ ref: p.ref, viewedAt, snapshot: p.snapshot! }));
    rpc.handlers['positions.continueWatching'] = (a) => spots.slice(0, (a as { limit: number }).limit);
    fakePlayer.items.length = 0;
    renderAt('/recent', [{ path: '/recent', element: <RecentPage /> }]);

    const first = await screen.findByText('Continue p24');
    await waitFor(() => expect(watched(lineOf(first))).toBe('25'));
    expect(rpc.callsOf('positions.continueWatching')[0]).toEqual({ limit: 500 });
    // A click resumes it, as on the newer rows, rather than opening its page.
    fireEvent.click(first);
    await waitFor(() => expect(fakePlayer.items).toHaveLength(1));
    expect(fakePlayer.items[0]).toMatchObject({ ref: spots[24]!.ref, isLive: false });
  });

  it('a saved spot without a duration says where it resumes', async () => {
    const p1 = makePosition('p1', 1800);
    rpc.handlers['recent.list'] = () => [makeRecent('a', new Date().toISOString()), { ref: p1.ref, viewedAt: new Date().toISOString(), snapshot: p1.snapshot! }];
    rpc.handlers['positions.continueWatching'] = () => [p1];
    renderAt('/recent', [{ path: '/recent', element: <RecentPage /> }]);

    // No bar and no time left to show; the line says where it stopped, in words (library-10).
    const resume = lineOf(await screen.findByRole('button', { name: 'Continue Continue p1 at 30:00' }));
    expect(watched(resume)).toBeUndefined();
    expect(within(resume).getByText('Stopped at 30:00')).toBeTruthy();
    expect(within(resume).queryByText(/left$/)).toBeNull();
    // The other row is plain history: no clock.
    expect(screen.getAllByText(/^Stopped at/)).toHaveLength(1);
  });

  it('a title with a time left does not say where it stopped as well: one clock is enough (v-themes-locales-02)', async () => {
    const p1 = makePosition('p1', 1800, 5400);
    rpc.handlers['recent.list'] = () => [{ ref: p1.ref, viewedAt: new Date().toISOString(), snapshot: p1.snapshot! }];
    rpc.handlers['positions.continueWatching'] = () => [p1];
    renderAt('/recent', [{ path: '/recent', element: <RecentPage /> }]);

    expect(await screen.findByText('1h left')).toBeTruthy();
    expect(screen.queryByText(/^Stopped at/)).toBeNull();
  });

  it('empty while the quality filter is on, says it may be hiding channels', async () => {
    rpc.handlers['settings.get'] = () => ({ ...DEFAULT_SETTINGS, liveMinQuality: 'uhd', liveHideUntagged: true });
    rpc.handlers['recent.list'] = () => [];
    rpc.handlers['positions.continueWatching'] = () => [];
    renderAt('/recent', [{ path: '/recent', element: <RecentPage /> }]);
    expect(await screen.findByText('Nothing watched yet')).toBeTruthy();
    const note = await screen.findByTestId('live-quality-note');
    expect(within(note).getByText('The Live TV quality filter may be hiding channels.')).toBeTruthy();
    expect(within(note).getByRole('button', { name: 'Show all qualities' })).toBeTruthy();
    expect(within(note).getByRole('button', { name: 'Show untagged channels' })).toBeTruthy();
  });

  it('scopes to a source and removes one entry', async () => {
    rpc.handlers['recent.list'] = () => [makeRecent('a', new Date().toISOString())];
    rpc.handlers['positions.continueWatching'] = () => [makePosition('p1', 60, undefined, 'src2')];
    rpc.handlers['recent.remove'] = () => undefined;
    renderAt('/s/src1/recent', [{ path: '/s/:sourceId/recent', element: <RecentPage /> }]);

    fireEvent.click(await screen.findByRole('button', { name: 'Remove Watched a from history' }));
    await waitFor(() => expect(rpc.callsOf('recent.remove')).toHaveLength(1));
    expect(rpc.callsOf('recent.list')[0]).toEqual({ sourceId: 'src1', limit: 500 });
    // Another source's saved spot is not this page's.
    expect(screen.queryByRole('button', { name: /^Continue / })).toBeNull();
  });
});
