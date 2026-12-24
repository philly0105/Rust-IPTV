import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import '@/i18n';

vi.mock('@/api/transport', () => ({
  rpc: vi.fn(async (name: string) => {
    throw new Error(`unmocked rpc ${name}`);
  }),
  isDesktop: false,
  proxiedUrl: (s: { url: string }) => s.url,
}));
vi.mock('../parentalHook', () => ({ ensurePlaybackAllowed: async () => true }));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined }));
vi.mock('./InlinePlayer', async (orig) => ({ ...(await orig<typeof import('./InlinePlayer')>()), InlinePlayer: () => null }));

const { usePlayerStore, __resetPlayerForTests, setController } = await import('../store');
const { useMediaStore, resetMedia } = await import('../media');
const { __resetInputModality } = await import('../format');
const { __resetMenuDismissForTests } = await import('../menuDismiss');
const { PlayerSurface } = await import('./PlayerSurface');

const vod = { url: 'http://h/m.mp4', kind: 'direct' as const, title: 'Movie', isLive: false, isRadio: false };

/** The click layer over the video. */
const surface = (): HTMLElement => document.querySelector<HTMLElement>('[class~="z-[5]"][aria-hidden]')!;
const playerRoot = (): HTMLElement => document.querySelector<HTMLElement>('[data-player-focus]')!;

let ctl: { play: Mock<() => void>; pause: Mock<() => void>; seekTo: Mock<(s: number) => void> };
let unset: () => void = () => undefined;

function reset(): void {
  cleanup();
  unset();
  __resetPlayerForTests();
  resetMedia();
  __resetInputModality();
  __resetMenuDismissForTests();
  useMediaStore.setState({ osd: undefined, autoMuted: false });
  ctl = { play: vi.fn<() => void>(), pause: vi.fn<() => void>(), seekTo: vi.fn<(s: number) => void>() };
  unset = setController({ ...ctl, setVolume: vi.fn<(v: number) => void>(), setMuted: vi.fn<(m: boolean) => void>() });
  act(() => usePlayerStore.setState({ source: vod, mode: 'inline', status: 'playing', dock: 'stage', positionSeconds: 100, durationSeconds: 600 }));
}

beforeEach(reset);
afterEach(() => {
  unset();
  cleanup();
  __resetPlayerForTests();
  resetMedia();
});

describe('PlayerSurface props (34692ad6: PL-SPACE-CLICKED-CONTROL, a clicked control kept focus and took the next Space)', () => {
  it('a primary mouse press on any button of the control bar leaves focus on the player, not the button', () => {
    reset();
    render(<PlayerSurface compact={false} channelPanelAvailable={false} />);
    const toolbar = screen.getByRole('toolbar', { name: 'Player controls' });
    const buttons = Array.from(toolbar.querySelectorAll<HTMLElement>('button')).filter((b) => b.getAttribute('role') !== 'menuitem' && !b.hasAttribute('disabled'));
    expect(buttons.length).toBeGreaterThan(3);
    const run = (index: number) => {
      const button = buttons[index % buttons.length]!;
      act(() => document.body.focus());
      // fireEvent returns false when the default (the browser focusing the button) was prevented.
      expect(fireEvent.mouseDown(button, { button: 0 }), button.getAttribute('aria-label') ?? button.textContent ?? '').toBe(false);
      expect(document.activeElement).toBe(playerRoot());
    };
    // The concrete case: click Fullscreen, then Space left fullscreen again.
    run(buttons.indexOf(screen.getByRole('button', { name: 'Fullscreen' })));
    fc.assert(fc.property(fc.nat(100), run));
  });
});

describe('PlayerSurface props (34692ad6: PL-MENU-OUTSIDE-CLICK, a click on the picture to close a menu also paused or went fullscreen)', () => {
  it('the click that closes an open menu neither pauses nor, doubled, goes fullscreen; the next click pauses', async () => {
    const run = async (menu: 'options' | 'context', doubled: boolean) => {
      reset();
      render(<PlayerSurface compact={false} channelPanelAvailable={false} />);
      if (menu === 'options') {
        fireEvent.click(screen.getByRole('button', { name: 'Playback options' }));
        expect(screen.getByRole('menu', { name: 'Playback options' })).toBeTruthy();
      } else {
        fireEvent.contextMenu(surface(), { clientX: 120, clientY: 80 });
        expect(await screen.findByTestId('video-context-menu')).toBeTruthy();
      }
      fireEvent.pointerDown(surface(), { button: 0 });
      fireEvent.click(surface(), { detail: 1 });
      if (doubled) {
        fireEvent.click(surface(), { detail: 2 });
        fireEvent.doubleClick(surface(), { detail: 2 });
      }
      expect(screen.queryByRole('menu', { name: 'Playback options' })).toBeNull();
      expect(screen.queryByTestId('video-context-menu')).toBeNull();
      expect(ctl.pause).not.toHaveBeenCalled();
      expect(usePlayerStore.getState().isFullscreen).toBe(false);
      fireEvent.pointerDown(surface(), { button: 0 });
      fireEvent.click(surface(), { detail: 1 });
      expect(ctl.pause).toHaveBeenCalledTimes(1);
    };
    // The concrete case: the options menu open over a playing film, closed with one click.
    await run('options', false);
    await fc.assert(fc.asyncProperty(fc.constantFrom('options' as const, 'context' as const), fc.boolean(), run), { numRuns: 20 });
  });
});

describe('store props (34692ad6: PL-IOS-FULLSCREEN, without element fullscreen the flag said fullscreen while nothing was)', () => {
  it('the fullscreen flag turns on only where the host itself can go fullscreen; otherwise the video goes to the system player', () => {
    const run = (elementFs: boolean, systemPlayer: boolean, startFs: boolean) => {
      reset();
      const root = document.documentElement as HTMLElement & { requestFullscreen?: unknown };
      const had = Object.getOwnPropertyDescriptor(root, 'requestFullscreen');
      if (elementFs) Object.defineProperty(root, 'requestFullscreen', { value: () => Promise.resolve(), configurable: true });
      const video = document.createElement('video');
      video.setAttribute('data-player-video', '');
      const enter = vi.fn();
      if (systemPlayer) Object.assign(video, { webkitEnterFullscreen: enter });
      document.body.appendChild(video);
      try {
        act(() => usePlayerStore.setState({ isFullscreen: startFs }));
        usePlayerStore.getState().toggleFullscreen();
        const iphone = !elementFs && systemPlayer;
        if (startFs) expect(usePlayerStore.getState().isFullscreen).toBe(false);
        else {
          expect(usePlayerStore.getState().isFullscreen).toBe(!iphone);
          expect(enter).toHaveBeenCalledTimes(iphone ? 1 : 0);
        }
      } finally {
        video.remove();
        if (had) Object.defineProperty(root, 'requestFullscreen', had);
        else Reflect.deleteProperty(root, 'requestFullscreen');
      }
    };
    // The concrete case: iPhone Safari, no element fullscreen, the video has webkitEnterFullscreen.
    run(false, true, false);
    fc.assert(fc.property(fc.boolean(), fc.boolean(), fc.boolean(), run), { numRuns: 30 });
  });
});

type BarStep = 'enterBar' | 'leaveBar' | 'fill' | 'unfill';

describe('PlayerSurface props (71f11953: in the full window, a pointer resting on the controls held them open for good)', () => {
  it('after the idle wait the controls are hidden unless the pointer rests on the bar of a player in the page', async () => {
    const hidden = (): boolean => {
      const chrome = document.querySelector<HTMLElement>('[data-player-controls]')!;
      return chrome.dataset['shown'] === 'false' || chrome.className.includes('opacity-0');
    };
    // The bar's own button and the full window's Back; either may be faded out when it is pressed.
    const fillButton = (filled: boolean): HTMLElement => screen.getByRole('button', { name: filled ? 'Back' : 'Full window', hidden: true });
    const run = async (steps: BarStep[]) => {
      reset();
      vi.useFakeTimers();
      try {
        render(
          <div data-player-host="">
            <PlayerSurface compact={false} channelPanelAvailable={false} />
          </div>,
        );
        let onBar = false;
        let fill = false;
        for (const step of steps) {
          const bar = screen.getByTestId(fill ? 'cine-foot' : 'overlay-chrome');
          if (step === 'enterBar') {
            fireEvent.pointerEnter(bar);
            onBar = true;
          } else if (step === 'leaveBar') {
            fireEvent.pointerLeave(bar);
            onBar = false;
          } else if (step === 'fill' && !fill) {
            fireEvent.click(fillButton(false));
            fill = true;
            // The bar is gone from under the pointer.
            onBar = false;
          } else if (step === 'unfill' && fill) {
            fireEvent.click(fillButton(true));
            fill = false;
            onBar = false;
          } else continue;
          expect(usePlayerStore.getState().isWindowFilled).toBe(fill);
          await act(async () => {
            await vi.advanceTimersByTimeAsync(3000);
          });
          expect(hidden(), `${steps.join(',')} at ${step}`).toBe(!onBar);
          // At rest on the full window's controls it holds them for longer, but not for good.
          await act(async () => {
            await vi.advanceTimersByTimeAsync(5000);
          });
          expect(hidden(), `${steps.join(',')} long after ${step}`).toBe(!(onBar && !fill));
        }
      } finally {
        vi.useRealTimers();
      }
    };
    // The concrete cases: the pointer on the bar, then a click on Full window; and back out of it.
    await run(['enterBar', 'fill']);
    await run(['enterBar', 'fill', 'enterBar', 'unfill']);
    await fc.assert(fc.asyncProperty(fc.array(fc.constantFrom<BarStep>('enterBar', 'leaveBar', 'fill', 'unfill'), { minLength: 1, maxLength: 6 }), run), { numRuns: 30 });
  });
});
