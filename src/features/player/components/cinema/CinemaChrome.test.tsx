/**
 * The full window's controls: what they say about what is on, the ways out, the keys for each kind
 * of thing that plays, and that they are found again once they went out of sight. What the panels
 * hold is PlayerPanels.test.tsx's.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import '@/i18n';
import { DEFAULT_SETTINGS, itemKey, type EpgProgram, type ItemRef, type PlayerSource } from '@/api/types';
import { formatClock } from '@/features/live/lib/epgTime';

const rpcMock = vi.hoisted(() => ({ handlers: {} as Record<string, (args: never) => unknown>, calls: [] as { cmd: string; args: unknown }[] }));
vi.mock('@/api/transport', () => {
  const call = async (cmd: string, args?: unknown) => {
    rpcMock.calls.push({ cmd, args });
    return rpcMock.handlers[cmd]?.(args as never);
  };
  class RpcError extends Error {}
  return { rpc: call, rpcRaw: call, RpcError, isDesktop: false, proxiedUrl: (s: { url: string }) => s.url };
});
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined, onConnectionState: () => () => undefined }));
vi.mock('../../parentalHook', () => ({ ensurePlaybackAllowed: async () => true }));
vi.mock('../InlinePlayer', async (orig) => ({ ...(await orig<typeof import('../InlinePlayer')>()), InlinePlayer: () => null }));
vi.mock('../../store', async (orig) => {
  const real = await orig<typeof import('../../store')>();
  return { ...real, isLockedZap: (s?: PlayerSource) => (s && lockedForTest.has(s)) || real.isLockedZap(s) };
});
const lockedForTest = vi.hoisted(() => new WeakSet<object>());

const { queryClient } = await import('@/api/query');
const { usePlayerStore, __resetPlayerForTests, setController, setSettingsCache } = await import('../../store');
const { useMediaStore, resetMedia, setMediaCommands } = await import('../../media');
const { useHistoryStore, __resetHistoryForTests } = await import('../../history');
const { __resetInputModality } = await import('../../format');
const { __resetNowNextForTests } = await import('../../nowNext');
const { __resetZapBannerForTests } = await import('../../zapBanner');
const { PlayerSurface } = await import('../PlayerSurface');
// Loaded apart from the controls in the app; here at once.
await import('./ItemActions');

const MIN = 60_000;
const ref = (itemId: string, contentType: ItemRef['contentType'] = 'live'): ItemRef => ({ sourceId: 's1', contentType, itemId });
const channel: PlayerSource = { url: 'http://h/live.m3u8', kind: 'hls', title: 'Meridian News HD', isLive: true, isRadio: false, ref: ref('1') };
const film: PlayerSource = { url: 'http://h/m.mp4', kind: 'direct', title: 'Heat (1995)', subtitle: '1995', isLive: false, isRadio: false, ref: ref('42', 'movie') };
const episode: PlayerSource = { url: 'http://h/e.mkv', kind: 'direct', title: 'Harbor Lights', subtitle: 'S1 E2, Low Tide', isLive: false, isRadio: false, ref: ref('9', 'series'), episodeId: 'e2' };
const aired = new Date(Date.now() - 26 * 60 * MIN).toISOString();
const archive: PlayerSource = { ...channel, url: 'http://h/ts.m3u8', isLive: false, subtitle: 'Midday Briefing', catchupProgramStart: aired, catchupProgramSeconds: 3600 };

const iso = (inMinutes: number): string => new Date(Date.now() + inMinutes * MIN).toISOString();
const programme = (title: string, from: number, to: number, more: Partial<EpgProgram> = {}): EpgProgram => ({ channelId: 'ch', title, start: iso(from), end: iso(to), ...more });

let ctl: { play: Mock<() => void>; pause: Mock<() => void>; seekTo: Mock<(s: number) => void> };
const undo: (() => void)[] = [];

function play(source: PlayerSource, more: object = {}): void {
  act(() => usePlayerStore.setState({ source, mode: 'inline', status: 'playing', dock: 'mini', isWindowFilled: true, ...more }));
}
/** What the guide has on now and next for every channel asked about. */
function guide(now?: EpgProgram, next?: EpgProgram): void {
  rpcMock.handlers['epg.nowNext'] = (a: { refs: ItemRef[] }) => Object.fromEntries(a.refs.map((r) => [itemKey(r), { now, next }]));
}
const asked = (cmd: string): unknown[] => rpcMock.calls.filter((c) => c.cmd === cmd);

function mount(channelList = true) {
  const surface = (
    <div data-player-host="">
      <PlayerSurface compact={false} channelPanelAvailable={channelList} />
    </div>
  );
  const router = createMemoryRouter([{ path: '/live', element: surface }, { path: '*', element: <div>{surface}</div> }], { initialEntries: ['/live'] });
  render(<RouterProvider router={router} />);
  return router;
}
const foot = (): HTMLElement => screen.getByTestId('cine-foot');
const button = (name: string | RegExp): HTMLElement => within(foot()).getByRole('button', { name });
const noButton = (name: string | RegExp): void => expect(within(foot()).queryByRole('button', { name })).toBeNull();
const text = (id: string): string | null | undefined => screen.queryByTestId(id)?.textContent;

beforeEach(() => {
  for (const k of Object.keys(rpcMock.handlers)) delete rpcMock.handlers[k];
  rpcMock.calls.length = 0;
  queryClient.clear();
  __resetPlayerForTests();
  resetMedia();
  __resetHistoryForTests();
  __resetInputModality();
  __resetNowNextForTests();
  __resetZapBannerForTests();
  useMediaStore.setState({ osd: undefined, autoMuted: false, panel: null, canPip: false });
  setSettingsCache({ ...DEFAULT_SETTINGS, epgOffsetMinutes: 0, epgShortFallback: false });
  rpcMock.handlers['catalog.item'] = (a: { ref: ItemRef }) => ({ ref: a.ref, name: 'Meridian News HD', number: 20, logoUrl: 'http://h/logo.png', isRadio: false });
  rpcMock.handlers['favorites.contains'] = () => [];
  rpcMock.handlers['sources.get'] = () => ({ id: 's1', kind: 'xtream' });
  guide();
  ctl = { play: vi.fn<() => void>(), pause: vi.fn<() => void>(), seekTo: vi.fn<(s: number) => void>() };
  undo.push(setController({ ...ctl, setVolume: vi.fn<(v: number) => void>(), setMuted: vi.fn<(m: boolean) => void>() }));
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  undo.splice(0).forEach((f) => f());
  __resetPlayerForTests();
  resetMedia();
  setSettingsCache(null);
});

describe('what is on', () => {
  it('a channel: its programme in the large letters, whose channel it is over it, and what comes next under it', async () => {
    guide(programme('Morning Report', -30, 30, { description: 'The day so far.' }), programme('Markets Live', 30, 60));
    play(channel);
    mount();
    await waitFor(() => expect(text('player-title')).toBe('Morning Report'));
    expect(text('now-playing-channel')).toContain('Meridian News');
    expect(screen.getByTestId('now-playing').textContent).toContain('Channel 20');
    expect(text('player-subtitle')).toBe('The day so far.');
    const next = usePlayerStore.getState().source && formatClock(Date.now() + 30 * MIN, 'en');
    expect(text('player-next')).toBe(`Next at ${next}: Markets Live`);
  });

  it('a channel without a guide is its own headline, named once', async () => {
    play(channel);
    mount();
    await waitFor(() => expect(screen.getByTestId('now-playing').textContent).toContain('No guide'));
    expect(text('player-title')).toContain('Meridian News');
    expect(screen.queryByTestId('now-playing-channel')).toBeNull();
    expect(screen.queryByTestId('player-next')).toBeNull();
  });

  it('a channel that parental controls lock says its name and a lock: no logo, no guide, and none is asked for', async () => {
    guide(programme('After Hours', -30, 30), programme('Late Show', 30, 60));
    const source = { ...channel, title: 'Late Night', url: '' };
    lockedForTest.add(source);
    play(source, { status: 'loading' });
    mount();
    await waitFor(() => expect(screen.getByTestId('now-playing').textContent).toContain('Channel 20'));
    expect(text('player-title')).toBe('Late Night');
    expect(text('zap-locked')).toBe('Locked');
    expect(within(foot()).queryByRole('img')).toBeNull();
    expect(foot().textContent).not.toMatch(/After Hours|Late Show|No guide/);
    expect(asked('epg.nowNext')).toHaveLength(0);
  });

  it('a film by its name, with the year said once; an episode with its own line; a catch-up programme with when it aired', async () => {
    play(film);
    mount();
    expect(text('player-title')).toBe('Heat (1995)');
    expect(screen.queryByTestId('player-subtitle')).toBeNull();
    play({ ...film, title: 'Heat' });
    expect(text('player-subtitle')).toBe('1995');
    play(episode);
    expect(text('player-title')).toBe('Harbor Lights');
    expect(text('player-subtitle')).toBe('S1 E2, Low Tide');
    play(archive);
    expect(text('player-title')).toBe('Midday Briefing');
    expect(text('now-playing-channel')).toContain('Meridian News');
    expect(text('player-subtitle')).toContain(formatClock(Date.parse(aired), 'en'));
    // The clock is the archive's own: nothing of what is on now.
    expect(screen.queryByTestId('player-next')).toBeNull();
  });
});

describe('the ways out', () => {
  it('Back leaves full screen and the full window for the page underneath, with what plays going on', async () => {
    play(film, { isFullscreen: true });
    const router = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(usePlayerStore.getState()).toMatchObject({ isFullscreen: false, isWindowFilled: false }));
    expect(usePlayerStore.getState().source).toBe(film);
    expect(router.state.location.pathname).toBe('/live');
  });

  it.each([
    ['Guide', '/epg'],
    ['Search', '/search'],
  ])('%s opens the page and leaves the full window; the stream goes on', async (name, path) => {
    play(channel);
    const router = mount();
    fireEvent.click(within(screen.getByTestId('cine-top')).getByRole('button', { name }));
    await waitFor(() => expect(router.state.location.pathname).toBe(path));
    expect(usePlayerStore.getState()).toMatchObject({ isWindowFilled: false, source: channel, status: 'playing' });
  });

  it('a player drawn outside the pages has only the way back', () => {
    play(film);
    render(<PlayerSurface compact={false} channelPanelAvailable={false} />);
    expect(within(screen.getByTestId('cine-top')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Back']);
  });
});

describe('the keys', () => {
  it('live TV steps through its channels and has their list, each with its key; still so once the stream failed', async () => {
    play(channel);
    mount();
    for (const status of ['playing', 'error'] as const) {
      act(() => usePlayerStore.setState({ status }));
      expect(button('Previous channel').getAttribute('aria-keyshortcuts')).toBe('PageUp');
      expect(button('Next channel').getAttribute('aria-keyshortcuts')).toBe('PageDown');
      expect(button('Channels').getAttribute('aria-keyshortcuts')).toBe('C');
      expect(button('Channels').getAttribute('aria-expanded')).toBe('false');
    }
    // Over a failure what is about the picture goes; the large key tries again.
    expect(button('Try again')).toBeTruthy();
    for (const name of [/Back 10/, /Forward 10/, 'Pause', 'Mute', 'Subtitles', 'Record']) noButton(name);
    expect(screen.queryByTestId('cine-scrub-row')).toBeNull();
  });

  it('a film has neither, nor has a player without a channel list', () => {
    play(film);
    mount(false);
    for (const name of ['Previous channel', 'Next channel', 'Channels', 'Up next']) noButton(name);
    expect(button('More like this')).toBeTruthy();
    play(episode);
    expect(button('Episodes')).toBeTruthy();
    noButton('More like this');
  });

  it("a queue's neighbours are the keys around play, and stop at its ends", () => {
    const second = { ...episode, url: 'http://h/e3.mkv', episodeId: 'e3' };
    play(episode, { queue: [episode, second], durationSeconds: 600 });
    mount(false);
    expect(button('Previous episode')).toHaveProperty('disabled', true);
    expect(button('Next episode')).toHaveProperty('disabled', false);
    act(() => usePlayerStore.setState({ source: second }));
    expect(button('Next episode')).toHaveProperty('disabled', true);
    expect(button('Previous episode')).toHaveProperty('disabled', false);
  });

  it('Start over goes to the first second and plays on, from a pause too', () => {
    play(film, { status: 'paused', positionSeconds: 300, durationSeconds: 600 });
    mount(false);
    fireEvent.click(button('Start over'));
    expect(ctl.seekTo).toHaveBeenCalledWith(0);
    expect(ctl.play).toHaveBeenCalled();
  });

  it('live, Start over is there once the stream or the catch-up reaches the first second of what is on', async () => {
    guide(programme('Morning Report', -10, 50), programme('Markets Live', 50, 80));
    play(channel, { positionSeconds: 900 });
    mount();
    await waitFor(() => expect(text('player-title')).toBe('Morning Report'));
    noButton('Start over');
    // Five minutes back is not far enough, fifteen are.
    act(() => useMediaStore.setState({ seekable: { start: 600, end: 900 } }));
    noButton('Start over');
    act(() => useMediaStore.setState({ seekable: { start: 0, end: 900 } }));
    fireEvent.click(await within(foot()).findByRole('button', { name: 'Start over' }));
    expect(Math.round(ctl.seekTo.mock.calls.at(-1)![0])).toBeCloseTo(300, -1);
    expect(asked('xtream.timeshiftUrl')).toHaveLength(0);
  });

  it('Last channel says which, and goes there; from a film, to the channel before the film', async () => {
    const before = { key: itemKey(ref('7')), ref: ref('7'), title: 'Apex Sports 1', isRadio: false };
    act(() => useHistoryStore.setState({ entries: [{ key: itemKey(ref('1')), ref: ref('1'), title: 'Meridian News HD', isRadio: false }] }));
    play(channel);
    mount();
    // Only the one that plays was ever on.
    noButton('Last channel');
    act(() => useHistoryStore.setState((s) => ({ entries: [...s.entries, before] })));
    rpcMock.handlers['catalog.item'] = () => ({ ref: ref('7'), name: 'Apex Sports 1', url: 'http://h/7.m3u8', isRadio: false });
    fireEvent.click(button('Last channel'));
    await waitFor(() => expect(usePlayerStore.getState().source?.ref).toEqual(ref('7')));
    play(film);
    expect(button('Last channel')).toBeTruthy();
  });

  it('ten seconds back and ahead: off without a way back, and ahead off at the live edge', () => {
    play(channel, { positionSeconds: 598 });
    mount();
    const off = () => [button(/Back 10/), button(/Forward 10/)].map((b) => (b as HTMLButtonElement).disabled);
    expect(off()).toEqual([true, true]);
    act(() => useMediaStore.setState({ seekable: { start: 0, end: 600 } }));
    expect(off()).toEqual([false, true]);
    act(() => usePlayerStore.setState({ positionSeconds: 500 }));
    expect(off()).toEqual([false, false]);
  });

  it('subtitles: one press for on and off in the first language, the arrow for the choices; without any, the choices', () => {
    const setText = vi.fn<(id: string | null) => void>();
    act(() => void undo.push(setMediaCommands({ setText } as never)));
    play(film);
    mount(false);
    fireEvent.click(button('Subtitles'));
    expect(useMediaStore.getState().panel).toBe('sound');
    act(() => useMediaStore.setState({ panel: null, tracks: { ...useMediaStore.getState().tracks, text: [{ id: 'en', label: 'English', selected: false }] } }));
    expect(button('Subtitles').getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(button('Subtitles'));
    expect(setText).toHaveBeenLastCalledWith('en');
    act(() => useMediaStore.setState({ tracks: { ...useMediaStore.getState().tracks, text: [{ id: 'en', label: 'English', selected: true }] } }));
    expect(button('Subtitles').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(button('Subtitles'));
    expect(setText).toHaveBeenLastCalledWith(null);
    expect(useMediaStore.getState().panel).toBeNull();
    fireEvent.click(button('Subtitles and audio'));
    expect(useMediaStore.getState().panel).toBe('sound');
  });

  it('a favorite is pale while it is one, and a press changes it', async () => {
    let on = false;
    rpcMock.handlers['favorites.contains'] = (a: { refs: ItemRef[] }) => (on ? a.refs : []);
    rpcMock.handlers['favorites.toggle'] = () => ({ isFavorite: (on = !on) });
    play(channel);
    mount();
    await waitFor(() => expect(button('Favorite').getAttribute('aria-pressed')).toBe('false'));
    fireEvent.click(button('Favorite'));
    await waitFor(() => expect(asked('favorites.toggle')).toHaveLength(1));
    await waitFor(() => expect(button('Favorite').getAttribute('aria-pressed')).toBe('true'));
  });

  it('the small player where the browser has no picture in picture, else that; and the way into full screen', () => {
    const togglePip = vi.fn<() => void>();
    act(() => void undo.push(setMediaCommands({ togglePip } as never)));
    play(film);
    mount(false);
    act(() => useMediaStore.setState({ canPip: true }));
    fireEvent.click(button('Picture in picture'));
    expect(togglePip).toHaveBeenCalledTimes(1);
    act(() => useMediaStore.setState({ canPip: false }));
    fireEvent.click(button('Small player'));
    expect(usePlayerStore.getState().isWindowFilled).toBe(false);
  });

  it('the volume: its key, its slider, and the level read out while it is held', () => {
    play(film, { volume: 0.8, muted: false });
    mount(false);
    const slider = within(foot()).getByRole('slider', { name: 'Volume' });
    expect(slider.getAttribute('aria-valuetext')).toBe('Volume 80%');
    fireEvent.change(slider, { target: { value: '35' } });
    expect(usePlayerStore.getState().volume).toBeCloseTo(0.35);
    expect(screen.getByTestId('volume-readout').textContent).toBe('35%');
    fireEvent.click(button('Mute'));
    expect(usePlayerStore.getState().muted).toBe(true);
    expect(button('Unmute').getAttribute('aria-pressed')).toBe('true');
    expect(slider.getAttribute('aria-valuetext')).toBe('Volume 0%');
  });

  it('a press on the volume or on the line leaves the keys with the player', async () => {
    play(film, { positionSeconds: 60, durationSeconds: 600 });
    mount(false);
    const player = document.querySelector<HTMLElement>('[data-player-focus]')!;
    player.focus();
    /** As a browser does it: the focus goes along unless the page says no. */
    const hold = (el: HTMLElement): void => {
      el.setPointerCapture = el.releasePointerCapture = () => undefined;
      fireEvent.pointerDown(el, { button: 0 });
      if (fireEvent.mouseDown(el, { button: 0 })) el.focus();
    };
    const letGo = async (): Promise<void> => {
      fireEvent.pointerUp(document.body, { button: 0 });
      await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
    };
    const volume = within(foot()).getByRole('slider', { name: 'Volume' });
    hold(volume);
    expect(document.activeElement).toBe(volume);
    await letGo();
    expect(document.activeElement).toBe(player);

    hold(within(screen.getByTestId('cine-scrub-row')).getByRole('slider', { name: 'Seek' }));
    expect(document.activeElement).toBe(player);
    await letGo();
  });
});

describe('the line', () => {
  it('live on the clock: from the start of what is on to its end, with the live mark', async () => {
    guide(programme('Morning Report', -30, 30), programme('Markets Live', 30, 60));
    play(channel);
    mount();
    const row = (): HTMLElement => screen.getByTestId('cine-scrub-row');
    await waitFor(() => expect(row().textContent).toContain(formatClock(Date.now() + 30 * MIN, 'en')));
    expect(row().textContent).toContain(formatClock(Date.now() - 30 * MIN, 'en'));
    expect(within(row()).queryByRole('slider')).toBeNull();
    expect(within(row()).queryByRole('button')).toBeNull();
    expect(within(row()).getByTestId('live-badge')).toBeTruthy();
  });

  it('behind live it says how far, and the one white thing there goes back, handing its focus on', () => {
    play(channel, { positionSeconds: 480 });
    mount();
    act(() => useMediaStore.setState({ seekable: { start: 0, end: 600 } }));
    expect(text('behind-live')).toBe('-2:00');
    const back = button('Jump to live');
    // The label at the line's start makes room for it on an upright phone (playerCss.test.ts).
    const aside = (): Element | null => screen.getByTestId('cine-scrub-row').querySelector('.cine-start-aside');
    expect(aside()).not.toBeNull();
    act(() => back.focus());
    fireEvent.click(back);
    expect(ctl.seekTo).toHaveBeenLastCalledWith(600);
    expect(document.activeElement).toBe(button('Pause'));
    act(() => usePlayerStore.setState({ positionSeconds: 598 }));
    noButton('Jump to live');
    expect(aside()).toBeNull();
  });

  it('the live line is a slider over what the stream goes back to, never past now', () => {
    play(channel, { positionSeconds: 300 });
    mount();
    act(() => useMediaStore.setState({ seekable: { start: 0, end: 600 } }));
    const line = within(foot()).getByRole('slider', { name: 'Seek' });
    expect(line.getAttribute('aria-valuetext')).toBe('5:00 behind live');
    fireEvent.keyDown(line, { key: 'End' });
    expect(ctl.seekTo.mock.calls.at(-1)![0]).toBeLessThanOrEqual(600);
    expect(ctl.seekTo.mock.calls.at(-1)![0]).toBeGreaterThan(598);
  });

  it('a title has where it is and how long is left, with its length on hover', () => {
    play(film, { positionSeconds: 65, durationSeconds: 6000 });
    mount(false);
    expect(text('time-elapsed')).toBe('1:05');
    expect(text('time-left')).toBe('1h 39m left');
    expect(screen.getByTestId('time-left').getAttribute('title')).toBe('1:40:00');
    act(() => usePlayerStore.setState({ positionSeconds: 5975 }));
    expect(text('time-left')).toBe('0:25 left');
  });

  it('a catch-up programme that plays on into live shows its length, and has the way to live', async () => {
    play(archive, { positionSeconds: 600, durationSeconds: undefined });
    mount();
    expect(text('time-left')).toBe('50m left');
    expect(within(screen.getByTestId('cine-scrub-row')).queryByRole('slider')).toBeNull();
    expect(screen.getByTestId('time-elapsed').classList.contains('cine-start-aside')).toBe(true);
    expect(screen.getByTestId('cine-scrub-row').querySelector('.cine-left-clock')?.textContent).toBe('-50:00');
    rpcMock.handlers['catalog.item'] = () => ({ ref: ref('1'), name: 'Meridian News HD', url: 'http://h/live.m3u8', isRadio: false });
    fireEvent.click(button('Watch live'));
    await waitFor(() => expect(usePlayerStore.getState().source).toMatchObject({ isLive: true, ref: ref('1') }));
  });
});

describe('out of sight', () => {
  const shown = (): string | undefined => foot().dataset['shown'];
  const wait = (time: number) => act(async () => void (await vi.advanceTimersByTimeAsync(time)));

  it('they go after a while, are still there for Tab, and stay for as long as the keyboard is on them', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    play(film, { positionSeconds: 10, durationSeconds: 600 });
    mount(false);
    await wait(3000);
    expect(shown()).toBe('false');
    expect(screen.getByTestId('cine-top').dataset['shown']).toBe('false');
    fireEvent.keyDown(window, { key: 'Tab' });
    act(() => button('Pause').focus());
    expect(shown()).toBe('true');
    await wait(20_000);
    expect(shown()).toBe('true');
    act(() => button('Pause').blur());
    await wait(3000);
    expect(shown()).toBe('false');
  });

  it('at the end the key that plays it again has the focus the player had, so Enter is enough', () => {
    play(film, { status: 'paused', positionSeconds: 600, durationSeconds: 600 });
    mount();
    expect(document.activeElement).toBe(button('Replay'));
  });

  it('nor does it take the focus from a list beside the player, or from the next episode', () => {
    const field = document.body.appendChild(document.createElement('input'));
    field.focus();
    play(film, { status: 'paused', positionSeconds: 600, durationSeconds: 600 });
    mount();
    expect(document.activeElement).toBe(field);
    field.remove();
    cleanup();
    play(episode, { status: 'paused', positionSeconds: 600, durationSeconds: 600 });
    act(() => useMediaStore.setState({ upNext: { source: { ...episode, url: 'http://h/e3.mkv', episodeId: 'e3', subtitle: 'S1 E3, High Tide' }, deadline: Date.now() + 10_000 } }));
    mount();
    expect(document.activeElement?.textContent).toContain('Play now');
  });

  it('a pause keeps them', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    play(film, { status: 'paused', durationSeconds: 600 });
    mount(false);
    await wait(30_000);
    expect(shown()).toBe('true');
  });
});

describe('while something opens', () => {
  it('its name and its picture, not a bare spinner', () => {
    play(film, { status: 'loading' });
    mount(false);
    expect(within(screen.getByTestId('opening')).getByRole('status').textContent).toBe('Opening Heat (1995)');
    act(() => usePlayerStore.setState({ status: 'playing' }));
    expect(screen.queryByTestId('opening')).toBeNull();
  });

  it('from channel to channel the last picture stays for a moment before the words come over it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    play(channel);
    mount();
    play({ ...channel, title: 'Apex Sports 1', ref: ref('7') }, { status: 'loading' });
    expect(screen.queryByTestId('opening')).toBeNull();
    await act(async () => void (await vi.advanceTimersByTimeAsync(500)));
    expect(screen.getByTestId('opening').textContent).toContain('Opening Apex Sports 1');
  });
});

describe('the next episode', () => {
  it('takes the place of the actions, with its name, Play now and Cancel', async () => {
    play(episode, { durationSeconds: 600, positionSeconds: 600 });
    mount(false);
    expect(screen.getByTestId('cine-actions')).toBeTruthy();
    act(() => useMediaStore.setState({ upNext: { source: { ...episode, episodeId: 'e3', subtitle: 'S1 E3, Slack Water', url: 'http://h/e3.mkv' }, deadline: Date.now() + 8000 } }));
    const card = screen.getByTestId('up-next');
    expect(screen.queryByTestId('cine-actions')).toBeNull();
    expect(card.textContent).toMatch(/Next episode in [78] s|in [78]/);
    expect(text('up-next-title')).toContain('Slack Water');
    expect(within(card).getByRole('button', { name: 'Play now' })).toBeTruthy();
    fireEvent.click(within(card).getByRole('button', { name: 'Cancel' }));
    expect(useMediaStore.getState().upNext).toBeUndefined();
    expect(screen.getByTestId('cine-actions')).toBeTruthy();
  });
});
