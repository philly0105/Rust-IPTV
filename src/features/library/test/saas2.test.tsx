/**
 * Product redesign, stage 2 (library): Favorites and Recently watched say what is on air,
 * Downloads names the source only when the queue mixes sources, Scheduled says the
 * recording padding once and has a labelled Stop, My Videos keeps the queue link in its toolbar
 * with the active count, and an offline title's page is the catalogue's detail hero with its
 * facts and a way back to the title in its source.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Recording } from '@/api/types';

import { DownloadsPage } from '../pages/DownloadsPage';
import { FavoritesPage } from '../pages/FavoritesPage';
import { MyVideoDetailPage } from '../pages/MyVideoDetailPage';
import { MyVideosPage } from '../pages/MyVideosPage';
import { RecentPage } from '../pages/RecentPage';
import { ScheduledPage, commonPadding } from '../pages/ScheduledPage';
import { makeDownload, makeFavorite, makeRecent } from './fixtures';
import { atWidth, favoritesAsLines, installDomStubs, renderAt } from './harness';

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
    isDesktop: true,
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

const minutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();
const sources = [
  { id: 'src1', name: 'Northwind', kind: 'xtream' },
  { id: 'src2', name: 'Harbor Lights', kind: 'm3u' },
];

beforeAll(installDomStubs);
beforeEach(() => {
  rpc.reset();
  rpc.handlers['sources.list'] = () => sources;
  rpc.handlers['settings.get'] = () => ({ epgOffsetMinutes: 0, coverSize: 'medium' });
  rpc.handlers['recordings.capabilities'] = () => ({ supported: true, mpv: true });
  rpc.handlers['downloads.dir'] = () => ({ path: '/data/downloads' });
  rpc.handlers['recordings.library'] = () => [];
  localStorage.clear();
});
afterEach(cleanup);

describe('Favorites and Recently watched say what is on air', () => {
  const NOW = { 'src1|live|ch1': { now: { channelId: 'ch1', title: 'Evening Bulletin', start: minutes(-20), end: minutes(10) } } };

  it("on a channel's tile, asked once for the page, titles only, and only for the channels", async () => {
    rpc.handlers['favorites.list'] = () => [makeFavorite('live', 'ch1', 0), makeFavorite('movie', 'm1', 1)];
    rpc.handlers['epg.nowNext'] = () => NOW;
    renderAt('/favorites', [{ path: '/favorites', element: <FavoritesPage /> }]);
    const tile = await screen.findByTestId('channel-tile');
    expect(await within(tile).findByText('Evening Bulletin')).toBeTruthy();
    expect(within(tile).getByText('10m left')).toBeTruthy();
    // 20 of 30 minutes in, as a percentage (a 0..1 scale would read "1").
    expect(tile.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('67');
    const asked = rpc.callsOf('epg.nowNext') as { refs: { itemId: string }[]; withDescription: boolean }[];
    expect(asked).toHaveLength(1);
    expect(asked[0]!.refs.map((r) => r.itemId)).toEqual(['ch1']);
    expect(asked[0]!.withDescription).toBe(false);
  });

  it('and on its line, in both pages; a movie keeps what it is', async () => {
    favoritesAsLines();
    rpc.handlers['favorites.list'] = () => [makeFavorite('live', 'ch1', 0), makeFavorite('movie', 'm1', 1)];
    rpc.handlers['epg.nowNext'] = () => NOW;
    renderAt('/favorites', [{ path: '/favorites', element: <FavoritesPage /> }]);
    const now = await screen.findByText('Evening Bulletin');
    const row = now.closest<HTMLElement>('[data-testid="entry-row"]')!;
    expect(row.dataset['contentType']).toBe('live');
    expect(within(row).getByText('10m left')).toBeTruthy();
    const movie = screen.getAllByTestId('entry-row').find((r) => r.dataset['contentType'] === 'movie')!;
    expect(within(movie).getByText('Movie')).toBeTruthy();
    expect(within(movie).queryByText(/left$/)).toBeNull();
    cleanup();

    rpc.handlers['recent.list'] = () => [makeRecent('ch1', new Date().toISOString(), 'live')];
    rpc.handlers['positions.continueWatching'] = () => [];
    renderAt('/recent', [{ path: '/recent', element: <RecentPage /> }]);
    expect(await screen.findByText('Evening Bulletin')).toBeTruthy();
  });

  it('says that the guide has nothing on a channel, without a bar', async () => {
    rpc.handlers['favorites.list'] = () => [makeFavorite('live', 'ch1', 0)];
    rpc.handlers['epg.nowNext'] = () => ({});
    renderAt('/favorites', [{ path: '/favorites', element: <FavoritesPage /> }]);
    const tile = await screen.findByTestId('channel-tile');
    expect(await within(tile).findByText('No guide data')).toBeTruthy();
    expect(tile.querySelector('[role="progressbar"]')).toBeNull();
  });
});

describe("the menus of Favorites' and Recently watched's lines", () => {
  it("a channel's is Live TV's, with the page's moves among its entries", async () => {
    favoritesAsLines();
    rpc.handlers['favorites.list'] = () => [makeFavorite('live', 'ch1', 0), makeFavorite('live', 'ch2', 1)];
    rpc.handlers['epg.nowNext'] = () => ({});
    renderAt('/favorites', [{ path: '/favorites', element: <FavoritesPage /> }]);
    const row = (await screen.findAllByTestId('entry-row'))[0]!;
    // The menu's code is a lazy chunk: loaded ahead, so findByRole does not wait on its transform.
    await import('../components/EntryChannelMenu');
    fireEvent.click(within(row).getByRole('button', { name: /^Actions for/ }));
    const menu = await screen.findByRole('menu');
    const items = within(menu).getAllByRole('menuitem').map((i) => i.textContent);
    expect(items[0]).toBe('Play');
    expect(items).toEqual(expect.arrayContaining(['Remove from favorites', 'Add to list…', 'Move up', 'Move down']));
    // The first row cannot move up.
    expect((within(menu).getByRole('menuitem', { name: 'Move up' }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(menu).getByRole('menuitem', { name: 'Move down' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('on a phone it opens as a sheet headed by the channel, its country, and what is on it', async () => {
    const undo = atWidth(390);
    try {
      const fav = makeFavorite('live', 'ch1', 0);
      rpc.handlers['favorites.list'] = () => [{ ...fav, snapshot: { ...fav.snapshot, title: 'US| ESPN HD' } }];
      rpc.handlers['epg.nowNext'] = () => ({ 'src1|live|ch1': { now: { channelId: 'ch1', title: 'NFL Live', start: minutes(-20), end: minutes(10) } } });
      renderAt('/favorites', [{ path: '/favorites', element: <FavoritesPage /> }]);
      await screen.findByText('NFL Live');
      await import('../components/EntryChannelMenu');
      fireEvent.click(screen.getByRole('button', { name: /^Actions for/ }));
      const menu = await screen.findByRole('menu');
      expect(menu.hasAttribute('data-sheet')).toBe(true);
      const header = within(menu).getByTestId('context-menu-header');
      expect(within(header).getByTestId('channel-name-tag').textContent).toBe('US');
      expect(header.textContent).toContain('ESPN HD');
      expect(header.textContent).toContain('NFL Live');
    } finally {
      undo();
    }
  });

  it('a movie in the history has one whose remove entry says "from history", without the title', async () => {
    rpc.handlers['recent.list'] = () => [makeRecent('m1', new Date().toISOString())];
    rpc.handlers['positions.continueWatching'] = () => [];
    renderAt('/recent', [{ path: '/recent', element: <RecentPage /> }]);
    const row = await screen.findByTestId('entry-row');
    fireEvent.click(within(row).getByRole('button', { name: 'Actions for Watched m1' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Open details', 'Remove from history']);
    // The button on the line keeps the title in its name, for a screen reader on the button alone.
    expect(within(row).getByRole('button', { name: 'Remove Watched m1 from history' })).toBeTruthy();
  });
});

describe('Favorites and Recently watched name a source only when there is more than one', () => {
  const sourcesNamed = () => screen.getAllByTestId('entry-row').map((r) => /Northwind|Harbor Lights/.exec(r.textContent ?? '')?.[0] ?? null);

  it('Favorites: on no line with one source set up, on each with two', async () => {
    favoritesAsLines();
    rpc.handlers['sources.list'] = () => [sources[0]];
    rpc.handlers['favorites.list'] = () => [makeFavorite('live', 'ch1', 0), makeFavorite('movie', 'm1', 1, 'src2')];
    rpc.handlers['epg.nowNext'] = () => ({});
    renderAt('/favorites', [{ path: '/favorites', element: <FavoritesPage /> }]);
    await screen.findAllByTestId('entry-row');
    await waitFor(() => expect(rpc.callsOf('sources.list').length).toBeGreaterThan(0));
    expect(sourcesNamed()).toEqual([null, null]);
    cleanup();

    rpc.handlers['sources.list'] = () => sources;
    renderAt('/favorites', [{ path: '/favorites', element: <FavoritesPage /> }]);
    await screen.findAllByTestId('entry-row');
    await waitFor(() => expect(sourcesNamed()).toEqual(['Northwind', 'Harbor Lights']));
  });

  it('does the same on Recently watched', async () => {
    rpc.handlers['sources.list'] = () => [sources[0]];
    rpc.handlers['recent.list'] = () => [makeRecent('m1', new Date().toISOString()), makeRecent('m2', new Date().toISOString())];
    rpc.handlers['positions.continueWatching'] = () => [];
    renderAt('/recent', [{ path: '/recent', element: <RecentPage /> }]);
    await screen.findAllByTestId('entry-row');
    await waitFor(() => expect(rpc.callsOf('sources.list').length).toBeGreaterThan(0));
    expect(sourcesNamed()).toEqual([null, null]);
    cleanup();

    rpc.handlers['sources.list'] = () => sources;
    renderAt('/recent', [{ path: '/recent', element: <RecentPage /> }]);
    await screen.findAllByTestId('entry-row');
    await waitFor(() => expect(sourcesNamed()).toEqual(['Northwind', 'Northwind']));
  });

  it('the tiles and posters name it only on two that would look the same', async () => {
    rpc.handlers['epg.nowNext'] = () => ({});
    const twin = { ...makeFavorite('live', 'other', 1, 'src2'), snapshot: { title: 'live ch1', contentType: 'live' as const } };
    rpc.handlers['favorites.list'] = () => [makeFavorite('live', 'ch1', 0), twin, makeFavorite('live', 'ch3', 2)];
    renderAt('/favorites', [{ path: '/favorites', element: <FavoritesPage /> }]);
    await screen.findAllByTestId('channel-tile');
    await waitFor(() => expect(screen.getAllByTestId('channel-tile').map((c) => /Northwind|Harbor Lights/.exec(c.textContent ?? '')?.[0] ?? null)).toEqual(['Northwind', 'Harbor Lights', null]));
  });
});

describe('Downloads names a source only when the queue mixes them', () => {
  it('leaves the source out when every row shares one, and shows it on each row when they differ', async () => {
    rpc.handlers['downloads.list'] = () => [makeDownload({ id: 1, status: 'downloading', totalBytes: 100, bytesDownloaded: 10 }), makeDownload({ id: 2, status: 'queued' })];
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);
    await screen.findAllByTestId('download-row');
    expect(screen.queryAllByTestId('source-badge')).toHaveLength(0);
    cleanup();

    rpc.handlers['downloads.list'] = () => [
      makeDownload({ id: 1, status: 'downloading', totalBytes: 100, bytesDownloaded: 10 }),
      makeDownload({ id: 2, status: 'queued', ref: { sourceId: 'src2', contentType: 'movie', itemId: 'x' } }),
    ];
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);
    await screen.findAllByTestId('download-row');
    // The name beside the source's monogram (the monogram's initials are decorative).
    await waitFor(() => expect(screen.getAllByTestId('source-badge').map((b) => b.querySelector('.truncate')?.textContent)).toEqual(['Northwind', 'Harbor Lights']));
  });

  it('draws a paused row neutral, with its glyph, and only the running row in the accent', async () => {
    rpc.handlers['downloads.list'] = () => [
      makeDownload({ id: 1, status: 'downloading', totalBytes: 100, bytesDownloaded: 10 }),
      makeDownload({ id: 2, status: 'paused', totalBytes: 100, bytesDownloaded: 40 }),
    ];
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);
    const rows = await screen.findAllByTestId('download-row');
    const paused = rows.find((r) => r.dataset['status'] === 'paused')!;
    const badge = paused.querySelector<HTMLElement>('[data-status="paused"]:not([data-testid])')!;
    expect(badge.className).not.toContain('text-warning');
    expect(badge.querySelector('svg')).not.toBeNull();
    expect(within(paused).getByTestId('dial-fill').className).toContain('bg-fg-subtle/50');
    const running = rows.find((r) => r.dataset['status'] === 'downloading')!;
    expect(within(running).getByTestId('dial-fill').className).toContain('bg-accent');
  });

  it('shows the folder as a line of text, not a bordered panel', async () => {
    rpc.handlers['downloads.list'] = () => [makeDownload({ id: 1, status: 'queued' })];
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);
    const folder = await screen.findByTestId('downloads-folder');
    expect(await within(folder).findByTestId('downloads-dir')).toBeTruthy();
    expect(folder.className).not.toMatch(/(^|\s)border(\s|$)/);
  });
});

function rec(over: Partial<Recording>): Recording {
  return {
    id: 'r1',
    ref: { sourceId: 's1', contentType: 'live', itemId: '7' },
    channelName: 'Alpha',
    title: 'Film',
    kind: 'programme',
    start: minutes(60),
    end: minutes(120),
    paddingBeforeMinutes: 1,
    paddingAfterMinutes: 5,
    status: 'scheduled',
    fileNames: [],
    bytes: 0,
    ...over,
  };
}

describe('Scheduled says the padding once and stops with a labelled button', () => {
  it('commonPadding picks the padding most programme recordings share', () => {
    const entry = (r: Recording) => ({ type: 'recording' as const, id: r.id, at: Date.parse(r.start), recording: r });
    expect(commonPadding([])).toBeUndefined();
    expect(commonPadding([entry(rec({ paddingBeforeMinutes: 0, paddingAfterMinutes: 0 }))])).toBeUndefined();
    expect(
      commonPadding([entry(rec({ id: 'a' })), entry(rec({ id: 'b' })), entry(rec({ id: 'c', paddingBeforeMinutes: 2, paddingAfterMinutes: 10 }))]),
    ).toEqual({ before: 1, after: 5 });
  });

  it('puts the shared padding beside the Upcoming heading; a row that differs keeps its own note', async () => {
    rpc.handlers['reminders.list'] = () => [];
    rpc.handlers['recordings.rules'] = () => [];
    rpc.handlers['recordings.list'] = () => [
      rec({ id: 'a', title: 'First' }),
      rec({ id: 'b', title: 'Second', start: minutes(130), end: minutes(160) }),
      rec({ id: 'c', title: 'Third', start: minutes(170), end: minutes(200), paddingBeforeMinutes: 2, paddingAfterMinutes: 10 }),
    ];
    renderAt('/scheduled', [{ path: '/scheduled', element: <ScheduledPage /> }]);
    const hint = await screen.findByTestId('scheduled-upcoming-hint');
    expect(hint.textContent).toBe('Recordings start 1 min early and end 5 min late');
    const rows = screen.getAllByTestId('upcoming-row');
    expect(rows.map((r) => r.textContent?.includes('Starts 2 min early, ends 10 min late'))).toEqual([false, false, true]);
    expect(rows.some((r) => r.textContent?.includes('Starts 1 min early'))).toBe(false);
  });

  it('marks the kind once: a record dot or a bell, named for screen readers', async () => {
    rpc.handlers['reminders.list'] = () => [{ id: 'm1', ref: rec({}).ref, channelName: 'Alpha', title: 'News', start: minutes(30), end: minutes(60), status: 'pending' }];
    rpc.handlers['recordings.rules'] = () => [];
    rpc.handlers['recordings.list'] = () => [rec({})];
    renderAt('/scheduled', [{ path: '/scheduled', element: <ScheduledPage /> }]);
    const rows = await screen.findAllByTestId('upcoming-row');
    const reminder = rows.find((r) => r.dataset['kind'] === 'reminder')!;
    expect(within(reminder).getByTestId('upcoming-reminder-mark')).toBeTruthy();
    expect(within(reminder).getByText('Reminder').className).toContain('sr-only');
    const recording = rows.find((r) => r.dataset['kind'] === 'recording')!;
    expect(within(recording).getByTestId('upcoming-record-mark').className).toContain('bg-live');
  });

  it('heads each day with its word and date', async () => {
    rpc.handlers['reminders.list'] = () => [];
    rpc.handlers['recordings.rules'] = () => [];
    rpc.handlers['recordings.list'] = () => [rec({ start: minutes(5), end: minutes(30) })];
    renderAt('/scheduled', [{ path: '/scheduled', element: <ScheduledPage /> }]);
    const group = await screen.findByRole('group', { name: /today|tomorrow/i });
    const heading = group.firstElementChild as HTMLElement;
    expect(heading.firstElementChild!.className).toContain('font-semibold');
    expect(heading.className).toContain('text-body-sm');
    expect(heading.textContent).toMatch(/\d/);
  });

  it('labels Stop on a running recording, beside a REC mark', async () => {
    rpc.handlers['reminders.list'] = () => [];
    rpc.handlers['recordings.rules'] = () => [];
    rpc.handlers['recordings.list'] = () => [rec({ status: 'recording', start: minutes(-10), end: minutes(20), startedAt: minutes(-11), bytes: 1_000_000 })];
    renderAt('/scheduled', [{ path: '/scheduled', element: <ScheduledPage /> }]);
    const stop = await screen.findByTestId('recording-stop');
    expect(stop.textContent).toBe('Stop');
    expect(stop.getAttribute('aria-label')).toBe('Stop recording Film');
    expect(screen.getByTestId('recording-rec').textContent).toBe('Rec');
  });

  it('says once, in a quiet line, why a server without mpv cannot record', async () => {
    rpc.handlers['recordings.capabilities'] = () => ({ supported: false, mpv: false });
    rpc.handlers['reminders.list'] = () => [];
    rpc.handlers['recordings.rules'] = () => [];
    rpc.handlers['recordings.list'] = () => [];
    renderAt('/scheduled', [{ path: '/scheduled', element: <ScheduledPage /> }]);
    const note = await screen.findByRole('note');
    expect(note.dataset['testid']).toBe('scheduled-no-recording');
    expect(note.textContent).toBe("This server can't record TV. Reminders still work. (The server needs mpv installed.)");
    // The empty state below asks only for what works without recording.
    expect(screen.getByText('Open the TV guide and choose Remind me on a programme.')).toBeTruthy();
    // Not a page-wide card over the empty state.
    expect(note.className).not.toMatch(/\bborder\b|bg-surface/);
  });
});

describe('My Videos toolbar and the offline detail page', () => {
  it('keeps the download queue link beside the tabs, counting what is active', async () => {
    rpc.handlers['myvideos.list'] = () => [makeDownload({ id: 1, status: 'completed', fileAvailable: true, completedAt: '2026-10-14T00:00:00Z' })];
    rpc.handlers['downloads.list'] = () => [makeDownload({ id: 2, status: 'downloading' }), makeDownload({ id: 3, status: 'queued' })];
    renderAt('/my-videos', [{ path: '/my-videos', element: <MyVideosPage /> }]);
    const link = await screen.findByTestId('my-videos-queue');
    expect(link.getAttribute('href')).toBe('/downloads');
    await waitFor(() => expect(within(link).getByTestId('my-videos-queue-count').textContent).toContain('2'));
    // Not in the shell header any more.
    expect(within(screen.getByTestId('fake-header')).queryByRole('link', { name: /download queue/i })).toBeNull();
  });

  it('gives the tabs the whole row on a phone, and fades the edge that hides tabs', async () => {
    rpc.handlers['myvideos.list'] = () => [makeDownload({ id: 1, status: 'completed', fileAvailable: true, completedAt: '2026-10-14T00:00:00Z' })];
    renderAt('/my-videos', [{ path: '/my-videos', element: <MyVideosPage /> }]);
    const strip = await screen.findByTestId('my-videos-tabs');
    // Below sm the strip spans the row, so the queue link wraps under it instead of squeezing it.
    expect(strip.className).toContain('max-sm:w-full');
    expect(strip.parentElement!.className).toContain('flex-wrap');
    expect(screen.getByTestId('my-videos-queue').className).toContain('sm:ms-auto');
    const tablist = within(strip).getByRole('tablist');
    expect(within(tablist).getByRole('tab', { name: /Recordings/ })).toBeTruthy();
    expect(strip.getAttribute('style') ?? '').not.toContain('mask');
    // 376 px of tabs in a 286 px row (a phone): the end that hides Recordings fades.
    Object.defineProperty(tablist, 'clientWidth', { configurable: true, value: 286 });
    Object.defineProperty(tablist, 'scrollWidth', { configurable: true, value: 376 });
    fireEvent.scroll(tablist);
    await waitFor(() => expect(strip.getAttribute('style') ?? '').toMatch(/mask-image: linear-gradient\(to right, #000 0, #000 calc\(100% - 2rem\), transparent 100%\)/));
  });

  it('shows an offline movie in the detail hero, with its facts and the title in its source', async () => {
    rpc.handlers['myvideos.list'] = () => [
      makeDownload({
        id: 7,
        title: 'Heat',
        status: 'completed',
        fileAvailable: true,
        fileName: 'Heat (1995).mkv',
        totalBytes: 2_000_000_000,
        bytesDownloaded: 2_000_000_000,
        completedAt: '2026-10-14T00:00:00Z',
        positionSeconds: 600,
      }),
    ];
    renderAt('/my-videos/7', [{ path: '/my-videos/:id', element: <MyVideoDetailPage /> }]);
    expect((await screen.findByTestId('play-offline')).textContent).toContain('10:00');
    expect(screen.getByRole('heading', { level: 1, name: 'Heat' })).toBeTruthy();
    expect(screen.getByTestId('vod-detail-poster')).toBeTruthy();
    // The catalogue's detail pattern: Back in the header, which names the section while the hero's
    // title is on screen; no Back pill in the hero.
    expect(within(screen.getByTestId('fake-header')).getByRole('button', { name: 'Back' })).toBeTruthy();
    expect(screen.getByTestId('page-section').textContent).toBe('My videos');
    expect(screen.queryByRole('link', { name: 'Back to My videos' })).toBeNull();
    const about = screen.getByTestId('vod-about');
    expect(within(about).getByText('Heat (1995).mkv')).toBeTruthy();
    expect(within(about).getByText('Northwind')).toBeTruthy();
    expect(screen.getByTestId('myvideo-catalogue-link').getAttribute('href')).toBe('/s/src1/movie/m7');
    // The header names the library while the hero's own title is on screen.
    fireEvent.scroll(window);
    expect(screen.getByTestId('page-title').textContent).toBeTruthy();
  });

  it("draws the hero's icon buttons in the rounded square of Play and of the catalogue's detail heroes", async () => {
    rpc.handlers['myvideos.list'] = () => [
      makeDownload({ id: 7, title: 'Heat', status: 'completed', fileAvailable: true, fileName: 'Heat (1995).mkv', positionSeconds: 600 }),
    ];
    renderAt('/my-videos/7', [{ path: '/my-videos/:id', element: <MyVideoDetailPage /> }]);
    const play = await screen.findByTestId('play-offline');
    const buttons = within(screen.getByTestId('vod-hero-actions')).getAllByRole('button');
    // Play, then Start over (a saved spot), Show in folder (the desktop app) and Remove.
    expect(buttons[0]).toBe(play);
    expect(buttons).toHaveLength(4);
    for (const b of buttons) {
      expect(b.className, b.getAttribute('aria-label') ?? '').toContain('rounded-md');
      expect(b.className, b.getAttribute('aria-label') ?? '').not.toContain('rounded-full');
    }
  });
});
