/**
 * The full window's panels: how they come and go, where the focus is meanwhile, which tabs each
 * kind of thing has, and what the panels offer. None of them asks a provider for anything the
 * player did not ask for before. The channels have a file of their own (ChannelsPanel.test.tsx).
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import '@/i18n';
import { DEFAULT_SETTINGS, itemKey, type EpgProgram, type Episode, type ItemRef, type PlayerSource } from '@/api/types';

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

const { queryClient } = await import('@/api/query');
const { shortcutRegistry } = await import('@/shell/shortcuts');
const { OVERLAY_SELECTOR } = await import('../../mpvBounds');
const { usePlayerStore, __resetPlayerForTests, setController, setSettingsCache } = await import('../../store');
const { useMediaStore, resetMedia, setMediaCommands } = await import('../../media');
const { __resetHistoryForTests } = await import('../../history');
const { __resetInputModality } = await import('../../format');
const { __resetNowNextForTests } = await import('../../nowNext');
const { __resetZapBannerForTests } = await import('../../zapBanner');
const { usePictureStore, setPicture } = await import('../../picture');
const { useSleepTimer } = await import('../../sleepTimer');
const { useAlternatesStore } = await import('../../failover');
const { startEpisodeQueue, stopEpisodeQueue } = await import('@/features/vod/lib/episodeQueue');
const { PlayerSurface } = await import('../PlayerSurface');
const { STACKED_QUERY } = await import('../useNarrow');
// Loaded apart from the controls in the app; here at once.
await import('./PanelSheet');
await import('./ItemActions');
await import('./NumberEntry');

const MIN = 60_000;
const ref = (itemId: string, contentType: ItemRef['contentType'] = 'live'): ItemRef => ({ sourceId: 's1', contentType, itemId });
const channel: PlayerSource = { url: 'http://h/live.m3u8', kind: 'hls', title: 'Meridian News HD', isLive: true, isRadio: false, ref: ref('1') };
const film: PlayerSource = { url: 'http://h/m.mp4', kind: 'direct', title: 'Heat', isLive: false, isRadio: false, ref: ref('42', 'movie') };
const seriesRef = ref('9', 'series');
const ep = (season: number, episode: number): Episode => ({ id: `e${season}${episode}`, seriesRef, season, episode, title: `Tide ${season}.${episode}` });
const order = [ep(1, 1), ep(1, 2), ep(2, 1), ep(2, 2)];
const episode: PlayerSource = { url: 'http://h/e12.mkv', kind: 'direct', title: 'Harbor Lights', isLive: false, isRadio: false, ref: seriesRef, episodeId: 'e12' };
const iso = (inMinutes: number): string => new Date(Date.now() + inMinutes * MIN).toISOString();
const programme = (title: string, from: number, to: number): EpgProgram => ({ channelId: 'ch', title, start: iso(from), end: iso(to) });

const undo: (() => void)[] = [];
function play(source: PlayerSource, more: object = {}): void {
  act(() => usePlayerStore.setState({ source, mode: 'inline', status: 'playing', dock: 'mini', isWindowFilled: true, ...more }));
}
const asked = (cmd: string): unknown[] => rpcMock.calls.filter((c) => c.cmd === cmd).map((c) => c.args);
/** What opens a connection to the provider, or asks it for a title's details. */
const PROVIDER = /^(xtream|stalker)\.|streamUrl|shortEpg|seriesDetail|vodInfo/;
const providerCalls = (): string[] => rpcMock.calls.map((c) => c.cmd).filter((c) => PROVIDER.test(c));

function mount(channelList = true) {
  const surface = (
    <div data-player-host="">
      <PlayerSurface compact={false} channelPanelAvailable={channelList} />
    </div>
  );
  const router = createMemoryRouter([{ path: '*', element: surface }], { initialEntries: ['/live'] });
  render(<RouterProvider router={router} />);
  return router;
}
const foot = (): HTMLElement => screen.getByTestId('cine-foot');
const panel = (): HTMLElement => screen.getByTestId('player-panel');
const button = (name: string | RegExp, within_: HTMLElement = foot()): HTMLElement => within(within_).getByRole('button', { name });
const open = (id: 'channels' | 'next' | 'episodes' | 'similar' | 'sound' | 'more'): void => act(() => useMediaStore.setState({ panel: id }));
const tabs = (): (string | null)[] => within(panel()).getAllByRole('tab').map((x) => x.textContent);
const chosen = (group: string): string | null | undefined =>
  within(within(panel()).getByRole('group', { name: group })).getAllByRole('button').find((b) => b.getAttribute('aria-pressed') === 'true')?.textContent;
const choose = (group: string, name: string): void => void fireEvent.click(within(within(panel()).getByRole('group', { name: group })).getByRole('button', { name }));
/** One frame, for the focus the panel moves once it is drawn. */
const frame = () => act(async () => void (await new Promise((r) => setTimeout(r, 40))));

beforeEach(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  for (const k of Object.keys(rpcMock.handlers)) delete rpcMock.handlers[k];
  rpcMock.calls.length = 0;
  queryClient.clear();
  __resetPlayerForTests();
  resetMedia();
  __resetHistoryForTests();
  __resetInputModality();
  __resetNowNextForTests();
  __resetZapBannerForTests();
  setPicture({ aspect: 'auto', zoom: 'none', deinterlace: false });
  useSleepTimer.getState().cancel();
  useMediaStore.setState({ osd: undefined, panel: null, canPip: false });
  setSettingsCache({ ...DEFAULT_SETTINGS, epgOffsetMinutes: 0, epgShortFallback: false });
  rpcMock.handlers['catalog.item'] = (a: { ref: ItemRef }) => ({ ref: a.ref, name: 'Meridian News HD', number: 20, isRadio: false });
  rpcMock.handlers['catalog.channels'] = () => ({ items: [], total: 0, offset: 0, limit: 100 });
  rpcMock.handlers['catalog.categories'] = () => [];
  rpcMock.handlers['settings.get'] = () => DEFAULT_SETTINGS;
  rpcMock.handlers['parental.status'] = () => ({ enabled: false, mode: 'ask', autoAdult: false, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
  rpcMock.handlers['favorites.contains'] = () => [];
  rpcMock.handlers['sources.get'] = () => ({ id: 's1', kind: 'xtream' });
  rpcMock.handlers['epg.programs'] = () => [];
  rpcMock.handlers['epg.nowNext'] = (a: { refs: ItemRef[] }) => Object.fromEntries(a.refs.map((r) => [itemKey(r), { now: programme('Morning Report', -10, 50), next: programme('Markets Live', 50, 80) }]));
  undo.push(setController({ play: vi.fn(), pause: vi.fn(), seekTo: vi.fn(), setVolume: vi.fn(), setMuted: vi.fn() }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  cleanup();
  undo.splice(0).forEach((f) => f());
  stopEpisodeQueue();
  __resetPlayerForTests();
  resetMedia();
  useAlternatesStore.setState({ forKey: undefined, status: 'idle', data: undefined });
  setSettingsCache(null);
});

describe('a panel comes and goes', () => {
  it('takes the place of the controls, so nothing prints through it; Escape brings them back and nothing else', async () => {
    play(film);
    mount(false);
    fireEvent.click(button('More'));
    expect(foot().hidden).toBe(true);
    await frame();
    expect(document.querySelector('[data-player-focus]')!.hasAttribute('data-panel')).toBe(true);
    fireEvent.keyDown(within(panel()).getAllByRole('tab')[0]!, { key: 'Escape' });
    expect(screen.queryByTestId('player-panel')).toBeNull();
    expect(foot().hidden).toBe(false);
    expect(usePlayerStore.getState().isWindowFilled).toBe(true);
  });

  it('opened with a key it has the focus, and gives it back to what opened it; after a pointer the player keeps the keys', async () => {
    play(film);
    mount(false);
    const more = button('More');
    fireEvent.keyDown(window, { key: 'Tab' });
    act(() => more.focus());
    fireEvent.click(more);
    await frame();
    expect(document.activeElement).toBe(within(panel()).getByRole('tab', { selected: true }));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(document.activeElement).toBe(button('More'));

    fireEvent.pointerDown(more);
    fireEvent.click(more);
    await frame();
    expect(document.activeElement).toBe(within(panel()).getByRole('region', { name: 'More about what is on' }));
    fireEvent.click(button('Close', panel()));
    expect(document.activeElement).toBe(document.querySelector('[data-player-focus]'));
  });

  it('a press on the picture puts it away and does not pause; the next one does', () => {
    play(film);
    mount(false);
    open('more');
    const picture = document.querySelector<HTMLElement>('[class~="z-[5]"][aria-hidden]')!;
    fireEvent.click(picture, { detail: 1 });
    expect(useMediaStore.getState().panel).toBeNull();
    expect(usePlayerStore.getState().status).toBe('playing');
  });

  it('in full screen the browser leaves Escape to it while it is open, where it can', () => {
    const lock = vi.fn(async () => undefined);
    const unlock = vi.fn();
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator) as object, { keyboard: { lock, unlock } }));
    play(film, { isFullscreen: true });
    mount(false);
    expect(lock).not.toHaveBeenCalled();
    open('more');
    expect(lock).toHaveBeenCalledWith(['Escape']);
    act(() => useMediaStore.setState({ panel: null }));
    expect(unlock).toHaveBeenCalledTimes(1);
  });

  it('leaving the full window closes it', () => {
    play(film);
    mount(false);
    open('more');
    act(() => usePlayerStore.setState({ isWindowFilled: false }));
    expect(useMediaStore.getState().panel).toBeNull();
  });

  it('the keys that ask for one by name open it: subtitles, the other sources', () => {
    play(channel);
    mount();
    act(() => useMediaStore.setState({ subtitleMenuAt: Date.now() }));
    expect(useMediaStore.getState()).toMatchObject({ panel: 'sound', subtitleMenuAt: undefined });
    act(() => useMediaStore.setState({ sourcesMenuAt: Date.now() }));
    expect(useMediaStore.getState()).toMatchObject({ panel: 'more', sourcesMenuAt: undefined });
    // One that was asked for in another place, a while ago.
    act(() => useMediaStore.setState({ panel: null, subtitleMenuAt: Date.now() - 5000 }));
    expect(useMediaStore.getState()).toMatchObject({ panel: null, subtitleMenuAt: undefined });
  });
});

describe("the window's start edge", () => {
  const wait = (time: number) => act(async () => void (await vi.advanceTimersByTimeAsync(time)));
  const edge = (): HTMLElement => screen.getByTestId('channel-edge');
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] }));

  it('a pointer that rests there opens the channels; they go when it does not follow, or leaves them', async () => {
    play(channel);
    mount();
    fireEvent.pointerMove(edge(), { pointerType: 'mouse' });
    fireEvent.pointerLeave(edge());
    await wait(500);
    expect(useMediaStore.getState().panel).toBeNull();
    fireEvent.pointerMove(edge(), { pointerType: 'mouse' });
    await wait(200);
    expect(useMediaStore.getState().panel).toBe('channels');
    await wait(3000);
    expect(useMediaStore.getState().panel).toBeNull();
    fireEvent.pointerMove(edge(), { pointerType: 'mouse' });
    await wait(200);
    fireEvent.pointerEnter(panel());
    await wait(5000);
    expect(useMediaStore.getState().panel).toBe('channels');
    fireEvent.pointerLeave(panel());
    await wait(500);
    expect(useMediaStore.getState().panel).toBeNull();
  });

  it('not for a pointer that was resting there when the window filled: that sends an enter, no move', async () => {
    play(channel);
    mount();
    fireEvent.pointerEnter(edge(), { pointerType: 'mouse' });
    await wait(3000);
    expect(useMediaStore.getState().panel).toBeNull();
  });

  it('a press there asks for them, so they stay', async () => {
    play(channel);
    mount();
    fireEvent.pointerMove(edge(), { pointerType: 'mouse' });
    fireEvent.click(edge());
    await wait(5000);
    expect(useMediaStore.getState().panel).toBe('channels');
  });

  it('channels that were asked for stay when the pointer leaves them', async () => {
    play(channel);
    mount();
    fireEvent.click(button('Channels'));
    fireEvent.pointerEnter(panel());
    fireEvent.pointerLeave(panel());
    await wait(5000);
    expect(useMediaStore.getState().panel).toBe('channels');
  });

  it('is not there without a channel list', () => {
    play(film);
    mount(false);
    expect(screen.queryByTestId('channel-edge')).toBeNull();
  });
});

describe("a channel's number", () => {
  const type = (...keys: string[]) => keys.forEach((key) => fireEvent.keyDown(window, { key }));
  beforeEach(() => {
    rpcMock.handlers['catalog.channelByNumber'] = ({ number }: { number: number }) =>
      number === 22 ? { ref: ref('22'), name: 'Grandstand', number, isRadio: false, url: 'http://h/22.m3u8' } : null;
    // The source's highest number: more digits could follow "22".
    rpcMock.handlers['catalog.channels'] = () => ({ items: [{ ref: ref('300'), name: 'Last one', number: 300, isRadio: false }], total: 1, offset: 0, limit: 1 });
  });

  it('typed while a channel has the window tunes it there, whatever page is underneath', async () => {
    play(channel);
    mount();
    const page = vi.fn();
    undo.push(shortcutRegistry.register('digit', page, { description: 'a page of its own digits', area: 'x' }));
    type('2', '2');
    expect((await screen.findByTestId('digit-osd')).textContent).toContain('22');
    // Over mpv's own picture too.
    expect(screen.getByTestId('digit-osd').matches(OVERLAY_SELECTOR)).toBe(true);
    type('Enter');
    await waitFor(() => expect(usePlayerStore.getState().source?.title).toBe('Grandstand'));
    expect(usePlayerStore.getState().isWindowFilled).toBe(true);
    expect(asked('catalog.channelByNumber')).toEqual([{ sourceId: 's1', number: 22, contentType: 'live' }]);
    expect(page).not.toHaveBeenCalled();
  });

  it('that no channel has says so, and what plays goes on', async () => {
    play(channel);
    mount();
    type('4', '4', 'Enter');
    await waitFor(() => expect(screen.getByTestId('digit-osd').textContent).toContain('No channel 44'));
    expect(usePlayerStore.getState().source?.title).toBe('Meridian News HD');
  });

  it('is nothing to a film', () => {
    play(film);
    mount();
    type('2', '2', 'Enter');
    expect(screen.queryByTestId('digit-osd')).toBeNull();
    expect(asked('catalog.channelByNumber')).toEqual([]);
  });
});

describe('the tabs', () => {
  it('follow what plays, and a panel it has nothing for gives way to its first', async () => {
    play(channel);
    mount();
    open('next');
    expect(tabs()).toEqual(['Channels', 'Up next', 'Subtitles and audio', 'More']);
    play(film);
    await waitFor(() => expect(useMediaStore.getState().panel).toBe('channels'));
  });

  it('a film and an episode have what is like them, an episode its series too; a failed stream has no sound to set', () => {
    play(film);
    mount(false);
    open('more');
    expect(tabs()).toEqual(['More like this', 'Subtitles and audio', 'More']);
    play(episode);
    expect(tabs()).toEqual(['Episodes', 'More like this', 'Subtitles and audio', 'More']);
    act(() => usePlayerStore.setState({ status: 'error' }));
    expect(tabs()).toEqual(['Episodes', 'More like this', 'More']);
    expect(within(panel()).queryByRole('group', { name: 'Playback speed' })).toBeNull();
  });
});

describe('Up next', () => {
  it("is the channel's day from the app's own guide: what was, to watch again; what is on; what comes, to be reminded of or recorded", async () => {
    rpcMock.handlers['catalog.item'] = (a: { ref: ItemRef }) => ({ ref: a.ref, name: 'Meridian News HD', number: 20, isRadio: false, archive: { enabled: true, durationHours: 24 } });
    rpcMock.handlers['epg.programs'] = () => [programme('Dawn Bulletin', -70, -10), programme('Morning Report', -10, 50), programme('Markets Live', 50, 80)];
    rpcMock.handlers['xtream.timeshiftUrl'] = () => ({ url: 'http://h/ts.m3u8', kind: 'hls', title: 'x', isLive: false, isRadio: false });
    rpcMock.handlers['recordings.capabilities'] = () => ({ supported: true });
    rpcMock.handlers['recordings.list'] = () => [];
    rpcMock.handlers['recordings.rules'] = () => [];
    rpcMock.handlers['reminders.list'] = () => [];
    play(channel);
    mount();
    open('next');
    const card = (name: RegExp): Promise<HTMLElement> => within(panel()).findByRole('listitem', { name });
    const past = await card(/Dawn Bulletin/);
    expect(past.dataset['when']).toBe('past');
    const now = await card(/Morning Report/);
    // The row starts at what is on, with what was a step back.
    expect(now.hasAttribute('data-panel-at')).toBe(true);
    const later = await card(/Markets Live/);
    await within(later).findByTestId('program-record');
    expect(within(later).getByTestId('program-remind')).toBeTruthy();
    expect(within(later).queryByTestId('program-record-series')).toBeNull();
    expect(providerCalls()).toEqual([]);
    fireEvent.click(await within(past).findByRole('button', { name: 'Watch again' }));
    await waitFor(() => expect(usePlayerStore.getState().source?.catchupProgramStart).toBeTruthy());
    expect(useMediaStore.getState().panel).toBeNull();
    expect(usePlayerStore.getState().isWindowFilled).toBe(true);
  });

  it('says so when nothing is known about the channel', async () => {
    rpcMock.handlers['epg.nowNext'] = () => ({});
    play(channel);
    mount();
    open('next');
    await waitFor(() => expect(panel().textContent).toContain('sends no programme information'));
    expect(within(panel()).queryAllByRole('listitem')).toHaveLength(0);
  });

  it('its way to the guide opens it at this channel and leaves the full window', async () => {
    rpcMock.handlers['epg.programs'] = () => [programme('Morning Report', -10, 50)];
    play(channel);
    const router = mount();
    open('next');
    fireEvent.click(await within(panel()).findByRole('button', { name: 'Guide' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/epg'));
    expect(new URLSearchParams(router.state.location.search).get('focus')).toBe('1');
    expect(usePlayerStore.getState().isWindowFilled).toBe(false);
  });

  it('a phone held upright has that way on top of the picture, once', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === STACKED_QUERY, addEventListener() {}, removeEventListener() {} }));
    rpcMock.handlers['epg.programs'] = () => [programme('Morning Report', -10, 50)];
    play(channel);
    mount();
    open('next');
    expect(await within(panel()).findByText('Morning Report')).toBeTruthy();
    expect(within(panel()).queryByRole('button', { name: 'Guide' })).toBeNull();
    expect(button('Guide', screen.getByTestId('cine-top'))).toBeTruthy();
  });
});

describe('Episodes', () => {
  const queue = async (): Promise<void> => {
    rpcMock.handlers['xtream.streamUrl'] = (a: { episodeId: string }) => ({ url: `http://h/${a.episodeId}.mkv`, kind: 'direct', title: 'x', isLive: false, isRadio: false });
    rpcMock.handlers['positions.forSeries'] = () => [
      { ref: seriesRef, episodeId: 'e11', positionSeconds: 1190, durationSeconds: 1200, updatedAt: '', watched: true },
      { ref: seriesRef, episodeId: 'e21', positionSeconds: 300, durationSeconds: 1200, updatedAt: '', watched: false },
    ];
    await act(() => startEpisodeQueue({ ref: seriesRef, sourceKind: 'xtream', title: 'Harbor Lights', order }, 'e12'));
    // The queue has its neighbour ready, as it always had: only what the panel asks counts here.
    rpcMock.calls.length = 0;
  };

  it('opens on the season that plays, marks its episode, and says what was watched and how far', async () => {
    play(episode);
    await queue();
    mount(false);
    open('episodes');
    const cards = (): HTMLElement[] => within(screen.getByTestId('panel-episodes')).getAllByRole('button');
    await waitFor(() => expect(cards()[0]!.getAttribute('aria-label')).toContain('Watched'));
    expect(cards()).toHaveLength(2);
    expect(cards()[1]!.getAttribute('aria-current')).toBe('true');
    fireEvent.click(within(screen.getByTestId('panel-seasons')).getByRole('button', { name: 'Season 2' }));
    expect(cards()[0]!.getAttribute('aria-label')).toContain('25% watched');
    expect(providerCalls()).toEqual([]);
  });

  it('a pick plays it at the size that is there and closes the panel; the one that plays goes on', async () => {
    play(episode);
    await queue();
    mount(false);
    open('episodes');
    fireEvent.click(within(panel()).getByRole('button', { name: /Tide 1.1/ }));
    expect(useMediaStore.getState().panel).toBeNull();
    await waitFor(() => expect(usePlayerStore.getState().source).toMatchObject({ episodeId: 'e11', url: 'http://h/e11.mkv' }));
    expect(usePlayerStore.getState().isWindowFilled).toBe(true);
    const before = asked('xtream.streamUrl').length;
    open('episodes');
    fireEvent.click(within(panel()).getByRole('button', { name: /Tide 1.1/ }));
    expect(asked('xtream.streamUrl')).toHaveLength(before);
  });

  it('a series nothing is known about is not asked for: the panel says where its episodes are', async () => {
    play(episode);
    const router = mount(false);
    open('episodes');
    await frame();
    expect(panel().textContent).toContain('The list of episodes is on the series page.');
    expect(providerCalls()).toEqual([]);
    fireEvent.click(within(panel()).getByRole('button', { name: 'Open details' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/s/s1/series/9'));
    expect(usePlayerStore.getState()).toMatchObject({ isWindowFilled: false, source: episode });
  });
});

describe('More like this', () => {
  it("has the best of the title's own group, without itself; a press opens the title's page", async () => {
    const title = (id: string) => ({ ref: ref(id, 'movie'), title: `Film ${id}`, titleBase: `Film ${id}`, categoryId: 'crime' });
    rpcMock.handlers['catalog.item'] = () => title('42');
    rpcMock.handlers['catalog.movies'] = () => ({ items: [title('42'), title('43'), title('44')], total: 3, offset: 0, limit: 40 });
    play(film);
    const router = mount(false);
    open('similar');
    const cards = await within(panel()).findAllByRole('listitem');
    expect(cards).toHaveLength(2);
    expect(asked('catalog.movies')[0]).toMatchObject({ categoryId: 'crime', query: { sort: 'rating', dir: 'desc' } });
    expect(providerCalls()).toEqual([]);
    fireEvent.click(within(cards[0]!).getByRole('link', { name: /Film 43/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/s/s1/movie/43'));
    expect(usePlayerStore.getState()).toMatchObject({ isWindowFilled: false, source: film });
  });

  it('says so when there is nothing like it', async () => {
    rpcMock.handlers['catalog.item'] = () => ({ ref: ref('42', 'movie'), title: 'Heat', titleBase: 'Heat' });
    play(film);
    mount(false);
    open('similar');
    expect(await within(panel()).findByRole('button', { name: 'Open details' })).toBeTruthy();
  });
});

describe('Subtitles and audio', () => {
  it('every language of both, off, a file of one\'s own, the look and the timing', () => {
    const setText = vi.fn();
    const setAudio = vi.fn();
    act(() => void undo.push(setMediaCommands({ setText, setAudio } as never)));
    play(film);
    mount(false);
    open('sound');
    expect(panel().textContent).toContain('This stream has no subtitles of its own.');
    expect(within(panel()).getByTestId('subtitle-load')).toBeTruthy();
    expect(within(panel()).getByTestId('subtitle-style-menu')).toBeTruthy();
    act(() =>
      useMediaStore.setState((s) => ({
        tracks: {
          ...s.tracks,
          text: [
            { id: 'en', label: 'English', selected: false },
            { id: 'de', label: 'Deutsch', selected: true },
          ],
          audio: [
            { id: 'a1', label: 'Original', selected: true },
            { id: 'a2', label: 'Commentary', selected: false },
          ],
        },
      })),
    );
    expect(chosen('Subtitles')).toBe('Deutsch');
    choose('Subtitles', 'English');
    expect(setText).toHaveBeenLastCalledWith('en');
    choose('Subtitles', 'Off');
    expect(setText).toHaveBeenLastCalledWith(null);
    expect(chosen('Audio track')).toBe('Original');
    choose('Audio track', 'Commentary');
    expect(setAudio).toHaveBeenLastCalledWith('a2');
    // A pick keeps the panel: the next one is a press away.
    expect(useMediaStore.getState().panel).toBe('sound');
    expect(within(panel()).getByRole('heading', { name: /Sync/ })).toBeTruthy();
  });
});

describe('More', () => {
  it('quality, speed, the sleep timer, the shape of the picture and its zoom', () => {
    const setQuality = vi.fn();
    const setRate = vi.fn();
    act(() => void undo.push(setMediaCommands({ setQuality, setRate } as never)));
    play(film, { durationSeconds: 6000, positionSeconds: 100 });
    act(() =>
      useMediaStore.setState((s) => ({
        tracks: {
          ...s.tracks,
          qualityAuto: true,
          qualities: [
            { id: '0', label: '720p', selected: false },
            { id: '1', label: '1080p', selected: true },
          ],
        },
      })),
    );
    mount(false);
    open('more');
    // The best first after Auto, which says what it has chosen.
    expect(within(within(panel()).getByRole('group', { name: 'Quality' })).getAllByRole('button').map((b) => b.textContent)).toEqual(['Auto', '1080p', '720p']);
    expect(within(panel()).getByRole('heading', { name: /Quality/ }).textContent).toContain('1080p');
    choose('Quality', '720p');
    expect(setQuality).toHaveBeenLastCalledWith('0');
    expect(chosen('Playback speed')).toBe('Normal');
    choose('Playback speed', '1.5x');
    expect(setRate).toHaveBeenLastCalledWith(1.5);
    choose('Sleep timer', '30 min');
    expect(useSleepTimer.getState().target).toEqual({ kind: 'minutes', minutes: 30 });
    choose('Sleep timer', 'End of movie');
    expect(useSleepTimer.getState().target).toEqual({ kind: 'episodeEnd' });
    choose('Sleep timer', 'Off');
    expect(useSleepTimer.getState().target).toBeNull();
    choose('Aspect ratio', '4:3');
    expect(usePictureStore.getState().aspect).toBe('4:3');
    // Browsers deinterlace on their own.
    expect(within(panel()).queryByRole('button', { name: 'Deinterlace' })).toBeNull();
  });

  it('a live channel: no speed, its other sources with the one to prefer, and its places in the app', async () => {
    const alt = { ref: { sourceId: 's2', contentType: 'live' as const, itemId: '5' }, name: 'Meridian News FHD', isRadio: false };
    play(channel);
    act(() => useAlternatesStore.setState({ forKey: itemKey(ref('1')), status: 'ready', data: { key: 'meridian', alternates: [{ channel: alt, sourceName: 'Harbor', quality: 'fhd' }] } as never }));
    const router = mount();
    open('more');
    expect(within(panel()).queryByRole('group', { name: 'Playback speed' })).toBeNull();
    const other = within(panel()).getByTestId('alternate-source');
    expect(other.textContent).toContain('Meridian News FHD');
    expect(other.textContent).toContain('FHD');
    expect(within(panel()).getByRole('button', { name: /Prefer this source/ }).getAttribute('aria-pressed')).toBe('false');
    for (const name of [/Add to multi-view/, /Channel history/, /screenshot/i, /Stream info/, 'Stop']) expect(within(panel()).getByRole('button', { name })).toBeTruthy();
    fireEvent.click(within(panel()).getByRole('button', { name: /Channel history/ }));
    expect(useMediaStore.getState().panel).toBe('channels');
    open('more');
    fireEvent.click(within(panel()).getByRole('button', { name: /guide/i }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/epg'));
  });

  it('stopping leaves the full window with it', () => {
    play(film);
    mount(false);
    open('more');
    fireEvent.click(within(panel()).getByRole('button', { name: 'Stop' }));
    expect(usePlayerStore.getState()).toMatchObject({ source: undefined, isWindowFilled: false });
  });
});
