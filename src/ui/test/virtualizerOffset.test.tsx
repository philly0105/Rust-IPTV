import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { useListVirtualizer, VirtualGrid } from '..';

/**
 * A virtualized list that mounts inside a page that is already scrolled (a category's titles, which
 * come once the page under its picture and tools has been scrolled) must not move the page.
 * react-virtual starts from `initialOffset`, 0 by default, and scrolls its element there on mount:
 * the list sent the user to the top of the page.
 *
 * A list that mounts in the same commit as its page (Back to a category whose titles are still in
 * memory) must still learn how far down the page it starts. Its layout effects run before React
 * attaches the page's ref, and the margin stayed 0: the list drew rows thousands of pixels away from
 * the ones on screen.
 */

let scrolls: { el: Element; top: number | undefined }[] = [];
const originalScrollTo = Element.prototype.scrollTo;

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 800 });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 1280 });
});

beforeEach(() => {
  scrolls = [];
  // jsdom has no Element.scrollTo; this one moves the element the way a browser would.
  Element.prototype.scrollTo = function scrollTo(this: Element, arg?: ScrollToOptions | number) {
    const top = typeof arg === 'object' ? arg.top : undefined;
    scrolls.push({ el: this, top });
    if (top !== undefined) this.scrollTop = top;
  } as typeof Element.prototype.scrollTo;
});

afterEach(() => {
  cleanup();
  Element.prototype.scrollTo = originalScrollTo;
});

const SCROLLED = 3000;

function Rows({ scrollRef }: { scrollRef: RefObject<HTMLDivElement | null> }) {
  const v = useListVirtualizer({ count: 500, getScrollElement: () => scrollRef.current, estimateSize: () => 48, scrollMargin: 2000 });
  return (
    <div data-testid="rows" data-first={v.getVirtualItems()[0]?.index}>
      {v.getVirtualItems().map((r) => (
        <div key={r.key}>row {r.index}</div>
      ))}
    </div>
  );
}

function Page({ children }: { children: (ref: RefObject<HTMLDivElement | null>) => ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <div ref={ref} data-shell-outlet="" data-testid="scroller" style={{ height: 800, overflow: 'auto' }}>
      <button type="button" onClick={() => setOpen(true)}>
        open
      </button>
      {open && children(ref)}
    </div>
  );
}

function openAt(ui: (ref: RefObject<HTMLDivElement | null>) => ReactNode) {
  const view = render(<Page>{ui}</Page>);
  const scroller = view.getByTestId('scroller');
  scroller.scrollTop = SCROLLED;
  act(() => view.getByRole('button', { name: 'open' }).click());
  return { view, scroller };
}

describe('useListVirtualizer on a scrolled page', () => {
  it('starts at the scroller offset and does not scroll it to the top', () => {
    const { view, scroller } = openAt((ref) => <Rows scrollRef={ref} />);
    expect(scroller.scrollTop).toBe(SCROLLED);
    expect(scrolls.filter((s) => s.el === scroller && s.top === 0)).toEqual([]);
    // Rows for offset 3000 under a 2000 px margin: around row 20, not row 0.
    expect(Number(view.getByTestId('rows').dataset['first'])).toBeGreaterThan(10);
  });

  it('keeps an explicit initialOffset', () => {
    function Explicit({ scrollRef }: { scrollRef: RefObject<HTMLDivElement | null> }) {
      const v = useListVirtualizer({ count: 500, getScrollElement: () => scrollRef.current, estimateSize: () => 48, initialOffset: 480 });
      return <div data-testid="rows" data-first={v.getVirtualItems()[0]?.index} />;
    }
    const { view, scroller } = openAt((ref) => <Explicit scrollRef={ref} />);
    expect(scrolls.filter((s) => s.el === scroller).map((s) => s.top)).toContain(480);
    expect(Number(view.getByTestId('rows').dataset['first'])).toBeGreaterThan(0);
  });

  it("a category's titles that come into a scrolled page leave it where it was", () => {
    const { view, scroller } = openAt(() => <Titles />);
    expect(scroller.scrollTop).toBe(SCROLLED);
    expect(scrolls.filter((s) => s.el === scroller && s.top === 0)).toEqual([]);
    expect(view.getAllByRole('option').length).toBeGreaterThan(0);
  });
});

const TITLES = Array.from({ length: 444 }, (_, i) => `Title ${i}`);

/** The grid Movies and Shows have, part of the page: found from the grid itself, it gets no ref. */
function Titles() {
  return <VirtualGrid items={TITLES} minColumnWidth={180} aspect="poster" gap={16} captionHeight={0} label="Movies" scroll="page" render={(t) => <span>{t}</span>} />;
}

describe('titles drawn together with their page', () => {
  const LIST_TOP = 4980;

  it('know where they start once the page is there, and are the ones on screen', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const top = this.getAttribute('role') === 'listbox' ? LIST_TOP - (this.closest('[data-testid="scroller"]')?.scrollTop ?? 0) : 0;
      return { top, bottom: top + 800, left: 0, right: 1280, width: 1280, height: 800, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
    });
    const view = render(
      <div data-shell-outlet="" data-testid="scroller" style={{ height: 800, overflow: 'auto' }}>
        <div>
          <Titles />
        </div>
      </div>,
    );
    await act(async () => {});
    const list = view.getByRole('listbox', { name: 'Movies' });
    const columns = Number(list.dataset['columns']);
    // Every row is as tall as the next: the whole list's height over its rows.
    const row = parseFloat((list.firstElementChild as HTMLElement).style.height) / Math.ceil(TITLES.length / columns);
    const scroller = view.getByTestId('scroller');
    // Down to the 20th row of titles.
    await act(async () => {
      scroller.scrollTop = LIST_TOP + 20 * row;
      fireEvent.scroll(scroller);
    });
    expect(view.getAllByRole('option').map((o) => o.textContent)).toContain(`Title ${20 * columns}`);
  });
});
