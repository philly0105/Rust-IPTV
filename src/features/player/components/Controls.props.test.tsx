import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';

import '@/i18n';

vi.mock('@/api/transport', () => ({
  rpc: vi.fn(() => Promise.reject(new Error('offline'))),
  isDesktop: false,
  proxiedUrl: (s: { url: string }) => s.url,
}));

const { usePlayerStore, __resetPlayerForTests } = await import('../store');
const { resetMedia, useMediaStore } = await import('../media');
const { Controls } = await import('./Controls');

// The Sync property renders the whole bar and opens its menu each run.
vi.setConfig({ testTimeout: 60_000 });

afterEach(() => {
  cleanup();
  __resetPlayerForTests();
  resetMedia();
});

type During = { kind: 'blur' } | { kind: 'leave' } | { kind: 'move' } | { kind: 'change'; value: number };
type End = 'pointerup' | 'pointercancel' | 'mouseup' | 'blur';

const during: fc.Arbitrary<During> = fc.oneof(
  fc.constant({ kind: 'blur' as const }),
  fc.constant({ kind: 'leave' as const }),
  fc.constant({ kind: 'move' as const }),
  fc.integer({ min: 0, max: 100 }).map((value) => ({ kind: 'change' as const, value })),
);
const end: fc.Arbitrary<End> = fc.constantFrom('pointerup', 'pointercancel', 'mouseup', 'blur');

describe('VolumeControl props (b124daba: the volume slider folded away mid-drag once the pointer left it)', () => {
  it('after a primary press on the slider it stays out through blur, leave and changes, until the first window end event', () => {
    const run = (steps: During[], ending: End) => {
      cleanup();
      __resetPlayerForTests();
      act(() =>
        usePlayerStore.setState({
          source: { url: 'http://v/movie.mp4', kind: 'direct', title: 'Movie', isLive: false, isRadio: false },
          status: 'playing',
          positionSeconds: 10,
          durationSeconds: 600,
          volume: 0.42,
          muted: false,
        }),
      );
      const onDragChange = vi.fn();
      render(<Controls variant="dock" visible onVolumeDragChange={onDragChange} />);
      const slider = screen.getByRole('slider', { name: 'Volume' }) as HTMLInputElement;
      const group = slider.closest('[data-vol]')!;
      fireEvent.pointerDown(slider, { button: 0, pointerId: 7 });
      for (const s of steps) {
        if (s.kind === 'blur') fireEvent.blur(slider);
        else if (s.kind === 'leave') fireEvent.pointerLeave(group);
        else if (s.kind === 'move') fireEvent.pointerMove(window, { pointerId: 7 });
        else {
          fireEvent.change(slider, { target: { value: String(s.value) } });
          expect(usePlayerStore.getState().volume).toBeCloseTo(s.value / 100);
        }
        expect(group.hasAttribute('data-dragging')).toBe(true);
      }
      expect(onDragChange.mock.calls).toEqual([[true]]);
      if (ending === 'blur') fireEvent.blur(window);
      else fireEvent[ending === 'pointerup' ? 'pointerUp' : ending === 'pointercancel' ? 'pointerCancel' : 'mouseUp'](window, { pointerId: 7 });
      expect(group.hasAttribute('data-dragging')).toBe(false);
      expect(onDragChange.mock.calls).toEqual([[true], [false]]);
    };
    // The concrete case: press, the slider loses focus and the pointer leaves, then release outside.
    run([{ kind: 'blur' }, { kind: 'leave' }, { kind: 'change', value: 62 }], 'pointerup');
    fc.assert(fc.property(fc.array(during, { maxLength: 6 }), end, run), { numRuns: 50 });
  });
});

describe('Controls Sync row props (fccbf5c9: the options menu offered Sync with nothing in it to change, and the browser showed an audio row it cannot use)', () => {
  it('in the browser, the Sync row is there exactly while the stream has subtitle tracks, and opens on the subtitle row only', () => {
    const run = (counts: number[]) => {
      cleanup();
      __resetPlayerForTests();
      resetMedia();
      act(() => {
        usePlayerStore.setState({
          source: { url: 'http://v/movie.mp4', kind: 'direct', title: 'Movie', isLive: false, isRadio: false },
          status: 'playing',
          positionSeconds: 10,
          durationSeconds: 600,
        });
        useMediaStore.setState({ commands: { setQuality: vi.fn(), setAudio: vi.fn(), setText: vi.fn(), setRate: vi.fn(), togglePip: vi.fn(), retry: vi.fn() } });
      });
      render(<Controls variant="dock" visible />);
      fireEvent.click(screen.getByRole('button', { name: 'Playback options' }));
      for (const n of counts) {
        act(() => {
          const text = Array.from({ length: n }, (_, i) => ({ id: String(i), label: `Track ${i}`, selected: i === 0 }));
          useMediaStore.setState({ tracks: { ...useMediaStore.getState().tracks, text } });
        });
        const row = screen.queryByRole('menuitem', { name: /^sync/i });
        expect(row !== null, `${n} subtitle tracks`).toBe(n > 0);
      }
      if (counts.at(-1)! > 0) {
        fireEvent.click(screen.getByRole('menuitem', { name: /^sync/i }));
        expect(screen.getByTestId('sync-sub')).toBeTruthy();
        expect(screen.queryByTestId('sync-audio')).toBeNull();
      }
      useMediaStore.setState({ commands: null });
    };
    // The concrete case: a movie with no subtitles, then a subtitle file loaded.
    run([0, 1]);
    fc.assert(fc.property(fc.array(fc.integer({ min: 0, max: 3 }), { minLength: 1, maxLength: 5 }), run), { numRuns: 20 });
  });
});
