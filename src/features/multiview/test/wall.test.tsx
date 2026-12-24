/**
 * The page with real tiles: each tile runs its own `useTilePlayback` against a fake engine.
 * Covers sound (exactly one unmuted tile), failure isolation, keyboard, parental locks, what the
 * wall takes of an account's connections, its controls on every kind of window, and the empty and
 * no-source states.
 */

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { useLocation } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import { DEFAULT_SETTINGS, itemKey, type ItemRef, type PlayerSource } from '@/api/types';

import { invalidate, invalidationPrefixes, queryClient, rpcKey } from '@/api/query';
import { PHONE_QUERY } from '@/shell/navigation';
import type { HeaderState } from '@/shell/store';
import { useToastStore } from '@/ui';

import { addToWall } from '../addChannel';
import { MultiviewPage, SHORT_STAGE_QUERY } from '../components/MultiviewPage';
import { useMultiviewAudio, useMultiviewStore } from '../store';
import type { MultiviewChannelInput } from '../types';
import { TILE_START_STAGGER_MS } from '../useTilePlayback';
import { channel, i18n, input, installMediaStubs, matchOnly, renderWithApp, resetWall, source } from './harness';

// ---------------------------------------------------------------------------
// Module seams
// ---------------------------------------------------------------------------

interface EngineCallbacks {
  onError(e: { fatal: boolean; kind: string; message: string }): void;
}
interface FakeEngine {
  url: string;
  /** performance.now() when the tile asked for it. */
  at: number;
  el: HTMLVideoElement;
  cb: EngineCallbacks;
  destroy: Mock;
}

const h = vi.hoisted(() => {
  return {
    rpc: (_cmd: string, _args: unknown): unknown => undefined,
    engines: [] as FakeEngine[],
    failUrls: new Set<string>(),
    rejectIds: new Set<string>(),
    ensureUnlocked: undefined as unknown,
    requestPin: undefined as unknown,
    played: [] as unknown[],
    /** How many of the wall's streams were open as the main player asked for its own. */
    openThen: [] as number[],
    /** Whether the main player is held to the strip, now and as it was asked to start. */
    inStrip: 0,
    inStripThen: [] as number[],
    /** What the main player plays because a reload brought it back. */
    broughtBack: null as unknown,
    header: null as HeaderState | null,
  };
});

vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<typeof import('@/api/transport')>()),
  rpcRaw: (cmd: string, args?: unknown) => Promise.resolve().then(() => h.rpc(cmd, args)),
  rpc: (cmd: string, args?: unknown) => Promise.resolve().then(() => h.rpc(cmd, args)),
  proxiedUrl: (s: PlayerSource) => s.url,
}));

vi.mock('@/api/events', async (orig) => ({
  ...(await orig<typeof import('@/api/events')>()),
  onAppEvent: () => () => undefined,
}));

vi.mock('@/shell', async () => {
  const s = await import('@/shell/shortcuts');
  return { useShortcut: s.useShortcut, useShellHeader: (header: HeaderState) => void (h.header = header) };
});

vi.mock('@/features/player', async () => {
  const { create } = await import('zustand');
  const usePlayerStore = create<{ source: unknown; mode: string; stop(): void }>((set) => ({
    source: null,
    mode: 'html5',
    stop: () => set({ source: null }),
  }));
  const playItem = async (args: unknown) => {
    h.openThen.push(h.engines.filter((e) => e.destroy.mock.calls.length === 0).length);
    h.inStripThen.push(h.inStrip);
    h.played.push(args);
  };
  const keepInStrip = () => {
    h.inStrip++;
    return () => void h.inStrip--;
  };
  const isBroughtBack = (source: unknown) => !!source && source === h.broughtBack;
  return { usePlayerStore, playItem, keepInStrip, isBroughtBack };
});

vi.mock('../parentalGate', () => ({
  ensureUnlocked: (...a: unknown[]) => (h.ensureUnlocked as (...x: unknown[]) => Promise<boolean>)(...a),
  requestPin: (...a: unknown[]) => (h.requestPin as (...x: unknown[]) => Promise<boolean>)(...a),
}));

vi.mock('../stream', () => ({
  resolveTileSource: async (ch: MultiviewChannelInput): Promise<PlayerSource> => {
    if (h.rejectIds.has(ch.ref.itemId)) throw Object.assign(new Error('Stream lookup failed'), { code: 'upstream' });
    return { url: `http://mock/${ch.ref.itemId}.m3u8`, kind: 'hls', title: ch.title, isLive: true, isRadio: false };
  },
}));

vi.mock('../engine', async () => {
  const { vi: v } = await import('vitest');
  return {
    createEngine: async (el: HTMLVideoElement, src: PlayerSource, _url: string, cb: EngineCallbacks) => {
      const engine = { kind: 'hls', destroy: v.fn() };
      h.engines.push({ url: src.url, at: performance.now(), el, cb, destroy: engine.destroy });
      if (h.failUrls.has(src.url)) queueMicrotask(() => cb.onError({ fatal: true, kind: 'network', message: 'HTTP 404 Not Found' }));
      return engine;
    },
    fetchFailureReason: async () => null,
    looksLikeMpegTs: () => false,
    mseSupported: () => true,
    withReason: (m: string) => m,
    worthSniffingAsMpegTs: () => false,
  };
});

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

type Handler = (args: Record<string, unknown>) => unknown;
let handlers: Record<string, Handler>;
const calls: { cmd: string; args: unknown }[] = [];

function defaultHandlers(): Record<string, Handler> {
  return {
    'sources.list': () => [source('src1', 'xtream', 'Demo TV'), source('m3u1', 'm3u', 'Playlist')],
    'account.status': () => ({ maxConnections: 2, activeCons: 0, checkedAt: '2026-10-13T00:00:00Z' }),
    'epg.nowNext': () => ({}),
    'parental.status': () => ({ enabled: false, mode: 'hide', autoAdult: false, unlockMinutes: 15, unlocked: false }),
    'parental.check': () => [],
    'recent.list': () => [],
    'favorites.list': () => [],
    'catalog.channels': () => ({ items: [1, 2, 3, 4, 5, 6].map((i) => channel(i, 'm3u1')), total: 6 }),
    // A tile saved without a logo asks for its channel record (useTileLogoBackfill).
    'catalog.item': (a) => channel(Number(String((a['ref'] as { itemId: string }).itemId).slice(1)), (a['ref'] as { sourceId: string }).sourceId),
    'catalog.search': () => ({ live: [], movies: [], series: [] }),
    'recordings.list': () => [],
    'downloads.connectionLimits': () => [],
    'downloads.playback': () => undefined,
  };
}

function seed(ids: number[], sourceId = 'm3u1', audio = 0): void {
  const tiles = ids.map((i) => ({ ...input(i, sourceId), key: `k${i}` }));
  useMultiviewStore.setState({ tiles, layout: '2x2', audioKey: tiles[audio]?.key ?? null });
}

const tileEl = (i: number) => document.querySelector<HTMLElement>(`[data-tile-key="k${i}"]`)!;
const videoOf = (i: number) => tileEl(i).querySelector('video')!;
const mainOf = (i: number) => within(tileEl(i)).getByTestId('multiview-tile-main');
const unmuted = () => [...document.querySelectorAll('video')].filter((v) => !v.muted);
const engineFor = (i: number) => h.engines.filter((e) => e.url === `http://mock/c${i}.m3u8`);

async function playAll(ids: number[]): Promise<void> {
  await waitFor(() => expect(ids.every((i) => engineFor(i).length > 0)).toBe(true));
  act(() => {
    for (const i of ids) videoOf(i).dispatchEvent(new Event('playing'));
  });
}

function renderPage() {
  return renderWithApp(<MultiviewPage />);
}

beforeAll(() => installMediaStubs());

beforeEach(() => {
  resetWall();
  h.engines.length = 0;
  h.failUrls.clear();
  h.rejectIds.clear();
  calls.length = 0;
  handlers = defaultHandlers();
  h.rpc = (cmd, args) => {
    calls.push({ cmd, args });
    const fn = handlers[cmd];
    if (!fn) throw new Error(`unexpected rpc ${cmd}`);
    return fn((args ?? {}) as Record<string, unknown>);
  };
  h.ensureUnlocked = vi.fn(async () => true);
  h.requestPin = vi.fn(async () => true);
  h.played.length = 0;
  h.openThen.length = 0;
  h.inStripThen.length = 0;
  h.broughtBack = null;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// Sound
// ---------------------------------------------------------------------------

describe('sound: exactly one tile is unmuted', () => {
  it('plays every tile and unmutes only the tile with sound', async () => {
    seed([1, 2, 3, 4]);
    renderPage();
    await playAll([1, 2, 3, 4]);
    for (const i of [1, 2, 3, 4]) expect(tileEl(i).dataset['phase']).toBe('playing');
    expect(unmuted()).toEqual([videoOf(1)]);
    expect(tileEl(1).dataset['sound']).toBe('true');
    expect(within(tileEl(1)).getByTestId('multiview-tally')).toBeTruthy();
  });

  it('gives the sound to the clicked tile', async () => {
    seed([1, 2, 3]);
    renderPage();
    await playAll([1, 2, 3]);
    fireEvent.click(mainOf(3));
    expect(useMultiviewStore.getState().audioKey).toBe('k3');
    expect(unmuted()).toEqual([videoOf(3)]);
    expect(mainOf(3).getAttribute('aria-pressed')).toBe('true');
    expect(mainOf(1).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByTestId('multiview-announcer').textContent).toBe('Sound: Channel 3');
  });

  it('moves the sound with the number keys', async () => {
    seed([1, 2, 3]);
    renderPage();
    await playAll([1, 2, 3]);
    fireEvent.keyDown(window, { key: '2' });
    expect(unmuted()).toEqual([videoOf(2)]);
    // A number with no tile does nothing.
    fireEvent.keyDown(window, { key: '4' });
    expect(useMultiviewStore.getState().audioKey).toBe('k2');
  });

  it('mutes the whole wall with M and its key, and a click on a tile unmutes it', async () => {
    seed([1, 2]);
    renderPage();
    await playAll([1, 2]);
    const pill = (i: number) => within(tileEl(i)).getByTestId('multiview-tile-listen');
    expect([pill(1).textContent, pill(1).getAttribute('aria-pressed')]).toEqual(['Sound on', 'true']);
    expect([pill(2).textContent, pill(2).getAttribute('aria-pressed')]).toEqual(['Listen', 'false']);
    fireEvent.keyDown(window, { key: 'm' });
    expect(unmuted()).toEqual([]);
    expect(screen.getByTestId('multiview-mute').getAttribute('aria-pressed')).toBe('true');
    // The tile with the sound says it is silent, and its frame is faint.
    expect([pill(1).textContent, pill(1).getAttribute('aria-pressed')]).toEqual(['Muted', 'false']);
    expect(within(tileEl(1)).getByTestId('multiview-tally').dataset['muted']).toBe('true');
    fireEvent.click(screen.getByTestId('multiview-mute'));
    expect(unmuted()).toEqual([videoOf(1)]);
    expect(within(tileEl(1)).getByTestId('multiview-tally').dataset['muted']).toBeUndefined();
    fireEvent.keyDown(window, { key: 'm' });
    fireEvent.click(mainOf(2));
    expect(useMultiviewAudio.getState().muted).toBe(false);
    expect(unmuted()).toEqual([videoOf(2)]);
  });

  it('"Listen" gives a tile the sound; "Sound on" turns it off, and on again', async () => {
    seed([1, 2]);
    renderPage();
    await playAll([1, 2]);
    const pill = () => within(tileEl(2)).getByTestId('multiview-tile-listen');
    fireEvent.click(pill());
    expect(unmuted()).toEqual([videoOf(2)]);
    expect(pill().textContent).toBe('Sound on');
    fireEvent.click(pill());
    expect(unmuted()).toEqual([]);
    expect(useMultiviewStore.getState().audioKey).toBe('k2');
    expect(screen.getByTestId('multiview-announcer').textContent).toBe('Wall muted');
    fireEvent.click(pill());
    expect(unmuted()).toEqual([videoOf(2)]);
  });

  it('applies the wall volume to the tile with sound', async () => {
    seed([1, 2]);
    renderPage();
    await playAll([1, 2]);
    fireEvent.change(screen.getByTestId('multiview-volume'), { target: { value: '40' } });
    expect(videoOf(1).volume).toBeCloseTo(0.4);
  });
});

// ---------------------------------------------------------------------------
// Failure isolation
// ---------------------------------------------------------------------------

describe('failure isolation', () => {
  it('a broken stream shows its own error while the others keep playing', async () => {
    h.failUrls.add('http://mock/c2.m3u8');
    seed([1, 2, 3, 4]);
    renderPage();
    await waitFor(() => expect(within(tileEl(2)).getByTestId('multiview-tile-error')).toBeTruthy());
    await playAll([1, 3, 4]);
    for (const i of [1, 3, 4]) {
      expect(tileEl(i).dataset['phase']).toBe('playing');
      expect(engineFor(i)[0]!.destroy).not.toHaveBeenCalled();
    }
    expect(tileEl(2).dataset['phase']).toBe('error');
    expect(engineFor(2)[0]!.destroy).toHaveBeenCalled();
    expect(within(tileEl(2)).getByRole('alert').textContent).toMatch(/\S/);
    // The sound stays on tile 1, which plays.
    expect(unmuted()).toEqual([videoOf(1)]);
  });

  it('retry rebuilds only the failed tile', async () => {
    h.failUrls.add('http://mock/c2.m3u8');
    seed([1, 2, 3]);
    renderPage();
    await waitFor(() => expect(within(tileEl(2)).getByTestId('multiview-tile-retry')).toBeTruthy());
    await playAll([1, 3]);
    h.failUrls.clear();
    fireEvent.click(within(tileEl(2)).getByTestId('multiview-tile-retry'));
    await waitFor(() => expect(engineFor(2)).toHaveLength(2));
    expect(engineFor(1)).toHaveLength(1);
    expect(engineFor(3)).toHaveLength(1);
    act(() => void videoOf(2).dispatchEvent(new Event('playing')));
    expect(tileEl(2).dataset['phase']).toBe('playing');
    expect(engineFor(1)[0]!.destroy).not.toHaveBeenCalled();
  });

  describe('retry after the muted fallback (L1-live-16)', () => {
    const activation = { hasBeenActive: false };
    beforeEach(() => {
      activation.hasBeenActive = false;
      Object.defineProperty(navigator, 'userActivation', { configurable: true, value: activation });
      // Sound needs a gesture, like a browser's autoplay policy.
      Object.defineProperty(HTMLMediaElement.prototype, 'play', {
        configurable: true,
        writable: true,
        value: function play(this: HTMLMediaElement) {
          if (!this.muted && !activation.hasBeenActive) return Promise.reject(new DOMException('No gesture', 'NotAllowedError'));
          return Promise.resolve();
        },
      });
    });
    afterEach(() => {
      delete (navigator as { userActivation?: unknown }).userActivation;
      installMediaStubs();
    });

    async function blockedThenFailed(): Promise<void> {
      seed([1]);
      renderPage();
      await playAll([1]);
      expect(await within(tileEl(1)).findByText('Click for sound')).toBeTruthy();
      expect(videoOf(1).muted).toBe(true);
      act(() => engineFor(1)[0]!.cb.onError({ fatal: true, kind: 'network', message: 'HTTP 404 Not Found' }));
      expect(await within(tileEl(1)).findByTestId('multiview-tile-retry')).toBeTruthy();
    }

    it('a Retry click brings the sound back instead of keeping the tile muted', async () => {
      await blockedThenFailed();
      activation.hasBeenActive = true;
      fireEvent.click(within(tileEl(1)).getByTestId('multiview-tile-retry'));
      await waitFor(() => expect(engineFor(1)).toHaveLength(2));
      act(() => void videoOf(1).dispatchEvent(new Event('playing')));
      await waitFor(() => expect(videoOf(1).muted).toBe(false));
      expect(within(tileEl(1)).queryByText('Click for sound')).toBeNull();
    });

    it('a retry without a gesture plays muted and asks for a click again', async () => {
      await blockedThenFailed();
      fireEvent.click(within(tileEl(1)).getByTestId('multiview-tile-retry'));
      await waitFor(() => expect(engineFor(1)).toHaveLength(2));
      act(() => void videoOf(1).dispatchEvent(new Event('playing')));
      expect(videoOf(1).muted).toBe(true);
      expect(await within(tileEl(1)).findByText('Click for sound')).toBeTruthy();
    });
  });

  it('a stream lookup that fails stops only that tile', async () => {
    h.rejectIds.add('c3');
    seed([1, 2, 3]);
    renderPage();
    await waitFor(() => expect(within(tileEl(3)).getByTestId('multiview-tile-error')).toBeTruthy());
    await playAll([1, 2]);
    expect(engineFor(3)).toHaveLength(0);
    expect(tileEl(1).dataset['phase']).toBe('playing');
  });

  it('closing a tile leaves the others playing on the same engines', async () => {
    seed([1, 2, 3]);
    renderPage();
    await playAll([1, 2, 3]);
    fireEvent.click(within(tileEl(2)).getByTestId('multiview-tile-close'));
    expect(useMultiviewStore.getState().tiles.map((t) => t.key)).toEqual(['k1', 'k3']);
    expect(engineFor(2)[0]!.destroy).toHaveBeenCalled();
    expect(engineFor(1)[0]!.destroy).not.toHaveBeenCalled();
    expect(engineFor(3)[0]!.destroy).not.toHaveBeenCalled();
    expect(engineFor(3)).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Keyboard
// ---------------------------------------------------------------------------

describe('keyboard', () => {
  /** jsdom has no layout: lay the four slots out as a 2x2 grid. */
  function layOut(): void {
    for (const el of document.querySelectorAll<HTMLElement>('[data-slot-focus]')) {
      const i = Number(el.dataset['slotFocus']);
      const left = (i % 2) * 104;
      const top = Math.floor(i / 2) * 60;
      el.getBoundingClientRect = () => ({ left, top, width: 100, height: 56, right: left + 100, bottom: top + 56, x: left, y: top, toJSON: () => ({}) });
    }
  }

  it('arrow keys move focus by position, including onto a free slot', async () => {
    seed([1, 2, 3]);
    renderPage();
    await playAll([1, 2, 3]);
    layOut();
    mainOf(1).focus();
    fireEvent.keyDown(mainOf(1), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(mainOf(2));
    fireEvent.keyDown(mainOf(2), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByTestId('multiview-empty-slot'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(mainOf(3));
    fireEvent.keyDown(mainOf(3), { key: 'Home' });
    expect(document.activeElement).toBe(mainOf(1));
  });

  it('leaves an arrow that leads off the wall to the page, which goes on to the controls above and under it', async () => {
    seed([1, 2, 3]);
    renderPage();
    await playAll([1, 2, 3]);
    layOut();
    // False when something on the way has claimed the key.
    const passes = (i: number, key: string) => fireEvent.keyDown(mainOf(i), { key });
    expect([passes(1, 'ArrowUp'), passes(1, 'ArrowLeft'), passes(3, 'ArrowDown')]).toEqual([true, true, true]);
    expect([passes(1, 'ArrowRight'), passes(1, 'ArrowDown')]).toEqual([false, false]);
  });

  it('Delete closes the focused tile, with undo', async () => {
    seed([1, 2, 3]);
    renderPage();
    await playAll([1, 2, 3]);
    mainOf(2).focus();
    fireEvent.keyDown(mainOf(2), { key: 'Delete' });
    expect(useMultiviewStore.getState().tiles.map((t) => t.key)).toEqual(['k1', 'k3']);
    expect(screen.getByTestId('multiview-announcer').textContent).toBe('Closed Channel 2');
  });

  it('S then S swaps two tiles; Escape cancels', async () => {
    seed([1, 2, 3]);
    renderPage();
    await playAll([1, 2, 3]);
    fireEvent.keyDown(mainOf(1), { key: 's' });
    expect(mainOf(3).getAttribute('aria-label')).toBe('Swap with Channel 3 in slot 3');
    fireEvent.keyDown(mainOf(3), { key: 'Escape' });
    expect(mainOf(3).getAttribute('aria-label')).toBe('Play sound from Channel 3');
    // The moving tile shows a Cancel button too (touch has no Escape).
    fireEvent.keyDown(mainOf(1), { key: 's' });
    fireEvent.click(within(tileEl(1)).getByTestId('multiview-swap-cancel'));
    expect(mainOf(3).getAttribute('aria-label')).toBe('Play sound from Channel 3');
    fireEvent.keyDown(mainOf(1), { key: 's' });
    fireEvent.click(mainOf(3));
    expect(useMultiviewStore.getState().tiles.map((t) => t.key)).toEqual(['k3', 'k2', 'k1']);
    // The engines follow their channels: nothing was rebuilt by the swap.
    expect(engineFor(1)).toHaveLength(1);
    expect(engineFor(3)).toHaveLength(1);
  });

  it('Z makes the focused tile the large one, and Z again puts the wall back', async () => {
    seed([1, 2, 3]);
    renderPage();
    await playAll([1, 2, 3]);
    fireEvent.keyDown(mainOf(3), { key: 'z' });
    expect(useMultiviewStore.getState().layout).toBe('1+3');
    expect(useMultiviewStore.getState().tiles.map((t) => t.key)).toEqual(['k3', 'k2', 'k1']);
    expect(screen.getByTestId('multiview-announcer').textContent).toBe('Channel 3 is the large tile');
    expect(within(tileEl(3)).getByTestId('multiview-tile-enlarge').getAttribute('aria-label')).toBe('Put Channel 3 back in its slot');
    fireEvent.keyDown(mainOf(3), { key: 'z' });
    expect(useMultiviewStore.getState().layout).toBe('2x2');
    expect(useMultiviewStore.getState().tiles.map((t) => t.key)).toEqual(['k1', 'k2', 'k3']);
    // A double click does the same.
    fireEvent.doubleClick(mainOf(2));
    expect(useMultiviewStore.getState().tiles.map((t) => t.key)).toEqual(['k2', 'k1', 'k3']);
    expect(useMultiviewStore.getState().layout).toBe('1+3');
  });

  it("puts a tile's channel in the main player on Live TV", async () => {
    seed([1, 2]);
    renderPage();
    await playAll([1, 2]);
    fireEvent.click(within(tileEl(2)).getByTestId('multiview-tile-watch'));
    await waitFor(() => expect(h.played).toHaveLength(1));
    expect(h.played[0]).toMatchObject({ ref: { sourceId: 'm3u1', itemId: 'c2' }, title: 'Channel 2', isLive: true, sourceKind: 'm3u' });
    expect(screen.getByTestId('location').textContent).toBe('/s/m3u1/live');
  });

  it("closes the wall's streams before the main player asks for its own", async () => {
    function Wall() {
      return useLocation().pathname === '/multiview' ? <MultiviewPage /> : null;
    }
    seed([1, 2]);
    renderWithApp(<Wall />);
    await playAll([1, 2]);
    fireEvent.click(within(tileEl(2)).getByTestId('multiview-tile-watch'));
    expect(screen.queryByTestId('multiview-tile-watch')).toBeNull();
    await waitFor(() => expect(h.played).toHaveLength(1));
    expect(h.openThen).toEqual([0]);
    // The wall is gone, so nothing holds the player to the strip.
    expect(h.inStripThen).toEqual([0]);
  });

  it('R opens the picker to replace the focused tile', async () => {
    seed([1, 2]);
    renderPage();
    await playAll([1, 2]);
    fireEvent.keyDown(mainOf(2), { key: 'r' });
    expect(await screen.findByRole('dialog', { name: 'Replace the channel in slot 2' })).toBeTruthy();
  });

  it('L cycles the layouts that hold the tiles', async () => {
    seed([1, 2, 3]);
    renderPage();
    fireEvent.keyDown(window, { key: 'l' });
    expect(useMultiviewStore.getState().layout).toBe('1+3');
    fireEvent.keyDown(window, { key: 'l' });
    expect(useMultiviewStore.getState().layout).toBe('2x2');
  });

  it("the wall's L, F and M beat playback keys registered after the page (main playback starting)", async () => {
    const { shortcutRegistry } = await import('@/shell/shortcuts');
    seed([1, 2, 3]);
    renderPage();
    const playback = vi.fn();
    const offs = ['l', 'm'].map((k) => shortcutRegistry.register(k, playback, { description: k, area: 'Playback' }));
    fireEvent.keyDown(window, { key: 'l' });
    expect(useMultiviewStore.getState().layout).toBe('1+3');
    fireEvent.keyDown(window, { key: 'm' });
    expect(playback).not.toHaveBeenCalled();
    offs.forEach((off) => off());
  });
});

// ---------------------------------------------------------------------------
// Parental locks
// ---------------------------------------------------------------------------

describe('parental locks', () => {
  const locked = (mode: 'ask' | 'hide') => {
    handlers['parental.status'] = () => ({ enabled: true, mode, autoAdult: false, unlockMinutes: 15, unlocked: false });
    handlers['parental.check'] = (args) => {
      const items = args['items'] as { ref: { itemId: string } }[];
      return items.filter((i) => i.ref.itemId === 'c2').map((i) => i.ref);
    };
  };

  it('keeps a locked tile dark (no stream) while the others play', async () => {
    locked('ask');
    seed([1, 2, 3]);
    renderPage();
    expect(await within(tileEl(2)).findByTestId('multiview-tile-locked')).toBeTruthy();
    await playAll([1, 3]);
    expect(engineFor(2)).toHaveLength(0);
    fireEvent.click(within(tileEl(2)).getByRole('button', { name: 'Unlock' }));
    await waitFor(() => expect(h.ensureUnlocked).toHaveBeenCalledWith([expect.objectContaining({ ref: input(2, 'm3u1').ref, title: 'Channel 2' })]));
  });

  it('asks for the session PIN in hide mode', async () => {
    locked('hide');
    seed([1, 2]);
    renderPage();
    expect(await within(tileEl(2)).findByText('Hidden by parental controls')).toBeTruthy();
    fireEvent.click(within(tileEl(2)).getByRole('button', { name: 'Unlock' }));
    await waitFor(() => expect(h.requestPin).toHaveBeenCalled());
    expect(h.ensureUnlocked).not.toHaveBeenCalled();
  });

  it('fails closed when the lock check fails, and retries on request', async () => {
    handlers['parental.status'] = () => ({ enabled: true, mode: 'ask', autoAdult: false, unlockMinutes: 15, unlocked: false });
    let fail = true;
    handlers['parental.check'] = () => {
      if (fail) throw new Error('check failed');
      return [];
    };
    seed([1]);
    renderPage();
    expect(await within(tileEl(1)).findByTestId('multiview-tile-lock-error')).toBeTruthy();
    expect(engineFor(1)).toHaveLength(0);
    fail = false;
    fireEvent.click(within(tileEl(1)).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(engineFor(1)).toHaveLength(1));
  });
});

// ---------------------------------------------------------------------------
// Connection limit
// ---------------------------------------------------------------------------

describe('connection limit', () => {
  it('warns when tiles of one account outnumber its connections', async () => {
    seed([1, 2, 3], 'src1');
    renderPage();
    const banner = await screen.findByTestId('multiview-limit-banner');
    expect(banner.textContent).toContain('Demo TV allows 2 streams at a time and the wall uses 3');
    fireEvent.click(within(banner).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByTestId('multiview-limit-banner')).toBeNull();
  });

  it('stands under the wall in a place kept for it, so one that arrives late never pushes the wall down (XB2-32)', async () => {
    let answer!: (v: unknown) => void;
    handlers['account.status'] = () => new Promise((r) => (answer = r));
    seed([1, 2, 3], 'src1');
    renderPage();
    await waitFor(() => expect(answer).toBeTypeOf('function'));
    const foot = screen.getByTestId('multiview-foot');
    const room = screen.getByTestId('multiview-wall-host');
    // The line under the wall and the region the warning is announced from are there before it.
    expect(foot.className.split(/\s+/)).toEqual(expect.arrayContaining(['min-h-18', 'shrink-0']));
    const region = within(foot).getByTestId('multiview-banners');
    expect(region.getAttribute('role')).toBe('status');
    act(() => answer({ maxConnections: 2, activeCons: 0, checkedAt: '2026-10-13T00:00:00Z' }));
    const banner = await screen.findByTestId('multiview-limit-banner');
    expect(region.contains(banner)).toBe(true);
    expect(room.compareDocumentPosition(banner) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(room.contains(banner)).toBe(false);
  });

  it("says how many of an account's connections the wall uses, and keeps saying it past the limit once the warning is dismissed", async () => {
    seed([1, 2], 'src1');
    renderPage();
    const line = await screen.findByTestId('multiview-connections');
    // Without the marks that keep the name's own reading order.
    const said = () => screen.getByTestId('multiview-connections').textContent!.replace(/[\u2068\u2069]/g, '');
    expect(said()).toBe('2 of 2 connections in use at Demo TV');
    expect(line.className).not.toContain('text-warning');
    act(() => void useMultiviewStore.setState((s) => ({ tiles: [...s.tiles, { ...input(3, 'src1'), key: 'k3' }] })));
    const banner = await screen.findByTestId('multiview-limit-banner');
    // The warning has the numbers already.
    expect(screen.queryByTestId('multiview-connections')).toBeNull();
    fireEvent.click(within(banner).getByRole('button', { name: 'Dismiss' }));
    expect(said()).toBe('3 of 2 connections in use at Demo TV');
    expect(screen.getByTestId('multiview-connections').className).toContain('text-warning');
  });

  it('with no account that names a limit, says how many places are taken', async () => {
    seed([1, 2, 3]);
    renderPage();
    expect((await screen.findByTestId('multiview-foot')).textContent).toContain('3 of 4 on the wall');
    expect(screen.queryByTestId('multiview-connections')).toBeNull();
  });

  it("offers to close the account's last tile, with Undo", async () => {
    seed([1, 2, 3], 'src1');
    renderPage();
    const banner = await screen.findByTestId('multiview-limit-banner');
    fireEvent.click(within(banner).getByTestId('multiview-limit-close'));
    expect(useMultiviewStore.getState().tiles.map((t) => t.key)).toEqual(['k1', 'k2']);
    await waitFor(() => expect(screen.queryByTestId('multiview-limit-banner')).toBeNull());
  });

  it('counts only tiles that open a stream: a locked tile uses no connection (L1-live-10)', async () => {
    handlers['parental.status'] = () => ({ enabled: true, mode: 'ask', autoAdult: false, unlockMinutes: 15, unlocked: false });
    handlers['parental.check'] = (args) =>
      (args['items'] as { ref: { itemId: string } }[]).filter((i) => i.ref.itemId === 'c3').map((i) => i.ref);
    seed([1, 2, 3], 'src1');
    renderPage();
    expect(await within(tileEl(3)).findByTestId('multiview-tile-locked')).toBeTruthy();
    await playAll([1, 2]);
    await waitFor(() => expect(calls.some((c) => c.cmd === 'account.status')).toBe(true));
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
    expect(screen.queryByTestId('multiview-limit-banner')).toBeNull();
  });

  it("adds this app's own recordings on the account to the wall's streams, hidden ones too", async () => {
    // Hide mode leaves the running recordings of locked channels out of the list; the core
    // still counts their connections. One tile and two recordings pass the 2-stream limit only
    // when both recordings count, not just "some recording runs".
    handlers['recordings.list'] = () => [];
    handlers['downloads.connectionLimits'] = () => [{ sourceId: 'src1', reported: 2, probing: false, disabled: false, recordingConnections: 2 }];
    seed([1], 'src1');
    renderPage();
    const banner = await screen.findByTestId('multiview-limit-banner');
    expect(banner.textContent).toContain('Demo TV allows 2 streams at a time and the wall uses 1');
    expect(banner.textContent).toContain('Recordings or the main player also use streams from this account.');
  });

  it('counts a recording that starts while the wall is open', async () => {
    seed([1, 2], 'src1');
    renderPage();
    await waitFor(() => expect(calls.some((c) => c.cmd === 'account.status')).toBe(true));
    await waitFor(() => expect(calls.some((c) => c.cmd === 'downloads.connectionLimits')).toBe(true));
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
    expect(screen.queryByTestId('multiview-limit-banner')).toBeNull();
    handlers['downloads.connectionLimits'] = () => [{ sourceId: 'src1', reported: 2, probing: false, disabled: false, recordingConnections: 1 }];
    // What the app's event binding refreshes when the core says a recording started.
    await act(() => Promise.all(invalidationPrefixes({ type: 'recordings.update' }).map((p) => invalidate(p))));
    expect((await screen.findByTestId('multiview-limit-banner')).textContent).toContain('Demo TV allows 2 streams at a time and the wall uses 2');
  });

  it('stays quiet within the limit, and asks only Xtream accounts', async () => {
    useMultiviewStore.setState({
      tiles: [
        { ...input(1, 'src1'), key: 'k1' },
        { ...input(2, 'src1'), key: 'k2' },
        { ...input(3, 'm3u1'), key: 'k3' },
      ],
      layout: '2x2',
      audioKey: 'k1',
    });
    renderPage();
    await waitFor(() => expect(calls.some((c) => c.cmd === 'account.status')).toBe(true));
    expect(calls.filter((c) => c.cmd === 'account.status').map((c) => c.args)).toEqual([{ sourceId: 'src1' }]);
    expect(screen.queryByTestId('multiview-limit-banner')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Opening the wall (L2-live-13)
// ---------------------------------------------------------------------------

describe('opening the wall', () => {
  it('starts the tiles one after another in slot order, not all in one task', async () => {
    seed([1, 2, 3, 4]);
    renderPage();
    await waitFor(() => expect(h.engines).toHaveLength(4));
    expect(h.engines.map((e) => e.url)).toEqual([1, 2, 3, 4].map((i) => `http://mock/c${i}.m3u8`));
    // Timers never fire early (a millisecond of rounding aside).
    expect(h.engines[3]!.at - h.engines[0]!.at).toBeGreaterThanOrEqual(3 * TILE_START_STAGGER_MS - 2);
  });

  it("asks an Xtream account's limit when a channel goes on the wall, so the wall opens with its banner in place", async () => {
    // What the shell has cached by then: the sources and the parental state.
    queryClient.setQueryData(rpcKey('sources.list'), defaultHandlers()['sources.list']!({}));
    queryClient.setQueryData(rpcKey('parental.status'), defaultHandlers()['parental.status']!({}));
    for (const i of [1, 2, 3]) await addToWall(input(i, 'src1'));
    await addToWall(input(4, 'm3u1'));
    await waitFor(() => expect(queryClient.getQueryData(rpcKey('account.status', { sourceId: 'src1' }))).toBeTruthy());
    // Only the Xtream account is asked.
    expect(calls.filter((c) => c.cmd === 'account.status').map((c) => c.args)).toEqual([{ sourceId: 'src1' }]);
    renderPage();
    // In the first commit: no banner arriving later to push the tiles down.
    expect(screen.getByTestId('multiview-limit-banner').textContent).toContain('Demo TV allows 2 streams at a time and the wall uses 3');
  });
});

describe('full screen focus (L1-live-18)', () => {
  let fsEl: Element | null = null;
  const saved: [object, string, PropertyDescriptor | undefined][] = [];
  const stub = (target: object, name: string, desc: PropertyDescriptor): void => {
    saved.push([target, name, Object.getOwnPropertyDescriptor(target, name)]);
    Object.defineProperty(target, name, { configurable: true, ...desc });
  };
  beforeEach(() => {
    fsEl = null;
    const change = (): Promise<void> => {
      document.dispatchEvent(new Event('fullscreenchange'));
      return Promise.resolve();
    };
    stub(document, 'fullscreenElement', { get: () => fsEl });
    stub(Element.prototype, 'requestFullscreen', {
      writable: true,
      value: function requestFullscreen(this: Element) {
        fsEl = this;
        return change();
      },
    });
    stub(document, 'exitFullscreen', {
      writable: true,
      value: () => {
        fsEl = null;
        return change();
      },
    });
  });
  afterEach(() => {
    for (const [target, name, desc] of saved.splice(0).reverse()) {
      if (desc) Object.defineProperty(target, name, desc);
      else delete (target as Record<string, unknown>)[name];
    }
  });

  it('puts focus back on the full screen button when entering and leaving', async () => {
    seed([1, 2]);
    renderPage();
    await playAll([1, 2]);
    const button = () => screen.getByTestId('multiview-fullscreen');
    act(() => button().focus());
    fireEvent.click(button());
    await waitFor(() => expect(button().getAttribute('aria-label')).toBe('Exit full screen'));
    expect(document.activeElement).toBe(button());
    // The restored focus does not hold the overlay up: it still fades when idle.
    await waitFor(() => expect(screen.getByTestId('multiview-overlay').className).toContain('opacity-0'), { timeout: 4000 });
    expect(document.activeElement).toBe(button());
    fireEvent.click(button());
    await waitFor(() => expect(button().getAttribute('aria-label')).toBe('Full screen'));
    expect(document.activeElement).toBe(button());
  });

  it('has one of each control, over the pictures', async () => {
    seed([1, 2]);
    renderPage();
    await playAll([1, 2]);
    fireEvent.keyDown(window, { key: 'f' });
    const overlay = await screen.findByTestId('multiview-overlay');
    for (const id of ['multiview-layout-large', 'multiview-layout-same', 'multiview-add', 'multiview-mute', 'multiview-volume', 'multiview-fullscreen', 'multiview-banners']) {
      expect([id, screen.getAllByTestId(id).map((el) => overlay.contains(el))]).toEqual([id, [true]]);
    }
    expect(within(overlay).getByRole('button', { name: 'More actions' })).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Empty and no-source states, adding
// ---------------------------------------------------------------------------

describe('empty wall', () => {
  it('says what Multi-view is for and has one way to the picker, and nothing for channels that are not there', async () => {
    renderPage();
    const wall = await screen.findByTestId('multiview-wall');
    await waitFor(() => expect(screen.queryByTestId('multiview-quick-picks-skeleton')).toBeNull());
    expect(wall.textContent).toContain('Up to four channels at once');
    expect(wall.textContent).toContain('One has the sound, and you choose which.');
    // The layouts, the sound, full screen and Clear wall wait for channels.
    for (const id of ['multiview-layout-large', 'multiview-foot', 'multiview-mute', 'multiview-volume', 'multiview-fullscreen']) expect(screen.queryByTestId(id)).toBeNull();
    expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull();
    // The wall's keys reach it as they reach a tile.
    const add = screen.getByTestId('multiview-add');
    expect(add.getAttribute('data-slot-focus')).toBe('0');
    fireEvent.click(add);
    expect(await screen.findByRole('dialog', { name: 'Add channels' })).toBeTruthy();
  });

  it('adds channels from the picker through the parental gate', async () => {
    renderPage();
    fireEvent.click(await screen.findByTestId('multiview-add'));
    const rows = await screen.findAllByTestId('multiview-picker-row');
    fireEvent.click(rows[0]!);
    await waitFor(() => expect(useMultiviewStore.getState().tiles).toHaveLength(1));
    expect(h.ensureUnlocked).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getAllByTestId('multiview-picker-row')[1]!);
    await waitFor(() => expect(useMultiviewStore.getState().tiles).toHaveLength(2));
    expect(useMultiviewStore.getState().tiles.map((t) => t.title)).toEqual(['Channel 1', 'Channel 2']);
  });

  it("names the picker's channels as Live TV does: the place tag after the name, quiet", async () => {
    handlers['catalog.channels'] = () => ({ items: [{ ...channel(1, 'm3u1'), name: 'US| ESPN HD' }], total: 1 });
    renderPage();
    fireEvent.click(await screen.findByTestId('multiview-add'));
    const [row] = await screen.findAllByTestId('multiview-picker-row');
    const tag = within(row!).getByTestId('channel-name-tag');
    expect(tag.textContent).toBe('US');
    expect(tag.parentElement!.textContent).toBe('ESPN HDUS');
    // Heard as toasts word it (w-a11y-03).
    expect(row!.getAttribute('aria-label')).toBe('Add ESPN HD (US) to the wall');
  });

  it('draws a provider heading row as a quiet caption with nothing to add (w-realdata-01)', async () => {
    handlers['catalog.channels'] = () => ({
      items: [{ ...channel(1, 'm3u1'), name: '####### ESPN+ #######' }, channel(2, 'm3u1')],
      total: 2,
    });
    renderPage();
    fireEvent.click(await screen.findByTestId('multiview-add'));
    const caption = await screen.findByTestId('multiview-picker-separator');
    expect(caption.textContent).toBe('ESPN+');
    expect(within(caption).queryByRole('button')).toBeNull();
    const rows = screen.getAllByTestId('multiview-picker-row');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.getAttribute('aria-label')).toBe('Add Channel 2 to the wall');
  });

  it('adds nothing when the PIN prompt is cancelled', async () => {
    h.ensureUnlocked = vi.fn(async () => false);
    renderPage();
    fireEvent.click(await screen.findByTestId('multiview-add'));
    fireEvent.click((await screen.findAllByTestId('multiview-picker-row'))[0]!);
    await waitFor(() => expect(h.ensureUnlocked).toHaveBeenCalled());
    expect(useMultiviewStore.getState().tiles).toHaveLength(0);
  });

  it('offers adding a source in place when there is none', async () => {
    handlers['sources.list'] = () => [];
    renderPage();
    expect(await screen.findByText('No sources yet')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add a source' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Import a backup' }).getAttribute('href')).toBe('/settings/backup');
  });

  it('shows the sources error with a retry', async () => {
    handlers['sources.list'] = () => {
      throw new Error('down');
    };
    renderPage();
    expect(await screen.findByRole('button', { name: /try again/i })).toBeTruthy();
  });

  it('marks a tile whose source was removed', async () => {
    seed([1], 'gone');
    renderPage();
    expect(await within(tileEl(1)).findByTestId('multiview-tile-missing')).toBeTruthy();
    expect(engineFor(1)).toHaveLength(0);
  });

  it('holds the quick picks in place with a row-height skeleton while Recent and Favorites load (L2-visual-2)', async () => {
    let answer!: (entries: unknown[]) => void;
    handlers['recent.list'] = () => new Promise((r) => (answer = r));
    handlers['favorites.list'] = () => [{ ref: channel(3, 'm3u1').ref, addedAt: '2026-10-13T00:00:00Z', position: 0, snapshot: { title: 'Channel 3', contentType: 'live' } }];
    renderPage();

    const skeleton = await screen.findByTestId('multiview-quick-picks-skeleton');
    expect(skeleton.getAttribute('aria-hidden')).toBe('true');
    expect(skeleton.className).toContain('motion-safe:animate-pulse');
    const rows = skeleton.querySelectorAll('.h-9');
    expect(rows).toHaveLength(3);
    // Favorites alone have answered: still the skeleton, not a partial list.
    expect(screen.queryByTestId('multiview-quick-picks')).toBeNull();
    // The picker is a click away while they load.
    expect(screen.getByTestId('multiview-add')).toBeTruthy();

    act(() => answer([{ ref: channel(1, 'm3u1').ref, viewedAt: '2026-10-13T00:00:00Z', snapshot: { title: 'Channel 1', contentType: 'live' } }]));
    const list = await screen.findByTestId('multiview-quick-picks');
    expect(screen.queryByTestId('multiview-quick-picks-skeleton')).toBeNull();
    expect(within(list).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Add Channel 1 to the wall', 'Add Channel 3 to the wall']);
    // The same height as what held their place.
    for (const b of within(list).getAllByRole('button')) expect(b.className.split(/\s+/)).toContain('h-9');
  });

  it('names the quick picks as Live TV does, the place tag after the name', async () => {
    handlers['recent.list'] = () => [{ ref: channel(1, 'm3u1').ref, viewedAt: '2026-10-13T00:00:00Z', snapshot: { title: 'US| ABC HD', contentType: 'live' } }];
    renderPage();
    const list = await screen.findByTestId('multiview-quick-picks');
    const pick = within(list).getByRole('button', { name: 'Add ABC HD (US) to the wall' });
    const tag = within(pick).getByTestId('channel-name-tag');
    expect(tag.textContent).toBe('US');
    expect(tag.parentElement!.textContent).toBe('ABC HDUS');
    // The tooltip keeps the provider's name.
    expect(pick.getAttribute('title')).toBe('US| ABC HD');
  });

  it('leaves the tag out of the quick picks with the strip setting on', async () => {
    handlers['settings.get'] = () => ({ ...DEFAULT_SETTINGS, stripCountryPrefix: true });
    handlers['recent.list'] = () => [{ ref: channel(1, 'm3u1').ref, viewedAt: '2026-10-13T00:00:00Z', snapshot: { title: 'US| ABC HD', contentType: 'live' } }];
    renderPage();
    const pick = await screen.findByRole('button', { name: 'Add ABC HD to the wall' });
    expect(within(pick).queryByTestId('channel-name-tag')).toBeNull();
    expect(pick.getAttribute('title')).toBe('ABC HD');
  });

  it('offers the picks in the next free slot whatever the wall holds, and puts one up with a click', async () => {
    const recent = (i: number) => ({ ref: channel(i, 'm3u1').ref, viewedAt: '2026-10-13T00:00:00Z', snapshot: { title: `Channel ${i}`, contentType: 'live' } });
    handlers['recent.list'] = () => [1, 2, 3, 4, 5].map(recent);
    seed([1, 2]);
    renderPage();
    const slot = await screen.findByRole('group', { name: 'Slot 3' });
    expect(slot.getAttribute('data-slot')).toBe('3');
    // Channels already on the wall are not offered again; three at most.
    const list = await within(slot).findByTestId('multiview-quick-picks');
    expect(within(list).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Add Channel 3 to the wall',
      'Add Channel 4 to the wall',
      'Add Channel 5 to the wall',
    ]);
    // A channel goes there whatever is pressed, so it is the only free slot drawn.
    expect(screen.getAllByTestId('multiview-empty-slot')).toHaveLength(1);
    expect([...document.querySelectorAll('[data-slot]')].map((el) => el.getAttribute('data-slot'))).toEqual(['1', '2', '3']);

    fireEvent.click(within(list).getByRole('button', { name: 'Add Channel 4 to the wall' }));
    await waitFor(() => expect(useMultiviewStore.getState().tiles.map((x) => x.title)).toEqual(['Channel 1', 'Channel 2', 'Channel 4']));
    expect(h.ensureUnlocked).toHaveBeenCalledTimes(1);
    // Focus lands on the new tile, and slot 4 now offers what is left.
    await waitFor(() => expect(document.activeElement?.getAttribute('data-slot-focus')).toBe('2'));
    const next = await screen.findByRole('group', { name: 'Slot 4' });
    expect(within(next).getAllByRole('button', { name: /^Add Channel/ }).map((b) => b.getAttribute('aria-label'))).toEqual([
      'Add Channel 3 to the wall',
      'Add Channel 5 to the wall',
    ]);
    // Anywhere else on the slot opens the picker.
    fireEvent.click(within(next).getByRole('button', { name: 'Slot 4: add a channel' }));
    expect(await screen.findByRole('dialog', { name: 'Add channels' })).toBeTruthy();
  });

  it("marks the quick picks of an account whose streams are all in use, as the picker does", async () => {
    const recent = (i: number, sourceId: string) => ({ ref: channel(i, sourceId).ref, viewedAt: '2026-10-13T00:00:00Z', snapshot: { title: `Channel ${i}`, contentType: 'live' } });
    handlers['recent.list'] = () => [recent(3, 'src1'), recent(4, 'm3u1')];
    seed([1, 2], 'src1');
    renderPage();
    const slot = await screen.findByRole('group', { name: 'Slot 3' });
    const list = await within(slot).findByTestId('multiview-quick-picks');
    await waitFor(() =>
      expect(within(list).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
        'Add Channel 3 to the wall, Connection limit reached',
        'Add Channel 4 to the wall',
      ]),
    );
    expect(within(list).getAllByTestId('multiview-quick-pick-limit')).toHaveLength(1);
  });

  it('leaves the picks out of a slot too small for their names, and gives each more room as the slot grows', async () => {
    const recent = (i: number) => ({ ref: channel(i, 'm3u1').ref, viewedAt: '2026-10-13T00:00:00Z', snapshot: { title: `Channel ${i}`, contentType: 'live' } });
    handlers['recent.list'] = () => [2, 3, 4].map(recent);
    seed([1]);
    renderPage();
    const slot = await screen.findByRole('group', { name: 'Slot 2' });
    const list = await within(slot).findByTestId('multiview-quick-picks');
    // Under 15rem of slot width a row would show a few letters of a name: the slot says "Add a channel" there and no more.
    expect(within(slot).getByTestId('multiview-next-slot-add').textContent).toBe('Add a channel');
    expect(within(slot).getByTestId('multiview-next-slot-picks').className.split(/\s+/)).toEqual(expect.arrayContaining(['hidden', '@[15rem]/slot:block']));
    // A row waits for the height it needs: sooner with a mouse than with 44 px touch rows, and
    // always when stacked, where the slot grows with its rows.
    const items = within(list).getAllByRole('listitem');
    expect(items[0]!.className).not.toContain('hidden');
    expect(items[1]!.className.split(/\s+/)).toEqual(expect.arrayContaining(['hidden', '@[20rem]/slot:block', 'pointer-fine:@[15rem]/slot:block', '@max-2xl/wall:block']));
    expect(items[2]!.className.split(/\s+/)).toEqual(expect.arrayContaining(['hidden', '@[26rem]/slot:block', 'pointer-fine:@[19rem]/slot:block', '@max-2xl/wall:block']));

    // A row puts its channel up, and only that.
    fireEvent.click(within(list).getByRole('button', { name: 'Add Channel 2 to the wall' }));
    await waitFor(() => expect(useMultiviewStore.getState().tiles).toHaveLength(2));
    expect(screen.queryByRole('dialog', { name: 'Add channels' })).toBeNull();
  });

  it('shows a channel name once when two sources carry it, keeping the most recent (L3-visual-13)', async () => {
    handlers['recent.list'] = () => [
      { ref: channel(5, 'm3u1').ref, viewedAt: '2026-10-15T00:00:00Z', snapshot: { title: 'France 24 English', contentType: 'live' } },
      { ref: channel(2, 'm3u1').ref, viewedAt: '2026-10-14T00:00:00Z', snapshot: { title: 'Channel 2', contentType: 'live' } },
      { ref: { sourceId: 'xt9', contentType: 'live', itemId: '77' }, viewedAt: '2026-10-13T00:00:00Z', snapshot: { title: ' france 24  English', contentType: 'live' } },
    ];
    handlers['favorites.list'] = () => [
      { ref: { sourceId: 'xt9', contentType: 'live', itemId: '78' }, addedAt: '2026-10-12T00:00:00Z', position: 0, snapshot: { title: 'FRANCE 24 ENGLISH', contentType: 'live' } },
    ];
    renderPage();
    const list = await screen.findByTestId('multiview-quick-picks');
    expect(within(list).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Add France 24 English to the wall',
      'Add Channel 2 to the wall',
    ]);
  });

  it('drops the skeleton without a row when there is nothing recent or favorite', async () => {
    renderPage();
    await screen.findByTestId('multiview-wall');
    await waitFor(() => expect(screen.queryByTestId('multiview-quick-picks-skeleton')).toBeNull());
    expect(screen.queryByTestId('multiview-quick-picks')).toBeNull();
  });

});

// ---------------------------------------------------------------------------
// Layouts
// ---------------------------------------------------------------------------

describe('layouts', () => {
  const openMenu = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'More actions' }));
    return within(await screen.findByRole('menu'));
  };

  it('offers one large or all the same size once two channels are up; the same size is side by side, then the grid', async () => {
    seed([1]);
    renderPage();
    await screen.findByTestId('multiview-foot');
    expect(screen.queryByRole('radiogroup', { name: 'Layout' })).toBeNull();
    act(() => seed([1, 2]));
    const radio = (name: string) => within(screen.getByRole('radiogroup', { name: 'Layout' })).getByRole('radio', { name });
    expect(radio('Same size').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(radio('One large'));
    expect(useMultiviewStore.getState().layout).toBe('1+3');
    expect(screen.getByTestId('multiview-announcer').textContent).toBe('Layout: One large, three small');
    fireEvent.click(radio('Same size'));
    expect(useMultiviewStore.getState().layout).toBe('1x2');
    act(() => seed([1, 2, 3]));
    fireEvent.click(radio('One large'));
    fireEvent.click(radio('Same size'));
    expect(useMultiviewStore.getState().layout).toBe('2x2');
  });

  it("names every layout in the wall's menu, and one that cannot hold the channels says why", async () => {
    seed([1, 2, 3]);
    renderPage();
    const menu = await openMenu();
    const [side, grid, large] = ['Side by side', 'Grid of four', 'One large, three small'].map((name) => menu.getByRole('menuitem', { name: new RegExp(`^${name}`) }));
    expect(side!.getAttribute('aria-disabled')).toBe('true');
    expect(side!.textContent).toContain('Holds two channels. Close a tile first.');
    // The tick is beside the layout there is.
    expect([side!, grid!, large!].map((i) => !i.querySelector('svg')!.getAttribute('class')!.includes('invisible'))).toEqual([false, true, false]);
    fireEvent.click(side!);
    expect(useMultiviewStore.getState().layout).toBe('2x2');
    fireEvent.click(large!);
    expect(useMultiviewStore.getState().layout).toBe('1+3');
  });

  it('clears the wall from its menu, and Undo puts everything back', async () => {
    seed([1, 2]);
    renderPage();
    await playAll([1, 2]);
    fireEvent.click((await openMenu()).getByRole('menuitem', { name: 'Clear wall' }));
    expect(useMultiviewStore.getState().tiles).toEqual([]);
    // The menu's own button went with the channels: focus is on what there is to do next.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('multiview-add')));
    const undo = useToastStore.getState().toasts.find((x) => x.id === 'multiview-cleared')!.action!;
    act(() => undo.onClick());
    expect(useMultiviewStore.getState().tiles.map((x) => x.key)).toEqual(['k1', 'k2']);
  });
});

// ---------------------------------------------------------------------------
// What wall.css places (layout.test.ts works the sizes out, the e2e spec measures the boxes)
// ---------------------------------------------------------------------------

describe('the places of the wall', () => {
  it('hands wall.css the layout, the channels in order, and one free place after them', async () => {
    seed([1, 2]);
    renderPage();
    const wall = await screen.findByTestId('multiview-wall');
    const room = screen.getByTestId('multiview-wall-host');
    expect(room.classList.contains('wall-room')).toBe(true);
    expect(room.firstElementChild).toBe(wall);
    expect(wall.classList.contains('wall')).toBe(true);
    expect(wall.dataset['layout']).toBe('2x2');
    const places = () => [...wall.children].filter((el) => el.hasAttribute('data-slot')).map((el) => `${el.getAttribute('data-slot')}${el.hasAttribute('data-next') ? ' free' : ''}`);
    expect(places()).toEqual(['1', '2', '3 free']);
    act(() => useMultiviewStore.getState().setLayout('1x2'));
    expect(places()).toEqual(['1', '2']);
  });

  it('moves focus only between slots that are drawn', async () => {
    seed([1, 2]);
    renderPage();
    await playAll([1, 2]);
    // jsdom draws everything: say the free place is not drawn.
    screen.getByTestId('multiview-empty-slot').checkVisibility = () => false;
    mainOf(1).focus();
    fireEvent.keyDown(mainOf(1), { key: 'End' });
    expect(document.activeElement).toBe(mainOf(2));
  });
});

// ---------------------------------------------------------------------------
// What stands on a tile
// ---------------------------------------------------------------------------

describe('on a tile', () => {
  it('keeps an error panel above the foot of the tile, and what a tile is doing at its top', async () => {
    h.failUrls.add('http://mock/c2.m3u8');
    seed([1, 2]);
    renderPage();
    const panel = await waitFor(() => within(tileEl(2)).getByTestId('multiview-tile-error'));
    // The band clears the foot at either of its heights: the names never cover Try again.
    expect(within(tileEl(2)).getByTestId('multiview-tile-centre').className.split(/\s+/)).toEqual(expect.arrayContaining(['top-0', 'bottom-10', '@[24rem]/tile:bottom-16']));
    // The panel steps up with the tile: the help line only from 26rem.
    const hint = within(panel).getByText(/provider|address|channel/i, { selector: 'p.hidden' });
    expect(hint.className).toContain('@[26rem]/tile:block');
    // It says why there is no sound to have, and gives the foot's room to the name.
    expect(within(tileEl(2)).queryByTestId('multiview-tile-listen')).toBeNull();
    // Tile 1 is still opening, and says so clear of its name.
    const opening = within(tileEl(1)).getByTestId('multiview-tile-tuning');
    expect(opening.textContent).toBe('Opening');
    expect(opening.getAttribute('role')).toBe('status');
  });

  it("draws a failed tile's actions as the player draws its error screen's", async () => {
    h.failUrls.add('http://mock/c2.m3u8');
    seed([1, 2]);
    renderPage();
    const panel = await waitFor(() => within(tileEl(2)).getByTestId('multiview-tile-error'));
    // Try again is the one main action, Replace the dark pill (glassButton in the player).
    expect(within(panel).getByTestId('multiview-tile-retry').className).toContain('bg-accent-solid');
    const replace = within(panel).getByRole('button', { name: 'Replace' });
    expect(replace.className).toContain('cine-ctl');
    expect(replace.className).not.toContain('bg-accent-solid');
  });

  it('has its tools at the top, seen while the pointer or the focus is on the tile, and all of them in one menu', async () => {
    seed([1, 2]);
    renderPage();
    const tools = await waitFor(() => within(tileEl(2)).getByTestId('multiview-tile-tools'));
    const cls = tools.className.split(/\s+/);
    // Unseen at rest only where there is hover to bring them back; the open menu keeps them.
    expect(cls).toEqual(expect.arrayContaining(['[@media(hover:hover)]:opacity-0', 'group-hover/tile:opacity-100', 'group-focus-within/tile:opacity-100', 'has-[[aria-expanded=true]]:opacity-100']));
    expect(cls).not.toContain('opacity-0');
    expect(cls).not.toContain('hidden');
    // Keys of their own on a wide tile under a mouse; the menu is there everywhere.
    for (const id of ['multiview-tile-enlarge', 'multiview-tile-watch']) expect(within(tools).getByTestId(id).className).toContain('[@media(hover:hover)]:@[20rem]/tile:inline-flex');
    expect(within(tools).getByTestId('multiview-tile-close').className).toContain('[@media(hover:hover)]:@[14rem]/tile:inline-flex');
    const more = within(tools).getByRole('button', { name: 'More actions for Channel 2' });
    expect(more.className.split(/\s+/)).not.toContain('hidden');
    // 36 px across, with a see-through band to the 44 px a finger needs.
    for (const button of within(tools).getAllByRole('button')) {
      expect(button.className.split(/\s+/)).toEqual(expect.arrayContaining(['h-9', 'w-9', 'pointer-coarse:before:-inset-1']));
    }

    fireEvent.click(more);
    const menu = await screen.findByRole('menu');
    // Each item carries its key as a cap after the label: the slot's number gives it the sound.
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      expect.stringMatching(/^Listen.*2/),
      expect.stringMatching(/^Make large.*Z/),
      expect.stringMatching(/^Move to another slot.*S/),
      expect.stringMatching(/^Replace.*R/),
      expect.stringMatching(/^Watch in the player/),
      expect.stringMatching(/^Close/),
    ]);
    fireEvent.click(within(menu).getByRole('menuitem', { name: /Close/ }));
    expect(useMultiviewStore.getState().tiles.map((t) => t.key)).toEqual(['k1']);
  });

  it('does not offer to make the large one large, except to put it back', async () => {
    seed([1, 2]);
    useMultiviewStore.setState({ layout: '1+3' });
    renderPage();
    await waitFor(() => expect(within(tileEl(2)).getByTestId('multiview-tile-enlarge')).toBeTruthy());
    expect(within(tileEl(1)).queryByTestId('multiview-tile-enlarge')).toBeNull();
    fireEvent.click(within(tileEl(2)).getByTestId('multiview-tile-enlarge'));
    expect(useMultiviewStore.getState().tiles.map((t) => t.key)).toEqual(['k2', 'k1']);
    expect(within(tileEl(2)).getByTestId('multiview-tile-enlarge').getAttribute('aria-label')).toBe('Put Channel 2 back in its slot');
  });

  it('says what is on under the name, or the channel number while the guide knows nothing', async () => {
    handlers['epg.nowNext'] = (a) => ({ [itemKey((a['refs'] as ItemRef[])[0]!)]: { now: { title: 'Evening news', start: '', end: '' } } });
    seed([1, 2]);
    renderPage();
    const names = (i: number) => [...within(tileEl(i)).getByTestId('multiview-tile-strip').children].map((c) => c.textContent);
    await waitFor(() => expect(names(1)).toEqual(['Channel 1', 'Evening news']));
    act(() => useMultiviewStore.setState((s) => ({ tiles: s.tiles.map((x) => (x.key === 'k2' ? { ...x, title: 'Civic 24' } : x)) })));
    expect(names(2)).toEqual(['Civic 24', 'Channel 2']);
  });

  it('leads the foot of a tile with a Sports matchup, the channel under it', async () => {
    seed([1, 2]);
    useMultiviewStore.setState((s) => ({ tiles: s.tiles.map((t, i) => (i === 1 ? { ...t, caption: 'Chargers at Ravens' } : t)) }));
    renderPage();
    const strip = await waitFor(() => within(tileEl(2)).getByTestId('multiview-tile-strip'));
    expect(within(strip).getByTestId('multiview-tile-caption').textContent).toBe('Chargers at Ravens');
    expect(strip.textContent).toContain('Channel 2');
    expect(within(tileEl(1)).queryByTestId('multiview-tile-caption')).toBeNull();
  });

  it('gives a tile the sound from its menu, and the tile with sound says it has it', async () => {
    seed([1, 2]);
    renderPage();
    const tools = await waitFor(() => within(tileEl(2)).getByTestId('multiview-tile-tools'));
    expect(useMultiviewStore.getState().audioKey).toBe('k1');
    fireEvent.click(within(tools).getByRole('button', { name: 'More actions for Channel 2' }));
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: /Listen/ }));
    expect(useMultiviewStore.getState().audioKey).toBe('k2');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    fireEvent.click(within(tools).getByRole('button', { name: 'More actions for Channel 2' }));
    const item = within(await screen.findByRole('menu')).getAllByRole('menuitem')[0]!;
    expect(item.textContent).toMatch(/^Sound on/);
    expect(item.getAttribute('aria-disabled')).toBe('true');
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    // On a muted wall the tile with sound still offers it, and choosing it unmutes the wall.
    act(() => useMultiviewAudio.getState().setMuted(true));
    fireEvent.click(within(tools).getByRole('button', { name: 'More actions for Channel 2' }));
    const offer = within(await screen.findByRole('menu')).getAllByRole('menuitem')[0]!;
    expect(offer.textContent).toMatch(/^Listen/);
    fireEvent.click(offer);
    expect(useMultiviewAudio.getState().muted).toBe(false);
  });

  it('starts a swap from the menu as S does', async () => {
    seed([1, 2]);
    renderPage();
    const tools = await waitFor(() => within(tileEl(1)).getByTestId('multiview-tile-tools'));
    fireEvent.click(within(tools).getByRole('button', { name: 'More actions for Channel 1' }));
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: /Move to another slot/ }));
    expect(within(tileEl(2)).getByTestId('multiview-tile-main').getAttribute('aria-label')).toBe('Swap with Channel 2 in slot 2');
  });

  it("aligns the channel name to the start edge in either direction (L2-visual-7)", async () => {
    seed([1]);
    renderPage();
    const strip = await waitFor(() => within(tileEl(1)).getByTestId('multiview-tile-strip'));
    const name = strip.firstElementChild!;
    // dir="auto": a Latin name in an RTL UI truncates at its own end; text-match-parent keeps it on the parent's start.
    expect(name.getAttribute('dir')).toBe('auto');
    expect(name.className.split(/\s+/)).toEqual(expect.arrayContaining(['truncate', 'text-match-parent']));
    expect(name.className.split(/\s+/)).not.toContain('text-start');
  });

  it("draws a tagged name as Live TV does, the place tag after it, and keeps the provider's name in the tooltip", async () => {
    const tile = { ...input(1, 'm3u1'), title: 'US| ESPN HD', key: 'k1' };
    useMultiviewStore.setState({ tiles: [tile], layout: '2x2', audioKey: 'k1' });
    renderPage();
    const tag = await waitFor(() => within(tileEl(1)).getByTestId('channel-name-tag'));
    expect(tag.textContent).toBe('US');
    const drawn = tag.closest('[title]')!;
    expect(drawn.getAttribute('title')).toBe('US| ESPN HD');
    expect(drawn.textContent).toContain('ESPN HD');
    expect(drawn.textContent).not.toContain('US|');
  });
});

// ---------------------------------------------------------------------------
// Main player hand-off and arrival focus
// ---------------------------------------------------------------------------

describe('main player', () => {
  it('stops the in-app player when the page opens, even with an empty wall', async () => {
    const { usePlayerStore } = await import('@/features/player');
    const player = usePlayerStore as unknown as { setState(s: { source: unknown; mode: string }): void; getState(): { source: unknown } };
    player.setState({ source: { url: 'http://main' }, mode: 'html5' });
    renderPage();
    await screen.findByTestId('multiview-wall');
    expect(player.getState().source).toBeNull();
  });

  it('stops what a reload brings back a moment later, and nothing that is asked for here', async () => {
    const { usePlayerStore } = await import('@/features/player');
    const player = usePlayerStore as unknown as { setState(s: { source: unknown; mode: string }): void; getState(): { source: unknown } };
    seed([1, 2]);
    renderPage();
    await screen.findByTestId('multiview-wall');
    h.broughtBack = { url: 'http://main' };
    act(() => player.setState({ source: h.broughtBack, mode: 'inline' }));
    expect(player.getState().source).toBeNull();
    // From the command palette or the remote control, however soon after the page opened.
    const asked = { url: 'http://asked' };
    act(() => player.setState({ source: asked, mode: 'inline' }));
    expect(player.getState().source).toBe(asked);
    expect(screen.getByTestId('multiview-main-playing')).toBeTruthy();
    act(() => player.setState({ source: null, mode: 'inline' }));
  });

  it('is held to the strip while the wall has pictures of its own, which it would hide', async () => {
    seed([1, 2]);
    const { unmount } = renderPage();
    await screen.findByTestId('multiview-wall');
    expect(h.inStrip).toBe(1);
    act(() => useMultiviewStore.getState().clear());
    expect(h.inStrip).toBe(0);
    act(() => seed([1]));
    expect(h.inStrip).toBe(1);
    unmount();
    expect(h.inStrip).toBe(0);
  });

  it('leaves an external player alone', async () => {
    const { usePlayerStore } = await import('@/features/player');
    const player = usePlayerStore as unknown as { setState(s: { source: unknown; mode: string }): void; getState(): { source: unknown } };
    player.setState({ source: { url: 'http://main' }, mode: 'external' });
    renderPage();
    await screen.findByTestId('multiview-wall');
    expect(player.getState().source).not.toBeNull();
    player.setState({ source: null, mode: 'html5' });
  });
});

// ---------------------------------------------------------------------------
// The top of the page, on every kind of window
// ---------------------------------------------------------------------------

describe('the top of the page', () => {
  it('leads back: to Live TV of the last source when there is nothing before it', async () => {
    localStorage.setItem('tsrust.lastSource', 'm3u1');
    seed([1, 2]);
    renderPage();
    await screen.findByTestId('multiview-foot');
    expect(h.header).toMatchObject({ title: 'Multi-view', bare: true, stepAside: false });
    // The page names itself once, beside the layouts and Add a channel.
    const head = screen.getByTestId('multiview-head');
    expect(within(head).getByRole('heading', { level: 1 }).textContent).toBe('Multi-view');
    expect(within(head).getByTestId('multiview-add').textContent).toBe('Add a channel');
    act(() => h.header!.back!.onClick());
    expect(screen.getByTestId('location').textContent).toBe('/s/m3u1/live');
    localStorage.removeItem('tsrust.lastSource');
  });

  it('says the wall is full instead of offering a fifth channel', async () => {
    seed([1, 2, 3, 4]);
    renderPage();
    const add = await screen.findByTestId('multiview-add');
    expect([add.textContent, add.hasAttribute('disabled')]).toEqual(['Wall full', true]);
    expect(screen.queryByTestId('multiview-empty-slot')).toBeNull();
    fireEvent.keyDown(window, { key: 'a' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it("puts the menu and Add in a phone's bar, and the layouts over the wall", async () => {
    matchOnly(PHONE_QUERY);
    seed([1, 2]);
    renderPage();
    await screen.findByTestId('multiview-foot');
    expect(h.header!.bare).toBe(false);
    expect(screen.queryByTestId('multiview-head')).toBeNull();
    expect(screen.getByRole('heading', { level: 1 }).className).toContain('sr-only');
    expect(screen.getByRole('radiogroup', { name: 'Layout' })).toBeTruthy();
    const { unmount, getByRole } = render(<I18nextProvider i18n={i18n}>{h.header!.actions}</I18nextProvider>);
    expect(getByRole('button', { name: 'More actions' })).toBeTruthy();
    fireEvent.click(getByRole('button', { name: 'Add a channel' }));
    unmount();
    expect(await screen.findByRole('dialog', { name: 'Add channels' })).toBeTruthy();
  });

  it('gives a window too short for a title the whole height: the controls lie over the wall and fade', async () => {
    matchOnly(SHORT_STAGE_QUERY);
    seed([1, 2]);
    renderPage();
    const overlay = await screen.findByTestId('multiview-overlay');
    const stage = screen.getByTestId('multiview-stage');
    expect(h.header!.stepAside).toBe(true);
    expect(screen.queryByTestId('multiview-head')).toBeNull();
    expect(screen.queryByTestId('multiview-foot')).toBeNull();
    expect(stage.dataset['floating']).toBe('');
    expect(stage.dataset['idle']).toBeUndefined();
    // Faded, neither the controls nor the keys of the tiles can be pressed by accident; the frame and the names stay.
    await waitFor(() => expect(stage.dataset['idle']).toBe(''), { timeout: 4000 });
    expect(overlay.className).not.toContain('*:pointer-events-auto');
    expect(within(tileEl(1)).getByTestId('multiview-tile-listen').className).toContain('in-data-idle:pointer-events-none!');
    expect(within(tileEl(1)).getByTestId('multiview-tile-tools').className).toContain('in-data-idle:pointer-events-none!');
    fireEvent.pointerDown(stage);
    expect(stage.dataset['idle']).toBeUndefined();
    expect(overlay.className).toContain('*:pointer-events-auto');
  });
});

describe('arrival focus', () => {
  it('focuses the tile named in the route state', async () => {
    seed([1, 2, 3]);
    renderWithApp(<MultiviewPage />, { pathname: '/multiview', state: { focusTile: 'k3' } });
    await waitFor(() => expect(document.activeElement).toBe(mainOf(3)));
  });
});

// ---------------------------------------------------------------------------
// Picker: connection limit under "All sources"
// ---------------------------------------------------------------------------

describe('picker connection limit', () => {
  it('under All sources warns about every source at its limit and marks its rows', async () => {
    // Demo TV (Xtream) allows 2 streams and has 2 tiles up; the playlist has no limit.
    seed([1, 2], 'src1');
    handlers['catalog.search'] = () => ({ live: [channel(7, 'src1'), channel(8, 'm3u1')], movies: [], series: [] });
    renderPage();
    fireEvent.click(await screen.findByTestId('multiview-add'));
    const dialog = await screen.findByRole('dialog', { name: 'Add channels' });
    fireEvent.change(within(dialog).getByLabelText('Source'), { target: { value: '' } });
    fireEvent.change(within(dialog).getByRole('searchbox'), { target: { value: 'Channel' } });
    const banner = await within(dialog).findByTestId('multiview-picker-limit');
    expect(banner.textContent).toContain('Demo TV');
    const limited = await within(dialog).findByRole('button', { name: 'Add Channel 7 to the wall, Connection limit reached' });
    expect(within(limited).getByTestId('multiview-picker-row-limit')).toBeTruthy();
    const free = within(dialog).getByRole('button', { name: 'Add Channel 8 to the wall' });
    expect(within(free).queryByTestId('multiview-picker-row-limit')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Picker: browsing by group and view, with what is on (LG-19)
// ---------------------------------------------------------------------------

describe('picker browsing (LG-19)', () => {
  it('browses one group of the source and names each row by what is on', async () => {
    handlers['catalog.categories'] = () => [{ id: 'sport', sourceId: 'm3u1', contentType: 'live', name: 'Sport', hidden: false, itemCount: 2, position: 0 }];
    handlers['lists.list'] = () => [];
    handlers['catalog.channels'] = (a) =>
      (a as { categoryId?: string }).categoryId === 'sport'
        ? { items: [channel(5, 'm3u1'), channel(6, 'm3u1')], total: 2 }
        : { items: [1, 2, 3, 4, 5, 6].map((i) => channel(i, 'm3u1')), total: 6 };
    handlers['epg.nowNext'] = () => ({ 'm3u1|live|c5': { now: { title: 'Cup final', start: '2026-10-20T10:00:00Z', end: '2026-10-20T12:00:00Z' } } });
    renderPage();
    fireEvent.click(await screen.findByTestId('multiview-add'));
    const dialog = await screen.findByRole('dialog', { name: 'Add channels' });
    fireEvent.change(within(dialog).getByLabelText('Source'), { target: { value: 'm3u1' } });
    fireEvent.click(within(dialog).getByRole('combobox', { name: 'Show' }));
    fireEvent.click(await screen.findByRole('option', { name: /^Sport/ }));
    await waitFor(() => expect(within(dialog).getAllByTestId('multiview-picker-row')).toHaveLength(2));
    // The results keep one height while a group or search narrows them, so a phone sheet holds the field still.
    const results = within(dialog).getByTestId('multiview-picker-results');
    expect(results.className).toContain('h-[min(26rem,55dvh)]');
    expect(results.className).not.toContain('max-h-');
    expect(calls.some((c) => c.cmd === 'catalog.channels' && (c.args as { categoryId?: string }).categoryId === 'sport')).toBe(true);
    expect(await within(dialog).findByText('Cup final')).toBeTruthy();
  });

  it("narrows a source of country-tagged groups by Live TV's region pick (w-realdata-05)", async () => {
    const group = (id: string, name: string, position: number) => ({ id, sourceId: 'm3u1', contentType: 'live', name, hidden: false, itemCount: 5, position });
    handlers['catalog.categories'] = () => [
      group('us1', 'US| SPORTS', 0),
      group('us2', 'US| NEWS', 1),
      group('uk1', 'UK| SPORTS', 2),
      group('uk2', 'UK| NEWS', 3),
      ...Array.from({ length: 6 }, (_, i) => group(`de${i}`, `DE| KANAL ${i}`, 4 + i)),
    ];
    handlers['lists.list'] = () => [];
    localStorage.setItem('tsrust.liveRegion:m3u1:live', 'UK');
    renderPage();
    fireEvent.click(await screen.findByTestId('multiview-add'));
    const dialog = await screen.findByRole('dialog', { name: 'Add channels' });
    fireEvent.change(within(dialog).getByLabelText('Source'), { target: { value: 'm3u1' } });
    fireEvent.click(within(dialog).getByRole('combobox', { name: 'Show' }));
    const region = (await screen.findByTestId('scope-region')) as HTMLSelectElement;
    expect(region.value).toBe('UK');
    expect(screen.queryByRole('option', { name: /SPORTS \(US\)/ })).toBeNull();
    expect(screen.getByRole('option', { name: /SPORTS \(UK\)/ })).toBeTruthy();
    localStorage.removeItem('tsrust.liveRegion:m3u1:live');
  });
});

describe('tile logos (review round 2)', () => {
  it("a tile saved without a logo takes its channel's, and the wall keeps it", async () => {
    handlers['catalog.item'] = (a) => {
      const r = a['ref'] as { itemId: string; sourceId: string };
      const n = Number(r.itemId.slice(1));
      // Channel 2 has no logo in the catalog either: it keeps its monogram.
      return n === 2 ? channel(n, r.sourceId) : { ...channel(n, r.sourceId), logoUrl: `http://logos/${r.itemId}.png` };
    };
    seed([1, 2]);
    renderPage();
    await waitFor(() => expect(useMultiviewStore.getState().tiles.find((t) => t.key === 'k1')?.logo).toBe('http://logos/c1.png'));
    expect(useMultiviewStore.getState().tiles.find((t) => t.key === 'k2')?.logo).toBeUndefined();
    // Saved with the wall, so the next visit has it without asking.
    expect(localStorage.getItem('tsrust.multiview')).toContain('http://logos/c1.png');
  });

  it('a tile with a logo is not asked about, and keeps its own', async () => {
    seed([1]);
    useMultiviewStore.setState({ tiles: useMultiviewStore.getState().tiles.map((t) => ({ ...t, logo: 'http://kept/c1.png' })) });
    renderPage();
    await screen.findAllByTestId('multiview-tile-main');
    await new Promise((r) => setTimeout(r, 20));
    expect(calls.some((c) => c.cmd === 'catalog.item')).toBe(false);
    expect(useMultiviewStore.getState().tiles[0]!.logo).toBe('http://kept/c1.png');
  });
});

describe("what is on now follows the user's EPG offset", () => {
  beforeEach(() => {
    handlers['settings.get'] = () => ({ ...DEFAULT_SETTINGS, epgOffsetMinutes: 90 });
    // The core names what airs at now - offset, so each offset answers its own programme.
    handlers['epg.nowNext'] = (a) =>
      Object.fromEntries(
        (a['refs'] as ItemRef[]).map((r) => [itemKey(r), { now: { title: `On at offset ${String(a['offsetMinutes'] ?? 0)}`, start: '', end: '' } }]),
      );
  });

  it('titles each tile with the programme on at the offset, and asks again when the offset changes', async () => {
    seed([1, 2]);
    renderPage();
    await waitFor(() => expect(within(tileEl(1)).getByText('On at offset 90')).toBeTruthy());
    expect(within(tileEl(2)).getByText('On at offset 90')).toBeTruthy();
    handlers['settings.get'] = () => ({ ...DEFAULT_SETTINGS, epgOffsetMinutes: -30 });
    await act(() => queryClient.invalidateQueries({ queryKey: rpcKey('settings.get') }));
    await waitFor(() => expect(within(tileEl(1)).getByText('On at offset -30')).toBeTruthy());
  });

  it("names each picker row by the programme on at the offset, as Live TV's rows do", async () => {
    handlers['catalog.categories'] = () => [];
    handlers['lists.list'] = () => [];
    renderPage();
    fireEvent.click(await screen.findByTestId('multiview-add'));
    const dialog = await screen.findByRole('dialog', { name: 'Add channels' });
    fireEvent.change(within(dialog).getByLabelText('Source'), { target: { value: 'm3u1' } });
    await waitFor(() => expect(within(dialog).getAllByTestId('multiview-picker-row')).toHaveLength(6));
    await waitFor(() => expect(within(dialog).getAllByText('On at offset 90')).toHaveLength(6));
  });
});
