/**
 * The entrance animation host: it plays a look's Ident once per service per session, only with
 * the setting on and motion allowed; it ends after 1200 ms at the latest, at once on a key or
 * pointer press, or when the Ident calls onDone; and it never takes focus or a press.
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

  it('a key or a pointer press ends it at once, and the press still reaches the page', () => {
    const onKey = vi.fn();
    window.addEventListener('keydown', onKey);
    render(<IdentHost theme={theme('hulu')} enabled />);
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(screen.queryByTestId('ident')).toBeNull();
    expect(onKey).toHaveBeenCalledTimes(1);
    window.removeEventListener('keydown', onKey);
    cleanup();
    render(<IdentHost theme={theme('peacock')} enabled />);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId('ident')).toBeNull();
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
