/**
 * Back while the player covers the window: it closes the full window and leaves the page, its place
 * in the history and the router alone. Never a Back that does nothing, never one that skips a page.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { createBrowserRouter, Outlet, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import '@/i18n';
import type { PlayerSource } from '@/api/types';
import { deferPopstateUpdates } from '@/routes';

vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<typeof import('@/api/transport')>()),
  rpc: vi.fn(() => Promise.reject(new Error('offline'))),
  rpcRaw: vi.fn(() => Promise.reject(new Error('offline'))),
  isDesktop: false,
  proxiedUrl: (s: { url: string }) => s.url,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined, onConnectionState: () => () => undefined }));
vi.mock('./parentalHook', () => ({ ensurePlaybackAllowed: async () => true }));
vi.mock('./components/InlinePlayer', async (orig) => ({ ...(await orig<typeof import('./components/InlinePlayer')>()), InlinePlayer: () => null }));
vi.mock('./reconnect', async (orig) => ({ ...(await orig<typeof import('./reconnect')>()), bindRecovery: () => () => undefined }));

const { usePlayerStore, __resetPlayerForTests } = await import('./store');
const { resetMedia, useMediaStore } = await import('./media');
const { PlayerDock } = await import('./components/PlayerDock');
const { leaveFullWindow } = await import('./windowHistory');

const film: PlayerSource = { url: 'http://h/m.mp4', kind: 'direct', title: 'Film', isLive: false, isRadio: false, ref: { sourceId: 'A', contentType: 'movie', itemId: '1' } };
// Two history steps, each a few timer ticks of about 16 ms on Windows.
const settle = (ms = 100) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const back = async (): Promise<void> => {
  act(() => window.history.back());
  await settle();
};
const filled = (): boolean => usePlayerStore.getState().isWindowFilled;
const fill = async (on = true): Promise<void> => {
  act(() => usePlayerStore.setState({ isWindowFilled: on, isFullscreen: false }));
  await settle();
};

const mounts: string[] = [];
function Page({ name }: { name: string }) {
  useEffect(() => void mounts.push(name), [name]);
  return <h1>{name}</h1>;
}
const page = (): string | null => screen.getByRole('heading', { level: 1 }).textContent;

/** As the app has it: the player beside the pages, and Back rendered in the task after `popstate`. */
async function app() {
  window.history.replaceState(null, '', '/start');
  const router = createBrowserRouter([
    {
      element: (
        <>
          <Outlet />
          <PlayerDock />
        </>
      ),
      children: ['start', 'a', 'b', 'epg'].map((name) => ({ path: `/${name}`, element: <Page key={name} name={name} /> })),
    },
  ]);
  const subscribe = router.subscribe.bind(router);
  router.subscribe = (fn) => subscribe(deferPopstateUpdates(fn));
  act(() => usePlayerStore.setState({ source: film, mode: 'inline', status: 'playing', dock: 'mini' }));
  render(<RouterProvider router={router} />);
  await act(() => router.navigate('/a'));
  mounts.length = 0;
  dispose = () => router.dispose();
  return router;
}
let dispose: () => void = () => undefined;

beforeEach(() => {
  __resetPlayerForTests();
  resetMedia();
  useMediaStore.setState({ panel: null });
});
afterEach(() => {
  cleanup();
  dispose();
  __resetPlayerForTests();
  window.history.replaceState(null, '', '/');
});

describe('Back in the full window', () => {
  it('closes it and shows the page underneath, which never notices; Back again leaves the page', async () => {
    const router = await app();
    const { key } = router.state.location;
    const told = vi.fn();
    router.subscribe(told);
    await fill();
    await back();
    expect(filled()).toBe(false);
    expect(page()).toBe('a');
    expect(usePlayerStore.getState()).toMatchObject({ source: film, status: 'playing' });
    // The page keeps its scroll and its focus by this key (shell/scrollMemory.ts).
    expect(router.state.location.key).toBe(key);
    expect(told).not.toHaveBeenCalled();
    expect(mounts).toEqual([]);
    await back();
    expect(page()).toBe('start');
  });

  it('from full screen it goes to the page as well', async () => {
    await app();
    act(() => usePlayerStore.setState({ isWindowFilled: true, isFullscreen: true }));
    await settle();
    await back();
    expect(usePlayerStore.getState()).toMatchObject({ isWindowFilled: false, isFullscreen: false });
    expect(page()).toBe('a');
  });

  it('closed any other way it leaves nothing behind: the next Back leaves the page', async () => {
    await app();
    await fill();
    fireEvent.keyDown(window, { key: 'Escape' });
    await settle();
    expect(filled()).toBe(false);
    expect(page()).toBe('a');
    await back();
    expect(page()).toBe('start');
  });

  it('opened and closed over and over, or in one breath, adds up to nothing', async () => {
    await app();
    const { length } = window.history;
    for (let i = 0; i < 3; i += 1) {
      await fill();
      await fill(false);
    }
    act(() => {
      usePlayerStore.setState({ isWindowFilled: true });
      usePlayerStore.setState({ isWindowFilled: false });
    });
    await settle();
    // One entry ahead of the page is all there can be, for Forward.
    expect(window.history.length).toBeLessThanOrEqual(length + 1);
    await back();
    expect(page()).toBe('start');
  });

  it('stopping what plays in it leaves the history as it was', async () => {
    await app();
    await fill();
    act(() => usePlayerStore.getState().stop());
    await settle();
    await back();
    expect(page()).toBe('start');
  });
});

describe('a browser that takes its time to step back', () => {
  /** Every step back is `ms` late, as on a slow phone whose page is busy drawing. Where to is settled as it is asked for. */
  const slow = (ms: number) =>
    vi.spyOn(window.history, 'back').mockImplementation(() => {
      const { length } = window.history;
      setTimeout(() => window.history.go(length - window.history.length - 1), ms);
    });
  afterEach(() => vi.restoreAllMocks());

  it('is not taken for a Back of the user, who only closed the full window', async () => {
    await app();
    await fill();
    const steps = slow(500);
    fireEvent.keyDown(window, { key: 'Escape' });
    await settle(700);
    expect(steps).toHaveBeenCalledOnce();
    expect(page()).toBe('a');
    // Nothing is left behind either: the next Back is the user's.
    vi.restoreAllMocks();
    await back();
    expect(page()).toBe('start');
  });

  it('is asked for one step, however often the way out is pressed', async () => {
    await app();
    await fill();
    const steps = slow(100);
    await act(async () => void (await Promise.all([leaveFullWindow(), leaveFullWindow()])));
    await settle(250);
    expect(steps).toHaveBeenCalledOnce();
    expect(page()).toBe('a');
  });

  it('keeps nobody waiting for ever, and the page shown is still the one the address names', async () => {
    await app();
    await fill();
    const steps = slow(1300);
    fireEvent.click(screen.getByRole('button', { name: 'Guide' }));
    await settle(1150);
    expect(page()).toBe('epg');
    await settle(300);
    expect(steps).toHaveBeenCalledOnce();
    expect(window.location.pathname).toBe(`/${page()}`);
  });
});

describe('a page opened from over the full window', () => {
  it("lands right after the one underneath, by the player's own buttons", async () => {
    const router = await app();
    await fill();
    fireEvent.click(screen.getByRole('button', { name: 'Guide' }));
    await settle();
    expect(page()).toBe('epg');
    expect(filled()).toBe(false);
    await back();
    expect(page()).toBe('a');
    expect(filled()).toBe(false);
    await back();
    expect(page()).toBe('start');
    expect(router.state.location.pathname).toBe('/start');
  });

  it('by anything else (the command palette, a message): the full window gives way, and no Back is lost on the way home', async () => {
    const router = await app();
    await fill();
    await act(() => router.navigate('/b'));
    await settle();
    expect(filled()).toBe(false);
    expect(page()).toBe('b');
    await back();
    expect(page()).toBe('a');
    await back();
    expect(page()).toBe('start');
  });
});

describe('Forward', () => {
  it('after a Back opens the full window again while something plays', async () => {
    await app();
    await fill();
    await back();
    act(() => window.history.forward());
    await settle();
    expect(filled()).toBe(true);
    expect(page()).toBe('a');
    await back();
    expect(filled()).toBe(false);
    expect(page()).toBe('a');
  });

  it('with nothing playing stays on the page', async () => {
    await app();
    await fill();
    await back();
    act(() => usePlayerStore.getState().stop());
    act(() => window.history.forward());
    await settle(80);
    expect(filled()).toBe(false);
    expect(page()).toBe('a');
    await back();
    expect(page()).toBe('start');
  });
});

it('a page reloaded in the full window: its second entry is not a dead step', async () => {
  await app();
  await fill();
  // The reload: the entry keeps its state, the player comes back small.
  cleanup();
  dispose();
  act(() => usePlayerStore.setState({ isWindowFilled: false }));
  const router = createBrowserRouter([{ path: '*', element: <PlayerDock /> }, { path: '/a', element: <><Page name="a" /><PlayerDock /></> }, { path: '/start', element: <><Page name="start" /><PlayerDock /></> }]);
  render(<RouterProvider router={router} />);
  dispose = () => router.dispose();
  await settle();
  expect(page()).toBe('a');
  await back();
  expect(page()).toBe('start');
});
