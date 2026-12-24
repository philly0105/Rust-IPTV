/**
 * P2-RAILS-5: a row of tabs or chips reads no layout while it mounts or while its chips change. Its
 * overflow fade and the reveal of the selected tab wait for a ResizeObserver callback, which comes
 * after the browser's own layout and before paint; a read in the commit forced the new page's layout
 * (search opens on its tabs, a landing's categories arrive after it).
 * jsdom has no layout: the test calls the observers back where the browser would have laid out.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ChipRow } from '../ChipRow';
import { Tabs } from '../Tabs';

const items = ['Top', 'Movies', 'Series', 'Channels', 'Programmes'].map((label) => ({ id: label.toLowerCase(), label }));

let callbacks: { cb: ResizeObserverCallback; targets: Element[] }[] = [];
const original = globalThis.ResizeObserver;
beforeEach(() => {
  callbacks = [];
  globalThis.ResizeObserver = class {
    private entry: { cb: ResizeObserverCallback; targets: Element[] };
    constructor(cb: ResizeObserverCallback) {
      this.entry = { cb, targets: [] };
      callbacks.push(this.entry);
    }
    observe(el: Element) {
      this.entry.targets.push(el);
    }
    unobserve() {}
    disconnect() {
      this.entry.targets = [];
    }
  } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  actEnvironment(true);
  cleanup();
  globalThis.ResizeObserver = original;
});

/** Sets whether React treats this as a test's act() environment (off: updates schedule as in the app). */
function actEnvironment(on: boolean) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = on;
}

/** Every way the row reads the layout, watched. */
function layoutReads() {
  const reads = [
    vi.spyOn(Element.prototype, 'scrollWidth', 'get'),
    vi.spyOn(Element.prototype, 'clientWidth', 'get'),
    vi.spyOn(Element.prototype, 'scrollLeft', 'get'),
    vi.spyOn(Element.prototype, 'getBoundingClientRect'),
  ];
  return () => reads.reduce((n, s) => n + s.mock.calls.length, 0);
}

/** Calls back every observer still watching something, as the browser does after its layout. */
function layOut() {
  for (const o of callbacks) {
    if (o.targets.length > 0) o.cb(o.targets.map((target) => ({ target }) as ResizeObserverEntry), {} as ResizeObserver);
  }
}

describe('P2-RAILS-5: Tabs measure after layout', () => {
  it('mounts on a later tab without reading layout, then fades the hidden edge and brings the tab into view', () => {
    const reads = layoutReads();
    render(<Tabs items={items} value="programmes" onChange={() => {}} label="Kind" />);
    expect(reads()).toBe(0);

    const list = screen.getByRole('tablist');
    let left = 0;
    Object.defineProperty(list, 'scrollWidth', { configurable: true, value: 500 });
    Object.defineProperty(list, 'clientWidth', { configurable: true, value: 300 });
    Object.defineProperty(list, 'scrollLeft', { configurable: true, get: () => left, set: (v: number) => void (left = v) });
    const rect = (l: number, r: number) => ({ left: l, right: r, top: 0, bottom: 40, width: r - l, height: 40, x: l, y: 0, toJSON: () => ({}) }) as DOMRect;
    vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(function (this: Element) {
      if (this === list) return rect(0, 300);
      return this.textContent === 'Programmes' ? rect(380 - left, 460 - left) : rect(0, 0);
    });
    act(() => layOut());
    // The selected tab ends 24 px clear of the right edge's fade; both edges now hide tabs.
    expect(left).toBe(460 - (300 - 24));
    expect(list.style.maskImage).toContain('transparent var(--chip-arrow)');
    expect(list.style.maskImage).toContain('transparent calc(100% - var(--chip-arrow))');
  });

  it("puts the fade on screen in the observer's callback, so the row never shows without it", () => {
    render(<Tabs items={items} value="top" onChange={() => {}} label="Kind" />);
    const list = screen.getByRole('tablist');
    Object.defineProperty(list, 'scrollWidth', { configurable: true, value: 500 });
    Object.defineProperty(list, 'clientWidth', { configurable: true, value: 300 });
    // The callback runs after layout and before paint: the fade is in the DOM when it returns, not
    // in a render a frame after the row first showed.
    actEnvironment(false);
    layOut();
    expect(list.style.maskImage).toContain('transparent calc(100% - var(--chip-arrow))');
  });
});

describe('P2-RAILS-5: chips that arrive after the row', () => {
  const Row = ({ chips }: { chips: string[] }) => (
    <ChipRow data-testid="row">
      {chips.map((c) => (
        <button key={c} type="button">
          {c}
        </button>
      ))}
    </ChipRow>
  );

  it('are read after the layout that places them, not as they are added', async () => {
    const { rerender } = render(<Row chips={['All']} />);
    act(() => layOut());
    const reads = layoutReads();
    rerender(<Row chips={['All', 'Action', 'Drama']} />);
    // The row hears of its new chips in a microtask, before the browser has placed them.
    await act(async () => undefined);
    expect(reads()).toBe(0);

    const row = screen.getByTestId('row');
    Object.defineProperty(row, 'scrollWidth', { configurable: true, value: 500 });
    Object.defineProperty(row, 'clientWidth', { configurable: true, value: 300 });
    act(() => layOut());
    expect(row.style.maskImage).toContain('transparent calc(100% - var(--chip-arrow))');
    expect(document.querySelectorAll('[data-chip-arrow]')).toHaveLength(1);
  });
});

describe('A chip half under the arrow', () => {
  /** A row 300 px wide with one chip that its end cuts, 270 to 350 px along it. */
  function cutChip(): { row: HTMLElement; chip: HTMLElement; left: () => number } {
    render(
      <ChipRow data-testid="row">
        <button type="button">All</button>
        <button type="button">Drama</button>
      </ChipRow>,
    );
    const row = screen.getByTestId('row');
    const chip = screen.getByRole('button', { name: 'Drama' });
    let left = 0;
    Object.defineProperty(row, 'scrollWidth', { configurable: true, value: 500 });
    Object.defineProperty(row, 'clientWidth', { configurable: true, value: 300 });
    Object.defineProperty(row, 'scrollLeft', { configurable: true, get: () => left, set: (v: number) => void (left = v) });
    const box = (l: number, r: number) => ({ left: l, right: r, top: 0, bottom: 40, width: r - l, height: 40, x: l, y: 0, toJSON: () => ({}) }) as DOMRect;
    row.getBoundingClientRect = () => box(0, 300);
    chip.getBoundingClientRect = () => box(270 - left, 350 - left);
    return { row, chip, left: () => left };
  }

  it('comes into view whole when Tab reaches it: the browser leaves what is half in view where it is', () => {
    const { chip, left } = cutChip();
    chip.matches = ((s: string): boolean => s === ':focus-visible') as typeof chip.matches;
    fireEvent.focus(chip);
    expect(left()).toBe(350 - (300 - 24));
  });

  it('stays under the pointer that presses it, or the press would miss it', () => {
    const { chip, left } = cutChip();
    chip.matches = (() => false) as unknown as typeof chip.matches;
    fireEvent.focus(chip);
    expect(left()).toBe(0);
  });
});
