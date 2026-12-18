/**
 * The entrance animation host: it plays a look's Ident once per service per session, only with
 * the setting on and motion allowed; it ends after 1200 ms at the latest, at once on a key or
 * pointer press, or when the Ident calls onDone. The press that skips it does nothing else on the
 * page, the next press acts as usual, and the layer never takes focus.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ServiceId } from '@/api/types';

import type { IdentProps, ServiceTheme } from '../kit';
import { IDENT_MAX_MS, IdentHost } from '../frame/IdentHost';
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
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('IdentHost', () => {
  it('plays once, ends after 1200 ms at the latest, and not again this session', () => {
    const view = render(<IdentHost theme={theme('netflix')} enabled />);
    const layer = screen.getByTestId('ident').parentElement!;
    expect(layer.getAttribute('aria-hidden')).toBe('true');
    expect(layer.hasAttribute('inert')).toBe(true);
    expect(layer.className).toContain('pointer-events-none');
    expect(identPlayed('netflix')).toBe(true);
    act(() => vi.advanceTimersByTime(IDENT_MAX_MS - 1));
    expect(screen.queryByTestId('ident')).not.toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByTestId('ident')).toBeNull();
    view.unmount();
    render(<IdentHost theme={theme('netflix')} enabled />);
    expect(screen.queryByTestId('ident')).toBeNull();
  });

  it('a key or a pointer press ends it at once', () => {
    render(<IdentHost theme={theme('hulu')} enabled />);
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(screen.queryByTestId('ident')).toBeNull();
    cleanup();
    render(<IdentHost theme={theme('peacock')} enabled />);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId('ident')).toBeNull();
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
    const focused = screen.getByRole('button', { name: 'Focused' });
    focused.focus();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Under the pointer' }), { pointerId: 1 });
    expect(document.activeElement).toBe(focused);
    expect(document.querySelector('[inert]')).toBeNull();
  });

  it('ends when the animation says it is done', () => {
    render(<IdentHost theme={theme('showtime')} enabled />);
    act(() => finish?.());
    expect(screen.queryByTestId('ident')).toBeNull();
  });

  it('does not play with the setting off, with reduced motion, or for a look without one', () => {
    render(<IdentHost theme={theme('netflix')} enabled={false} />);
    expect(screen.queryByTestId('ident')).toBeNull();
    expect(identPlayed('netflix')).toBe(false);
    cleanup();
    reduced = true;
    render(<IdentHost theme={theme('netflix')} enabled />);
    expect(screen.queryByTestId('ident')).toBeNull();
    cleanup();
    reduced = false;
    document.documentElement.dataset['reducedMotion'] = 'true';
    render(<IdentHost theme={theme('netflix')} enabled />);
    expect(screen.queryByTestId('ident')).toBeNull();
    cleanup();
    delete document.documentElement.dataset['reducedMotion'];
    render(<IdentHost theme={theme('netflix', false)} enabled />);
    expect(screen.queryByTestId('ident')).toBeNull();
    // Nothing played, so the next open with everything allowed still gets it.
    expect(identPlayed('netflix')).toBe(false);
  });

  it('waits for the look, and a switch mid-animation ends it', () => {
    const view = render(<IdentHost theme={null} enabled />);
    expect(screen.queryByTestId('ident')).toBeNull();
    view.rerender(<IdentHost theme={theme('netflix')} enabled />);
    expect(screen.getByTestId('ident').textContent).toBe('netflix');
    view.rerender(<IdentHost theme={theme('hulu', false)} enabled />);
    expect(screen.queryByTestId('ident')).toBeNull();
  });

  it('never takes focus', () => {
    const button = document.createElement('button');
    document.body.append(button);
    button.focus();
    render(<IdentHost theme={theme('viaplay')} enabled />);
    expect(document.activeElement).toBe(button);
    button.remove();
  });
});
