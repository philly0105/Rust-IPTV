/**
 * The entrance animation host: it plays a look's Ident once per service per session, only with
 * the setting on and motion allowed, and only once the look is on screen and settled (a cover in
 * the look's colours holds the place until then). It ends after 1200 ms at the latest, counted
 * from its first frame, at once on a key or pointer press, or when the Ident calls onDone. The
 * press that skips it does nothing else on the page, the next press acts as usual, and the layer
 * never takes focus. A look that arrives late still plays in full; one that failed plays nothing.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ServiceId } from '@/api/types';

import { ARM_MAX_MS, IDENT_MAX_MS, IdentHost, IdentLayer, whenSettled } from '../frame/IdentHost';
import { loadServiceTheme, type IdentProps, type ServiceTheme } from '../kit';
import { setLookLoadersForTest } from '../kit/loader/load';
import { identPlayed } from '../nav';

let reduced = false;
let finish: (() => void) | null = null;

function Ident({ brand, onDone }: IdentProps) {
  finish = onDone;
  return <div data-testid="ident">{brand.name}</div>;
}

function theme(id: ServiceId, withIdent = true): ServiceTheme {
  return {
    id,
    brand: { id, name: id, color: '#e50914', ink: '#ffffff', Wordmark: () => null },
    layout: { topBar: 'overlay', navAlign: 'start', hero: 'billboard', card: 'poster', continueCard: 'landscape', topRow: 'plain', caption: 'always' },
    motion: { cardHover: 'lift', heroChange: 'fade', heroDrift: false },
    ...(withIdent ? { Ident } : {}),
  };
}

const FRAME_MS = 16;
const layer = () => document.querySelector<HTMLElement>('[data-streaming-ident]');
const stage = () => layer()?.dataset['stage'] ?? null;

/** Frames pass while the look settles on screen (three on-time frames); the animation mounts. */
function settle() {
  act(() => vi.advanceTimersByTime(FRAME_MS * 4));
}
/** Settles, then lets the animation's first frame pass, from which its limit counts. */
function playIn() {
  settle();
  act(() => vi.advanceTimersByTime(FRAME_MS));
}

beforeEach(() => {
  reduced = false;
  finish = null;
  sessionStorage.clear();
  delete document.documentElement.dataset['reducedMotion'];
  window.matchMedia = ((query: string) => ({
    matches: reduced && query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'Date'] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('IdentHost', () => {
  it('plays once, ends after 1200 ms at the latest, and not again this session', () => {
    const view = render(<IdentHost theme={theme('netflix')} enabled />);
    playIn();
    const shown = screen.getByTestId('ident').parentElement!;
    expect(shown.getAttribute('aria-hidden')).toBe('true');
    expect(shown.hasAttribute('inert')).toBe(true);
    expect(shown.className).toContain('pointer-events-none');
    expect(identPlayed('netflix')).toBe(true);
    act(() => vi.advanceTimersByTime(IDENT_MAX_MS - 1));
    expect(screen.queryByTestId('ident')).not.toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByTestId('ident')).toBeNull();
    view.unmount();
    render(<IdentHost theme={theme('netflix')} enabled />);
    playIn();
    expect(layer()).toBeNull();
  });

  it('holds a cover in the look colours until the look has settled on screen, and only then plays and marks it', () => {
    render(<IdentHost theme={theme('netflix')} enabled />);
    // Up in the same render as the look, so neither the page nor a half-styled frame shows first.
    expect(stage()).toBe('arming');
    expect(layer()!.firstElementChild!.className).toContain('bg-bg');
    expect(screen.queryByTestId('ident')).toBeNull();
    expect(identPlayed('netflix')).toBe(false);
    settle();
    expect(stage()).toBe('playing');
    expect(screen.getByTestId('ident')).toBeTruthy();
    act(() => vi.advanceTimersByTime(FRAME_MS));
    expect(identPlayed('netflix')).toBe(true);
  });

  it('a look that arrives late still plays in full: the limit counts from its first frame', () => {
    const view = render(<IdentHost theme={null} enabled />);
    // A busy machine: the look takes about 2.5 s (a whole number of frames), longer than the whole animation.
    act(() => vi.advanceTimersByTime(FRAME_MS * 156));
    expect(layer()).toBeNull();
    expect(identPlayed('netflix')).toBe(false);
    view.rerender(<IdentHost theme={theme('netflix')} enabled />);
    playIn();
    act(() => vi.advanceTimersByTime(IDENT_MAX_MS - 1));
    expect(screen.queryByTestId('ident')).not.toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByTestId('ident')).toBeNull();
  });

  it('a key or a pointer press ends it at once', () => {
    render(<IdentHost theme={theme('hulu')} enabled />);
    playIn();
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(screen.queryByTestId('ident')).toBeNull();
    cleanup();
    render(<IdentHost theme={theme('peacock')} enabled />);
    playIn();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId('ident')).toBeNull();
  });

  it('a press under the cover ends the wait, plays nothing and marks nothing', () => {
    const keys = vi.fn();
    render(
      <div onKeyDown={(e) => keys(e.key)}>
        <button type="button">A card</button>
        <IdentHost theme={theme('hulu')} enabled />
      </div>,
    );
    expect(stage()).toBe('arming');
    fireEvent.keyDown(screen.getByRole('button', { name: 'A card' }), { key: 'Escape', code: 'Escape' });
    expect(layer()).toBeNull();
    expect(keys).not.toHaveBeenCalled();
    settle();
    expect(layer()).toBeNull();
    // Nobody saw it: the next visit this session plays it.
    expect(identPlayed('hulu')).toBe(false);
  });

  it('a click that skips it does not also open the card under the pointer; the next click does', () => {
    const open = vi.fn();
    const pressed = vi.fn();
    render(
      <>
        <button type="button" onClick={open} onPointerDown={pressed} onPointerUp={pressed}>
          A card
        </button>
        <IdentHost theme={theme('disney-plus')} enabled />
      </>,
    );
    playIn();
    const card = screen.getByRole('button', { name: 'A card' });
    const down = fireEvent.pointerDown(card, { pointerId: 1 });
    expect(screen.queryByTestId('ident')).toBeNull();
    // Cancelled, so the browser derives no mousedown from it and focus stays put.
    expect(down).toBe(false);
    fireEvent.mouseDown(card);
    fireEvent.pointerUp(card, { pointerId: 1 });
    fireEvent.mouseUp(card);
    const click = fireEvent.click(card);
    expect(click).toBe(false);
    expect(open).not.toHaveBeenCalled();
    expect(pressed).not.toHaveBeenCalled();

    fireEvent.pointerDown(card, { pointerId: 1 });
    fireEvent.pointerUp(card, { pointerId: 1 });
    fireEvent.click(card);
    expect(open).toHaveBeenCalledTimes(1);
    expect(pressed).toHaveBeenCalledTimes(2);
  });

  it('a key that skips it does not also act, held or released; the next key does', () => {
    const keys = vi.fn();
    render(
      <div onKeyDown={(e) => keys(`down ${e.key}`)} onKeyUp={(e) => keys(`up ${e.key}`)}>
        <button type="button">A card</button>
        <IdentHost theme={theme('hbo-max')} enabled />
      </div>,
    );
    playIn();
    const card = screen.getByRole('button', { name: 'A card' });
    expect(fireEvent.keyDown(card, { key: 'Enter', code: 'Enter' })).toBe(false);
    expect(screen.queryByTestId('ident')).toBeNull();
    fireEvent.keyDown(card, { key: 'Enter', code: 'Enter', repeat: true });
    expect(fireEvent.keyUp(card, { key: 'Enter', code: 'Enter' })).toBe(false);
    expect(keys).not.toHaveBeenCalled();

    expect(fireEvent.keyDown(card, { key: 'Enter', code: 'Enter' })).toBe(true);
    fireEvent.keyUp(card, { key: 'Enter', code: 'Enter' });
    expect(keys.mock.calls.map(([k]) => k)).toEqual(['down Enter', 'up Enter']);
  });

  it('holds back only that one press: a press that never finishes leaves the next one alone', () => {
    const open = vi.fn();
    render(
      <>
        <button type="button" onClick={open}>
          A card
        </button>
        <IdentHost theme={theme('paramount-plus')} enabled />
      </>,
    );
    playIn();
    const card = screen.getByRole('button', { name: 'A card' });
    // A drag off the window: no click ever comes for the skipping press.
    fireEvent.pointerDown(card, { pointerId: 3 });
    act(() => vi.advanceTimersByTime(2000));
    fireEvent.click(card);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('keeps focus where it was through a skipping press', () => {
    render(
      <>
        <button type="button">Focused</button>
        <button type="button">Under the pointer</button>
        <IdentHost theme={theme('crunchyroll')} enabled />
      </>,
    );
    playIn();
    const focused = screen.getByRole('button', { name: 'Focused' });
    focused.focus();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Under the pointer' }), { pointerId: 1 });
    expect(document.activeElement).toBe(focused);
    expect(document.querySelector('[inert]')).toBeNull();
  });

  it('ends when the animation says it is done', () => {
    render(<IdentHost theme={theme('showtime')} enabled />);
    playIn();
    act(() => finish?.());
    expect(screen.queryByTestId('ident')).toBeNull();
  });

  it('does not play with the setting off, with reduced motion, or for a look without one', () => {
    render(<IdentHost theme={theme('netflix')} enabled={false} />);
    playIn();
    expect(layer()).toBeNull();
    expect(identPlayed('netflix')).toBe(false);
    cleanup();
    reduced = true;
    render(<IdentHost theme={theme('netflix')} enabled />);
    playIn();
    expect(layer()).toBeNull();
    cleanup();
    reduced = false;
    document.documentElement.dataset['reducedMotion'] = 'true';
    render(<IdentHost theme={theme('netflix')} enabled />);
    playIn();
    expect(layer()).toBeNull();
    cleanup();
    delete document.documentElement.dataset['reducedMotion'];
    render(<IdentHost theme={theme('netflix', false)} enabled />);
    playIn();
    expect(layer()).toBeNull();
    // Nothing played, so the next open with everything allowed still gets it.
    expect(identPlayed('netflix')).toBe(false);
  });

  it('plays nothing for a look that failed to load, and leaves the page alone', async () => {
    const restore = setLookLoadersForTest({ viaplay: () => Promise.reject(new Error('chunk failed')) }, async () => ({
      referenceTheme: (brand: ServiceTheme['brand']) => ({ ...theme('viaplay'), brand }),
    }));
    try {
      // Even a reference look that carried an animation would not play it: it is not the service's own.
      const fallback = await loadServiceTheme('viaplay');
      const keys = vi.fn();
      render(
        <div onKeyDown={() => keys()}>
          <button type="button">A card</button>
          <IdentHost theme={fallback} enabled />
        </div>,
      );
      expect(layer()).toBeNull();
      playIn();
      expect(layer()).toBeNull();
      fireEvent.keyDown(screen.getByRole('button', { name: 'A card' }), { key: 'Enter' });
      expect(keys).toHaveBeenCalledTimes(1);
      expect(identPlayed('viaplay')).toBe(false);
    } finally {
      restore();
    }
  });

  it('waits for the look, and a switch mid-animation ends it without a replay on the way back', () => {
    const view = render(<IdentHost theme={null} enabled />);
    expect(layer()).toBeNull();
    view.rerender(<IdentHost theme={theme('netflix')} enabled />);
    playIn();
    expect(screen.getByTestId('ident').textContent).toBe('netflix');
    view.rerender(<IdentHost theme={theme('hulu', false)} enabled />);
    expect(layer()).toBeNull();
    view.rerender(<IdentHost theme={theme('netflix')} enabled />);
    playIn();
    expect(layer()).toBeNull();
  });

  it('never takes focus', () => {
    const button = document.createElement('button');
    document.body.append(button);
    button.focus();
    render(<IdentHost theme={theme('viaplay')} enabled />);
    playIn();
    expect(document.activeElement).toBe(button);
    button.remove();
  });
});

describe('whenSettled', () => {
  /** A hand-driven frame clock: each call runs the frames waiting at that moment. */
  function frames() {
    const queue: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => queue.push(cb));
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    return (at: number) => {
      for (const cb of queue.splice(0)) cb(at);
    };
  }

  it('waits for two frames in a row on time after a stall', () => {
    const frame = frames();
    const ready = vi.fn();
    whenSettled(ready);
    // The page underneath renders: frames come 400 ms apart.
    frame(0);
    frame(400);
    frame(800);
    frame(1200);
    expect(ready).not.toHaveBeenCalled();
    frame(1216);
    expect(ready).not.toHaveBeenCalled();
    frame(1232);
    expect(ready).toHaveBeenCalledTimes(1);
  });

  it('stops waiting after ARM_MAX_MS on a machine that never settles, but not while the window is hidden', () => {
    frames();
    const ready = vi.fn();
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    whenSettled(ready);
    act(() => vi.advanceTimersByTime(ARM_MAX_MS + 1000));
    expect(ready).not.toHaveBeenCalled();
    hidden.mockReturnValue('visible');
    act(() => vi.advanceTimersByTime(300));
    expect(ready).toHaveBeenCalledTimes(1);
  });

  it('can be called off', () => {
    const frame = frames();
    const ready = vi.fn();
    const cancel = whenSettled(ready);
    frame(0);
    cancel();
    frame(16);
    frame(32);
    act(() => vi.advanceTimersByTime(ARM_MAX_MS * 2));
    expect(ready).not.toHaveBeenCalled();
  });
});

describe('IdentLayer', () => {
  it('fills a stage box in the gallery and the window in the frame, the same layer either way', () => {
    const brand = theme('netflix').brand;
    const view = render(<IdentLayer service="netflix" brand={brand} Ident={Ident} onDone={() => {}} fit="stage" />);
    expect(layer()!.className).toContain('absolute');
    expect(layer()!.className).not.toContain('fixed');
    expect(screen.getByTestId('ident').textContent).toBe('netflix');
    view.rerender(<IdentLayer service="netflix" brand={brand} Ident={Ident} onDone={() => {}} />);
    expect(layer()!.className).toContain('fixed');
    expect(layer()!.getAttribute('aria-hidden')).toBe('true');
  });
});
