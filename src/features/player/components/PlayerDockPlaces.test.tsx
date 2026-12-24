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
const { resetMedia } = await import('../media');
const { PlayerDock } = await import('./PlayerDock');
const { default: HeroStage } = await import('./HeroStage');

const channel = (itemId: string): PlayerSource => ({
  url: `http://h/live/${itemId}.ts`,
  kind: 'mpegts',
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
