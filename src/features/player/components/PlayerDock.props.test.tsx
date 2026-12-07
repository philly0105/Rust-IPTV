import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import '@/i18n';

vi.mock('@/api/transport', () => ({
  rpc: vi.fn(() => Promise.reject(new Error('offline'))),
  isDesktop: false,
  proxiedUrl: (s: { url: string }) => s.url,
}));
vi.mock('../parentalHook', () => ({ ensurePlaybackAllowed: async () => true }));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined }));
vi.mock('./InlinePlayer', () => ({ InlinePlayer: () => null }));

const { usePlayerStore, __resetPlayerForTests } = await import('../store');
const { resetMedia } = await import('../media');
const { PlayerDock } = await import('./PlayerDock');

const POS_KEY = 'player.mini.pos';
const MARGIN = 16;
const vod = { url: 'http://h/m.mp4', kind: 'direct' as const, title: 'Movie', isLive: false, isRadio: false };

beforeEach(() => {
  __resetPlayerForTests();
  resetMedia();
});

afterEach(() => {
  cleanup();
  document.documentElement.dir = 'ltr';
  localStorage.removeItem(POS_KEY);
  __resetPlayerForTests();
  resetMedia();
});

describe('PlayerDock props (3aaab01d: F-RTL, the mini player moved against the arrow keys in right-to-left layouts)', () => {
  it('an arrow key moves the docked frame that way on screen, or leaves it at the edge, in both directions', () => {
    const run = (dir: 'ltr' | 'rtl', start: number, presses: { key: 'ArrowLeft' | 'ArrowRight'; shift: boolean }[]) => {
      cleanup();
      document.documentElement.dir = dir;
      localStorage.setItem(POS_KEY, JSON.stringify({ end: start, bottom: 30 }));
      act(() => usePlayerStore.setState({ source: vod as never, mode: 'inline', status: 'playing', dock: 'mini' }));
      render(<PlayerDock />);
      const handle = screen.getByRole('button', { name: 'Drag to move the player' });
      // jsdom lays nothing out, so the frame is 0 wide: the inline-end offset runs from MARGIN to this.
      const maxEnd = window.innerWidth - MARGIN;
      // Where the frame's left edge sits on screen.
      const screenX = (end: number) => (dir === 'rtl' ? end : window.innerWidth - end);
      let end = Math.min(maxEnd, Math.max(MARGIN, start));
      for (const p of presses) {
        fireEvent.keyDown(handle, { key: p.key, shiftKey: p.shift });
        const next = (JSON.parse(localStorage.getItem(POS_KEY) ?? 'null') as { end: number }).end;
        const moved = Math.sign(screenX(next) - screenX(end));
        const want = p.key === 'ArrowLeft' ? -1 : 1;
        if (moved === 0) expect([MARGIN, maxEnd]).toContain(next);
        else expect(moved).toBe(want);
        end = next;
      }
    };
    // The concrete case: in Arabic, Arrow Left moved the frame docked bottom-left to the right.
    run('rtl', 40, [{ key: 'ArrowLeft', shift: false }]);
    fc.assert(
      fc.property(
        fc.constantFrom('ltr' as const, 'rtl' as const),
        fc.integer({ min: MARGIN, max: 600 }),
        fc.array(fc.record({ key: fc.constantFrom('ArrowLeft' as const, 'ArrowRight' as const), shift: fc.boolean() }), { minLength: 1, maxLength: 6 }),
        run,
      ),
      { numRuns: 40 },
    );
  });
});
