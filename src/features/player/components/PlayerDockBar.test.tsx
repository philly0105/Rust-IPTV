/**
 * The strip along the window's foot (on a phone above the tab bar), its Expand opening the playing
 * item's own page, and the full window the same player host moves into.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createBrowserRouter, Outlet, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import '@/i18n';

import type { PlayerSource } from '@/api/types';
import { PHONE_QUERY } from '@/shell/navigation';
import { focusableIn } from '@/ui/focus';

vi.mock('@/api/transport', () => ({
  rpc: vi.fn(() => Promise.reject(new Error('offline'))),
  rpcRaw: vi.fn(() => Promise.reject(new Error('offline'))),
  RpcError: class RpcError extends Error {},
  isDesktop: false,
  proxiedUrl: (s: { url: string }) => s.url,
}));
vi.mock('../parentalHook', () => ({ ensurePlaybackAllowed: async () => true }));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined }));
// The DOM engine itself is not under test here: only the frame around it.
vi.mock('./InlinePlayer', () => ({ InlinePlayer: () => null }));
// Nor smart reconnect, which would retry a failed stream before the bar could show it.
vi.mock('../reconnect', async (orig) => ({ ...(await orig<typeof import('../reconnect')>()), bindRecovery: () => () => undefined }));

const { usePlayerStore, __resetPlayerForTests } = await import('../store');
const { resetMedia, useMediaStore } = await import('../media');
const { __forgetFollowUpsForTests } = await import('../followUp');
const { PlayerDock, PLAYER_BAR_HEIGHT, LANDSCAPE_PHONE_QUERY } = await import('./PlayerDock');
const { PlayerStage } = await import('./PlayerStage');
// Loaded apart from the player in the app; here at once.
await import('./cinema/PanelSheet');

const movie = (itemId: string): PlayerSource => ({
  url: `http://h/m${itemId}.mp4`,
  kind: 'direct',
  title: `Film ${itemId}`,
  isLive: false,
  isRadio: false,
  ref: { sourceId: 'A', contentType: 'movie', itemId },
});
const live: PlayerSource = {
  url: 'http://h/live.m3u8',
  kind: 'hls',
  title: 'Meridian News HD',
  subtitle: 'Midday Briefing',
  isLive: true,
  isRadio: false,
  ref: { sourceId: 'A', contentType: 'live', itemId: '1' },
};

let realMatchMedia: typeof window.matchMedia | undefined;
function phone(on: boolean): void {
  window.matchMedia = ((query: string) => ({
    matches: on && query === PHONE_QUERY,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

const region = (): HTMLElement => screen.getByRole('region', { name: 'Now playing' });
const playing = (source: PlayerSource, status: 'playing' | 'error' = 'playing') =>
  act(() => usePlayerStore.setState({ source, mode: 'inline', status, dock: 'mini' }));

beforeEach(() => {
  realMatchMedia = window.matchMedia;
  __resetPlayerForTests();
  resetMedia();
  HTMLElement.prototype.setPointerCapture ??= () => undefined;
});

afterEach(() => {
  cleanup();
  __forgetFollowUpsForTests();
  if (realMatchMedia) window.matchMedia = realMatchMedia;
  else delete (window as { matchMedia?: unknown }).matchMedia;
  __resetPlayerForTests();
  resetMedia();
  window.history.replaceState(null, '', '/');
});

describe('the full window', () => {
  it('moves the same player host into the window and restores its stage on Escape', () => {
    phone(false);
    playing(live);
    render(<><PlayerStage className="h-40 w-64" /><PlayerDock /></>);
    const stage = document.querySelector('[data-player-stage]')!;
    const layer = document.querySelector('[data-player-window-layer]')!;
    const host = stage.querySelector('[data-player-host]')!;

    fireEvent.click(screen.getByRole('button', { name: 'Full window' }));
    expect(usePlayerStore.getState()).toMatchObject({ isWindowFilled: true, isFullscreen: false });
    expect(layer.contains(host)).toBe(true);
    expect(layer.hasAttribute('hidden')).toBe(false);
    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(usePlayerStore.getState().isWindowFilled).toBe(false);
    expect(stage.contains(host)).toBe(true);
    expect(layer.hasAttribute('hidden')).toBe(true);
  });

  it('a double click on its button opens it, and presses nothing of what came up there', () => {
    phone(false);
    playing(live);
    render(<><PlayerStage className="h-40 w-64" /><PlayerDock /></>);
    fireEvent.click(screen.getByRole('button', { name: 'Full window' }), { detail: 1 });
    // The second click lands on what stands under the pointer now.
    const under = screen.getByRole('button', { name: 'Pause' });
    fireEvent.click(under, { detail: 2 });
    fireEvent.doubleClick(under, { detail: 2 });
    expect(usePlayerStore.getState()).toMatchObject({ status: 'playing', isWindowFilled: true, isFullscreen: false });
    // A press of its own goes through, however soon.
    fireEvent.click(screen.getByRole('button', { name: 'Back' }), { detail: 1 });
    expect(usePlayerStore.getState().isWindowFilled).toBe(false);
  });

  it('nor do the second click and a held Enter on what opens a panel', async () => {
    await import('./cinema/PanelSheet');
    phone(false);
    playing(live);
    render(<><PlayerStage className="h-40 w-64" /><PlayerDock /></>);
    act(() => usePlayerStore.getState().toggleWindowFill());
    // The time a second click may take starts on a clock that stands still: a busy machine can need longer to draw the panel.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.click(screen.getByRole('button', { name: 'More' }), { detail: 1 });
    vi.useRealTimers();
    const stop = await screen.findByRole('button', { name: 'Stop' });
    fireEvent.click(stop, { detail: 2 });
    fireEvent.keyDown(stop, { key: 'Enter', repeat: true });
    expect(usePlayerStore.getState().source).toBe(live);
    fireEvent.click(stop, { detail: 1 });
    expect(usePlayerStore.getState().source).toBeUndefined();
  });

  it('Escape closes an open panel first, then full screen, then the full window, a step for each press however long it is held', () => {
    phone(false);
    playing(live);
    render(<><PlayerStage className="h-40 w-64" /><PlayerDock /></>);
    act(() => {
      usePlayerStore.getState().toggleWindowFill();
      usePlayerStore.getState().toggleFullscreen();
    });
    const open = () => {
      const { isWindowFilled, isFullscreen } = usePlayerStore.getState();
      return [useMediaStore.getState().panel, isFullscreen && 'screen', isWindowFilled && 'window'].filter(Boolean).join(', ');
    };
    fireEvent.keyDown(window, { key: 'c' });
    const steps = [open()];
    for (let i = 0; i < 3; i += 1) {
      fireEvent.keyDown(window, { key: 'Escape' });
      fireEvent.keyDown(window, { key: 'Escape', repeat: true });
      steps.push(open());
    }
    expect(steps).toEqual(['channels, screen, window', 'screen, window', 'window', '']);
  });

  it('stays under full screen, so Escape goes full screen, full window, page; stopping leaves both', () => {
    phone(false);
    playing(live);
    render(<><PlayerStage className="h-40 w-64" /><PlayerDock /></>);
    const size = () => {
      const { isWindowFilled, isFullscreen } = usePlayerStore.getState();
      return isFullscreen ? 'screen' : isWindowFilled ? 'window' : 'page';
    };
    fireEvent.click(screen.getByRole('button', { name: 'Full window' }));
    fireEvent.click(screen.getByRole('button', { name: 'Fullscreen' }));
    expect(size()).toBe('screen');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(size()).toBe('window');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(size()).toBe('page');
    // Full screen from the page goes back to the page.
    act(() => usePlayerStore.getState().toggleFullscreen());
    act(() => usePlayerStore.getState().toggleFullscreen());
    expect(size()).toBe('page');
    act(() => usePlayerStore.getState().toggleWindowFill());
    act(() => usePlayerStore.getState().toggleFullscreen());
    act(() => usePlayerStore.getState().stop());
    expect(usePlayerStore.getState()).toMatchObject({ isWindowFilled: false, isFullscreen: false });
  });

  it('takes the page out of reach while it fills the window, and gives focus back after (a11y-keyboard-01)', () => {
    phone(false);
    playing(live);
    render(
      <>
        <button type="button">ESPN2 row</button>
        <PlayerStage className="h-40 w-64" />
        <PlayerDock />
      </>,
    );
    const row = screen.getByRole('button', { name: 'ESPN2 row' });
    const host = document.querySelector<HTMLElement>('[data-player-host]')!;
    const layer = document.querySelector<HTMLElement>('[data-player-window-layer]')!;
    row.focus();
    act(() => usePlayerStore.getState().toggleWindowFill());
    // The row, under the picture now, can take neither focus nor keys; the player has them.
    expect(row.inert).toBe(true);
    expect(layer.inert).toBeFalsy();
    expect(host.contains(document.activeElement)).toBe(true);
    act(() => usePlayerStore.getState().toggleWindowFill());
    expect(row.inert).toBe(false);
    expect(document.activeElement).toBe(row);
  });

  it('when what opened it is gone, the focus goes to the main button of the page, else to the strip', () => {
    phone(false);
    playing(live);
    const view = (channel: string) => (
      <>
        <main id="main">
          <div data-hero="" key={channel}>
            <div data-hero-actions="">
              <button type="button">Watch {channel}</button>
            </div>
          </div>
        </main>
        <PlayerDock />
      </>
    );
    const { rerender } = render(view('One'));
    const toggle = () => act(() => usePlayerStore.getState().toggleWindowFill());
    screen.getByRole('button', { name: 'Watch One' }).focus();
    toggle();
    // Another channel on Live: its top is another one now.
    rerender(view('Two'));
    const lead = screen.getByText('Watch Two');
    vi.spyOn(lead, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 400, 120, 44));
    toggle();
    expect(document.activeElement).toBe(lead);
    // Scrolled away (jsdom's boxes are empty, which says so), it stays where it is.
    toggle();
    rerender(view('Three'));
    toggle();
    expect(region().contains(document.activeElement)).toBe(true);
  });

  it('wraps Tab inside the filled player instead of letting it out to the browser (v-player-09)', () => {
    phone(false);
    playing(live);
    render(<><PlayerStage className="h-40 w-64" /><PlayerDock /></>);
    act(() => usePlayerStore.getState().toggleWindowFill());
    const host = document.querySelector<HTMLElement>('[data-player-host]')!;
    const stops = focusableIn(host);
    const first = stops[0]!;
    const last = stops[stops.length - 1]!;
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
    // Between the ends Tab is the browser's own.
    stops[1]!.focus();
    expect(fireEvent.keyDown(stops[1]!, { key: 'Tab' })).toBe(true);
    expect(document.activeElement).toBe(stops[1]);
  });
});

describe('a phone turned sideways', () => {
  let landscape = false;
  const listeners = new Set<() => void>();
  const turn = (on: boolean): void => {
    landscape = on;
    act(() => listeners.forEach((l) => l()));
  };
  beforeEach(() => {
    landscape = false;
    listeners.clear();
    window.matchMedia = ((query: string) => ({
      get matches() {
        return query === LANDSCAPE_PHONE_QUERY && landscape;
      },
      media: query,
      onchange: null,
      addEventListener: (_: string, l: () => void) => listeners.add(l),
      removeEventListener: (_: string, l: () => void) => listeners.delete(l),
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  });

  it('fills the window with the video playing in the stage, and gives the page back when turned upright', () => {
    act(() => usePlayerStore.setState({ source: live, mode: 'inline', status: 'playing', dock: 'stage' }));
    render(<><PlayerStage className="h-40 w-64" /><PlayerDock /></>);
    expect(usePlayerStore.getState().isWindowFilled).toBe(false);
    turn(true);
    expect(usePlayerStore.getState().isWindowFilled).toBe(true);
    turn(false);
    expect(usePlayerStore.getState().isWindowFilled).toBe(false);
  });

  it('leaves the page alone when nothing plays, and after the user left the full window by hand', () => {
    act(() => usePlayerStore.setState({ source: live, mode: 'inline', status: 'paused', dock: 'stage' }));
    render(<><PlayerStage className="h-40 w-64" /><PlayerDock /></>);
    turn(true);
    expect(usePlayerStore.getState().isWindowFilled).toBe(false);
    act(() => usePlayerStore.setState({ status: 'playing' }));
    expect(usePlayerStore.getState().isWindowFilled).toBe(true);
    act(() => usePlayerStore.getState().toggleWindowFill());
    expect(usePlayerStore.getState().isWindowFilled).toBe(false);
    act(() => usePlayerStore.setState({ status: 'paused' }));
    act(() => usePlayerStore.setState({ status: 'playing' }));
    expect(usePlayerStore.getState().isWindowFilled).toBe(false);
  });
});

describe('the strip', () => {
  it('on a phone sits over the tab bar: the bare picture, the name and what airs, play and close', () => {
    phone(true);
    playing(live);
    render(<PlayerDock />);
    const bar = region();
    expect(bar.dataset['layout']).toBe('phone');
    expect(bar.style.bottom).toBe('var(--shell-bottom-inset, 0px)');
    expect(bar.textContent).toContain('Meridian News HD');
    expect(screen.getByTestId('mini-bar-status').textContent).toBe('Midday Briefing');
    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close player' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Expand player' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Full window' })).toBeNull();
    // The thumbnail carries no player chrome of its own: the bar is its control set.
    const host = bar.querySelector('[data-player-host]');
    expect(host).toBeTruthy();
    expect(host!.querySelector('[data-testid="overlay-chrome"]')).toBeNull();
    expect(host!.querySelector('[data-testid="player-titlebar"]')).toBeNull();
  });

  it("shows a station's art as the thumbnail, with the bar's controls and none of the radio strip's", () => {
    phone(true);
    const station: PlayerSource = { url: 'http://h/fm.mp3', kind: 'direct', title: 'Harbor FM', subtitle: 'Talk Back', isLive: true, isRadio: true, ref: { sourceId: 'B', contentType: 'radio', itemId: '9' } };
    act(() => usePlayerStore.setState({ source: station, mode: 'radio', status: 'playing', dock: 'mini' }));
    render(<PlayerDock />);
    expect(region().textContent).toContain('Harbor FM');
    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();
    const host = region().querySelector('[data-player-host]')!;
    expect(host.querySelector('[role="slider"], input[type="range"]')).toBeNull();
    expect(host.querySelector('button')).toBeNull();
  });

  it("keeps a Latin programme line on the name's side in a right-to-left layout", () => {
    // dir="auto" alone aligned 'Politics Tonight' to its own left, away from the name, in Arabic.
    phone(true);
    playing(live);
    render(<PlayerDock />);
    const line = screen.getByTestId('mini-bar-status');
    expect(line.getAttribute('dir')).toBe('auto');
    expect(line.className).toContain('text-match-parent');
  });

  it('from sm up holds the volume and the full window too, and its picture stays bare', () => {
    phone(false);
    playing(live);
    render(<PlayerDock />);
    expect(region().dataset['layout']).toBe('strip');
    for (const name of ['Pause', 'Mute', 'Full window', 'Close player']) expect(screen.getByRole('button', { name })).toBeTruthy();
    expect(screen.getByRole('slider', { name: 'Volume' })).toBeTruthy();
    expect(region().querySelector('[data-testid="overlay-chrome"]')).toBeNull();
  });

  it("its volume gives the focus back to the page after a press, and takes no key but the slider's own", async () => {
    phone(false);
    playing(live);
    render(
      <>
        <button type="button">On the page</button>
        <PlayerDock />
      </>,
    );
    const from = screen.getByRole('button', { name: 'On the page' });
    from.focus();
    const volume = screen.getByRole('slider', { name: 'Volume' });
    fireEvent.pointerDown(volume, { button: 0 });
    // The browser's own part of the press.
    volume.focus();
    fireEvent.keyDown(volume, { key: 'm', code: 'KeyM' });
    expect(usePlayerStore.getState().muted).toBe(true);
    fireEvent.keyDown(volume, { key: ' ', code: 'Space' });
    expect(usePlayerStore.getState().status).toBe('paused');
    const level = usePlayerStore.getState().volume;
    expect(fireEvent.keyDown(volume, { key: 'ArrowDown' })).toBe(true);
    expect(usePlayerStore.getState().volume).toBe(level);
    fireEvent.pointerUp(document.body, { button: 0 });
    await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
    expect(document.activeElement).toBe(from);
  });

  it('says what a key did for as long as that is new: not again in the full window, nor in the strip after it', () => {
    vi.useFakeTimers();
    try {
      phone(false);
      playing(live);
      render(<PlayerDock />);
      const said = () => screen.queryByTestId('player-osd')?.textContent ?? null;
      const resize = () => act(() => usePlayerStore.getState().toggleWindowFill());
      fireEvent.keyDown(window, { key: 'm', code: 'KeyM' });
      expect(said()).toBe('Muted');
      // The press of a moment ago is still news in the full window.
      act(() => void vi.advanceTimersByTime(1000));
      resize();
      expect(said()).toBe('Muted');
      act(() => void vi.advanceTimersByTime(5000));
      expect(said()).toBeNull();
      resize();
      expect(said()).toBeNull();
      resize();
      expect(said()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows what the item is until its stream has a picture, and after it failed', () => {
    phone(false);
    render(<PlayerDock />);
    const cover = () => screen.queryByTestId('strip-cover');
    act(() => usePlayerStore.setState({ source: live, mode: 'inline', status: 'loading', dock: 'mini' }));
    expect(cover()).toBeTruthy();
    act(() => usePlayerStore.setState({ status: 'playing' }));
    expect(cover()).toBeNull();
    // A stall keeps the picture that is there; another channel's picture is not this one's.
    act(() => usePlayerStore.setState({ status: 'loading' }));
    expect(cover()).toBeNull();
    act(() => usePlayerStore.setState({ source: { ...live, url: 'http://h/2.m3u8', title: 'Civic 24' } }));
    expect(cover()).toBeTruthy();
    act(() => usePlayerStore.setState({ status: 'playing' }));
    act(() => usePlayerStore.setState({ status: 'error' }));
    expect(cover()).toBeTruthy();
  });

  it('tells the page how much of its bottom it covers, only while it shows', () => {
    phone(true);
    render(<PlayerDock />);
    const inset = () => document.documentElement.style.getPropertyValue('--player-bar-inset');
    expect(inset()).toBe('0px');
    playing(live);
    expect(inset()).toBe(PLAYER_BAR_HEIGHT);
    act(() => usePlayerStore.getState().stop());
    expect(inset()).toBe('0px');
  });

  it('plays and pauses from the bar, and offers Retry with the reason when the stream failed', () => {
    phone(true);
    playing(movie('31'));
    render(<PlayerDock />);
    const toggle = vi.spyOn(usePlayerStore.getState(), 'togglePlay');
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(toggle).toHaveBeenCalledTimes(1);
    act(() => usePlayerStore.setState({ status: 'error', error: 'boom' }));
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.getByTestId('mini-bar-status').textContent).toBe('This stream did not play');
  });

  it('closes on a swipe down, and springs back from a short one', () => {
    phone(true);
    playing(live);
    render(<PlayerDock />);
    const bar = region();
    const expand = screen.getByRole('button', { name: 'Expand player' });
    fireEvent.pointerDown(expand, { button: 0, pointerId: 1, pointerType: 'touch', clientY: 700 });
    fireEvent.pointerMove(expand, { pointerId: 1, pointerType: 'touch', clientY: 715 });
    expect(bar.style.transform).toBe('translateY(15px)');
    fireEvent.pointerUp(expand, { pointerId: 1, pointerType: 'touch', clientY: 715 });
    expect(bar.style.transform).toBe('');
    expect(usePlayerStore.getState().source).toBe(live);

    fireEvent.pointerDown(expand, { button: 0, pointerId: 2, pointerType: 'touch', clientY: 700 });
    fireEvent.pointerMove(expand, { pointerId: 2, pointerType: 'touch', clientY: 760 });
    fireEvent.pointerUp(expand, { pointerId: 2, pointerType: 'touch', clientY: 760 });
    expect(usePlayerStore.getState().source).toBeUndefined();
  });

  it("stays under what a page opens over itself (scrims at z-40, menus and sheets at z-50), in both layouts", () => {
    // Equal z-index and DOM order put a page's context menu and the guide's programme sheet under
    // the mini player, which came later in the document; a full-width bar would hide a sheet's last row.
    for (const on of [true, false]) {
      phone(on);
      playing(live);
      const { unmount } = render(<PlayerDock />);
      const z = Number(/(?:^|\s)z-\[?(\d+)\]?(?:\s|$)/.exec(region().className)?.[1]);
      expect(z).toBeGreaterThan(30);
      expect(z).toBeLessThan(40);
      unmount();
    }
  });

  it('a tap anywhere on the bar outside a router goes fullscreen', () => {
    phone(true);
    playing(live);
    render(<PlayerDock />);
    const fullscreen = vi.spyOn(usePlayerStore.getState(), 'toggleFullscreen');
    fireEvent.click(screen.getByRole('button', { name: 'Expand player' }));
    expect(fullscreen).toHaveBeenCalledTimes(1);
  });
});

describe("the strip's Expand opens the playing item's page", () => {
  function app(initial: string) {
    window.history.replaceState(null, '', initial);
    const Shell = () => (
      <>
        <Outlet />
        <PlayerDock />
      </>
    );
    const Page = ({ stage }: { stage: boolean }) => <main data-testid={window.location.pathname}>{stage && <PlayerStage className="h-40 w-64" />}</main>;
    const router = createBrowserRouter([
      {
        element: <Shell />,
        children: [
          { path: '/dashboard', element: <Page stage={false} /> },
          { path: '/epg', element: <Page stage /> },
          { path: '/my-videos', element: <Page stage /> },
          { path: '/s/:sourceId/movie/:itemId', element: <Page stage /> },
        ],
      },
    ]);
    render(<RouterProvider router={router} />);
    return router;
  }

  it('opens the movie resumed from Home, not the page of the movie played before it', async () => {
    phone(false);
    act(() => usePlayerStore.setState({ source: movie('20000'), mode: 'inline', status: 'playing' }));
    const router = app('/s/A/movie/20000');
    await act(() => router.navigate('/epg'));
    await act(() => router.navigate('/dashboard'));
    // Harbor Nine resumed from Home's Continue watching: it plays in the strip.
    playing(movie('31'));
    fireEvent.click(screen.getByRole('button', { name: 'Expand player' }));
    await act(async () => undefined);
    expect(router.state.location.pathname).toBe('/s/A/movie/31');
  });

  it('brings a stream with no page of its own back to the page that showed it in a stage', async () => {
    phone(false);
    const file: PlayerSource = { url: 'file:///rec-1.ts', kind: 'file', title: 'Recording', isLive: false, isRadio: false };
    act(() => usePlayerStore.setState({ source: file, mode: 'inline', status: 'playing' }));
    const router = app('/my-videos');
    await act(() => router.navigate('/dashboard'));
    fireEvent.click(screen.getByRole('button', { name: 'Expand player' }));
    await act(async () => undefined);
    expect(router.state.location.pathname).toBe('/my-videos');
  });
});
