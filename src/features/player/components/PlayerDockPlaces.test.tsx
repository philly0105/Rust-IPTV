/**
 * Where the one player is while the page under it changes: full screen lasts until somebody ends it,
 * what is open over the picture stays on screen when the full window goes, and a phone turned
 * sideways gives the window to the picture in a page's hero.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createPortal } from 'react-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import '@/i18n';

import type { PlayerSource } from '@/api/types';
import { usePlaying } from '@/shell/playing';
import { portalContainer } from '@/ui/portal';

vi.mock('@/api/transport', () => ({
  rpc: vi.fn(() => Promise.reject(new Error('offline'))),
  rpcRaw: vi.fn(() => Promise.reject(new Error('offline'))),
  RpcError: class RpcError extends Error {},
  isDesktop: false,
  proxiedUrl: (s: { url: string }) => s.url,
}));
vi.mock('../parentalHook', () => ({ ensurePlaybackAllowed: async () => true }));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined }));
vi.mock('./InlinePlayer', () => ({ InlinePlayer: () => null }));
vi.mock('../reconnect', async (orig) => ({ ...(await orig<typeof import('../reconnect')>()), bindRecovery: () => () => undefined }));

const { usePlayerStore, __resetPlayerForTests } = await import('../store');
const { useMediaStore, resetMedia } = await import('../media');
const { __resetHistoryForTests, useHistoryStore } = await import('../history');
const { useStreamInfoStore } = await import('../streamInfo');
const { usePipStore } = await import('../pip');
const { PlayerDock, LANDSCAPE_PHONE_QUERY } = await import('./PlayerDock');
const { default: HeroStage } = await import('./HeroStage');

const channel = (itemId: string): PlayerSource => ({
  url: `http://h/live/${itemId}.m3u8`,
  kind: 'hls',
  title: `Channel ${itemId}`,
  isLive: true,
  isRadio: false,
  ref: { sourceId: 'A', contentType: 'live', itemId },
});

const host = (): HTMLElement => document.querySelector<HTMLElement>('[data-player-host]')!;
/** Where the player is, as a person would say it. */
const place = (): string =>
  host().closest('[data-hero-stage]') ? 'hero' : host().closest('[data-player-window-layer]') ? 'window' : host().closest('[data-player-mini]') ? 'strip' : 'nowhere';
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

/** Full screen as a browser has it: it is over as soon as its element is taken from its place. */
function browserFullscreen(): () => void {
  let el: Element | null = null;
  const change = (to: Element | null): void => {
    el = to;
    document.dispatchEvent(new Event('fullscreenchange'));
  };
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => el });
  document.exitFullscreen = async () => change(null);
  const moves = new MutationObserver((records) => {
    if (el && records.some((r) => Array.from(r.removedNodes).some((n) => n.contains(el)))) change(null);
  });
  moves.observe(document.body, { childList: true, subtree: true });
  HTMLElement.prototype.requestFullscreen = async function (this: HTMLElement) {
    // Where it was moved from until now does not count.
    moves.takeRecords();
    change(this);
  };
  return () => {
    moves.disconnect();
    delete (document as { fullscreenElement?: unknown }).fullscreenElement;
    delete (document as { exitFullscreen?: unknown }).exitFullscreen;
    delete (HTMLElement.prototype as { requestFullscreen?: unknown }).requestFullscreen;
  };
}

beforeEach(() => {
  __resetPlayerForTests();
  resetMedia();
});
afterEach(() => {
  cleanup();
  __resetPlayerForTests();
  resetMedia();
});

const play = (source: PlayerSource) => act(() => usePlayerStore.setState({ source, mode: 'inline', status: 'playing', dock: 'mini' }));

describe('full screen, begun from a page', () => {
  let done: () => void = () => undefined;
  beforeEach(() => {
    done = browserFullscreen();
  });
  afterEach(() => done());

  /** Live: its top is about the channel that plays, and is drawn anew for the next one. */
  const live = (itemId: string | null) => (
    <>
      <main id="main">{itemId && <HeroStage key={itemId} melt="tv" />}</main>
      <PlayerDock />
    </>
  );

  it("lasts while the page's top changes under it: a zap, a stream that fails, a top that goes", async () => {
    play(channel('1'));
    const { rerender } = render(live('1'));
    expect(place()).toBe('hero');
    fireEvent.keyDown(window, { key: 'f' });
    await settle();
    expect(document.fullscreenElement).toBe(host());

    play(channel('2'));
    rerender(live('2'));
    await settle();
    expect(document.fullscreenElement).toBe(host());
    act(() => usePlayerStore.setState({ status: 'error', error: 'gone' }));
    rerender(live(null));
    await settle();
    expect(document.fullscreenElement).toBe(host());
    expect(usePlayerStore.getState().isFullscreen).toBe(true);

    // It ends when it is ended, and the picture is back on the page.
    play(channel('2'));
    rerender(live('2'));
    fireEvent.keyDown(window, { key: 'f' });
    await settle();
    expect(document.fullscreenElement).toBeNull();
    expect(usePlayerStore.getState().isFullscreen).toBe(false);
    expect(place()).toBe('hero');
    expect(usePlaying.getState().inHero).toBe(true);
  });

  it('begun from the strip, a page about the item that opens under it does not take the picture', async () => {
    play(channel('1'));
    const { rerender } = render(live(null));
    expect(place()).toBe('strip');
    act(() => usePlayerStore.getState().toggleFullscreen());
    await settle();
    rerender(live('1'));
    await settle();
    expect(document.fullscreenElement).toBe(host());
    // The browser's own way out (Escape, a phone's gesture).
    await act(() => document.exitFullscreen());
    expect(usePlayerStore.getState().isFullscreen).toBe(false);
    expect(place()).toBe('hero');
  });

  it('refused by the browser, the picture is where it was', async () => {
    HTMLElement.prototype.requestFullscreen = () => Promise.reject(new TypeError('not allowed'));
    play(channel('1'));
    render(live('1'));
    act(() => usePlayerStore.getState().toggleFullscreen());
    await settle();
    expect(usePlayerStore.getState().isFullscreen).toBe(false);
    expect(place()).toBe('hero');
  });
});

describe('a phone turned sideways', () => {
  let sideways = false;
  const listeners = new Set<() => void>();
  const before = window.matchMedia;
  const turn = (on: boolean): void => {
    sideways = on;
    act(() => listeners.forEach((l) => l()));
  };
  beforeEach(() => {
    sideways = false;
    listeners.clear();
    window.matchMedia = ((query: string) => ({
      get matches() {
        return query === LANDSCAPE_PHONE_QUERY && sideways;
      },
      media: query,
      addEventListener: (_: string, l: () => void) => listeners.add(l),
      removeEventListener: (_: string, l: () => void) => listeners.delete(l),
    })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    window.matchMedia = before;
  });
  /** A page about the item that plays, or one that is not. */
  const page = (about: boolean) => (
    <>
      <main id="main">{about && <HeroStage melt="tv" />}</main>
      <PlayerDock />
    </>
  );
  const toggle = () => act(() => usePlayerStore.getState().toggleWindowFill());

  it("gives the window to the picture in a page's hero, and turned upright the page is back", () => {
    play(channel('1'));
    render(page(true));
    expect(place()).toBe('hero');
    turn(true);
    expect(place()).toBe('window');
    turn(false);
    expect(place()).toBe('hero');
  });

  it('leaves the page to a user who left the full window, until the next turn', () => {
    play(channel('1'));
    render(page(true));
    turn(true);
    toggle();
    expect(place()).toBe('hero');
    act(() => usePlayerStore.setState({ status: 'paused' }));
    act(() => usePlayerStore.setState({ status: 'playing' }));
    expect(place()).toBe('hero');
    turn(false);
    turn(true);
    expect(place()).toBe('window');
  });

  it('takes back only what a turn gave: a full window of their own stays, and its end is an end', () => {
    play(channel('1'));
    render(page(true));
    toggle();
    turn(true);
    turn(false);
    expect(place()).toBe('window');
    turn(true);
    toggle();
    expect(place()).toBe('hero');
  });

  it('does nothing to a picture in the strip, nor to one a page brings up later', () => {
    play(channel('1'));
    const { rerender } = render(page(false));
    turn(true);
    expect(place()).toBe('strip');
    rerender(page(true));
    expect(place()).toBe('hero');
  });
});

describe('a key that asks for a panel, pressed while the strip has the player', () => {
  const press = (key: string, shiftKey = false) => fireEvent.keyDown(window, { key, code: `Key${key.toUpperCase()}`, shiftKey });
  const shown = () => useMediaStore.getState().panel ?? null;
  afterEach(() => {
    __resetHistoryForTests();
    usePipStore.setState({ active: false });
    useStreamInfoStore.setState({ open: false });
  });

  it('opens the full window with it: the channels watched before, the subtitles, the stream info', () => {
    play(channel('1'));
    render(<PlayerDock />);
    expect(place()).toBe('strip');
    press('b', true);
    expect([place(), shown(), useHistoryStore.getState().open]).toEqual(['window', 'channels', true]);
    // The same key puts it away again, and the window stays.
    press('b', true);
    expect([place(), shown(), useHistoryStore.getState().open]).toEqual(['window', null, false]);

    act(() => usePlayerStore.getState().toggleWindowFill());
    press('c', true);
    expect([place(), shown()]).toEqual(['window', 'sound']);

    act(() => usePlayerStore.getState().toggleWindowFill());
    press('i');
    expect([place(), useStreamInfoStore.getState().open]).toEqual(['window', true]);
    press('i');
    expect([place(), useStreamInfoStore.getState().open]).toEqual(['window', false]);
  });

  it('asks for nothing that would come up later', () => {
    play(channel('1'));
    render(<PlayerDock />);
    press('b', true);
    act(() => usePlayerStore.getState().toggleWindowFill());
    expect([place(), useHistoryStore.getState().open]).toEqual(['strip', false]);
    act(() => usePlayerStore.getState().toggleWindowFill());
    expect([place(), shown()]).toEqual(['window', null]);
  });

  it('shows the stream info where the picture is while that is a window of its own', () => {
    act(() => usePipStore.setState({ active: true }));
    play(channel('1'));
    render(<PlayerDock />);
    press('i');
    expect([usePlayerStore.getState().isWindowFilled, useStreamInfoStore.getState().open]).toEqual([false, true]);
  });
});

it('what is open over the picture (a message with its Undo) is still on screen when the full window closes', () => {
  function Message({ text }: { text: string }) {
    return createPortal(<p>{text}</p>, portalContainer());
  }
  play(channel('1'));
  const view = (text: string | null) => (
    <>
      <PlayerDock />
      {text && <Message text={text} />}
    </>
  );
  const { rerender } = render(view(null));
  act(() => usePlayerStore.getState().toggleWindowFill());
  rerender(view('Saved'));
  expect(screen.getByText('Saved').closest('[data-player-window-layer]')).not.toBeNull();
  act(() => usePlayerStore.getState().toggleWindowFill());
  expect(screen.getByText('Saved').closest('[hidden]')).toBeNull();
});
