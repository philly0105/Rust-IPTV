import { act, cleanup, render } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import '@/i18n';

vi.mock('@/api/transport', () => ({
  rpc: vi.fn(() => Promise.reject(new Error('offline'))),
  isDesktop: false,
  proxiedUrl: (s: { url: string }) => s.url,
}));
vi.mock('./parentalHook', () => ({ ensurePlaybackAllowed: async () => true }));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined }));

const { usePlayerStore, __resetPlayerForTests } = await import('./store');
const { resetMedia } = await import('./media');
const { usePipStore } = await import('./pip');
const { usePlaybackShortcuts } = await import('./usePlaybackShortcuts');
const { shortcutRegistry } = await import('@/shell/shortcuts');

const vod = { url: 'http://h/m.mp4', kind: 'direct' as const, title: 'Movie', isLive: false, isRadio: false };

function Shortcuts() {
  usePlaybackShortcuts({ channelPanelAvailable: false });
  return null;
}

beforeEach(() => {
  __resetPlayerForTests();
  resetMedia();
});

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  usePipStore.setState({ active: false });
  shortcutRegistry.reset();
  __resetPlayerForTests();
  resetMedia();
});

const PAGE_KEYS = [' ', 'ArrowLeft', 'ArrowRight'] as const;
const PLAYER_ZONES = ['data-player-mini', 'data-player-host', 'data-pip-layer'] as const;

describe('playback page keys props (354cf684: F-PLAYBACK-KEYS, Space and the arrows drove the mini player instead of the page)', () => {
  it('Space and the arrows act on the player only when it is staged, fullscreen, window-filled, in PiP or focused', () => {
    const run = (
      key: (typeof PAGE_KEYS)[number],
      state: { dock: 'mini' | 'stage'; isFullscreen: boolean; isWindowFilled: boolean; pip: boolean },
      zone: (typeof PLAYER_ZONES)[number] | null,
    ) => {
      cleanup();
      shortcutRegistry.reset();
      document.body.replaceChildren();
      act(() =>
        usePlayerStore.setState({
          source: vod,
          mode: 'inline',
          status: 'playing',
          dock: state.dock,
          isFullscreen: state.isFullscreen,
          isWindowFilled: state.isWindowFilled,
          positionSeconds: 100,
          durationSeconds: 600,
        }),
      );
      act(() => usePipStore.setState({ active: state.pip }));
      render(<Shortcuts />);
      const target = document.createElement('div');
      if (zone) {
        const host = document.createElement('div');
        host.setAttribute(zone, '');
        host.appendChild(target);
        document.body.appendChild(host);
      } else {
        document.body.appendChild(target);
      }
      const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      act(() => {
        target.dispatchEvent(e);
      });
      const owns = state.dock === 'stage' || state.isFullscreen || state.isWindowFilled || state.pip || zone !== null;
      expect(e.defaultPrevented).toBe(owns);
    };
    // The concrete case: Space on a page with only the mini dock showing paused playback instead of scrolling.
    run(' ', { dock: 'mini', isFullscreen: false, isWindowFilled: false, pip: false }, null);
    fc.assert(
      fc.property(
        fc.constantFrom(...PAGE_KEYS),
        fc.record({ dock: fc.constantFrom('mini' as const, 'stage' as const), isFullscreen: fc.boolean(), isWindowFilled: fc.boolean(), pip: fc.boolean() }),
        fc.option(fc.constantFrom(...PLAYER_ZONES), { nil: null }),
        run,
      ),
      { numRuns: 60 },
    );
  });
});
