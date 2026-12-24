/** The bar's step (barFit): it fits at the step it settles on, and stays there. */

import { act, cleanup, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BAR_TIGHTEST, useBarFit } from '../barFit';

/** What the browser would lay out: ten pixels a letter, in a bar as wide as the window. */
let windowWidth = 0;
let measure: () => void = () => undefined;

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        measure = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return (this.textContent ?? '').length * 10;
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => windowWidth);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A bar that drops words by step, as TopBar does. */
function Bar() {
  const ref = useRef<HTMLElement>(null);
  const fit = useBarFit(ref, 'en');
  return (
    <header ref={ref} data-testid="bar" data-fit={fit}>
      <div data-bar="">App</div>
      <nav data-bar="">{fit < BAR_TIGHTEST ? 'Home Live Guide' : 'H L G'}</nav>
      <div data-bar="">{fit < 2 ? 'Sources and settings' : 'S'}</div>
    </header>
  );
}

const resizeTo = (width: number) => {
  windowWidth = width;
  act(() => measure());
};
const step = () => Number(screen.getByTestId('bar').dataset['fit']);

describe('useBarFit', () => {
  it('writes everything out where it fits, and drops words where it does not', () => {
    render(<Bar />);
    resizeTo(600);
    expect(step()).toBe(0);
    resizeTo(300);
    expect(step()).toBe(2);
    resizeTo(120);
    expect(step()).toBe(BAR_TIGHTEST);
  });

  it('moves the places off the middle before it drops a word', () => {
    render(<Bar />);
    // All three take 380 pixels; with the places exactly in the middle it would be 550.
    resizeTo(380);
    expect(step()).toBe(0);
    resizeTo(379);
    expect(step()).toBe(2);
  });

  it('measured again at the same width, it keeps its step: the words it took out still count', () => {
    render(<Bar />);
    resizeTo(300);
    resizeTo(300);
    expect(step()).toBe(2);
    expect(screen.getByTestId('bar').textContent).not.toContain('Sources');
  });

  it('gives the words back when there is room again', () => {
    render(<Bar />);
    resizeTo(120);
    resizeTo(600);
    expect(step()).toBe(0);
    expect(screen.getByTestId('bar').textContent).toContain('Sources and settings');
  });
});
