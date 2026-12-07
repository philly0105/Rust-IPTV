import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import fc from 'fast-check';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import '@/i18n';
import type { ItemRef } from '@/api/types';

import { installDomStubs, rpcMock } from '../test/harness';

vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<typeof import('@/api/transport')>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  isDesktop: false,
}));

const { queryClient } = await import('@/api/query');
const { HERO_SWIPE_PX, HeroCarousel, swipeStep } = await import('./HeroCarousel');
type HeroSlide = import('./heroSlides').HeroSlide;

const movie = (id: string): ItemRef => ({ sourceId: 's1', contentType: 'movie', itemId: id });
const SLIDES: HeroSlide[] = ['a', 'b', 'c'].map((id) => ({ key: `s1|movie|${id}`, kind: 'new', ref: movie(id), title: `Title ${id}` }));

beforeAll(installDomStubs);
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

interface Gesture {
  dx: number;
  dy: number;
  type: 'touch' | 'pen' | 'mouse';
  /** Pressed and lifted on Play, whose click then follows the lift. */
  onPlay: boolean;
}

const gesture: fc.Arbitrary<Gesture> = fc.record({
  dx: fc.integer({ min: -300, max: 300 }),
  dy: fc.integer({ min: -200, max: 200 }),
  type: fc.constantFrom<Gesture['type']>('touch', 'pen', 'mouse'),
  onPlay: fc.boolean(),
});

describe('HeroCarousel props (01fef3a5: phones had no usable way to change the hero slide)', () => {
  it('a mostly sideways touch or pen swipe past the threshold turns the slide one step, anything else does not; its click is not a press of Play', () => {
    const run = (gestures: Gesture[]) => {
      cleanup();
      vi.useFakeTimers();
      queryClient.clear();
      const onPlay = vi.fn();
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <HeroCarousel slides={SLIDES} sourceName={() => 'Home IPTV'} canPlay={() => true} onPlay={onPlay} dwellMs={3_600_000} />
          </MemoryRouter>
        </QueryClientProvider>,
      );
      const hero = screen.getByTestId('dashboard-hero');
      let index = 0;
      let plays = 0;
      for (const g of gestures) {
        const target = g.onPlay ? within(screen.getByTestId('hero-slide')).getByRole('button', { name: 'Play' }) : hero;
        fireEvent.pointerDown(target, { pointerId: 1, pointerType: g.type, isPrimary: true, clientX: 400, clientY: 200 });
        fireEvent.pointerUp(target, { pointerId: 1, pointerType: g.type, isPrimary: true, clientX: 400 + g.dx, clientY: 200 + g.dy });
        const swiped = g.type !== 'mouse' && Math.abs(g.dx) >= HERO_SWIPE_PX && Math.abs(g.dx) >= Math.abs(g.dy) * 1.5;
        if (swiped) index = (index + (g.dx < 0 ? 1 : SLIDES.length - 1)) % SLIDES.length;
        if (g.onPlay) {
          fireEvent.click(target);
          if (!swiped) plays++;
        }
        expect(screen.getByRole('tab', { selected: true }).getAttribute('aria-label')).toBe(SLIDES[index]!.title);
        expect(onPlay).toHaveBeenCalledTimes(plays);
        // The next gesture comes well after this one's lift.
        act(() => void vi.advanceTimersByTime(1000));
      }
    };
    // The concrete case: a swipe to the left that ends on Play shows the next slide and plays nothing.
    run([{ dx: -150, dy: 0, type: 'touch', onPlay: true }]);
    fc.assert(fc.property(fc.array(gesture, { minLength: 1, maxLength: 6 }), run), { numRuns: 60 });
  });

  it('a swipe steps the other way round in RTL', () => {
    fc.assert(
      fc.property(fc.integer({ min: -400, max: 400 }), fc.integer({ min: -400, max: 400 }), (dx, dy) => {
        expect(swipeStep(dx, dy, true)).toBe(-swipeStep(dx, dy, false) || 0);
        expect(swipeStep(-dx, dy, true)).toBe(swipeStep(dx, dy, false));
      }),
    );
  });
});
