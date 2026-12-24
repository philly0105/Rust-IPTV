import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Recording, RecordingFile, Reminder } from '@/api/types';
import { choicesWith } from '@/features/settings/lib/patch';
import { usePendingRemovals } from '@/features/sources/lib/pendingRemoval';

import { filterRecordings } from '../lib/myvideos';
import { MyVideosPage } from '../pages/MyVideosPage';
import { recordingNote } from '../lib/recordingNote';
import { ScheduledPage } from '../pages/ScheduledPage';
import { fakePlayer, installDomStubs, openLineMenu, renderAt } from './harness';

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

const ref = { sourceId: 's1', contentType: 'live' as const, itemId: '7' };
const at = (min: number) => new Date(Date.now() + min * 60_000).toISOString();

function rec(over: Partial<Recording>): Recording {
  return {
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
  };
}

function file(over: Partial<RecordingFile>): RecordingFile {
  return { id: 'r.r1.0', fileName: 'Alpha - Film - 2026-10-12 1800.ts', recordingId: 'r1', channelName: 'Alpha', title: 'Film', sizeBytes: 2_500_000, date: at(-60), fileAvailable: true, status: 'completed', ...over };
}

beforeAll(installDomStubs);
beforeEach(() => {
  rpc.reset();
  rpc.handlers['recordings.capabilities'] = () => ({ supported: true, mpv: true });
  rpc.handlers['sources.list'] = () => [{ id: 's1', kind: 'm3u', name: 'Main' }];
  fakePlayer.played.length = 0;
});
afterEach(cleanup);

describe('pure helpers', () => {
  it('filterRecordings matches name, channel and title', () => {
    const files = [file({ id: 'a' }), file({ id: 'b', fileName: 'Beta.ts', channelName: 'Beta', title: undefined })];
    expect(filterRecordings(files, 'all', '').map((f) => f.id)).toEqual(['a', 'b']);
    expect(filterRecordings(files, 'recordings', ' film ').map((f) => f.id)).toEqual(['a']);
    expect(filterRecordings(files, 'all', 'BETA').map((f) => f.id)).toEqual(['b']);
    expect(filterRecordings(files, 'movies', '')).toEqual([]);
  });

  it('recordingNote translates the core messages and keeps free text', () => {
    const t = (key: string) => `t:${key}`;
    expect(recordingNote({ error: 'Stopped.', errorCode: 'stopped' }, t)).toBe('t:recErrorStopped');
    expect(recordingNote({ error: 'Reconnecting: x', errorCode: 'reconnecting' }, t)).toBe('t:scheduledReconnecting');
    expect(recordingNote({ error: 'HTTP 404' }, t)).toBe('HTTP 404');
    expect(recordingNote({}, t)).toBeUndefined();
  });

  it('recordingNote falls back to the core English text when the locale lacks the code', async () => {
    const { default: i18next } = await import('i18next');
    const de = i18next.createInstance();
    await de.init({
      lng: 'de',
      ns: ['library'],
      defaultNS: 'library',
      resources: { de: { library: { recErrorStopped: 'Gestoppt.' } } },
      initAsync: false,
    });
    const t = de.t.bind(de);
    expect(recordingNote({ error: 'Stopped.', errorCode: 'stopped' }, t)).toBe('Gestoppt.');
    const disk = 'The disk is full. Free some space or choose another recordings folder in Settings.';
    expect(recordingNote({ error: disk, errorCode: 'diskFull' }, t)).toBe(disk);
  });

  it('choicesWith keeps an off-list saved value', () => {
    expect(choicesWith([0, 5, 10], 5)).toEqual([0, 5, 10]);
    expect(choicesWith([0, 5, 10], 7)).toEqual([0, 5, 7, 10]);
  });
});

describe('ScheduledPage', () => {
  it('shows an empty state that points at the guide', async () => {
    rpc.handlers['reminders.list'] = () => [];
    rpc.handlers['recordings.list'] = () => [];
    renderAt('/scheduled', [{ path: '/scheduled', element: <ScheduledPage /> }]);
    expect(await screen.findByText('Nothing scheduled')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Open TV guide/ }).getAttribute('href')).toBe('/epg');
    // Nothing recorded or set to record: My videos would open empty, so the page does not point there.
    expect(screen.queryByRole('link', { name: 'In My videos' })).toBeNull();
  });

  it('with no source, asks for one first and leaves out the link to recordings (v-vod-13)', async () => {
    rpc.handlers['reminders.list'] = () => [];
    rpc.handlers['recordings.list'] = () => [];
    rpc.handlers['sources.list'] = () => [];
    renderAt('/scheduled', [{ path: '/scheduled', element: <ScheduledPage /> }]);
    expect(await screen.findByText(/Add a source first/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add a source' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Open TV guide/ })).toBeNull();
    expect(screen.queryByRole('link', { name: 'In My videos' })).toBeNull();
  });

  it('lists running, upcoming and finished items and cancels a reminder', async () => {
    const reminder: Reminder = { id: 'm1', ref, channelName: 'Alpha', title: 'News', start: at(30), end: at(60), status: 'pending' };
    let reminders = [reminder];
    rpc.handlers['reminders.list'] = () => reminders;
    rpc.handlers['reminders.remove'] = () => {
      reminders = [];
      return null;
    };
    rpc.handlers['recordings.list'] = () => [
      rec({ id: 'run', status: 'recording', start: at(-10), end: at(20), startedAt: at(-11), bytes: 1_000_000 }),
      rec({ id: 'next' }),
      rec({ id: 'bad', status: 'failed', error: 'The stream stopped', end: at(-100) }),
    ];
    renderAt('/scheduled', [{ path: '/scheduled', element: <ScheduledPage /> }]);

    const now = await screen.findByTestId('scheduled-now');
    expect(within(now).getByText('Film')).toBeTruthy();
    // What records now is not counted as coming up.
    expect(within(now).getByRole('heading').textContent).toBe('Recording now1');
    expect(within(screen.getByTestId('scheduled-upcoming')).getByRole('heading').textContent).toBe('Upcoming2');
    expect(within(now).getByRole('button', { name: 'Stop recording Film' })).toBeTruthy();
    const next = screen.getByTestId('scheduled-upcoming');
    expect(within(next).getByText('News')).toBeTruthy();
    expect(within(screen.getByTestId('scheduled-finished')).getByText('The stream stopped')).toBeTruthy();

    fireEvent.click(within(next).getByRole('button', { name: 'Cancel reminder for News' }));
    await waitFor(() => expect(rpc.callsOf('reminders.remove')).toEqual([{ id: 'm1' }]));
    await waitFor(() => expect(within(screen.getByTestId('scheduled-upcoming')).queryByText('News')).toBeNull());
  });

  it('puts series rules above Upcoming when there are any, and last when there are none (wiring-r1 F4)', async () => {
    const before = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    rpc.handlers['reminders.list'] = () => [];
    rpc.handlers['recordings.list'] = () => [rec({ id: 'next' }), rec({ id: 'old', status: 'completed', end: at(-100) })];
    rpc.handlers['recordings.rules'] = () => [
      { id: 'rule1', ref, channelName: 'Alpha', title: 'Film', enabled: true, createdAt: at(-1000), upcoming: 1, nextStart: at(60) },
    ];
    const view = renderAt('/scheduled', [{ path: '/scheduled', element: <ScheduledPage /> }]);
    const upcomingList = await screen.findByTestId('scheduled-upcoming');
    const panel = screen.getByTestId('recording-rules');
    expect(within(panel).getByText('Film')).toBeTruthy();
    expect(before(panel, upcomingList)).toBe(true);
    expect(before(panel, screen.getByTestId('scheduled-finished'))).toBe(true);
    expect(screen.getAllByTestId('recording-rules')).toHaveLength(1);
    view.unmount();

    rpc.handlers['recordings.rules'] = () => [];
    renderAt('/scheduled', [{ path: '/scheduled', element: <ScheduledPage /> }]);
    const upcomingAgain = await screen.findByTestId('scheduled-upcoming');
    expect(before(upcomingAgain, screen.getByTestId('recording-rules'))).toBe(true);
    expect(before(screen.getByTestId('scheduled-finished'), screen.getByTestId('recording-rules'))).toBe(true);
  });

  it('runs the one-second clock only inside a row that is recording now (VD-7)', async () => {
    const intervals = vi.spyOn(window, 'setInterval');
    const seconds = () => intervals.mock.calls.filter(([, ms]) => ms === 1000).length;
    try {
      rpc.handlers['reminders.list'] = () => [];
      rpc.handlers['recordings.list'] = () => [rec({ id: 'next' }), rec({ id: 'old', status: 'completed', end: at(-100) })];
      const view = renderAt('/scheduled', [{ path: '/scheduled', element: <ScheduledPage /> }]);
      await screen.findByTestId('scheduled-upcoming');
      // Nothing is recording: the page keeps only its slow day-heading clock.
      expect(seconds()).toBe(0);
      expect(intervals.mock.calls.some(([, ms]) => ms === 60_000)).toBe(true);
      view.unmount();

      rpc.handlers['recordings.list'] = () => [rec({ id: 'run', status: 'recording', start: at(-10), end: at(20), startedAt: at(-11), bytes: 1_000_000 }), rec({ id: 'next' })];
      renderAt('/scheduled', [{ path: '/scheduled', element: <ScheduledPage /> }]);
      await screen.findByTestId('recording-now-row');
      expect(seconds()).toBe(1);
    } finally {
      intervals.mockRestore();
    }
  });

  it('shows a finished recording note in the UI language', async () => {
    rpc.handlers['reminders.list'] = () => [];
    rpc.handlers['recordings.list'] = () => [
      rec({ id: 'gone', status: 'cancelled', error: 'core text A', errorCode: 'sourceRemoved', end: at(-100) }),
      rec({ id: 'missed', status: 'missed', error: 'core text B', errorCode: 'missedNotRunning', end: at(-200) }),
      rec({ id: 'server', status: 'failed', error: 'core text C', errorCode: 'serverHttpOnly', end: at(-300) }),
    ];
    renderAt('/scheduled', [{ path: '/scheduled', element: <ScheduledPage /> }]);
    const done = await screen.findByTestId('scheduled-finished');
    expect(within(done).getByText('The source of this channel was removed.')).toBeTruthy();
    expect(within(done).getByText('The app was not running when this recording was due.')).toBeTruthy();
    expect(within(done).getByText(/^The server records only plain HTTP streams/)).toBeTruthy();
    expect(within(done).queryByText('core text A')).toBeNull();
    expect(within(done).queryByText('core text C')).toBeNull();
  });

  it('asks before stopping a running recording, then stops it once (L1-guide-library-4)', async () => {
    rpc.handlers['reminders.list'] = () => [];
    rpc.handlers['recordings.list'] = () => [rec({ id: 'run', status: 'recording', start: at(-10), end: at(20), startedAt: at(-11), bytes: 1_000_000 })];
    let finish: (v: null) => void = () => undefined;
    rpc.handlers['recordings.cancel'] = () => new Promise<null>((resolve) => (finish = resolve));
    renderAt('/scheduled', [{ path: '/scheduled', element: <ScheduledPage /> }]);

    const stop = await screen.findByTestId('recording-stop');
    fireEvent.click(stop);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Stop recording?')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep recording' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(rpc.callsOf('recordings.cancel')).toEqual([]);

    fireEvent.click(stop);
    const confirm = await screen.findByTestId('stop-recording-confirm');
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.getByTestId('recording-stop').getAttribute('aria-disabled')).toBe('true'));
    fireEvent.click(screen.getByTestId('recording-stop'));
    expect(rpc.callsOf('recordings.cancel')).toEqual([{ id: 'run' }]);
    finish(null);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(rpc.callsOf('recordings.cancel')).toEqual([{ id: 'run' }]);
  });

  it('marks a waiting recording apart from a live one and flags one stopped early (L1-guide-library-15, -9)', async () => {
    rpc.handlers['reminders.list'] = () => [];
    rpc.handlers['recordings.list'] = () => [
      rec({ id: 'next' }),
      rec({ id: 'cut', status: 'completed', start: at(-120), end: at(-60), paddingAfterMinutes: 0, endedAt: at(-90), fileNames: ['a.ts'], bytes: 10 }),
      rec({ id: 'full', title: 'Whole', status: 'completed', start: at(-240), end: at(-180), paddingAfterMinutes: 0, endedAt: at(-180), fileNames: ['b.ts'], bytes: 10 }),
    ];
    renderAt('/scheduled', [{ path: '/scheduled', element: <ScheduledPage /> }]);

    const next = await screen.findByTestId('scheduled-upcoming');
    expect(within(next).getByTestId('upcoming-record-mark')).toBeTruthy();
    expect(within(next).getByText('Will record')).toBeTruthy();
    const done = screen.getAllByTestId('finished-row');
    const statusOf = (row: HTMLElement) => row.querySelector('[data-status]:not([data-testid])')?.textContent;
    expect(done.map(statusOf)).toEqual(['Stopped early', 'Completed']);
  });

  it('plays a finished recording from its row, and says a series will record its next airing', async () => {
    rpc.handlers['reminders.list'] = () => [];
    rpc.handlers['recordings.list'] = () => [
      rec({ id: 'r1', status: 'completed', start: at(-200), end: at(-140), fileNames: ['a.ts'], bytes: 2_500_000 }),
      rec({ id: 'r2', title: 'Gold Rush', status: 'missed', start: at(-400), end: at(-340), ruleId: 'rule1', errorCode: 'missedNotRunning', error: 'x' }),
    ];
    rpc.handlers['recordings.library'] = () => [file({ id: 'r.r1.2', part: 2 }), file({ id: 'r.r1.1', part: 1 })];
    rpc.handlers['recordings.playSource'] = (args) => ({ url: `http://x/${(args as { id: string }).id}`, kind: 'vod', title: 'Film' });
    renderAt('/scheduled', [{ path: '/scheduled', element: <ScheduledPage /> }]);
    const finished = await screen.findByTestId('scheduled-finished');
    // The first part plays; the list entry's X leaves the files where they are.
    const play = await within(finished).findByTestId('finished-play');
    expect(play.getAttribute('aria-label')).toBe('Play Film');
    fireEvent.click(play);
    await waitFor(() => expect(fakePlayer.played.map((x) => x.url)).toEqual(['http://x/r.r1.1']));
    // So does a press on its words; a missed one has nothing to press but Remove.
    const [first, missed] = within(finished).getAllByTestId('finished-row');
    fireEvent.click(first!.querySelector('[data-action="open"]')!);
    await waitFor(() => expect(fakePlayer.played).toHaveLength(2));
    expect(within(missed!).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Remove Gold Rush from the list']);
    // Where recordings end up is said once, beside the heading.
    expect(within(finished).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([['In My videos', '/my-videos?filter=recordings']]);
    expect(within(finished).getByText('The series will record the next airing.')).toBeTruthy();
  });

  it('explains when the server cannot record', async () => {
    rpc.handlers['recordings.capabilities'] = () => ({ supported: false, mpv: false, reason: 'no mpv' });
    rpc.handlers['reminders.list'] = () => [{ id: 'm1', ref, channelName: 'Alpha', title: 'News', start: at(30), end: at(60), status: 'pending' }];
    rpc.handlers['recordings.list'] = () => [];
    renderAt('/scheduled', [{ path: '/scheduled', element: <ScheduledPage /> }]);
    expect(await screen.findByText(/This server can't record TV/)).toBeTruthy();
  });
});

describe('the recordings of My videos', () => {
  const recordings = () => renderAt('/my-videos?filter=recordings', [{ path: '/my-videos', element: <MyVideosPage /> }]);
  beforeEach(() => {
    usePendingRemovals.setState({ ids: new Set() });
    rpc.handlers['myvideos.list'] = () => [];
    rpc.handlers['recordings.list'] = () => [];
  });

  it('plays, and a file that is gone says so and can only be taken off the list', async () => {
    rpc.handlers['recordings.library'] = () => [file({}), file({ id: 'r.r1.1', fileName: 'Alpha - Film - 2026-10-12 1800 (part 2).ts', part: 2, fileAvailable: false })];
    rpc.handlers['recordings.playSource'] = (args) => ({ url: `http://x/${(args as { id: string }).id}`, kind: 'vod', title: 'Film' });
    recordings();

    const [first, second, ...rest] = await screen.findAllByTestId('recording-file');
    expect(rest).toHaveLength(0);
    if (!first || !second) throw new Error('expected two rows');
    expect(second.textContent).toContain('Part 2');
    expect(within(second).getByTestId('recording-missing')).toBeTruthy();
    expect(within(second).queryByTestId('recording-play')).toBeNull();
    expect(within(second).getAllByRole('button').map((b) => b.textContent)).toEqual(['Remove']);
    expect(within(first).getByText('2.4 MB', { exact: false })).toBeTruthy();

    fireEvent.click(within(first).getByTestId('recording-play'));
    await waitFor(() => expect(fakePlayer.played.map((s) => s.url)).toEqual(['http://x/r.r1.0']));
  });

  it('deletes with undo, from the menu or with Delete: nothing is removed until the undo window passes', async () => {
    rpc.handlers['recordings.library'] = () => [file({}), file({ id: 'r.r1.1', title: 'News' })];
    rpc.handlers['recordings.delete'] = () => null;
    recordings();
    await openLineMenu('Film');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    await waitFor(() => expect(screen.getAllByTestId('recording-file')).toHaveLength(1));
    const line = screen.getByTestId('recording-file').closest<HTMLElement>('[role="listitem"]')!;
    act(() => line.focus());
    fireEvent.keyDown(line, { key: 'Delete' });
    await waitFor(() => expect(screen.queryByTestId('recording-file')).toBeNull());
    expect(rpc.callsOf('recordings.delete')).toEqual([]);
  });

  it('a file that is still being written cannot be deleted', async () => {
    rpc.handlers['recordings.library'] = () => [file({ status: 'recording' })];
    recordings();
    const line = (await screen.findByTestId('recording-file')).closest<HTMLElement>('[role="listitem"]')!;
    act(() => line.focus());
    fireEvent.keyDown(line, { key: 'Delete' });
    expect(screen.getByTestId('recording-file')).toBeTruthy();
    await openLineMenu('Film');
    expect((screen.getByRole('menuitem', { name: 'Delete' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows the empty state', async () => {
    rpc.handlers['recordings.library'] = () => [];
    recordings();
    expect(await screen.findByText('No recordings yet')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open TV guide' }).getAttribute('href')).toBe('/epg');
  });
});
