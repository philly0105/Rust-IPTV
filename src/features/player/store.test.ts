import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Channel, ItemRef, PlayerSource, Settings } from '@/api/types';

const handlers: Record<string, (args: unknown) => unknown> = {};
const rpcMock = vi.fn(async (name: string, args?: unknown) => {
  const h = handlers[name];
  if (!h) throw new Error(`unmocked rpc ${name}`);
  return h(args);
});

const env = vi.hoisted(() => ({ desktop: false }));
vi.mock('@/api/transport', () => ({
  rpc: (name: string, args?: unknown) => rpcMock(name, args),
  get isDesktop() {
    return env.desktop;
  },
  proxiedUrl: (s: { url: string }) => s.url,
}));
// The parental gate has its own tests (parentalHook.test.ts); here everything may play.
vi.mock('./parentalHook', () => ({ ensurePlaybackAllowed: async () => true }));
const invalidateWatched = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/features/vod/lib/watchedQueries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/vod/lib/watchedQueries')>()),
  invalidateWatched: () => invalidateWatched(),
}));

const store = await import('./store');
const { CATCHUP_RESUME_KEY, readCatchupResume } = await import('./catchupResume');
const media = await import('./media');
const nowNext = await import('./nowNext');
const { queryClient, rpcKey } = await import('@/api/query');
const { itemKey } = await import('@/api/types');
const { usePlayerStore, playItem, playChannel, playOnceResolved, playSource, restorePlayback, isBroughtBack, zap, zapToNumber, handleEnded, registerStage, RESUME_KEY, SAVE_INTERVAL_MS } =
  store;

const liveRef: ItemRef = { sourceId: 's1', contentType: 'live', itemId: '101' };
const movieRef: ItemRef = { sourceId: 's1', contentType: 'movie', itemId: '201' };

function vod(id: string, extra: Partial<PlayerSource> = {}): PlayerSource {
  return {
    url: `http://h/movie/${id}.mp4`,
    kind: 'direct',
    title: `Movie ${id}`,
    isLive: false,
    isRadio: false,
    ref: { sourceId: 's1', contentType: 'movie', itemId: id },
    ...extra,
  };
}

function channel(n: number, extra: Partial<Channel> = {}): Channel {
  return {
    ref: { sourceId: 's1', contentType: 'live', itemId: String(100 + n) },
    name: `Channel ${n}`,
    number: n,
    categoryId: 'news',
    categoryName: 'News',
    isRadio: false,
    ...extra,
  };
}

const calls = (name: string): unknown[] => rpcMock.mock.calls.filter((c) => c[0] === name).map((c) => c[1]);
const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

beforeEach(() => {
  for (const k of Object.keys(handlers)) delete handlers[k];
  rpcMock.mockClear();
  sessionStorage.clear();
  localStorage.clear();
  store.__resetPlayerForTests();
  media.resetMedia();
  handlers['settings.get'] = () => ({ player: 'html5', playerAutoplayNextEpisode: true });
  handlers['recent.add'] = () => undefined;
  handlers['positions.set'] = () => undefined;
  handlers['positions.get'] = () => null;
  handlers['sources.get'] = () => ({ id: 's1', kind: 'xtream' });
});

afterEach(() => {
  store.__resetPlayerForTests();
  vi.useRealTimers();
});

describe('store transitions', () => {
  it('uses an archive source duration for the initial seek timeline', async () => {
    await usePlayerStore.getState().play(vod('1', { durationSeconds: 25 * 60 }));

    expect(usePlayerStore.getState().durationSeconds).toBe(25 * 60);
  });

  it('play -> loading in the mini dock, recent.add, then stop -> idle', async () => {
    await usePlayerStore.getState().play(vod('1'));
    let s = usePlayerStore.getState();
    expect(s.status).toBe('loading');
    expect(s.mode).toBe('inline');
    expect(s.dock).toBe('mini');
    expect(calls('recent.add')).toEqual([
      {
        ref: { sourceId: 's1', contentType: 'movie', itemId: '1' },
        snapshot: expect.objectContaining({ title: 'Movie 1', contentType: 'movie' }),
      },
    ]);

    usePlayerStore.getState().stop();
    s = usePlayerStore.getState();
    expect(s.status).toBe('idle');
    expect(s.source).toBeUndefined();
    expect(s.dock).toBe('hidden');
  });

  it('docks into a mounted stage and falls back to mini when the stage unmounts', async () => {
    const unregister = registerStage();
    await usePlayerStore.getState().play(vod('1'));
    expect(usePlayerStore.getState().dock).toBe('stage');
    unregister();
    expect(usePlayerStore.getState().dock).toBe('mini');
  });

  it('drives the registered controller', async () => {
    const ctl = { play: vi.fn(), pause: vi.fn(), seekTo: vi.fn(), setVolume: vi.fn(), setMuted: vi.fn() };
    store.setController(ctl);
    await usePlayerStore.getState().play(vod('1'));
    store.reportStatus('playing');
    store.reportProgress(30, 100);
    usePlayerStore.getState().togglePlay();
    expect(ctl.pause).toHaveBeenCalled();
    usePlayerStore.getState().seekBy(500);
    // A step goes out once the steps stop (PL-4).
    store.commitPendingSeek();
    expect(ctl.seekTo).toHaveBeenLastCalledWith(100);
    usePlayerStore.getState().setVolume(1.7);
    expect(usePlayerStore.getState().volume).toBe(1);
    usePlayerStore.getState().toggleMute();
    expect(ctl.setMuted).toHaveBeenLastCalledWith(true);
    expect(usePlayerStore.getState().muted).toBe(true);
  });

  it('shows the minute reached when an archive engine snaps a seek', async () => {
    const ctl = { play: vi.fn(), pause: vi.fn(), seekTo: vi.fn((seconds: number) => Math.floor(seconds / 60) * 60), setVolume: vi.fn(), setMuted: vi.fn() };
    store.setController(ctl);
    await usePlayerStore.getState().play(vod('1'));
    usePlayerStore.getState().seekTo(139 * 60 + 35);
    expect(ctl.seekTo).toHaveBeenLastCalledWith(139 * 60 + 35);
    expect(usePlayerStore.getState().positionSeconds).toBe(139 * 60);
  });

  it('external player setting opens vlc and hides the dock (desktop)', async () => {
    env.desktop = true;
    try {
      handlers['settings.get'] = () => ({ player: 'vlc' });
      handlers['player.openExternal'] = () => undefined;
      await usePlayerStore.getState().play(vod('1'));
      const s = usePlayerStore.getState();
      expect(s.mode).toBe('external');
      expect(s.dock).toBe('hidden');
      expect(s.status).toBe('playing');
      expect(calls('player.openExternal')).toEqual([
        { player: 'vlc', source: expect.objectContaining({ url: 'http://h/movie/1.mp4' }) },
      ]);
      expect(sessionStorage.getItem(RESUME_KEY)).toBeNull();
    } finally {
      env.desktop = false;
    }
  });

  it('selects live, catch-up, and movie or series players independently', async () => {
    const choices = { player: 'embedded-mpv', livePlayer: 'embedded-mpv', catchupPlayer: 'html5', vodPlayer: 'vlc' } as const;
    expect(store.playerForSource(choices, { isLive: true, isRadio: false })).toBe('embedded-mpv');
    expect(store.playerForSource(choices, { isLive: false, isRadio: false, catchupProgramStart: '2026-10-25T10:00:00Z' })).toBe('html5');
    expect(store.playerForSource(choices, { isLive: false, isRadio: false })).toBe('vlc');
    expect(store.playerForSource(choices, { isLive: false, isRadio: true })).toBe('embedded-mpv');
    expect(store.playerForSource({ player: 'mpv' }, { isLive: false, isRadio: false })).toBe('mpv');
    env.desktop = true;
    try {
      handlers['settings.get'] = () => choices;
      handlers['player.openExternal'] = () => undefined;
      await usePlayerStore.getState().play(vod('1'));
      expect(usePlayerStore.getState().mode).toBe('external');
      expect(calls('player.openExternal')).toEqual([{
        player: 'vlc', source: expect.objectContaining({ url: 'http://h/movie/1.mp4' }),
      }]);
    } finally {
      env.desktop = false;
    }
  });

  it('a saved mpv or vlc plays in the built-in player in the browser', async () => {
    for (const player of ['mpv', 'vlc'] as const) {
      store.setSettingsCache({ player } as Settings);
      await usePlayerStore.getState().play(vod('1'));
      expect(usePlayerStore.getState().mode).toBe('inline');
    }
    expect(calls('player.openExternal')).toEqual([]);
    expect(store.modeForSettings('mpv', { ...vod('2'), isRadio: true })).toBe('radio');
  });

  it('embedded-mpv falls back to inline outside the desktop shell; radio gets radio mode', async () => {
    handlers['settings.get'] = () => ({ player: 'embedded-mpv' });
    await usePlayerStore.getState().play(vod('1'));
    expect(usePlayerStore.getState().mode).toBe('inline');
    expect(store.modeForSettings('html5', { ...vod('2'), isRadio: true })).toBe('radio');
    env.desktop = true;
    expect(store.modeForSettings('mpv', { ...vod('2'), isRadio: true })).toBe('external');
    env.desktop = false;
  });

  it('a ClearKey source plays in the built-in player whatever player is set', async () => {
    const keyed = { ...vod('2'), drm: { clearKeys: { aa: 'bb' } } };
    env.desktop = true;
    try {
      expect(store.modeForSettings('mpv', keyed)).toBe('inline');
      expect(store.modeForSettings('vlc', keyed)).toBe('inline');
      expect(store.modeForSettings('embedded-mpv', keyed)).toBe('inline');
      expect(store.modeForSettings('embedded-mpv', vod('2'))).toBe('embedded-mpv');
    } finally {
      env.desktop = false;
    }
  });

  it('queue next/prev and the autoplay-next card at the end', async () => {
    const queue = [vod('1'), vod('2'), vod('3')];
    await usePlayerStore.getState().play(queue[1]!, { queue });
    expect(store.nextInQueue()?.ref?.itemId).toBe('3');
    expect(store.prevInQueue()?.ref?.itemId).toBe('1');

    store.reportProgress(90, 100);
    handleEnded();
    expect(usePlayerStore.getState().status).toBe('paused');
    expect(media.useMediaStore.getState().upNext?.source.ref?.itemId).toBe('3');
    expect(calls('positions.set').at(-1)).toMatchObject({ positionSeconds: 100, durationSeconds: 100 });

    usePlayerStore.getState().next();
    await flush();
    expect(usePlayerStore.getState().source?.ref?.itemId).toBe('3');
    expect(usePlayerStore.getState().queue).toHaveLength(3);
  });
});

describe('startup and stall watchdog', () => {
  const { reportStatus, STARTUP_TIMEOUT_MS, CATCHUP_STARTUP_TIMEOUT_MS } = store;

  it('allows a slow catch-up programme longer to show its first frame', async () => {
    vi.useFakeTimers();
    await usePlayerStore.getState().play(vod('1', {
      ref: liveRef,
      url: 'http://h/timeshift/1.ts',
      catchupProgramStart: '2026-10-25T10:00:00Z',
      durationSeconds: 3600,
    }));
    await vi.advanceTimersByTimeAsync(STARTUP_TIMEOUT_MS);
    expect(usePlayerStore.getState().status).toBe('loading');
    await vi.advanceTimersByTimeAsync(CATCHUP_STARTUP_TIMEOUT_MS - STARTUP_TIMEOUT_MS);
    expect(usePlayerStore.getState().status).toBe('error');
  });

  it('a stream that never starts (401 Basic, no engine event) ends in a timeout error with Retry', async () => {
    vi.useFakeTimers();
    await usePlayerStore.getState().play(vod('1'));
    expect(usePlayerStore.getState().status).toBe('loading');
    await vi.advanceTimersByTimeAsync(STARTUP_TIMEOUT_MS - 1);
    expect(usePlayerStore.getState().status).toBe('loading');
    await vi.advanceTimersByTimeAsync(1);
    expect(usePlayerStore.getState().status).toBe('error');
    expect(media.useMediaStore.getState().errorCode).toBe('timeout');
    const { classifyStreamError } = await import('./errors');
    expect(classifyStreamError({ code: 'timeout', message: usePlayerStore.getState().error })).toBe('timeout');
  });

  it('starting playback, pausing, stopping or switching items disarms or restarts it', async () => {
    vi.useFakeTimers();
    await usePlayerStore.getState().play(vod('1'));
    await vi.advanceTimersByTimeAsync(STARTUP_TIMEOUT_MS - 1000);
    reportStatus('playing');
    await vi.advanceTimersByTimeAsync(STARTUP_TIMEOUT_MS * 2);
    expect(usePlayerStore.getState().status).toBe('playing');

    // A stall later in playback gets a fresh full window.
    reportStatus('loading');
    await vi.advanceTimersByTimeAsync(STARTUP_TIMEOUT_MS - 1);
    expect(usePlayerStore.getState().status).toBe('loading');
    reportStatus('paused');
    await vi.advanceTimersByTimeAsync(STARTUP_TIMEOUT_MS);
    expect(usePlayerStore.getState().status).toBe('paused');

    await usePlayerStore.getState().play(vod('2'));
    await vi.advanceTimersByTimeAsync(STARTUP_TIMEOUT_MS - 1000);
    await usePlayerStore.getState().play(vod('3'));
    await vi.advanceTimersByTimeAsync(STARTUP_TIMEOUT_MS - 1000);
    expect(usePlayerStore.getState().status).toBe('loading');
    usePlayerStore.getState().stop();
    await vi.advanceTimersByTimeAsync(STARTUP_TIMEOUT_MS * 2);
    expect(usePlayerStore.getState().status).toBe('idle');
  });
});

describe('up next and queue advance', () => {
  /** A queue entry the way series pages build them: no URL yet, resolved on advance. */
  const placeholder = (ep: string): PlayerSource => ({
    url: '',
    kind: 'direct',
    title: `Episode ${ep}`,
    isLive: false,
    isRadio: false,
    ref: { sourceId: 's1', contentType: 'series', itemId: '9' },
    episodeId: ep,
  });

  it('the countdown advances by itself, with no card mounted', async () => {
    vi.useFakeTimers();
    const queue = [vod('1'), vod('2')];
    await usePlayerStore.getState().play(queue[0]!, { queue });
    store.reportProgress(100, 100);
    handleEnded();
    expect(media.useMediaStore.getState().upNext).toBeTruthy();
    await vi.advanceTimersByTimeAsync(media.UP_NEXT_SECONDS * 1000 + 50);
    expect(media.useMediaStore.getState().upNext).toBeUndefined();
    expect(usePlayerStore.getState().source?.ref?.itemId).toBe('2');
  });

  it('seeking back into the episode cancels the countdown', async () => {
    vi.useFakeTimers();
    const queue = [vod('1'), vod('2')];
    await usePlayerStore.getState().play(queue[0]!, { queue });
    store.reportProgress(100, 100);
    handleEnded();
    usePlayerStore.getState().seekTo(40);
    expect(media.useMediaStore.getState().upNext).toBeUndefined();
    await vi.advanceTimersByTimeAsync(media.UP_NEXT_SECONDS * 1000 + 50);
    expect(usePlayerStore.getState().source?.ref?.itemId).toBe('1');
  });

  it('next() resolves a placeholder entry and resumes its saved position', async () => {
    handlers['xtream.streamUrl'] = (a) => ({
      url: `http://x/series/${(a as { episodeId: string }).episodeId}.mkv`,
      kind: 'direct',
      title: 'srv',
      isLive: false,
      isRadio: false,
    });
    handlers['positions.get'] = (a) =>
      (a as { episodeId?: string }).episodeId === 'e2' ? { positionSeconds: 300, durationSeconds: 1200, updatedAt: '' } : null;
    const queue = [placeholder('e1'), placeholder('e2')];
    await usePlayerStore.getState().play({ ...queue[0]!, url: 'http://x/series/e1.mkv' }, { queue });
    usePlayerStore.getState().next();
    await vi.waitFor(() => expect(usePlayerStore.getState().source?.url).toBe('http://x/series/e2.mkv'));
    expect(calls('xtream.streamUrl').at(-1)).toMatchObject({ episodeId: 'e2' });
    expect(usePlayerStore.getState().source).toMatchObject({ episodeId: 'e2', title: 'Episode e2', resumeSeconds: 300 });
    expect(usePlayerStore.getState().queue).toHaveLength(2);
  });

  it('a failed advance shows the error on the new item, and Retry resolves again', async () => {
    let fail = true;
    handlers['xtream.streamUrl'] = () => {
      if (fail) throw Object.assign(new Error('HTTP 403'), { code: 'auth' });
      return { url: 'http://x/series/e2.mkv', kind: 'direct', title: 'srv', isLive: false, isRadio: false };
    };
    const queue = [placeholder('e1'), placeholder('e2')];
    await usePlayerStore.getState().play({ ...queue[0]!, url: 'http://x/series/e1.mkv' }, { queue });
    usePlayerStore.getState().next();
    await vi.waitFor(() => expect(usePlayerStore.getState().status).toBe('error'));
    // The error belongs to episode 2, with no media URL left from episode 1.
    expect(usePlayerStore.getState().source).toMatchObject({ episodeId: 'e2', url: '' });
    expect(media.useMediaStore.getState().errorCode).toBe('auth');

    fail = false;
    expect(store.retryResolve()).toBe(true);
    await vi.waitFor(() => expect(usePlayerStore.getState().source?.url).toBe('http://x/series/e2.mkv'));
    expect(media.useMediaStore.getState().errorCode).toBeUndefined();
  });

  it('retryResolve leaves media errors to the surface', async () => {
    await usePlayerStore.getState().play(vod('1'));
    store.reportStatus('error', 'HTTP 404');
    expect(store.retryResolve()).toBe(false);
  });

  it.each([
    ['marked watched, core resume mid-way', { positionSeconds: 600, durationSeconds: 1200, watched: true }, 600],
    ['kept at its end (C13), core resume at the end', { positionSeconds: 1200, durationSeconds: 1200, watched: true }, 1200],
    ['finished past 95 %, not flagged', { positionSeconds: 1170, durationSeconds: 1200, watched: false }, 1170],
  ])('a direct play of an episode %s starts at 0', async (_name, row, coreResume) => {
    handlers['sources.get'] = () => ({ id: 's1', kind: 'xtream' });
    handlers['xtream.streamUrl'] = () => ({
      url: 'http://x/series/e5.mkv',
      kind: 'direct',
      title: 'srv',
      isLive: false,
      isRadio: false,
      resumeSeconds: coreResume,
    });
    handlers['positions.get'] = () => ({ ref: { sourceId: 's1', contentType: 'series', itemId: '9' }, episodeId: 'e5', updatedAt: '', ...row });
    await playItem({ ref: { sourceId: 's1', contentType: 'series', itemId: '9' }, episodeId: 'e5', title: 'Show', isLive: false, sourceKind: 'xtream' });
    expect(usePlayerStore.getState().source?.url).toBe('http://x/series/e5.mkv');
    expect(usePlayerStore.getState().source?.resumeSeconds).toBeUndefined();
    expect(usePlayerStore.getState().positionSeconds).toBe(0);
  });

  it('a core resume on an unfinished episode is kept, and kept when the saved row cannot be read', async () => {
    handlers['xtream.streamUrl'] = () => ({ url: 'http://x/series/e5.mkv', kind: 'direct', title: 'srv', isLive: false, isRadio: false, resumeSeconds: 300 });
    handlers['positions.get'] = () => ({ ref: { sourceId: 's1', contentType: 'series', itemId: '9' }, episodeId: 'e5', positionSeconds: 300, durationSeconds: 1200, updatedAt: '', watched: false });
    const args = { ref: { sourceId: 's1', contentType: 'series' as const, itemId: '9' }, episodeId: 'e5', title: 'Show', isLive: false, sourceKind: 'xtream' as const };
    await playItem(args);
    expect(usePlayerStore.getState().source?.resumeSeconds).toBe(300);
    handlers['positions.get'] = () => {
      throw new Error('db busy');
    };
    await playItem(args);
    expect(usePlayerStore.getState().source?.resumeSeconds).toBe(300);
  });

  it('fromStart plays from 0, reads no resume source and leaves the saved row alone (VL-start-over-unwatches)', async () => {
    handlers['xtream.streamUrl'] = () => ({ url: 'http://x/movie/9.mkv', kind: 'direct', title: 'srv', isLive: false, isRadio: false, resumeSeconds: 900 });
    // A watched movie replayed part-way: a resume point the plain play would use.
    handlers['positions.get'] = () => ({ ref: { sourceId: 's1', contentType: 'movie', itemId: '9' }, positionSeconds: 900, durationSeconds: 3000, updatedAt: '', watched: true });
    const args = { ref: { sourceId: 's1', contentType: 'movie' as const, itemId: '9' }, title: 'Film', isLive: false, sourceKind: 'xtream' as const };
    await playItem(args);
    expect(usePlayerStore.getState().source?.resumeSeconds).toBe(900);
    const before = calls('positions.get').length;
    await playItem({ ...args, fromStart: true });
    expect(usePlayerStore.getState().source?.resumeSeconds).toBeUndefined();
    expect(usePlayerStore.getState().positionSeconds).toBe(0);
    expect(calls('positions.get')).toHaveLength(before);
    expect(calls('positions.remove')).toHaveLength(0);
  });

  it('a start over whose lookup fails keeps the saved row, and its Retry still starts from 0', async () => {
    let fail = true;
    handlers['xtream.streamUrl'] = () => {
      if (fail) throw new Error('network down');
      return { url: 'http://x/movie/9.mkv', kind: 'direct', title: 'srv', isLive: false, isRadio: false, resumeSeconds: 900 };
    };
    handlers['positions.get'] = () => ({ ref: { sourceId: 's1', contentType: 'movie', itemId: '9' }, positionSeconds: 900, durationSeconds: 3000, updatedAt: '', watched: false });
    const args = { ref: { sourceId: 's1', contentType: 'movie' as const, itemId: '9' }, title: 'Film', isLive: false, sourceKind: 'xtream' as const, fromStart: true };
    await expect(playItem(args)).rejects.toThrow('network down');
    expect(usePlayerStore.getState().status).toBe('error');
    expect(calls('positions.remove')).toHaveLength(0);
    fail = false;
    expect(store.retryResolve()).toBe(true);
    await vi.waitFor(() => expect(usePlayerStore.getState().source?.url).toBe('http://x/movie/9.mkv'));
    expect(usePlayerStore.getState().source?.resumeSeconds).toBeUndefined();
  });

  it('a resume of a few seconds is not applied', async () => {
    handlers['positions.get'] = () => ({ ref: movieRef, positionSeconds: 3, durationSeconds: 1000, updatedAt: '' });
    await playSource(vod('201'));
    expect(usePlayerStore.getState().source?.resumeSeconds).toBeUndefined();
    await playSource(vod('202', { resumeSeconds: 4 }));
    expect(usePlayerStore.getState().source?.resumeSeconds).toBeUndefined();
    await playSource(vod('203', { resumeSeconds: 60 }));
    expect(usePlayerStore.getState().source?.resumeSeconds).toBe(60);
  });
});

describe('resume persistence', () => {
  it('keeps an archived live programme and its position across a restart without saving its URL', async () => {
    vi.useFakeTimers();
    const start = new Date('2026-10-23T10:00:00Z').toISOString();
    await usePlayerStore.getState().play({
      url: 'http://provider.example/archive?password=secret', kind: 'direct', title: 'Channel 1',
      subtitle: 'Morning Show', ref: liveRef, isLive: false, isRadio: false,
      catchupProgramStart: start, durationSeconds: 3600,
    });
    store.reportStatus('playing');
    store.reportProgress(1800, 3600);
    vi.advanceTimersByTime(SAVE_INTERVAL_MS);
    expect(readCatchupResume()).toMatchObject({
      ref: liveRef, program: { title: 'Morning Show', start }, positionSeconds: 1800,
    });
    expect(localStorage.getItem(CATCHUP_RESUME_KEY)).not.toContain('password=secret');
    usePlayerStore.getState().stop();
    expect(readCatchupResume()?.positionSeconds).toBe(1800);
    expect(sessionStorage.getItem(RESUME_KEY)).toBeNull();
    await usePlayerStore.getState().play({ url: 'http://h/live.m3u8', kind: 'hls', title: 'Live', isLive: true, isRadio: false, ref: liveRef });
    expect(readCatchupResume()).toBeNull();
  });

  it('writes sessionStorage on play and positions.set every 5 s for VOD', async () => {
    vi.useFakeTimers();
    await usePlayerStore.getState().play(vod('1'));
    expect(JSON.parse(sessionStorage.getItem(RESUME_KEY)!)).toMatchObject({
      source: { url: 'http://h/movie/1.mp4' },
      mode: 'inline',
    });

    store.reportStatus('playing');
    store.reportProgress(42.7, 600);
    vi.advanceTimersByTime(SAVE_INTERVAL_MS);
    expect(calls('positions.set')).toEqual([
      expect.objectContaining({
        ref: { sourceId: 's1', contentType: 'movie', itemId: '1' },
        positionSeconds: 42,
        durationSeconds: 600,
      }),
    ]);
    expect(JSON.parse(sessionStorage.getItem(RESUME_KEY)!).positionSeconds).toBeCloseTo(42.7);

    // No progress, no duplicate write.
    vi.advanceTimersByTime(SAVE_INTERVAL_MS);
    expect(calls('positions.set')).toHaveLength(1);

    store.reportProgress(50, 600);
    usePlayerStore.getState().stop();
    expect(calls('positions.set').at(-1)).toMatchObject({ positionSeconds: 50 });
    expect(sessionStorage.getItem(RESUME_KEY)).toBeNull();
  });

  it('a resume that was not applied keeps the saved spot through the first seconds (PV-03)', async () => {
    vi.useFakeTimers();
    // Saved at 30:00, but the file is 10:00 long: playback starts at 0.
    await usePlayerStore.getState().play(vod('1', { resumeSeconds: 1800 }));
    store.reportStatus('playing');
    store.reportProgress(4, 600);
    vi.advanceTimersByTime(SAVE_INTERVAL_MS);
    usePlayerStore.getState().stop();
    expect(calls('positions.set')).toEqual([]);

    await usePlayerStore.getState().play(vod('1', { resumeSeconds: 1800 }));
    store.reportStatus('playing');
    store.reportProgress(12, 600);
    vi.advanceTimersByTime(SAVE_INTERVAL_MS);
    expect(calls('positions.set').at(-1)).toMatchObject({ positionSeconds: 12 });
  });

  it('tray Quit saves a seek made since the last 5 s save, and the quit waits for it', async () => {
    const { QUIT_FLUSH_EVENT } = await import('@/api/window');
    let landed = false;
    handlers['positions.set'] = async () => {
      await new Promise((r) => setTimeout(r, 5));
      landed = true;
    };
    await usePlayerStore.getState().play(vod('1'));
    store.reportStatus('playing');
    store.reportProgress(300, 600); // a seek, 2 s before the next periodic save
    const work: Promise<unknown>[] = [];
    window.dispatchEvent(new CustomEvent(QUIT_FLUSH_EVENT, { detail: { waitUntil: (p: Promise<unknown>) => work.push(p) } }));
    expect(calls('positions.set').at(-1)).toMatchObject({ positionSeconds: 300 });
    expect(JSON.parse(sessionStorage.getItem(RESUME_KEY)!).positionSeconds).toBe(300);
    expect(work).toHaveLength(1);
    expect(landed).toBe(false);
    await Promise.all(work);
    expect(landed).toBe(true);
  });

  it('does not track positions for live channels', async () => {
    vi.useFakeTimers();
    await usePlayerStore
      .getState()
      .play({ url: 'http://h/live.m3u8', kind: 'hls', title: 'Live', isLive: true, isRadio: false, ref: liveRef });
    store.reportStatus('playing');
    store.reportProgress(120);
    vi.advanceTimersByTime(SAVE_INTERVAL_MS * 2);
    expect(calls('positions.set')).toHaveLength(0);
  });

  it('restorePlayback replays the saved item with its position', async () => {
    sessionStorage.setItem(RESUME_KEY, JSON.stringify({ source: vod('7'), positionSeconds: 321, mode: 'inline', savedAt: 1 }));
    await expect(restorePlayback()).resolves.toBe(true);
    const s = usePlayerStore.getState();
    expect(s.source?.ref?.itemId).toBe('7');
    expect(s.source?.resumeSeconds).toBe(321);
    expect(s.positionSeconds).toBe(321);
    // Multi-view tells it from what somebody starts there.
    expect(isBroughtBack(s.source)).toBe(true);
    await playSource(vod('201'));
    expect(isBroughtBack(usePlayerStore.getState().source)).toBe(false);
  });

  it('restorePlayback ignores missing, corrupt and external records', async () => {
    await expect(restorePlayback()).resolves.toBe(false);
    sessionStorage.setItem(RESUME_KEY, '{nope');
    await expect(restorePlayback()).resolves.toBe(false);
    sessionStorage.setItem(RESUME_KEY, JSON.stringify({ source: vod('7'), positionSeconds: 3, mode: 'external' }));
    await expect(restorePlayback()).resolves.toBe(false);
    expect(usePlayerStore.getState().source).toBeUndefined();
  });

  it('playSource picks up a saved backend position below 95 %', async () => {
    handlers['positions.get'] = () => ({ ref: movieRef, positionSeconds: 400, durationSeconds: 1000, updatedAt: '' });
    await playSource(vod('201'));
    expect(usePlayerStore.getState().source?.resumeSeconds).toBe(400);
    handlers['positions.get'] = () => ({ ref: movieRef, positionSeconds: 990, durationSeconds: 1000, updatedAt: '' });
    await playSource(vod('202'));
    expect(usePlayerStore.getState().source?.resumeSeconds).toBeUndefined();
  });
});

describe('playItem resolution by kind', () => {
  const base = { title: 'Demo', isLive: true } as const;

  it('xtream uses xtream.streamUrl', async () => {
    handlers['xtream.streamUrl'] = () => ({ url: 'http://x/live/101.m3u8', kind: 'hls', title: 'srv', isLive: true, isRadio: false });
    await playItem({ ...base, ref: liveRef, sourceKind: 'xtream' });
    expect(calls('xtream.streamUrl')).toEqual([{ ref: liveRef }]);
    expect(usePlayerStore.getState().source).toMatchObject({
      url: 'http://x/live/101.m3u8',
      kind: 'hls',
      title: 'Demo',
      ref: liveRef,
    });
  });

  it('stalker uses stalker.streamUrl with the episode id', async () => {
    const ref: ItemRef = { sourceId: 's2', contentType: 'series', itemId: '9' };
    handlers['stalker.streamUrl'] = () => ({ url: 'http://st/e.mp4', kind: 'direct', title: 'x', isLive: false, isRadio: false });
    await playItem({ title: 'Show', isLive: false, ref, episodeId: 'e3', sourceKind: 'stalker' });
    expect(calls('stalker.streamUrl')).toEqual([{ ref, episodeId: 'e3' }]);
    expect(usePlayerStore.getState().source).toMatchObject({ url: 'http://st/e.mp4', episodeId: 'e3' });
  });

  it('m3u uses the catalog.item url plus the source headers', async () => {
    handlers['catalog.item'] = () => ({ ...channel(1), url: 'http://m/stream.mpd' });
    handlers['sources.get'] = () => ({ id: 's1', kind: 'm3u', m3u: { headers: { userAgent: 'UA/1', referer: '' } } });
    await playItem({ ...base, ref: liveRef, sourceKind: 'm3u' });
    expect(usePlayerStore.getState().source).toMatchObject({
      url: 'http://m/stream.mpd',
      kind: 'dash',
      headers: { userAgent: 'UA/1' },
    });
  });

  it('an m3u channel with a ClearKey licence carries the keys and skips embedded mpv', async () => {
    const kid = '00112233445566778899aabbccddeeff';
    const key = 'ffeeddccbbaa99887766554433221100';
    handlers['settings.get'] = () => ({ player: 'embedded-mpv' });
    handlers['catalog.item'] = () => ({ ...channel(1), url: 'http://m/stream.mpd', clearKey: `${kid}:${key}` });
    handlers['sources.get'] = () => ({ id: 's1', kind: 'm3u' });
    await playItem({ ...base, ref: liveRef, sourceKind: 'm3u' });
    expect(usePlayerStore.getState().source).toMatchObject({ kind: 'dash', drm: { clearKeys: { [kid]: key } } });
    expect(usePlayerStore.getState().mode).toBe('inline');
  });

  it('an m3u item without a url ends in the error state', async () => {
    handlers['catalog.item'] = () => channel(1);
    await expect(playItem({ ...base, ref: liveRef, sourceKind: 'm3u' })).rejects.toThrow(/no stream URL/);
    expect(usePlayerStore.getState().status).toBe('error');
  });

  it('the newest request wins a race', async () => {
    let release!: () => void;
    handlers['xtream.streamUrl'] = (a) => {
      const id = (a as { ref: ItemRef }).ref.itemId;
      const src = { url: `http://x/${id}.m3u8`, kind: 'hls', title: id, isLive: true, isRadio: false };
      return id === 'slow' ? new Promise((r) => (release = () => r(src))) : src;
    };
    const slow = playItem({ ...base, ref: { ...liveRef, itemId: 'slow' }, sourceKind: 'xtream' });
    // Past the parental gate and waiting on its stream URL when the newer pick arrives.
    await flush();
    await playItem({ ...base, ref: { ...liveRef, itemId: 'fast' }, sourceKind: 'xtream' });
    release();
    await slow;
    expect(usePlayerStore.getState().source?.url).toBe('http://x/fast.m3u8');
  });

  it('a request overtaken while at the parental gate never resolves its stream', async () => {
    handlers['xtream.streamUrl'] = (a) => {
      const id = (a as { ref: ItemRef }).ref.itemId;
      return { url: `http://x/${id}.m3u8`, kind: 'hls', title: id, isLive: true, isRadio: false };
    };
    const first = playItem({ ...base, ref: { ...liveRef, itemId: 'first' }, sourceKind: 'xtream' });
    await playItem({ ...base, ref: { ...liveRef, itemId: 'second' }, sourceKind: 'xtream' });
    await first;
    expect(calls('xtream.streamUrl')).toEqual([{ ref: { ...liveRef, itemId: 'second' } }]);
    expect(usePlayerStore.getState().source?.url).toBe('http://x/second.m3u8');
  });

  it('kindFromUrl', () => {
    expect(store.kindFromUrl('http://a/b.m3u8?x=1')).toBe('hls');
    expect(store.kindFromUrl('http://a/b.mpd')).toBe('dash');
    expect(store.kindFromUrl('http://a/b.mp4')).toBe('direct');
  });
});

describe('a start that takes the window (fill)', () => {
  const movie = { title: 'Harbor Lights', isLive: false, ref: movieRef, sourceKind: 'xtream', fill: true } as const;
  const news = { title: 'Harbor News', isLive: true, ref: liveRef, sourceKind: 'xtream', fill: true } as const;
  const filled = (): boolean => usePlayerStore.getState().isWindowFilled;

  beforeEach(() => {
    handlers['xtream.streamUrl'] = (a) => {
      const { ref } = a as { ref: ItemRef };
      const live = ref.contentType === 'live';
      return { url: `http://x/${ref.itemId}`, kind: live ? 'mpegts' : 'direct', title: 'srv', isLive: live, isRadio: false };
    };
  });

  it('is not for a station: it plays in the strip, whatever had the window and whoever asks for it', async () => {
    const station: ItemRef = { sourceId: 's1', contentType: 'radio', itemId: 'r1' };
    const jazz = { title: 'Jazz FM', isLive: true, isRadio: true, ref: station, sourceKind: 'xtream', fill: true } as const;
    await playItem(news);
    expect(filled()).toBe(true);
    // B, or Last channel, from a channel in the full window.
    await playItem({ ...jazz, fill: false });
    expect(usePlayerStore.getState()).toMatchObject({ mode: 'radio', isWindowFilled: false, dock: 'mini' });
    await playItem(jazz);
    expect(filled()).toBe(false);
    usePlayerStore.getState().toggleWindowFill();
    expect(filled()).toBe(false);
    // Down from full screen is the strip as well.
    usePlayerStore.getState().toggleFullscreen();
    usePlayerStore.getState().toggleWindowFill();
    expect(usePlayerStore.getState()).toMatchObject({ isFullscreen: false, isWindowFilled: false });
  });

  it('is in the strip over a page with streams of its own (Multi-view), until that has gone', async () => {
    const release = store.keepInStrip();
    await playItem(news);
    expect(usePlayerStore.getState()).toMatchObject({ isWindowFilled: false, dock: 'mini' });
    // Asked for again while it plays, it stays there too.
    await playItem(news);
    await playSource(vod('7'), { fill: true });
    expect(filled()).toBe(false);
    // The strip's own button is another matter: whoever presses it wants the picture large.
    usePlayerStore.getState().toggleWindowFill();
    expect(filled()).toBe(true);
    usePlayerStore.getState().toggleWindowFill();
    release();
    release();
    await playItem(news);
    expect(filled()).toBe(true);
  });

  it('Retry after a failed one keeps the size the player has by then', async () => {
    const answer = handlers['xtream.streamUrl']!;
    handlers['xtream.streamUrl'] = () => {
      throw new Error('offline');
    };
    await expect(playItem(movie)).rejects.toThrow('offline');
    expect(filled()).toBe(true);
    usePlayerStore.getState().toggleWindowFill();
    handlers['xtream.streamUrl'] = answer;
    expect(store.retryResolve()).toBe(true);
    await vi.waitFor(() => expect(usePlayerStore.getState().source?.url).toBe('http://x/201'));
    expect(filled()).toBe(false);
  });

  describe('the rest of the press on the card', () => {
    let pressed: string[];
    let button: HTMLButtonElement;
    const send = (type: 'click' | 'dblclick', detail = 0): void => void button.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail }));
    const enter = (type: 'keydown' | 'keyup', repeat = false): void =>
      void button.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', bubbles: true, cancelable: true, repeat }));

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      pressed = [];
      // Stands in for the player that comes up where the card was.
      button = document.body.appendChild(document.createElement('button'));
      for (const type of ['click', 'dblclick', 'keydown']) button.addEventListener(type, () => pressed.push(type));
    });
    afterEach(() => button.remove());

    it('the second click of a double click does not reach the player that came up under it', async () => {
      await playItem(movie);
      expect(filled()).toBe(true);
      vi.advanceTimersByTime(180);
      send('click', 2);
      send('dblclick', 2);
      expect(pressed).toEqual([]);
      // A press of its own, later, does.
      vi.advanceTimersByTime(400);
      send('click', 1);
      expect(pressed).toEqual(['click']);
    });

    it('nor does one from a slow double click, which the system still counts as the second', async () => {
      await playSource(vod('7'), { fill: true });
      vi.advanceTimersByTime(800);
      send('click', 2);
      send('dblclick', 2);
      expect(pressed).toEqual([]);
      vi.advanceTimersByTime(300);
      send('click', 2);
      send('dblclick', 2);
      expect(pressed).toEqual(['click', 'dblclick']);
    });

    it('a double click of its own soon after is whole', async () => {
      await playItem(movie);
      vi.advanceTimersByTime(600);
      send('click', 1);
      vi.advanceTimersByTime(100);
      send('click', 2);
      send('dblclick', 2);
      expect(pressed).toEqual(['click', 'click', 'dblclick']);
    });

    it('the repeats of the held Enter that started it are dropped until the key comes up', async () => {
      await playItem(movie);
      enter('keydown', true);
      vi.advanceTimersByTime(1500);
      enter('keydown', true);
      expect(pressed).toEqual([]);
      enter('keyup');
      enter('keydown');
      enter('keydown', true);
      expect(pressed).toEqual(['keydown', 'keydown']);
    });

    it('the Full window button and its key, and a start inside the full window, drop nothing', async () => {
      await playItem({ ...movie, fill: false });
      usePlayerStore.getState().toggleWindowFill();
      send('click', 1);
      expect(pressed).toEqual(['click']);
      await playItem(news);
      expect(usePlayerStore.getState().source?.ref).toEqual(liveRef);
      send('click', 1);
      send('dblclick', 2);
      expect(pressed).toEqual(['click', 'click', 'dblclick']);
    });
  });

  describe('of what plays already', () => {
    const ctl = { play: vi.fn(), pause: vi.fn(), seekTo: vi.fn(), setVolume: vi.fn(), setMuted: vi.fn() };
    const generation = (): number => usePlayerStore.getState().playGeneration;

    beforeEach(() => {
      for (const fn of Object.values(ctl)) fn.mockClear();
      store.setController(ctl);
    });

    it('only opens the full window: no stream is asked for again and the picture goes on', async () => {
      await playItem({ ...news, fill: false });
      store.reportStatus('playing');
      const source = usePlayerStore.getState().source;
      const before = generation();
      rpcMock.mockClear();
      await playItem(news);
      expect(filled()).toBe(true);
      expect(usePlayerStore.getState()).toMatchObject({ source, status: 'playing' });
      expect(generation()).toBe(before);
      expect(rpcMock).not.toHaveBeenCalled();
    });

    it('goes on from a pause, and takes the queue it is given', async () => {
      const ref: ItemRef = { sourceId: 's1', contentType: 'series', itemId: '9' };
      const episode = { title: 'Show', isLive: false, ref, episodeId: 'e1', sourceKind: 'xtream', fill: true } as const;
      await playItem({ ...episode, fill: false });
      store.reportStatus('playing');
      store.reportProgress(40, 1000);
      usePlayerStore.getState().togglePlay();
      store.reportStatus('paused');
      const before = generation();
      const queue = [vod('e1', { ref, episodeId: 'e1' }), vod('e2', { ref, episodeId: 'e2' })];
      await playItem(episode, { queue });
      expect(ctl.play).toHaveBeenCalledTimes(1);
      expect(generation()).toBe(before);
      expect(usePlayerStore.getState().positionSeconds).toBe(40);
      expect(store.nextInQueue()?.episodeId).toBe('e2');
    });

    it('starts over when asked to, when it ended or failed, and for another episode or the channel instead of its archive', async () => {
      await playItem(movie);
      store.reportStatus('playing');
      store.reportProgress(40, 1000);
      const starts = async (args: Parameters<typeof playItem>[0]): Promise<number> => {
        const before = generation();
        await playItem(args);
        store.reportStatus('playing');
        return generation() - before;
      };
      expect(await starts(movie)).toBe(0);
      expect(await starts({ ...movie, fromStart: true })).toBe(1);
      expect(await starts({ ...movie, episodeId: 'e2' })).toBe(1);
      expect(await starts(movie)).toBe(1);
      // Without `fill` a start is a start, as the player's own lists ask for it.
      expect(await starts({ ...movie, fill: false })).toBe(1);
      store.reportProgress(1000, 1000);
      handleEnded();
      expect(await starts(movie)).toBe(1);
      store.reportStatus('error', 'gone');
      expect(await starts(movie)).toBe(1);
      await playSource(vod('a', { ref: liveRef, catchupProgramStart: '2026-01-01T10:00:00Z' }));
      store.reportStatus('playing');
      expect(await starts(news)).toBe(1);
    });

    it('starts it again while something newer is on its way, and wins over that', async () => {
      await playItem(news);
      store.reportStatus('playing');
      const before = generation();
      let release!: () => void;
      const answer = handlers['xtream.streamUrl']!;
      handlers['xtream.streamUrl'] = (a) =>
        (a as { ref: ItemRef }).ref.itemId === '102' ? new Promise((r) => (release = () => r(answer(a)))) : answer(a);
      const other = playItem({ ...news, ref: { ...liveRef, itemId: '102' } });
      await flush();
      expect(usePlayerStore.getState().status).toBe('loading');
      await playItem(news);
      release();
      await other;
      expect(usePlayerStore.getState().source?.ref).toEqual(liveRef);
      expect(generation()).toBe(before + 1);
    });
  });
});

describe('an archived programme, whose link is still to be asked for (playOnceResolved)', () => {
  const DAY = '2026-01-01T';
  /** The programme of `hour`, ten minutes long, as a page hands it over. */
  const programme = (hour: number) => ({
    title: 'Harbor News', subtitle: `Programme ${hour}`, isLive: false, isRadio: false, ref: liveRef,
    catchupProgramStart: `${DAY}${hour}:00:00Z`, catchupProgramSeconds: 600,
  });
  const link = (hour: number): PlayerSource => ({ ...programme(hour), url: `http://x/archive/${hour}.ts`, kind: 'direct', durationSeconds: 600 });
  /** A portal that answers when it is told to. */
  function portal() {
    const answers: { ok(): void; fail(message: string): void }[] = [];
    const ask = vi.fn((hour: number) => new Promise<PlayerSource>((resolve, reject) => answers.push({ ok: () => resolve(link(hour)), fail: (m) => reject(new Error(m)) })));
    const watch = (hour: number, opts: { goOn?: boolean } = {}) => playOnceResolved(programme(hour), () => ask(hour), { fill: true, goOn: true, ...opts });
    return { answers, ask, watch };
  }
  const now = () => usePlayerStore.getState();
  let before: number;
  /** How many times something began to play in this test. */
  const plays = (): number => now().playGeneration - before;
  beforeEach(() => {
    before = now().playGeneration;
  });

  it('is what the player opens from the press on, by its name in the full window', async () => {
    const { answers, watch } = portal();
    const started = watch(10);
    await flush();
    expect(now()).toMatchObject({ status: 'loading', dock: 'mini', isWindowFilled: true, source: { url: '', title: 'Harbor News', subtitle: 'Programme 10', catchupProgramStart: `${DAY}10:00:00Z` } });
    answers[0]!.ok();
    await started;
    expect(now()).toMatchObject({ source: { url: 'http://x/archive/10.ts' }, durationSeconds: 600, isWindowFilled: true });
  });

  it('a link that comes late leaves alone what was started meanwhile, and does not start after a stop', async () => {
    const { answers, watch } = portal();
    const slow = watch(10);
    await flush();
    await playSource(vod('7'));
    store.reportStatus('playing');
    answers[0]!.ok();
    await slow;
    expect(now()).toMatchObject({ status: 'playing', source: { title: 'Movie 7' } });

    const given = watch(11);
    await flush();
    now().stop();
    answers[1]!.ok();
    await given;
    expect(now()).toMatchObject({ status: 'idle', source: undefined, isWindowFilled: false });

    // One that fails late says nothing either.
    const failed = watch(12);
    await flush();
    now().stop();
    answers[2]!.fail('Portal timed out');
    await failed;
    expect(now().status).toBe('idle');
  });

  it('of two programmes the one pressed last plays, whichever link comes first', async () => {
    const { answers, ask, watch } = portal();
    const both = [watch(10), watch(11)];
    await flush();
    expect(ask).toHaveBeenCalledTimes(1);
    answers[0]!.ok();
    await Promise.all(both);
    expect(now().source).toMatchObject({ subtitle: 'Programme 11', url: 'http://x/archive/11.ts' });
  });

  it('pressed again while it opens, it waits for the link asked for and takes the window back', async () => {
    const { answers, ask, watch } = portal();
    const first = watch(10);
    await flush();
    now().toggleWindowFill();
    const second = watch(10);
    expect(now().isWindowFilled).toBe(true);
    // Start over of what has not begun is the same thing.
    const third = watch(10, { goOn: false });
    answers[0]!.ok();
    await Promise.all([first, second, third]);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(plays()).toBe(1);
  });

  it('a link that fails says so in the player; Retry and another press ask again, Retry at the size the player has', async () => {
    const { answers, ask, watch } = portal();
    const first = watch(10);
    const again = watch(10);
    const told = first.then(() => 'played', (err: Error) => err.message);
    await flush();
    answers[0]!.fail('Nothing in the archive');
    expect(await told).toBe('Nothing in the archive');
    // Told once: the second press has nothing to add.
    await again;
    expect(now()).toMatchObject({ status: 'error', error: 'Nothing in the archive', source: { subtitle: 'Programme 10' } });
    now().toggleWindowFill();
    expect(store.retryResolve()).toBe(true);
    await flush();
    expect(now()).toMatchObject({ status: 'loading', isWindowFilled: false });
    answers[1]!.fail('Nothing in the archive');
    await flush();
    const third = watch(10);
    await flush();
    answers[2]!.ok();
    await third;
    expect(ask).toHaveBeenCalledTimes(3);
    expect(now()).toMatchObject({ status: 'loading', isWindowFilled: true, source: { url: 'http://x/archive/10.ts' } });
  });

  it('that plays already goes on from its pause and gets the window: no link; Start over asks for one', async () => {
    const ctl = { play: vi.fn(), pause: vi.fn(), seekTo: vi.fn(), setVolume: vi.fn(), setMuted: vi.fn() };
    store.setController(ctl);
    const ask = vi.fn(async (hour: number) => link(hour));
    const watch = (hour: number, goOn = true) => playOnceResolved(programme(hour), () => ask(hour), { fill: true, goOn });
    await watch(10);
    store.reportStatus('playing');
    store.reportProgress(240, 600);
    now().toggleWindowFill();
    now().togglePlay();
    store.reportStatus('paused');
    ctl.play.mockClear();
    await watch(10);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ctl.play).toHaveBeenCalledTimes(1);
    expect(now()).toMatchObject({ positionSeconds: 240, isWindowFilled: true });
    expect(plays()).toBe(1);
    // However the start is written, it is the same programme.
    await playOnceResolved({ ...programme(10), catchupProgramStart: '2026-01-01T10:00:00.000Z' }, () => ask(10), { fill: true, goOn: true });
    expect(ask).toHaveBeenCalledTimes(1);

    await watch(10, false);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(now().positionSeconds).toBe(0);
    expect(plays()).toBe(2);
    // Another one of the channel is another one, and so is the same one once it has ended.
    store.reportStatus('playing');
    await watch(11);
    expect(now().source?.subtitle).toBe('Programme 11');
    expect(plays()).toBe(3);
    store.reportProgress(600, 600);
    handleEnded();
    await watch(11);
    expect(plays()).toBe(4);
  });

  it('does not write down the place of the last programme as its own while it opens', async () => {
    await playSource(link(10));
    store.reportStatus('playing');
    store.reportProgress(240, 600);
    store.flushProgress();
    expect(readCatchupResume()).toMatchObject({ program: { title: 'Programme 10' }, positionSeconds: 240 });
    const { answers, watch } = portal();
    const next = watch(11);
    await flush();
    store.flushProgress();
    expect(readCatchupResume()).toMatchObject({ program: { title: 'Programme 10' }, positionSeconds: 240 });
    answers[0]!.ok();
    await next;
    expect(readCatchupResume()).toBeNull();
  });
});

describe('zap', () => {
  beforeEach(() => {
    handlers['parental.status'] = () => ({ enabled: false });
    handlers['xtream.streamUrl'] = (a) => {
      const id = (a as { ref: ItemRef }).ref.itemId;
      return { url: `http://x/live/${id}.m3u8`, kind: 'hls', title: id, isLive: true, isRadio: false };
    };
  });

  it('uses catalog.neighbors with the zap category and plays the neighbor', async () => {
    await playItem({ title: 'Ch 1', isLive: true, ref: channel(1).ref, sourceKind: 'xtream' });
    usePlayerStore.setState({ zapContext: { sourceId: 's1', categoryId: 'news' } });
    handlers['catalog.neighbors'] = () => ({ prev: channel(0), next: channel(2) });
    const played = await zap('down');
    // The press asks once; the target's own neighbours are fetched ahead for the next press.
    expect(calls('catalog.neighbors')).toEqual([
      { ref: channel(1).ref, categoryId: 'news' },
      { ref: channel(2).ref, categoryId: 'news' },
    ]);
    expect(played?.number).toBe(2);
    expect(usePlayerStore.getState().source?.ref?.itemId).toBe('102');
    // No guide data: no subtitle (never the category), as on the list click path.
    expect(usePlayerStore.getState().source?.subtitle).toBeUndefined();
    expect(media.useMediaStore.getState().osd).toMatchObject({ primary: '2', secondary: 'Channel 2' });

    await zap('up');
    expect(usePlayerStore.getState().source?.ref?.itemId).toBe('100');
  });

  it("zaps through the source from Live's Recently watched view, which only marks the context", async () => {
    await playItem({ title: 'Ch 1', isLive: true, ref: channel(1).ref, sourceKind: 'xtream' });
    usePlayerStore.setState({ zapContext: { sourceId: 's1', view: 'recent' } });
    handlers['catalog.neighbors'] = () => ({ next: channel(2) });
    await zap('down');
    expect(calls('catalog.neighbors')[0]).toEqual({ ref: channel(1).ref });
    expect(usePlayerStore.getState().source?.ref?.itemId).toBe('102');
  });

  it('ignores a zap category from another source and does nothing for VOD', async () => {
    await playItem({ title: 'Ch 1', isLive: true, ref: channel(1).ref, sourceKind: 'xtream' });
    usePlayerStore.setState({ zapContext: { sourceId: 'other', categoryId: 'news' } });
    handlers['catalog.neighbors'] = () => ({});
    await expect(zap('down')).resolves.toBeUndefined();
    expect(calls('catalog.neighbors')).toEqual([{ ref: channel(1).ref }]);

    usePlayerStore.getState().stop();
    rpcMock.mockClear();
    await usePlayerStore.getState().play(vod('1'));
    await expect(zap('down')).resolves.toBeUndefined();
    expect(calls('catalog.neighbors')).toHaveLength(0);
  });

  it('titles player, OSD and resume record with the stripped name and subtitles with the airing programme', async () => {
    handlers['settings.get'] = () => ({ player: 'html5', stripCountryPrefix: true, epgOffsetMinutes: 30 });
    handlers['epg.nowNext'] = (a) => {
      const { refs } = a as { refs: ItemRef[] };
      const ref = refs[0] as ItemRef;
      const end = new Date(Date.now() + 3_600_000).toISOString();
      return { [`${ref.sourceId}|${ref.contentType}|${ref.itemId}`]: { now: { title: 'Evening News', end } } };
    };
    await playItem({ title: 'Alpha One', isLive: true, ref: channel(1).ref, sourceKind: 'xtream' });
    handlers['catalog.neighbors'] = () => ({ next: channel(2, { name: 'UK | Beta Two', categoryName: 'UK' }) });
    await zap('down');
    const src = usePlayerStore.getState().source;
    expect(src?.title).toBe('Beta Two');
    expect(src?.subtitle).toBe('Evening News');
    expect(media.useMediaStore.getState().osd).toMatchObject({ primary: '2', secondary: 'Beta Two' });
    expect(calls('epg.nowNext')).toEqual([{ refs: [channel(2).ref], offsetMinutes: 30 }]);
    expect(JSON.parse(sessionStorage.getItem(RESUME_KEY) ?? '{}').source?.title).toBe('Beta Two');

    // Number zap with the setting off keeps the raw name.
    store.setSettingsCache({ player: 'html5', stripCountryPrefix: false } as never);
    handlers['catalog.channelByNumber'] = () => channel(7, { name: 'UK | Gamma' });
    await zapToNumber(7);
    expect(usePlayerStore.getState().source?.title).toBe('UK | Gamma');
  });

  it('walks lists.neighbors when the zap context names a list; digit entry keeps source numbering', async () => {
    await playItem({ title: 'Ch 1', isLive: true, ref: channel(1).ref, sourceKind: 'xtream' });
    usePlayerStore.setState({ zapContext: { sourceId: 's1', categoryId: 'news', listId: 'list-7' } });
    // The list's neighbour lives on another source: lists cross sources.
    const other = channel(9, { ref: { sourceId: 's2', contentType: 'live', itemId: '555' } });
    handlers['lists.neighbors'] = () => ({ prev: channel(0), next: other });
    const played = await zap('down');
    expect(calls('lists.neighbors')).toEqual([
      { id: 'list-7', ref: channel(1).ref },
      { id: 'list-7', ref: other.ref },
    ]);
    expect(calls('catalog.neighbors')).toHaveLength(0);
    expect(played?.ref.itemId).toBe('555');
    expect(usePlayerStore.getState().source?.ref?.itemId).toBe('555');

    // Digit entry uses the playing channel's own source numbering, not the list order.
    handlers['catalog.channelByNumber'] = () => channel(4);
    await zapToNumber(4);
    expect(calls('catalog.channelByNumber')).toEqual([{ sourceId: 's2', number: 4 }]);

    usePlayerStore.setState({ zapContext: { sourceId: 's1', listId: 'list-7' } });
    await zap('up');
    expect(calls('lists.neighbors')).toEqual([
      { id: 'list-7', ref: channel(1).ref },
      { id: 'list-7', ref: other.ref },
      { id: 'list-7', ref: channel(4).ref },
      { id: 'list-7', ref: channel(0).ref },
    ]);
    expect(usePlayerStore.getState().source?.ref?.itemId).toBe('100');
    expect(calls('catalog.neighbors')).toHaveLength(0);
  });

  it('a list that no longer holds the channel (or is gone) zaps through the channel source', async () => {
    await playItem({ title: 'Ch 1', isLive: true, ref: channel(1).ref, sourceKind: 'xtream' });
    usePlayerStore.setState({ zapContext: { sourceId: 's1', listId: 'list-7' } });
    // What the core answers when the list was deleted or the playing channel was taken out of it.
    handlers['lists.neighbors'] = () => {
      throw Object.assign(new Error('list list-7 not found'), { code: 'not_found' });
    };
    handlers['catalog.neighbors'] = () => ({ next: channel(2) });
    const played = await zap('down');
    expect(calls('lists.neighbors')).toEqual([{ id: 'list-7', ref: channel(1).ref }]);
    expect(calls('catalog.neighbors')).toEqual([{ ref: channel(1).ref }, { ref: channel(2).ref }]);
    expect(played?.ref.itemId).toBe('102');
    expect(usePlayerStore.getState().source?.ref?.itemId).toBe('102');
    // The stale list is dropped: the next press goes straight to the source.
    expect(usePlayerStore.getState().zapContext).toEqual({ sourceId: 's1' });
    await zap('down');
    expect(calls('lists.neighbors')).toHaveLength(1);
    // The press from channel 2 was answered by the fetch ahead: no new lookup.
    expect(calls('catalog.neighbors')).toHaveLength(2);

    // Other failures still reach the caller.
    usePlayerStore.setState({ zapContext: { sourceId: 's1', listId: 'list-8' } });
    handlers['lists.neighbors'] = () => {
      throw Object.assign(new Error('core down'), { code: 'internal' });
    };
    await expect(zap('down')).rejects.toThrow('core down');
  });

  it('a channel played outside the list ends list zapping; a zap and the list keep it', async () => {
    await playItem({ title: 'Ch 1', isLive: true, ref: channel(1).ref, sourceKind: 'xtream' });
    usePlayerStore.setState({ zapContext: { sourceId: 's1', listId: 'list-7' } });
    handlers['lists.neighbors'] = () => ({ next: channel(3) });
    await zap('down');
    expect(usePlayerStore.getState().zapContext).toEqual({ sourceId: 's1', listId: 'list-7' });
    // The panel steps through the list too.
    await playChannel(channel(4), 'xtream', { keepList: true });
    expect(usePlayerStore.getState().zapContext?.listId).toBe('list-7');

    // Search, history, digits, another page: the next zap must not ask the list about it.
    await playChannel(channel(5, { ref: { sourceId: 's2', contentType: 'live', itemId: '777' } }), 'xtream');
    expect(usePlayerStore.getState().zapContext).toEqual({ sourceId: 's2' });
    handlers['catalog.neighbors'] = () => ({ next: channel(6) });
    await zap('down');
    expect(calls('lists.neighbors')).toHaveLength(2);
    expect(calls('catalog.neighbors')).toEqual([{ ref: { sourceId: 's2', contentType: 'live', itemId: '777' } }, { ref: channel(6).ref }]);
  });

  it('walks the favorites in their order when playback started from favorites (F-FAVORITES-ZAP)', async () => {
    await playItem({ title: 'Ch 1', isLive: true, ref: channel(1).ref, sourceKind: 'xtream' });
    usePlayerStore.setState({ zapContext: { sourceId: 's1', favorites: {} } });
    const fav = (ch: Channel, position: number) => ({ ref: ch.ref, position, addedAt: '2026-01-01T00:00:00Z', snapshot: { title: ch.name, contentType: ch.ref.contentType } });
    const other = channel(9, { ref: { sourceId: 's2', contentType: 'live', itemId: '555' } });
    const gone = channel(8);
    // Stored order, not catalog order: 5, gone, 1, movie, radio, other source. Gone is stepped over;
    // the movie and the radio station are not live channels.
    handlers['favorites.list'] = () => [
      fav(channel(1), 2),
      fav(other, 5),
      fav(channel(5), 0),
      fav(gone, 1),
      { ...fav(channel(3), 3), ref: { sourceId: 's1', contentType: 'movie', itemId: 'm1' } },
      { ...fav(channel(4), 4), ref: { sourceId: 's1', contentType: 'radio', itemId: 'r1' } },
    ];
    handlers['catalog.item'] = (a) => {
      const id = (a as { ref: ItemRef }).ref.itemId;
      if (id === '555') return other;
      if (id === '105') return channel(5);
      if (id === '101') return channel(1);
      throw Object.assign(new Error(`item ${id} not found`), { code: 'not_found' });
    };
    const played = await zap('down');
    expect(played?.ref.itemId).toBe('555');
    expect(calls('catalog.neighbors')).toHaveLength(0);
    expect(calls('favorites.list')[0]).toEqual({});
    // Up from the first favorite wraps to the last one; from 555 the one before 1 skips "gone".
    await zap('up');
    expect(usePlayerStore.getState().source?.ref?.itemId).toBe('101');
    await zap('up');
    expect(usePlayerStore.getState().source?.ref?.itemId).toBe('105');
    expect(usePlayerStore.getState().zapContext?.favorites).toEqual({});

    // A channel that is not a favorite zaps through its source, and the favorites order ends.
    await playChannel(channel(6), 'xtream');
    expect(usePlayerStore.getState().zapContext).toEqual({ sourceId: 's1' });
    usePlayerStore.setState({ zapContext: { sourceId: 's1', favorites: { sourceId: 's1' } } });
    handlers['catalog.neighbors'] = () => ({ next: channel(7) });
    await zap('down');
    expect(calls('favorites.list').at(-1)).toEqual({ sourceId: 's1' });
    expect(calls('catalog.neighbors')[0]).toEqual({ ref: channel(6).ref });
    expect(usePlayerStore.getState().source?.ref?.itemId).toBe('107');
    expect(usePlayerStore.getState().zapContext).toEqual({ sourceId: 's1' });
  });

  it('keeps walking the favorites from a playing favorite the quality filter then hides', async () => {
    const fav = (ch: Channel, position: number) => ({ ref: ch.ref, position, addedAt: '2026-01-01T00:00:00Z', snapshot: { title: ch.name, contentType: ch.ref.contentType } });
    // Stored order 1, 2, 3 (FHD, HD, UHD); `shown` is what favorites.list answers under the filter.
    let stored = [fav(channel(1), 0), fav(channel(2), 1), fav(channel(3), 2)];
    let shown = stored;
    handlers['favorites.list'] = () => shown;
    handlers['favorites.contains'] = (a) => (a as { refs: ItemRef[] }).refs.filter((r) => stored.some((f) => f.ref.itemId === r.itemId));
    handlers['catalog.item'] = (a) => channel(Number((a as { ref: ItemRef }).ref.itemId) - 100);
    handlers['catalog.neighbors'] = () => ({ next: channel(7) });
    const favorites = { sourceId: 's1', favorites: { sourceId: 's1' } };
    queryClient.removeQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('favorites.') });
    await playItem({ title: 'Ch 1', isLive: true, ref: channel(1).ref, sourceKind: 'xtream' });
    usePlayerStore.setState({ zapContext: favorites });
    await zap('down');
    expect(usePlayerStore.getState().source?.ref?.itemId).toBe('102');
    await flush();

    // 'Full HD and up' while channel 2 plays: the list leaves it out, and it is still a favorite.
    shown = [stored[0]!, stored[2]!];
    await queryClient.invalidateQueries({ queryKey: ['favorites.list'] });
    await zap('down');
    expect(usePlayerStore.getState().source?.ref?.itemId).toBe('103');
    expect(usePlayerStore.getState().zapContext).toEqual(favorites);
    expect(calls('favorites.contains')).toEqual([{ refs: [channel(2).ref] }]);
    expect(calls('catalog.neighbors')).toHaveLength(0);
    await flush();

    // One taken out of the favorites meanwhile still zaps through its source.
    stored = [stored[0]!];
    shown = stored;
    await queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('favorites.') });
    await zap('down');
    expect(calls('catalog.neighbors')).toEqual([{ ref: channel(3).ref }, { ref: channel(7).ref }]);
    expect(usePlayerStore.getState().source?.ref?.itemId).toBe('107');
    expect(usePlayerStore.getState().zapContext).toEqual({ sourceId: 's1' });
  });

  it('zapToNumber resolves catalog.channelByNumber', async () => {
    await playItem({ title: 'Ch 1', isLive: true, ref: channel(1).ref, sourceKind: 'xtream' });
    handlers['catalog.channelByNumber'] = () => channel(42);
    const ch = await zapToNumber(42);
    expect(calls('catalog.channelByNumber')).toEqual([{ sourceId: 's1', number: 42 }]);
    expect(ch?.number).toBe(42);
    expect(usePlayerStore.getState().source?.ref?.itemId).toBe('142');
    handlers['catalog.channelByNumber'] = () => null;
    await expect(zapToNumber(999)).resolves.toBeUndefined();
  });
});

describe('zap bursts, catch-up zapping and channel renames', () => {
  beforeEach(() => {
    handlers['parental.status'] = () => ({ enabled: false });
    handlers['xtream.streamUrl'] = (a) => {
      const id = (a as { ref: ItemRef }).ref.itemId;
      return { url: `http://x/live/${id}.m3u8`, kind: 'hls', title: id, isLive: true, isRadio: false };
    };
    // Channels 0 to 20 in a row: each one's neighbours are the numbers either side.
    handlers['catalog.neighbors'] = (a) => {
      const n = Number((a as { ref: ItemRef }).ref.itemId) - 100;
      return { prev: n > 0 ? channel(n - 1) : null, next: n < 20 ? channel(n + 1) : null };
    };
    // An Xtream account that allows two connections (an unknown limit holds every press).
    queryClient.removeQueries({ queryKey: ['account.status'] });
    handlers['account.status'] = () => ({ sourceId: 's1', kind: 'xtream', isTrial: false, maxConnections: 2, checkedAt: new Date().toISOString() });
  });

  it('three quick presses land three channels away, move the title at once and open one stream', async () => {
    await playItem({ title: 'Channel 1', isLive: true, ref: channel(1).ref, sourceKind: 'xtream' });
    rpcMock.mockClear();
    const presses = [zap('down'), zap('down'), zap('down')];
    // Every press moves the title before any stream is asked for (L2-player-1, L2-player-3).
    await vi.waitFor(() => expect(usePlayerStore.getState().source?.title).toBe('Channel 4'));
    expect(usePlayerStore.getState().status).toBe('loading');
    expect(calls('xtream.streamUrl')).toHaveLength(0);
    const landed = await Promise.all(presses);
    expect(landed.map((c) => c?.number)).toEqual([4, 4, 4]);
    expect(usePlayerStore.getState().source?.ref?.itemId).toBe('104');
    expect(usePlayerStore.getState().source?.url).toBe('http://x/live/104.m3u8');
    // Channels 2 and 3 were passed on the way: no stream and no Recent row for them.
    expect(calls('xtream.streamUrl')).toEqual([{ ref: channel(4).ref }]);
    expect(calls('recent.add')).toEqual([expect.objectContaining({ ref: channel(4).ref })]);
    expect(media.useMediaStore.getState().osd).toMatchObject({ primary: '4', secondary: 'Channel 4' });
  });

  it('a zap during catch-up of a channel goes to the neighbour live (L2-player-5)', async () => {
    await playSource({ url: 'http://x/timeshift/101.m3u8', kind: 'hls', title: 'Channel 1', isLive: false, isRadio: false, ref: channel(1).ref });
    expect(store.canZap(usePlayerStore.getState())).toBe(true);
    const played = await zap('down');
    expect(played?.number).toBe(2);
    expect(usePlayerStore.getState().source).toMatchObject({ isLive: true, ref: channel(2).ref });
    // A movie still has no neighbours.
    expect(store.canZap({ source: vod('1') })).toBe(false);
  });

  it('a rename of the playing channel retitles the player (L2-player-11)', async () => {
    await playItem({ title: 'Channel 1', isLive: true, ref: channel(1).ref, sourceKind: 'xtream' });
    handlers['catalog.item'] = () => channel(1, { name: 'UK | Channel One HD' });
    store.setSettingsCache({ player: 'html5', stripCountryPrefix: true } as never);
    await store.refreshPlayingChannel('s2');
    expect(calls('catalog.item')).toHaveLength(0);
    await store.refreshPlayingChannel('s1');
    expect(usePlayerStore.getState().source?.title).toBe('Channel One HD');
    expect(usePlayerStore.getState().source?.url).toBe('http://x/live/101.m3u8');
  });

  it('a single press tunes at once, without waiting for the burst to go quiet (L3-player-2)', async () => {
    await playItem({ title: 'Channel 1', isLive: true, ref: channel(1).ref, sourceKind: 'xtream' });
    rpcMock.mockClear();
    vi.useFakeTimers();
    const press = zap('down');
    await vi.advanceTimersByTimeAsync(store.ZAP_SETTLE_MS - 50);
    // The stream is asked for and playing before ZAP_SETTLE_MS has passed.
    expect(calls('xtream.streamUrl')).toEqual([{ ref: channel(2).ref }]);
    expect(usePlayerStore.getState().source?.url).toBe('http://x/live/102.m3u8');
    await vi.advanceTimersByTimeAsync(1000);
    expect((await press)?.number).toBe(2);
    expect(calls('xtream.streamUrl')).toHaveLength(1);
  });

  it("keeps the last channel's picture under the next channel's name until it is tuned (L3-player-2)", async () => {
    await playItem({ title: 'Channel 1', isLive: true, ref: channel(1).ref, sourceKind: 'xtream' });
    const presses = [zap('down'), zap('down')];
    await vi.waitFor(() => expect(usePlayerStore.getState().source?.title).toBe('Channel 3'));
    const shown = usePlayerStore.getState().source;
    // Same url and kind: the surfaces keep the stream they have instead of a black frame.
    expect(shown).toMatchObject({ url: 'http://x/live/101.m3u8', kind: 'hls', ref: channel(3).ref });
    expect(store.isPendingZap(shown)).toBe(true);
    await Promise.all(presses);
    expect(usePlayerStore.getState().source?.url).toBe('http://x/live/103.m3u8');
    expect(store.isPendingZap(usePlayerStore.getState().source)).toBe(false);
  });

  it('a press away and straight back leaves the channel playing untouched (L3-player-2)', async () => {
    await playItem({ title: 'Channel 1', isLive: true, ref: channel(1).ref, sourceKind: 'xtream' });
    usePlayerStore.setState({ status: 'playing' });
    const playing = usePlayerStore.getState().source;
    rpcMock.mockClear();
    const presses = [zap('down'), zap('up')];
    const landed = await Promise.all(presses);
    expect(landed.map((c) => c?.number)).toEqual([1, 1]);
    // The very same item: no new stream, no Recent row, nothing restarted.
    expect(usePlayerStore.getState().source).toBe(playing);
    expect(usePlayerStore.getState().status).toBe('playing');
    expect(calls('xtream.streamUrl')).toEqual([]);
    expect(calls('recent.add')).toEqual([]);
  });

  it('a burst asks the guide only for the channel it stops on (L3-live-ch-x1)', async () => {
    handlers['epg.nowNext'] = () => ({});
    await playItem({ title: 'Channel 1', isLive: true, ref: channel(1).ref, sourceKind: 'xtream' });
    rpcMock.mockClear();
    const presses = Array.from({ length: 8 }, () => zap('down'));
    expect((await Promise.all(presses)).map((c) => c?.number)).toEqual(Array(8).fill(9));
    await vi.waitFor(() => expect(calls('epg.nowNext')).toHaveLength(1));
    await new Promise((r) => setTimeout(r, store.ZAP_SETTLE_MS + 50));
    expect(calls('epg.nowNext')).toEqual([{ refs: [channel(9).ref] }]);
  });

  it('takes the guide a Live list page already holds instead of asking (L3-live-ch-x1)', async () => {
    handlers['epg.nowNext'] = () => ({});
    const now = Date.now();
    const airing = { channelId: 'c2', title: 'News at Nine', start: new Date(now - 60_000).toISOString(), end: new Date(now + 3_600_000).toISOString() };
    // A list page's request: several channels, without descriptions.
    queryClient.setQueryData(rpcKey('epg.nowNext', { refs: [channel(2).ref, channel(3).ref], withDescription: false }), {
      [itemKey(channel(2).ref)]: { now: airing },
    });
    await playItem({ title: 'Channel 1', isLive: true, ref: channel(1).ref, sourceKind: 'xtream' });
    rpcMock.mockClear();
    await zap('down');
    expect(nowNext.peekNowNext(channel(2).ref)?.now?.title).toBe('News at Nine');
    expect(usePlayerStore.getState().source?.subtitle).toBe('News at Nine');
    expect(calls('epg.nowNext')).toEqual([]);
  });

  it("seeds the catalog's item rows from the neighbours a zap fetched (L3-player-9)", async () => {
    await playItem({ title: 'Channel 1', isLive: true, ref: channel(1).ref, sourceKind: 'xtream' });
    await zap('down');
    expect(queryClient.getQueryData(rpcKey('catalog.item', { ref: channel(3).ref }))).toMatchObject({ name: 'Channel 3', number: 3 });
  });

  it('fetches the neighbours of a channel as soon as it is tuned (L3-player-10)', async () => {
    rpcMock.mockClear();
    await playItem({ title: 'Channel 5', isLive: true, ref: channel(5).ref, sourceKind: 'xtream' });
    await vi.waitFor(() => expect(calls('catalog.neighbors')).toEqual([expect.objectContaining({ ref: channel(5).ref })]));
    rpcMock.mockClear();
    // The first press steps from what is held: no lookup before the title moves.
    const press = zap('down');
    await vi.waitFor(() => expect(usePlayerStore.getState().source?.title).toBe('Channel 6'));
    expect(calls('catalog.neighbors').map((a) => (a as { ref: ItemRef }).ref.itemId)).not.toContain('105');
    await press;
  });

  describe('the connection limit (L3-player-core-x3)', () => {
    /** The account status the core keeps for s1: `max` is the panel's `user_info.max_connections`. */
    const limit = (max: number) => () => ({ sourceId: 's1', kind: 'xtream', isTrial: false, activeCons: 0, maxConnections: max, checkedAt: new Date().toISOString() });
    /** Fake time in small steps, so every step's promise chain (lookups, gate, stream) runs out. */
    const step = async (ms: number): Promise<void> => {
      for (let t = 0; t < ms; t += 10) await vi.advanceTimersByTimeAsync(10);
    };
    const tuneChannel1 = async (): Promise<void> => {
      queryClient.removeQueries({ queryKey: rpcKey('account.status', { sourceId: 's1' }) });
      await playItem({ title: 'Channel 1', isLive: true, ref: channel(1).ref, sourceKind: 'xtream' });
      // Asked for after the tune, ahead of the first press.
      await vi.waitFor(() => expect(queryClient.getQueryData(rpcKey('account.status', { sourceId: 's1' }))).toBeTruthy());
      rpcMock.mockClear();
    };

    it('one connection: presses 80 ms apart open only the channel the burst stops on, after the quiet', async () => {
      handlers['account.status'] = limit(1);
      await tuneChannel1();
      vi.useFakeTimers();
      const presses = [zap('down')];
      await step(80);
      // The first press moved the name at once but opened nothing: the picture held is channel 1's.
      expect(usePlayerStore.getState().source).toMatchObject({ title: 'Channel 2', url: 'http://x/live/101.m3u8' });
      expect(calls('xtream.streamUrl')).toEqual([]);
      presses.push(zap('down'));
      await step(80);
      presses.push(zap('down'));
      await step(80);
      expect(usePlayerStore.getState().source?.title).toBe('Channel 4');
      expect(calls('xtream.streamUrl')).toEqual([]);
      await step(store.ZAP_SETTLE_MS + 50);
      expect((await Promise.all(presses)).map((c) => c?.number)).toEqual([4, 4, 4]);
      expect(calls('xtream.streamUrl')).toEqual([{ ref: channel(4).ref }]);
      expect(usePlayerStore.getState().source?.url).toBe('http://x/live/104.m3u8');
    });

    it('one connection: a single press opens once the quiet has passed', async () => {
      handlers['account.status'] = limit(1);
      await tuneChannel1();
      vi.useFakeTimers();
      const press = zap('down');
      await step(store.ZAP_SETTLE_MS - 50);
      expect(usePlayerStore.getState().source?.title).toBe('Channel 2');
      expect(calls('xtream.streamUrl')).toEqual([]);
      await step(100);
      expect(calls('xtream.streamUrl')).toEqual([{ ref: channel(2).ref }]);
      expect((await press)?.number).toBe(2);
    });

    it('two connections: a single press still opens at once, and a burst after it opens the last channel', async () => {
      handlers['account.status'] = limit(2);
      await tuneChannel1();
      vi.useFakeTimers();
      const presses = [zap('down')];
      await step(80);
      expect(calls('xtream.streamUrl')).toEqual([{ ref: channel(2).ref }]);
      presses.push(zap('down'));
      await step(store.ZAP_SETTLE_MS + 50);
      expect((await Promise.all(presses)).map((c) => c?.number)).toEqual([3, 3]);
      expect(calls('xtream.streamUrl')).toEqual([{ ref: channel(2).ref }, { ref: channel(3).ref }]);
    });

    it('unknown limit on an Xtream source: a burst opens only where it stops, and account.status is asked once (L4-zap-gap)', async () => {
      // A source just added: the status request is still out when the burst starts.
      let answer: (v: unknown) => void = () => undefined;
      handlers['account.status'] = () => new Promise((r) => (answer = r));
      queryClient.removeQueries({ queryKey: rpcKey('account.status', { sourceId: 's1' }) });
      await playItem({ title: 'Channel 1', isLive: true, ref: channel(1).ref, sourceKind: 'xtream' });
      await vi.waitFor(() => expect(calls('account.status')).toHaveLength(1));
      vi.useFakeTimers();
      const presses = [zap('down')];
      await step(80);
      presses.push(zap('down'));
      await step(80);
      presses.push(zap('down'));
      await step(80);
      expect(usePlayerStore.getState().source?.title).toBe('Channel 4');
      expect(calls('xtream.streamUrl')).toEqual([{ ref: channel(1).ref }]);
      await step(store.ZAP_SETTLE_MS + 50);
      expect((await Promise.all(presses)).map((c) => c?.number)).toEqual([4, 4, 4]);
      expect(calls('xtream.streamUrl')).toEqual([{ ref: channel(1).ref }, { ref: channel(4).ref }]);
      answer(limit(1)());
      await step(50);
      // Every press joined the request the tune had started.
      expect(calls('account.status')).toEqual([{ sourceId: 's1' }]);
      expect(calls('xtream.streamUrl')).toHaveLength(2);
    });

    it('unknown limit: a single press opens as soon as the answer allows two, before the quiet (L4-zap-gap)', async () => {
      let answer: (v: unknown) => void = () => undefined;
      handlers['account.status'] = () => new Promise((r) => (answer = r));
      queryClient.removeQueries({ queryKey: rpcKey('account.status', { sourceId: 's1' }) });
      await playItem({ title: 'Channel 1', isLive: true, ref: channel(1).ref, sourceKind: 'xtream' });
      await vi.waitFor(() => expect(calls('account.status')).toHaveLength(1));
      rpcMock.mockClear();
      vi.useFakeTimers();
      const press = zap('down');
      await step(50);
      expect(usePlayerStore.getState().source?.title).toBe('Channel 2');
      expect(calls('xtream.streamUrl')).toEqual([]);
      answer(limit(2)());
      await step(50);
      expect(calls('xtream.streamUrl')).toEqual([{ ref: channel(2).ref }]);
      await step(store.ZAP_SETTLE_MS + 50);
      expect((await press)?.number).toBe(2);
      expect(calls('xtream.streamUrl')).toHaveLength(1);
      expect(calls('account.status')).toEqual([]);
    });

    it('an M3U source opens a single press at once and never asks account.status (L4-zap-gap)', async () => {
      const m3u = (n: number): Channel => ({ ...channel(n), ref: { ...channel(n).ref, sourceId: 'm1' }, url: `http://m/${n}.ts` });
      handlers['sources.get'] = () => ({ id: 'm1', kind: 'm3u', m3u: { headers: {} } });
      handlers['catalog.item'] = (a) => m3u(Number((a as { ref: ItemRef }).ref.itemId) - 100);
      handlers['catalog.neighbors'] = (a) => {
        const n = Number((a as { ref: ItemRef }).ref.itemId) - 100;
        return { prev: m3u(n - 1), next: m3u(n + 1) };
      };
      delete handlers['account.status'];
      queryClient.removeQueries({ queryKey: rpcKey('account.status', { sourceId: 'm1' }) });
      await playItem({ title: 'Channel 1', isLive: true, ref: m3u(1).ref, sourceKind: 'm3u' });
      vi.useFakeTimers();
      const press = zap('down');
      await step(80);
      expect(usePlayerStore.getState().source?.url).toBe('http://m/2.ts');
      await step(store.ZAP_SETTLE_MS + 50);
      expect((await press)?.number).toBe(2);
      expect(calls('account.status')).toEqual([]);
    });
  });

  describe('the stream lookup a press starts ahead of its tune', () => {
    /** A request answered when the test says so. */
    function deferred<T>(): { promise: Promise<T>; resolve(v: T): void; reject(e: unknown): void } {
      let resolve: (v: T) => void = () => undefined;
      let reject: (e: unknown) => void = () => undefined;
      const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    }
    /** How many `name` requests were out each time a zap placeholder reached the store. */
    function lookupsAtPlaceholders(name: string): { seen: number[]; off(): void } {
      const seen: number[] = [];
      const off = usePlayerStore.subscribe((s, prev) => {
        if (s.source !== prev.source && store.isPendingZap(s.source)) seen.push(calls(name).length);
      });
      return { seen, off };
    }
    const tuneChannel1 = async (kind: 'xtream' | 'stalker' = 'xtream'): Promise<void> => {
      await playItem({ title: 'Channel 1', isLive: true, ref: channel(1).ref, sourceKind: kind });
      if (kind === 'xtream') await vi.waitFor(() => expect(queryClient.getQueryData(rpcKey('account.status', { sourceId: 's1' }))).toBeTruthy());
      await flush();
      rpcMock.mockClear();
    };

    it('a press on its own asks before its placeholder reaches the store, and its start takes that one answer', async () => {
      await tuneChannel1();
      const watch = lookupsAtPlaceholders('xtream.streamUrl');
      const played = await zap('down');
      watch.off();
      expect(played?.number).toBe(2);
      // The request was out before the press's store update (and so before React rendered it).
      expect(watch.seen).toEqual([1]);
      expect(calls('xtream.streamUrl')).toEqual([{ ref: channel(2).ref }]);
      expect(usePlayerStore.getState().source).toMatchObject({ url: 'http://x/live/102.m3u8', title: 'Channel 2', ref: channel(2).ref });
      expect(store.isPendingZap(usePlayerStore.getState().source)).toBe(false);
    });

    it('a held key asks nothing ahead: its press asks once the gate let it through, as before', async () => {
      await tuneChannel1();
      const watch = lookupsAtPlaceholders('xtream.streamUrl');
      await zap('down', { held: true });
      watch.off();
      expect(watch.seen).toEqual([0]);
      expect(calls('xtream.streamUrl')).toEqual([{ ref: channel(2).ref }]);
      expect(usePlayerStore.getState().source?.url).toBe('http://x/live/102.m3u8');
    });

    it('a Stalker press fetches one link per start, and a burst none for the channels it passes', async () => {
      let token = 0;
      handlers['stalker.streamUrl'] = (a) => {
        const id = (a as { ref: ItemRef }).ref.itemId;
        token += 1;
        return { url: `http://p/play/${id}?token=${token}`, kind: 'direct', title: id, isLive: true, isRadio: false };
      };
      await tuneChannel1('stalker');
      expect(store.knownSourceKind('s1')).toBe('stalker');
      const watch = lookupsAtPlaceholders('stalker.streamUrl');
      await zap('down');
      expect(watch.seen).toEqual([1]);
      // The link the press fetched is the one that plays: no second link for the same start.
      expect(calls('stalker.streamUrl')).toEqual([{ ref: channel(2).ref }]);
      expect(usePlayerStore.getState().source?.url).toBe('http://p/play/102?token=2');
      await flush();
      rpcMock.mockClear();

      // Three quick presses: only the channel the burst stops on gets a link.
      const landed = await Promise.all([zap('down'), zap('down'), zap('down')]);
      watch.off();
      expect(landed.map((c) => c?.number)).toEqual([5, 5, 5]);
      expect(calls('stalker.streamUrl')).toEqual([{ ref: channel(5).ref }]);
      expect(usePlayerStore.getState().source?.url).toBe('http://p/play/105?token=3');
    });

    it('a press back onto the channel whose picture is still up asks nothing for it', async () => {
      await tuneChannel1();
      usePlayerStore.setState({ status: 'playing' });
      const playing = usePlayerStore.getState().source;
      const slow = deferred<unknown>();
      handlers['xtream.streamUrl'] = () => slow.promise;
      const away = zap('down');
      await vi.waitFor(() => expect(calls('xtream.streamUrl')).toEqual([{ ref: channel(2).ref }]));
      // The burst goes quiet while channel 2's lookup is still out; the next press is on its own.
      await new Promise((r) => setTimeout(r, store.ZAP_SETTLE_MS + 30));
      expect(usePlayerStore.getState().source).toMatchObject({ title: 'Channel 2', url: 'http://x/live/101.m3u8' });
      const back = zap('up');
      expect((await back)?.number).toBe(1);
      expect(usePlayerStore.getState().source).toBe(playing);
      // Channel 2's answer comes too late: nothing replaces what plays, and nothing more was asked.
      slow.resolve({ url: 'http://x/live/102.m3u8', kind: 'hls', title: '102', isLive: true, isRadio: false });
      await away;
      await flush();
      expect(usePlayerStore.getState().source).toBe(playing);
      expect(calls('xtream.streamUrl')).toEqual([{ ref: channel(2).ref }]);
      expect(calls('recent.add')).toEqual([]);
    });

    it('another request after the press wins: the early answer never starts the wrong channel', async () => {
      await tuneChannel1();
      const slow = deferred<unknown>();
      handlers['xtream.streamUrl'] = (a) => {
        const id = (a as { ref: ItemRef }).ref.itemId;
        return id === '102' ? slow.promise : { url: `http://x/live/${id}.m3u8`, kind: 'hls', title: id, isLive: true, isRadio: false };
      };
      const press = zap('down');
      await vi.waitFor(() => expect(calls('xtream.streamUrl')).toEqual([{ ref: channel(2).ref }]));
      // A click on channel 7 while channel 2's link is on its way.
      await playChannel(channel(7), 'xtream');
      expect(usePlayerStore.getState().source?.url).toBe('http://x/live/107.m3u8');
      slow.resolve({ url: 'http://x/live/102.m3u8', kind: 'hls', title: '102', isLive: true, isRadio: false });
      expect(await press).toBeUndefined();
      await flush();
      expect(usePlayerStore.getState().source?.url).toBe('http://x/live/107.m3u8');
      expect(calls('recent.add')).toEqual([expect.objectContaining({ ref: channel(7).ref })]);
    });

    it('a request that takes over before the lock check answers leaves the press asking nothing', async () => {
      await tuneChannel1();
      // The parental status is not known yet: the press's lock check waits on it.
      queryClient.removeQueries({ queryKey: ['parental.status'] });
      const status = deferred<unknown>();
      handlers['parental.status'] = () => status.promise;
      const press = zap('down');
      await vi.waitFor(() => expect(calls('parental.status')).toHaveLength(1));
      await playChannel(channel(7), 'xtream');
      status.resolve({ enabled: false });
      expect(await press).toBeUndefined();
      await flush();
      expect(calls('xtream.streamUrl')).toEqual([{ ref: channel(7).ref }]);
      expect(usePlayerStore.getState().source?.url).toBe('http://x/live/107.m3u8');
    });

    it('a failed early lookup shows the stream error on the press, and Retry asks again', async () => {
      await tuneChannel1();
      handlers['xtream.streamUrl'] = () => {
        throw Object.assign(new Error('panel down'), { code: 'network' });
      };
      await zap('down');
      expect(usePlayerStore.getState().status).toBe('error');
      expect(usePlayerStore.getState().source?.ref).toEqual(channel(2).ref);
      expect(calls('xtream.streamUrl')).toEqual([{ ref: channel(2).ref }]);
      handlers['xtream.streamUrl'] = () => ({ url: 'http://x/live/102.m3u8', kind: 'hls', title: '102', isLive: true, isRadio: false });
      expect(store.retryResolve()).toBe(true);
      await vi.waitFor(() => expect(usePlayerStore.getState().source?.url).toBe('http://x/live/102.m3u8'));
      expect(calls('xtream.streamUrl')).toHaveLength(2);
    });
  });
});

describe('external players (need live-channels#2)', () => {
  it("opens the player a menu chose, and the stage's Reopen opens the same one", async () => {
    handlers['player.openExternal'] = () => ({ pid: 1 });
    const players = (): unknown[] => calls('player.openExternal').map((a) => (a as { player: string }).player);
    await usePlayerStore.getState().play(vod('5'), { mode: 'external', externalPlayer: 'vlc' });
    expect(usePlayerStore.getState()).toMatchObject({ mode: 'external', status: 'playing', dock: 'hidden' });
    // Reopen: the same item, no player named.
    await usePlayerStore.getState().play(usePlayerStore.getState().source!, { mode: 'external' });
    // Another item without a choice: the settings' player (here none set: mpv).
    await usePlayerStore.getState().play(vod('6'), { mode: 'external' });
    expect(players()).toEqual(['vlc', 'vlc', 'mpv']);
  });

  it('opens the player once the core has made room for it on the source (downloads)', async () => {
    const { bindPlaybackReport } = await import('./playbackReport');
    let answer: () => void = () => undefined;
    handlers['downloads.playback'] = () => new Promise<void>((resolve) => (answer = resolve));
    handlers['player.openExternal'] = () => ({ pid: 1 });
    const unbind = bindPlaybackReport();
    try {
      const playing = usePlayerStore.getState().play(vod('5'), { mode: 'external', externalPlayer: 'vlc' });
      await vi.waitFor(() => expect(calls('downloads.playback')).toEqual([{ clientId: expect.any(String), sourceIds: ['s1'] }]));
      await flush();
      // A download may still hold the account's connection: VLC must not ask for the stream yet.
      expect(calls('player.openExternal')).toEqual([]);
      answer();
      await playing;
      expect(calls('player.openExternal')).toHaveLength(1);
      expect(usePlayerStore.getState().status).toBe('playing');
    } finally {
      handlers['downloads.playback'] = () => undefined;
      unbind();
    }
  });
});

describe('the guide answer the player shares with the live page (L3-player-9)', () => {
  it('asks the core once when the banner and the live page ask together', async () => {
    let n = 0;
    handlers['epg.nowNext'] = () => {
      n++;
      return {};
    };
    const args = { refs: [liveRef] };
    await Promise.all([
      nowNext.fetchNowNext(liveRef),
      queryClient.fetchQuery({ queryKey: rpcKey('epg.nowNext', args), queryFn: () => rpcMock('epg.nowNext', args) }),
      nowNext.fetchNowNext(liveRef),
    ]);
    expect(n).toBe(1);
  });
});

describe('settings and the first-frame watchdog', () => {
  it('concurrent settings reads, the shell query included, share one settings.get (L2-player-12)', async () => {
    const { queryClient, rpcKey } = await import('@/api/query');
    const shell = queryClient.fetchQuery({ queryKey: rpcKey('settings.get'), queryFn: () => rpcMock('settings.get') });
    const [a, b] = await Promise.all([store.getSettings(), store.getSettings(), shell]);
    expect(a).toEqual(b);
    await store.getSettings();
    expect(calls('settings.get')).toHaveLength(1);
  });

  it('a live channel that shows no frame fails after LIVE_STARTUP_TIMEOUT_MS, even when the surface reports a pause', async () => {
    vi.useFakeTimers();
    handlers['xtream.streamUrl'] = () => ({ url: 'http://x/live/101.ts', kind: 'mpegts', title: 'News', isLive: true, isRadio: false });
    await playItem({ title: 'News', isLive: true, ref: liveRef, sourceKind: 'xtream' });
    // The element rejected the media and paused itself (L2-player-2).
    store.reportStatus('paused');
    await vi.advanceTimersByTimeAsync(store.LIVE_STARTUP_TIMEOUT_MS - 1);
    expect(usePlayerStore.getState().status).toBe('paused');
    await vi.advanceTimersByTimeAsync(1);
    expect(usePlayerStore.getState().status).toBe('error');
    expect(media.useMediaStore.getState().errorCode).toBe('timeout');
  });

  it('does not time out live mpv playback whose position advances while mpv reports paused', async () => {
    vi.useFakeTimers();
    handlers['xtream.streamUrl'] = () => ({ url: 'http://x/live/101.ts', kind: 'mpegts', title: 'News', isLive: true, isRadio: false });
    await playItem({ title: 'News', isLive: true, ref: liveRef, sourceKind: 'xtream' });
    usePlayerStore.setState({ mode: 'embedded-mpv' });
    store.reportStatus('paused');
    media.useMediaStore.setState({ waiting: false });
    await vi.advanceTimersByTimeAsync(5_000);
    store.reportProgress(5);
    await vi.advanceTimersByTimeAsync(store.LIVE_STARTUP_TIMEOUT_MS - 5_000);
    expect(usePlayerStore.getState().status).toBe('paused');
    expect(media.useMediaStore.getState().errorCode).toBeUndefined();
    await vi.advanceTimersByTimeAsync(store.LIVE_STARTUP_TIMEOUT_MS * 2);
    expect(usePlayerStore.getState().status).toBe('paused');
  });

  it('a pause the user asked for before the first frame is not a hang', async () => {
    vi.useFakeTimers();
    await usePlayerStore.getState().play(vod('1'));
    store.setPaused(true);
    await vi.advanceTimersByTimeAsync(store.STARTUP_TIMEOUT_MS * 2);
    expect(usePlayerStore.getState().status).toBe('paused');
  });
});

describe('the open page after a stop from the player (L4-player-1)', () => {
  it('refetches an active positions.get once the stop\'s positions.set has landed; a 5 s tick does not', async () => {
    const { QueryObserver } = await import('@tanstack/react-query');
    const ref = vod('1').ref!;
    const key = rpcKey('positions.get', { ref });
    let stored = 0;
    let land: () => void = () => undefined;
    handlers['positions.set'] = (a) =>
      new Promise<void>((resolve) => {
        land = () => {
          stored = (a as { positionSeconds: number }).positionSeconds;
          resolve();
        };
      });
    handlers['positions.get'] = () => (stored ? { ref, positionSeconds: stored, updatedAt: '', watched: false } : null);
    // A VOD detail page left open behind the mini player.
    const page = new QueryObserver(queryClient, { queryKey: key, queryFn: () => rpcMock('positions.get', { ref }) as Promise<unknown> });
    const unsub = page.subscribe(() => undefined);
    await vi.waitFor(() => expect(queryClient.getQueryState(key)?.status).toBe('success'));
    await usePlayerStore.getState().play(vod('1'));
    store.reportStatus('playing');
    // Under 5 %: past it, the first save also asks whether a watched film is being rewatched.
    store.reportProgress(30, 1000);
    rpcMock.mockClear();
    store.flushProgress(); // what the 5 s saver runs
    land();
    await flush();
    expect(calls('positions.set')).toEqual([expect.objectContaining({ positionSeconds: 30 })]);
    expect(calls('positions.get')).toEqual([]);
    expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);

    store.reportProgress(45, 1000);
    usePlayerStore.getState().stop();
    await flush();
    // Not while the save is in flight: that would bring back the previous position.
    expect(calls('positions.get')).toEqual([]);
    land();
    await vi.waitFor(() => expect(queryClient.getQueryData(key)).toMatchObject({ positionSeconds: 45 }));
    expect(calls('positions.get')).toHaveLength(1);
    unsub();
  });
});

describe('ended (derived: paused at the end of a VOD item)', () => {
  it('isEndedState needs VOD, paused, and a position at the end', () => {
    const base = { source: vod('1'), status: 'paused' as const, positionSeconds: 100, durationSeconds: 100 };
    expect(store.isEndedState(base)).toBe(true);
    expect(store.isEndedState({ ...base, positionSeconds: 99.5 })).toBe(true); // mpv keep-open stops short
    expect(store.isEndedState({ ...base, positionSeconds: 50 })).toBe(false);
    expect(store.isEndedState({ ...base, status: 'playing' })).toBe(false);
    expect(store.isEndedState({ ...base, durationSeconds: undefined })).toBe(false);
    expect(store.isEndedState({ ...base, source: { ...vod('1'), isLive: true } })).toBe(false);
  });

  it('handleEnded parks at the end, clears the resume record and keeps it cleared', async () => {
    vi.useFakeTimers();
    await usePlayerStore.getState().play(vod('1'));
    store.reportStatus('playing');
    store.reportProgress(80, 100);
    store.flushProgress();
    expect(sessionStorage.getItem(RESUME_KEY)).not.toBeNull();

    store.reportProgress(100, 100);
    handleEnded();
    expect(store.selectEnded(usePlayerStore.getState())).toBe(true);
    expect(usePlayerStore.getState().positionSeconds).toBe(100);
    expect(sessionStorage.getItem(RESUME_KEY)).toBeNull();

    // The 5 s saver and page-hide flushes must not bring it back.
    await vi.advanceTimersByTimeAsync(SAVE_INTERVAL_MS * 2);
    store.flushProgress();
    expect(sessionStorage.getItem(RESUME_KEY)).toBeNull();
    expect(await restorePlayback()).toBe(false);
  });

  it('handleEnded ignores live sources', async () => {
    await usePlayerStore.getState().play({ url: 'http://h/1.m3u8', kind: 'hls', title: 'L', isLive: true, isRadio: false, ref: liveRef });
    store.reportStatus('playing');
    handleEnded();
    expect(usePlayerStore.getState().status).toBe('playing');
  });

  it('replay and togglePlay at the end restart from zero through the controller', async () => {
    const ctl = { play: vi.fn(), pause: vi.fn(), seekTo: vi.fn(), setVolume: vi.fn(), setMuted: vi.fn() };
    store.setController(ctl);
    await usePlayerStore.getState().play(vod('1'));
    store.reportProgress(100, 100);
    handleEnded();

    usePlayerStore.getState().togglePlay();
    expect(ctl.seekTo).toHaveBeenLastCalledWith(0);
    expect(ctl.play).toHaveBeenCalled();
    expect(usePlayerStore.getState().positionSeconds).toBe(0);
    expect(store.selectEnded(usePlayerStore.getState())).toBe(false);
    expect(sessionStorage.getItem(RESUME_KEY)).not.toBeNull();

    store.reportProgress(100, 100);
    store.reportStatus('paused');
    ctl.seekTo.mockClear();
    store.replay();
    expect(ctl.seekTo).toHaveBeenCalledWith(0);
    expect(media.useMediaStore.getState().upNext).toBeUndefined();
  });

  it('replay without a mounted surface replays the source without its resume point', async () => {
    await usePlayerStore.getState().play(vod('1', { resumeSeconds: 40 }));
    store.reportProgress(100, 100);
    handleEnded();
    store.replay();
    await flush();
    expect(usePlayerStore.getState().source?.resumeSeconds).toBeUndefined();
    expect(usePlayerStore.getState().positionSeconds).toBe(0);
  });
});

describe('watched movies (Run 2 C4)', () => {
  beforeEach(() => invalidateWatched.mockClear());

  it('the save that finishes a title refreshes the watched queries, once per source', async () => {
    await usePlayerStore.getState().play(vod('1'));
    store.reportProgress(50, 100);
    store.flushProgress();
    await flush();
    expect(calls('positions.set')).toHaveLength(1);
    expect(invalidateWatched).not.toHaveBeenCalled();

    // A stop past 95 %.
    store.reportProgress(96, 100);
    store.flushProgress();
    await flush();
    expect(invalidateWatched).toHaveBeenCalledTimes(1);

    // The end saves again (position = duration): still the same transition.
    handleEnded();
    await flush();
    expect(calls('positions.set').at(-1)).toMatchObject({ positionSeconds: 100, durationSeconds: 100 });
    expect(invalidateWatched).toHaveBeenCalledTimes(1);

    // Played again from earlier and finished again: a new transition.
    store.reportProgress(10, 100);
    store.flushProgress();
    await flush();
    expect(invalidateWatched).toHaveBeenCalledTimes(1);
    store.reportProgress(100, 100);
    handleEnded();
    await flush();
    expect(invalidateWatched).toHaveBeenCalledTimes(2);

    // Another title finishing is its own transition.
    await usePlayerStore.getState().play(vod('2'));
    store.reportProgress(1000, 1000);
    handleEnded();
    await flush();
    expect(invalidateWatched).toHaveBeenCalledTimes(3);
  });

  it('a failed finishing save does not refresh, and the retry that lands does', async () => {
    let fail = true;
    handlers['positions.set'] = () => {
      if (fail) throw new Error('db busy');
      return undefined;
    };
    await usePlayerStore.getState().play(vod('1'));
    store.reportProgress(99, 100);
    store.flushProgress();
    await flush();
    expect(invalidateWatched).not.toHaveBeenCalled();
    fail = false;
    store.flushProgress();
    await flush();
    expect(invalidateWatched).toHaveBeenCalledTimes(1);
  });

  it('live channels and episodes before the end never refresh', async () => {
    handlers['sources.get'] = () => ({ id: 's1', kind: 'xtream' });
    await usePlayerStore.getState().play(vod('3', { ref: { sourceId: 's1', contentType: 'series', itemId: '9' }, episodeId: 'e1' }));
    store.reportProgress(500, 1000);
    store.flushProgress();
    await flush();
    expect(invalidateWatched).not.toHaveBeenCalled();
  });

  it.each([
    ['replayed to half', 600, 1200, 600],
    ['replayed to exactly 5 %', 60, 1200, 60],
  ])('a watched movie %s resumes there', async (_name, positionSeconds, durationSeconds, resume) => {
    handlers['positions.get'] = () => ({ ref: movieRef, positionSeconds, durationSeconds, updatedAt: '', watched: true });
    await playSource(vod('201'));
    expect(usePlayerStore.getState().source?.resumeSeconds).toBe(resume);
  });

  it.each([
    ['finished (at its end)', 1200, 1200],
    ['past 95 %', 1150, 1200],
    ['under 5 % into the replay', 50, 1200],
    ['with no known duration', 600, undefined],
  ])('a watched movie %s starts at 0', async (_name, positionSeconds, durationSeconds) => {
    handlers['positions.get'] = () => ({ ref: movieRef, positionSeconds, durationSeconds, updatedAt: '', watched: true });
    await playSource(vod('201'));
    expect(usePlayerStore.getState().source?.resumeSeconds).toBeUndefined();
  });

  it('a core resume on a watched movie is kept between 5 % and 95 %, dropped past the end', async () => {
    handlers['positions.get'] = () => ({ ref: movieRef, positionSeconds: 600, durationSeconds: 1200, updatedAt: '', watched: true });
    await playSource(vod('201', { resumeSeconds: 600 }));
    expect(usePlayerStore.getState().source?.resumeSeconds).toBe(600);
    handlers['positions.get'] = () => ({ ref: movieRef, positionSeconds: 1200, durationSeconds: 1200, updatedAt: '', watched: true });
    await playSource(vod('201', { resumeSeconds: 1200 }));
    expect(usePlayerStore.getState().source?.resumeSeconds).toBeUndefined();
  });

  it('a watched movie replayed past 5 % loses its mark, so Continue watching offers it (w-walkthrough-01)', async () => {
    let row: { watched: boolean } | null = { watched: true };
    handlers['positions.get'] = () => row && { ref: movieRef, positionSeconds: 4, durationSeconds: 1200, updatedAt: '', ...row };
    handlers['positions.remove'] = () => {
      row = null;
    };
    await usePlayerStore.getState().play(vod('201'));
    // Under 5 %: the mark stays (a peek at a watched film is not a rewatch).
    store.reportProgress(30, 1200);
    store.flushProgress();
    await flush();
    expect(calls('positions.remove')).toHaveLength(0);
    // Past 5 %: the row goes, then the save writes it again unwatched, and the ticks refresh.
    store.reportProgress(152, 1200);
    store.flushProgress();
    await flush();
    expect(calls('positions.remove')).toEqual([{ ref: movieRef }]);
    expect(calls('positions.set').at(-1)).toMatchObject({ ref: movieRef, positionSeconds: 152 });
    const order = rpcMock.mock.calls.map((c) => c[0]).filter((c) => c === 'positions.remove' || c === 'positions.set');
    expect(order.slice(-2)).toEqual(['positions.remove', 'positions.set']);
    expect(invalidateWatched).toHaveBeenCalledTimes(1);
    // Once per playback: later saves only save.
    const gets = calls('positions.get').length;
    store.reportProgress(160, 1200);
    store.flushProgress();
    await flush();
    expect(calls('positions.get')).toHaveLength(gets);
    expect(calls('positions.remove')).toHaveLength(1);
  });

  it('an unwatched movie past 5 % keeps its row: nothing is removed', async () => {
    handlers['positions.get'] = () => ({ ref: movieRef, positionSeconds: 100, durationSeconds: 1200, updatedAt: '', watched: false });
    await usePlayerStore.getState().play(vod('201'));
    store.reportProgress(300, 1200);
    store.flushProgress();
    await flush();
    expect(calls('positions.remove')).toHaveLength(0);
    expect(calls('positions.set').at(-1)).toMatchObject({ positionSeconds: 300 });
    expect(invalidateWatched).not.toHaveBeenCalled();
  });

  it('isWatchedReplay holds for item-level movie rows only', () => {
    const row = { positionSeconds: 600, durationSeconds: 1200, watched: true };
    expect(store.isWatchedReplay({ ...row, ref: movieRef })).toBe(true);
    expect(store.isWatchedReplay({ ...row, ref: movieRef, watched: false })).toBe(false);
    expect(store.isWatchedReplay({ ...row, ref: { sourceId: 's1', contentType: 'series', itemId: '9' }, episodeId: 'e1' })).toBe(false);
    expect(store.isWatchedReplay({ ...row, ref: { sourceId: 's1', contentType: 'series', itemId: '9' } })).toBe(false);
  });
});

describe('query cache after saves (Run 3 C4)', () => {
  it('recent.add refreshes `recent.` queries and a position save marks `positions.` stale', async () => {
    const { queryClient } = await import('@/api/query');
    queryClient.clear();
    queryClient.setQueryData(['recent.list', null], []);
    queryClient.setQueryData(['positions.continueWatching', null], []);
    queryClient.setQueryData(['favorites.list', null], []);
    const stale = (key: unknown[]) => queryClient.getQueryState(key)?.isInvalidated;

    await usePlayerStore.getState().play(vod('1'));
    await flush();
    expect(stale(['recent.list', null])).toBe(true);
    expect(stale(['positions.continueWatching', null])).toBe(false);

    store.reportStatus('playing');
    store.reportProgress(42, 600);
    usePlayerStore.getState().stop();
    await flush();
    expect(calls('positions.set')).toHaveLength(1);
    expect(stale(['positions.continueWatching', null])).toBe(true);
    expect(stale(['favorites.list', null])).toBe(false);
    queryClient.clear();
  });
});

describe('saved titles (L2-fix-app-library)', () => {
  it('position and recent snapshots keep the core titleBase the detail page or catalog row holds', async () => {
    vi.useFakeTimers();
    const { queryClient } = await import('@/api/query');
    queryClient.clear();
    const ref = { sourceId: 's1', contentType: 'movie' as const, itemId: '1' };
    // The Xtream detail page's cache, keyed the way vod/hooks/queries.ts keys it.
    queryClient.setQueryData(['xtream.vodDetail', { ref }], { item: { ref, title: 'EN - Movie 1 (2020)', titleBase: 'Movie 1' }, cast: [], backdrops: [] });
    await usePlayerStore.getState().play(vod('1', { title: 'EN - Movie 1 (2020)' }));
    store.reportStatus('playing');
    store.reportProgress(42, 600);
    vi.advanceTimersByTime(SAVE_INTERVAL_MS);
    expect(calls('recent.add')).toEqual([expect.objectContaining({ snapshot: expect.objectContaining({ title: 'Movie 1' }) })]);
    expect(calls('positions.set')).toEqual([expect.objectContaining({ snapshot: expect.objectContaining({ title: 'Movie 1' }) })]);
    usePlayerStore.getState().stop();

    // A bare catalog row (an m3u movie) works the same; an item it does not describe keeps its title.
    queryClient.setQueryData(['catalog.item', { ref: { ...ref, itemId: '2' } }], { ref: { ...ref, itemId: '2' }, title: '|FR| Movie 2', titleBase: 'Movie 2' });
    await usePlayerStore.getState().play(vod('2', { title: '|FR| Movie 2' }));
    await usePlayerStore.getState().play(vod('3', { title: 'EN - Movie 3' }));
    expect(calls('recent.add').slice(1).map((c) => (c as { snapshot: { title: string } }).snapshot.title)).toEqual(['Movie 2', 'EN - Movie 3']);
    queryClient.clear();
  });
});

describe('replayFromRef: the item again, its stream looked up anew (PL-ERROR-DEAD-ENDS)', () => {
  it('a live channel is read again from the catalog, not from the row this session held', async () => {
    handlers['sources.get'] = () => ({ id: 's1', kind: 'm3u' });
    handlers['epg.nowNext'] = () => ({});
    // The row the session learned first carries the old address.
    await playChannel(channel(1, { url: 'http://h/old/101.m3u8' }), 'm3u');
    expect(usePlayerStore.getState().source?.url).toBe('http://h/old/101.m3u8');
    handlers['catalog.item'] = () => channel(1, { url: 'http://h/new/101.m3u8' });
    await expect(store.replayFromRef()).resolves.toBe(true);
    expect(usePlayerStore.getState().source?.url).toBe('http://h/new/101.m3u8');
  });

  it('a movie keeps its queue and resumes where it was', async () => {
    handlers['xtream.streamUrl'] = () => ({ url: 'http://x/movie/9.m3u8', kind: 'hls', title: 'srv', isLive: false, isRadio: false });
    handlers['positions.get'] = () => ({ ref: { sourceId: 's1', contentType: 'movie', itemId: '9' }, positionSeconds: 600, durationSeconds: 3000, updatedAt: '' });
    const next = vod('10');
    await usePlayerStore.getState().play(vod('9', { url: 'http://x/movie/9.ts' }), { queue: [next] });
    await expect(store.replayFromRef()).resolves.toBe(true);
    const s = usePlayerStore.getState();
    expect(s.source?.url).toBe('http://x/movie/9.m3u8');
    expect(s.source?.resumeSeconds).toBe(600);
    expect(s.queue).toEqual([next]);
  });

  it('without a ref there is nothing to look up', async () => {
    await usePlayerStore.getState().play({ url: 'http://h/a.mp4', kind: 'direct', title: 'A', isLive: false, isRadio: false });
    await expect(store.replayFromRef()).resolves.toBe(false);
  });

  it('a Stop while the channel is looked up again wins: the failed channel does not start again', async () => {
    handlers['sources.get'] = () => ({ id: 's1', kind: 'm3u' });
    handlers['epg.nowNext'] = () => ({});
    await playChannel(channel(1, { url: 'http://h/old/101.m3u8' }), 'm3u');
    let answer!: (c: Channel) => void;
    handlers['catalog.item'] = () => new Promise<Channel>((resolve) => (answer = resolve));
    const replaying = store.replayFromRef();
    await flush();
    usePlayerStore.getState().stop();
    answer(channel(1, { url: 'http://h/new/101.m3u8' }));
    await expect(replaying).resolves.toBe(false);
    await flush();
    expect(usePlayerStore.getState()).toMatchObject({ source: undefined, status: 'idle' });
  });

  it('a newer play while the item is looked up again wins over the recovery', async () => {
    let kind!: (s: { id: string; kind: 'xtream' }) => void;
    handlers['sources.get'] = () => new Promise((resolve) => (kind = resolve));
    handlers['xtream.streamUrl'] = () => ({ url: 'http://x/movie/9.m3u8', kind: 'hls', title: 'srv', isLive: false, isRadio: false });
    await usePlayerStore.getState().play(vod('9', { url: 'http://x/movie/9.ts', ref: { sourceId: 's9', contentType: 'movie', itemId: '9' } }));
    const replaying = store.replayFromRef();
    await flush();
    await playSource(vod('10'));
    kind({ id: 's9', kind: 'xtream' });
    await expect(replaying).resolves.toBe(false);
    await flush();
    expect(calls('xtream.streamUrl')).toHaveLength(0);
    expect(usePlayerStore.getState().source?.ref?.itemId).toBe('10');
  });

  it('a recovery taken before a Stop or a newer play gives up, without asking for the stream', async () => {
    handlers['xtream.streamUrl'] = () => ({ url: 'http://x/movie/9.m3u8', kind: 'hls', title: 'srv', isLive: false, isRadio: false });
    await usePlayerStore.getState().play(vod('9', { url: 'http://x/movie/9.ts' }));
    // The press (Play as HLS, Refresh source) took its point; its setting or import is on its way.
    const pressed = store.recoveryPoint();
    await playSource(vod('10'));
    await expect(store.replayFromRef(pressed)).resolves.toBe(false);
    const stopped = store.recoveryPoint();
    usePlayerStore.getState().stop();
    await expect(store.replayFromRef(stopped)).resolves.toBe(false);
    expect(calls('xtream.streamUrl')).toHaveLength(0);
    expect(usePlayerStore.getState().source).toBeUndefined();
  });

  it('keeps a start over until it saved a position of its own (the old resume row stays saved)', async () => {
    const ref: ItemRef = { sourceId: 's1', contentType: 'movie', itemId: '9' };
    let saved = { ref, positionSeconds: 900, durationSeconds: 3000, updatedAt: '', watched: false };
    // The core puts the saved row's point in an Xtream stream answer.
    handlers['xtream.streamUrl'] = () => ({ url: 'http://x/movie/9.mkv', kind: 'direct', title: 'srv', isLive: false, isRadio: false, resumeSeconds: saved.positionSeconds });
    handlers['positions.get'] = () => saved;
    handlers['positions.set'] = (a) => {
      saved = { ...saved, positionSeconds: (a as { positionSeconds: number }).positionSeconds };
    };
    await playItem({ ref, title: 'Film', isLive: false, sourceKind: 'xtream', fromStart: true });
    expect(usePlayerStore.getState().source?.resumeSeconds).toBeUndefined();
    // It fails before anything was saved: the recovery starts from 0 again, not from 15:00.
    usePlayerStore.setState({ status: 'error', error: 'HTTP 404' });
    await expect(store.replayFromRef()).resolves.toBe(true);
    expect(usePlayerStore.getState().source?.resumeSeconds).toBeUndefined();
    expect(usePlayerStore.getState().positionSeconds).toBe(0);
    expect(calls('positions.remove')).toHaveLength(0);
    // It played to 2:00 and that landed: a recovery now resumes there.
    usePlayerStore.setState({ status: 'playing', positionSeconds: 120 });
    store.flushProgress();
    await flush();
    usePlayerStore.setState({ status: 'error', error: 'HTTP 404' });
    await expect(store.replayFromRef()).resolves.toBe(true);
    expect(usePlayerStore.getState().source?.resumeSeconds).toBe(120);
  });

  it('a plain play of the item after a start over resumes, and so does its recovery', async () => {
    const ref: ItemRef = { sourceId: 's1', contentType: 'movie', itemId: '9' };
    handlers['xtream.streamUrl'] = () => ({ url: 'http://x/movie/9.mkv', kind: 'direct', title: 'srv', isLive: false, isRadio: false, resumeSeconds: 900 });
    handlers['positions.get'] = () => ({ ref, positionSeconds: 900, durationSeconds: 3000, updatedAt: '', watched: false });
    await playItem({ ref, title: 'Film', isLive: false, sourceKind: 'xtream', fromStart: true });
    await playItem({ ref, title: 'Film', isLive: false, sourceKind: 'xtream' });
    await expect(store.replayFromRef()).resolves.toBe(true);
    expect(usePlayerStore.getState().source?.resumeSeconds).toBe(900);
  });
});

describe('playGeneration: a new play of the same media loads it again', () => {
  it('counts every play, one of the same URL too, and not an update that only renames the item', async () => {
    const before = usePlayerStore.getState().playGeneration;
    await usePlayerStore.getState().play(vod('9'));
    await usePlayerStore.getState().play(vod('9'));
    expect(usePlayerStore.getState().playGeneration).toBe(before + 2);
    usePlayerStore.setState({ source: { ...usePlayerStore.getState().source!, title: 'Renamed' } });
    expect(usePlayerStore.getState().playGeneration).toBe(before + 2);
  });

  it('a start over of the movie playing, resolved to the same URL, is a new play from 0', async () => {
    const ref: ItemRef = { sourceId: 's1', contentType: 'movie', itemId: '9' };
    handlers['xtream.streamUrl'] = () => ({ url: 'http://x/movie/9.mkv', kind: 'direct', title: 'srv', isLive: false, isRadio: false, resumeSeconds: 900 });
    handlers['positions.get'] = () => ({ ref, positionSeconds: 900, durationSeconds: 3000, updatedAt: '', watched: false });
    await playItem({ ref, title: 'Film', isLive: false, sourceKind: 'xtream' });
    usePlayerStore.setState({ status: 'playing', positionSeconds: 1500 });
    const playing = usePlayerStore.getState().playGeneration;
    await playItem({ ref, title: 'Film', isLive: false, sourceKind: 'xtream', fromStart: true });
    const s = usePlayerStore.getState();
    expect(s.source?.url).toBe('http://x/movie/9.mkv');
    expect(s.playGeneration).toBe(playing + 1);
    expect(s.positionSeconds).toBe(0);
  });
});

describe('step seeks (PL-4)', () => {
  const surface = () => ({ play: vi.fn(), pause: vi.fn(), seekTo: vi.fn(), setVolume: vi.fn(), setMuted: vi.fn() });
  async function playing(ctl: ReturnType<typeof surface> & { holds?: (s: number) => boolean }): Promise<void> {
    store.setController(ctl);
    await usePlayerStore.getState().play(vod('1'));
    store.reportStatus('playing');
    store.reportProgress(100, 3600);
  }

  it('a held arrow key sends one seek once the steps stop, and the position follows every step', async () => {
    vi.useFakeTimers();
    const ctl = surface();
    await playing(ctl);
    // Two seconds of key repeat: one keydown every 33 ms.
    for (let i = 0; i < 60; i++) {
      usePlayerStore.getState().seekBy(10);
      // The element has not moved: its time must not pull the position back.
      store.reportProgress(100 + i * 0.033, 3600);
      expect(usePlayerStore.getState().positionSeconds).toBe(110 + i * 10);
      await vi.advanceTimersByTimeAsync(33);
    }
    expect(ctl.seekTo).not.toHaveBeenCalled();
    expect(usePlayerStore.getState().pendingSeek).toBe(700);
    await vi.advanceTimersByTimeAsync(store.SEEK_SETTLE_MS);
    // One seek instead of one per keydown (60 before).
    expect(ctl.seekTo.mock.calls).toEqual([[700]]);
    expect(usePlayerStore.getState().pendingSeek).toBeUndefined();
    store.reportProgress(700.5, 3600);
    expect(usePlayerStore.getState().positionSeconds).toBe(700.5);
  });

  it('the key coming up sends it at once', async () => {
    vi.useFakeTimers();
    const ctl = surface();
    await playing(ctl);
    usePlayerStore.getState().seekBy(-30);
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowLeft' }));
    expect(ctl.seekTo.mock.calls).toEqual([[70]]);
    await vi.advanceTimersByTimeAsync(store.SEEK_SETTLE_MS);
    expect(ctl.seekTo).toHaveBeenCalledTimes(1);
  });

  it('a step the surface holds goes out at once, and a jump replaces a pending step', async () => {
    vi.useFakeTimers();
    const ctl = { ...surface(), holds: (s: number) => s < 200 };
    await playing(ctl);
    usePlayerStore.getState().seekBy(10);
    expect(ctl.seekTo.mock.calls).toEqual([[110]]);
    usePlayerStore.getState().seekBy(100);
    expect(ctl.seekTo).toHaveBeenCalledTimes(1);
    usePlayerStore.getState().seekTo(50);
    expect(ctl.seekTo.mock.calls).toEqual([[110], [50]]);
    expect(usePlayerStore.getState()).toMatchObject({ positionSeconds: 50, pendingSeek: undefined });
    await vi.advanceTimersByTimeAsync(store.SEEK_SETTLE_MS);
    expect(ctl.seekTo).toHaveBeenCalledTimes(2);
  });

  it('a stop or another play drops a pending step', async () => {
    vi.useFakeTimers();
    const ctl = surface();
    await playing(ctl);
    usePlayerStore.getState().seekBy(10);
    usePlayerStore.getState().stop();
    await playing(ctl);
    usePlayerStore.getState().seekBy(10);
    await usePlayerStore.getState().play(vod('2'));
    await vi.advanceTimersByTimeAsync(store.SEEK_SETTLE_MS);
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight' }));
    expect(ctl.seekTo).not.toHaveBeenCalled();
    expect(usePlayerStore.getState().pendingSeek).toBeUndefined();
  });
});
