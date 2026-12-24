/**
 * Lists and grids that are part of the page instead of a box that scrolls by itself (pageScroll.ts,
 * `scroll="page"` of VirtualGrid and VirtualList): one scrollbar for the picture, the tools and the
 * titles; the cursor brought on screen clear of what sticks to the top; only the rows near the window
 * in the page; and Up from the first row out of the list.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState, type ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { scrollerOf, usePageScroll, VirtualGrid, VirtualList, type PageScroll } from '..';
import { OPEN_REST_MS } from '../openRow';

/** Where the list begins in the page, and the window it is seen through. */
const HEAD = 500;
const VIEW = 800;
const STUCK = 120;
let observers: (() => void)[] = [];
let head = HEAD;

beforeAll(() => {
  globalThis.ResizeObserver = class {
    constructor(cb: () => void) {
      observers.push(cb);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  window.matchMedia ??= ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as never;
  const page = (el: Element) => el.closest<HTMLElement>('[data-shell-outlet]') ?? document.querySelector<HTMLElement>('[data-shell-outlet]');
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const scrolled = page(this)?.scrollTop ?? 0;
    const top = this.matches('[data-shell-outlet]') ? 0 : head - scrolled;
    const [width, height] = this.matches('[data-open-art]') ? [180, 270] : [1000, 100];
    return { left: 0, top, width, height, right: width, bottom: top + height, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
  };
  // jsdom guesses :focus-visible from earlier events: here every focus is the keyboard's.
  const matches = Element.prototype.matches;
  Element.prototype.matches = function (this: Element, sel: string) {
    return sel === ':focus-visible' ? document.activeElement === this : matches.call(this, sel);
  } as typeof matches;
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => VIEW });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => VIEW });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 1000 });
});
beforeEach(() => {
  observers = [];
  head = HEAD;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function Page({ children }: { children: ReactNode }) {
  return (
    <main data-shell-outlet="" style={{ scrollPaddingTop: STUCK }}>
      <header>a picture and some tools</header>
      {children}
    </main>
  );
}
const main = () => document.querySelector<HTMLElement>('[data-shell-outlet]')!;

describe('scrollerOf', () => {
  it('is the page, else the nearest box that scrolls', () => {
    render(
      <>
        <Page>
          <div style={{ overflowY: 'auto' }}>
            <p>in the page</p>
          </div>
        </Page>
        <div data-testid="box" style={{ overflowY: 'scroll' }}>
          <p>in a dialog</p>
        </div>
      </>,
    );
    expect(scrollerOf(screen.getByText('in the page'))).toBe(main());
    expect(scrollerOf(screen.getByText('in a dialog'))).toBe(screen.getByTestId('box'));
  });
});

describe('usePageScroll', () => {
  let scroll: PageScroll;
  function List({ enabled = true }: { enabled?: boolean }) {
    const ref = useRef<HTMLDivElement>(null);
    scroll = usePageScroll(ref, enabled);
    return <div ref={ref}>list</div>;
  }

  it('knows how far down the page the list begins, also once what stands above it changes', () => {
    render(
      <Page>
        <List />
      </Page>,
    );
    expect(scroll.scroller()).toBe(main());
    expect(scroll.margin).toBe(HEAD);
    // The page scrolled: the list begins where it began.
    main().scrollTop = 300;
    act(() => observers.forEach((cb) => cb()));
    expect(scroll.margin).toBe(HEAD);
    head = 640;
    act(() => observers.forEach((cb) => cb()));
    expect(scroll.margin).toBe(640);
  });

  it('brings a stretch of the list on screen, clear of what sticks to the top, and no further', () => {
    render(
      <Page>
        <List />
      </Page>,
    );
    main().scrollTop = 1000;
    // Seen already: from 1120 (under the tools) to 1800 in the page.
    scroll.reveal(700, 900);
    expect(main().scrollTop).toBe(1000);
    scroll.reveal(400, 600);
    expect(main().scrollTop).toBe(HEAD + 400 - STUCK);
    scroll.reveal(1500, 1700);
    expect(main().scrollTop).toBe(HEAD + 1700 - VIEW);
    // Taller than the window: its start.
    scroll.reveal(3000, 4000);
    expect(main().scrollTop).toBe(HEAD + 3000 - STUCK);
    expect(scroll.page()).toBe(VIEW - STUCK);
  });

  it('reads nothing where it is switched off', () => {
    render(
      <Page>
        <List enabled={false} />
      </Page>,
    );
    expect(scroll.margin).toBe(0);
    expect(observers).toHaveLength(0);
  });
});

const TITLES = Array.from({ length: 400 }, (_, i) => `Title ${i + 1}`);

describe('a grid in the page', () => {
  const grid = (props: Partial<Parameters<typeof VirtualGrid<string>>[0]> = {}) => (
    <Page>
      <VirtualGrid items={TITLES} minColumnWidth={180} aspect="poster" gap={16} captionHeight={0} label="Movies" scroll="page" render={(t) => <span data-open-art="">{t}</span>} {...props} />
    </Page>
  );
  const list = () => screen.getByRole('listbox', { name: 'Movies' });
  const cursor = () => document.getElementById(list().getAttribute('aria-activedescendant') ?? '')?.textContent;
  const key = (name: string) => {
    fireEvent.keyDown(list(), { key: name });
    // A browser says so itself when the page's scroll position is set.
    fireEvent.scroll(main());
  };

  it('has no scrollbar of its own, is as tall as all of its titles, and holds only the rows near the window', () => {
    render(grid());
    expect(list().className).not.toMatch(/overflow/);
    const all = screen.getAllByRole('option');
    expect(all.length).toBeGreaterThan(4);
    expect(all.length).toBeLessThan(120);
    expect(all[0]!.getAttribute('aria-setsize')).toBe('400');
    const columns = Number(list().dataset['columns']);
    const rows = Math.ceil(TITLES.length / columns);
    expect(parseFloat((list().firstElementChild as HTMLElement).style.height)).toBeGreaterThan(rows * 200);
  });

  it('the cursor takes the page with it; back in the first row the page shows what is above the grid again', () => {
    render(grid());
    act(() => list().focus());
    expect(cursor()).toBe('Title 1');
    for (let i = 0; i < 6; i++) key('ArrowDown');
    const down = main().scrollTop;
    expect(down).toBeGreaterThan(HEAD);
    key('Home');
    expect(cursor()).toBe('Title 1');
    expect(main().scrollTop).toBe(HEAD - STUCK);
    key('End');
    expect(cursor()).toBe('Title 400');
    expect(main().scrollTop).toBeGreaterThan(down);
  });

  it('Up from the first row leaves it, from any other one it goes up a row', () => {
    const leave = vi.fn((e: { preventDefault(): void }) => e.preventDefault());
    const outer = vi.fn();
    window.addEventListener('keydown', outer);
    render(grid({ onLeaveTop: leave }));
    act(() => list().focus());
    key('ArrowRight');
    key('ArrowDown');
    key('ArrowUp');
    expect(cursor()).toBe('Title 2');
    expect(leave).not.toHaveBeenCalled();
    key('ArrowUp');
    expect(leave).toHaveBeenCalledTimes(1);
    // Handled here: the page's own arrow keys do not move on a second time.
    expect(outer).not.toHaveBeenCalled();
    window.removeEventListener('keydown', outer);
  });

  it('opens the title under the cursor, beside the list, and says which to the page', () => {
    vi.useFakeTimers();
    const onOpen = vi.fn();
    render(
      grid({
        open: {
          render: (t) => <button type="button">{`Play ${t}`}</button>,
          onOpen,
        },
      }),
    );
    act(() => list().focus());
    key('ArrowRight');
    act(() => vi.advanceTimersByTime(OPEN_REST_MS));
    const play = screen.getByRole('button', { name: 'Play Title 2' });
    // An option of a listbox may not hold a button.
    expect(list().contains(play)).toBe(false);
    expect(onOpen).toHaveBeenLastCalledWith('Title 2');
    // Tab into the opened card does not shut it; leaving the grid does.
    act(() => play.focus());
    expect(screen.queryByRole('button', { name: 'Play Title 2' })).not.toBeNull();
    act(() => play.blur());
    expect(onOpen).toHaveBeenLastCalledWith(null);
  });

  describe('while its list changes', () => {
    const named = { getKey: (title: string) => title };
    const without = (title: string) => TITLES.filter((t) => t !== title);

    it('the cursor stays with its title, and the page goes along', () => {
      const { rerender } = render(grid(named));
      act(() => list().focus());
      key('ArrowRight');
      expect(cursor()).toBe('Title 2');
      // Moved far down the list.
      rerender(grid({ ...named, items: [...without('Title 2').slice(0, 200), 'Title 2', ...without('Title 2').slice(200)] }));
      fireEvent.scroll(main());
      expect(cursor()).toBe('Title 2');
      expect(main().scrollTop).toBeGreaterThan(HEAD + 2000);
      // Most of the list goes, and it stays.
      key('Home');
      key('ArrowRight');
      key('ArrowRight');
      expect(cursor()).toBe('Title 4');
      rerender(grid({ ...named, items: ['Title 4', 'Title 9'] }));
      expect(cursor()).toBe('Title 4');
    });

    it('once its title goes, the one that took its place has it; the last one, at the end', () => {
      const { rerender } = render(grid({ ...named, items: TITLES.slice(0, 5) }));
      act(() => list().focus());
      key('ArrowRight');
      rerender(grid({ ...named, items: TITLES.slice(0, 5).filter((t) => t !== 'Title 2') }));
      expect(cursor()).toBe('Title 3');
      key('End');
      rerender(grid({ ...named, items: ['Title 1', 'Title 3'] }));
      expect(cursor()).toBe('Title 3');
    });

    it('nothing scrolls under the mouse', () => {
      const { rerender } = render(grid(named));
      fireEvent.pointerDown(screen.getAllByRole('option')[1]!);
      rerender(grid({ ...named, items: [...without('Title 2').slice(0, 200), 'Title 2', ...without('Title 2').slice(200)] }));
      expect(main().scrollTop).toBe(0);
    });

    it('an open title shuts when another takes its place, and stays when the list only grows', () => {
      vi.useFakeTimers();
      const open = { render: (t: string) => <button type="button">{`Play ${t}`}</button>, onOpen: vi.fn() };
      const { rerender } = render(grid({ ...named, open, items: TITLES.slice(0, 5) }));
      act(() => list().focus());
      act(() => vi.advanceTimersByTime(OPEN_REST_MS));
      rerender(grid({ ...named, open, items: TITLES.slice(0, 9) }));
      expect(screen.queryByRole('button', { name: 'Play Title 1' })).not.toBeNull();
      rerender(grid({ ...named, open, items: TITLES.slice(1, 9) }));
      expect(screen.queryByRole('button', { name: /^Play/ })).toBeNull();
      expect(open.onOpen).toHaveBeenLastCalledWith(null);
    });
  });

  it("leaves keys held with Alt, Ctrl or Cmd to the page's own shortcuts", () => {
    const outer = vi.fn();
    window.addEventListener('keydown', outer);
    render(grid());
    act(() => list().focus());
    for (const mod of ['altKey', 'ctrlKey', 'metaKey']) fireEvent.keyDown(list(), { key: 'ArrowRight', [mod]: true });
    expect(cursor()).toBe('Title 1');
    expect(outer).toHaveBeenCalledTimes(3);
    window.removeEventListener('keydown', outer);
  });

  it('a press moves the cursor and opens nothing by itself', () => {
    vi.useFakeTimers();
    const onOpen = vi.fn();
    const onSelect = vi.fn();
    render(grid({ onSelect, open: { render: () => null, onOpen } }));
    const third = screen.getAllByRole('option')[2]!;
    fireEvent.pointerDown(third);
    fireEvent.click(third);
    act(() => vi.advanceTimersByTime(2000));
    expect(cursor()).toBe('Title 3');
    expect(onSelect).toHaveBeenCalledWith('Title 3', 2);
    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe('a list in the page', () => {
  it('scrolls with it, and Up from its first row leaves it', () => {
    const leave = vi.fn((e: { preventDefault(): void }) => e.preventDefault());
    render(
      <Page>
        <VirtualList items={TITLES} itemHeight={56} label="Channels" scroll="page" onLeaveTop={leave} render={(t) => <span>{t}</span>} />
      </Page>,
    );
    const list = screen.getByRole('listbox', { name: 'Channels' });
    expect(list.className).not.toMatch(/overflow/);
    expect(screen.getAllByRole('option').length).toBeLessThan(60);
    act(() => list.focus());
    fireEvent.keyDown(list, { key: 'End' });
    expect(main().scrollTop).toBe(HEAD + 400 * 56 - VIEW);
    fireEvent.keyDown(list, { key: 'Home' });
    expect(main().scrollTop).toBe(HEAD - STUCK);
    fireEvent.keyDown(list, { key: 'ArrowUp' });
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it('coming into a page that is scrolled already, draws what shows there and leaves the page where it is', () => {
    function Later() {
      const [there, setThere] = useState(false);
      return there ? (
        <VirtualList items={TITLES} itemHeight={56} label="Channels" scroll="page" render={(t) => <span>{t}</span>} />
      ) : (
        <button type="button" onClick={() => setThere(true)}>
          open
        </button>
      );
    }
    render(
      <Page>
        <Later />
      </Page>,
    );
    // No scroll event follows: react-virtual would only learn of it from one.
    main().scrollTop = HEAD + 100 * 56;
    fireEvent.click(screen.getByRole('button', { name: 'open' }));
    const names = screen.getAllByRole('option').map((o) => o.textContent);
    expect(names).toContain('Title 101');
    expect(names).toContain(`Title ${101 + Math.ceil(VIEW / 56)}`);
    expect(names).not.toContain('Title 1');
    expect(main().scrollTop).toBe(HEAD + 100 * 56);
  });
});
