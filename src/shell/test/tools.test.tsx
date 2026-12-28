/** A page's row of tools: where it is held, and what the page's scrolling keeps clear of it. */
import { cleanup, render, screen } from '@testing-library/react';
import { createRef, StrictMode, type Ref } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Ident } from '../Ident';
import { Tools } from '../Tools';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

class FakeIO {
  static margins: string[] = [];
  constructor(_: unknown, opts: IntersectionObserverInit) {
    FakeIO.margins.push(opts.rootMargin!);
  }
  observe() {}
  disconnect() {}
}

/** The shell's scroller with 80 px kept for the bar, and a row 72 px high that is held 6 px over that. */
function renderTools(position: string, ref?: Ref<HTMLDivElement>) {
  FakeIO.margins = [];
  vi.stubGlobal('IntersectionObserver', FakeIO);
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
    if (el.matches('[data-page-tools]')) return { position, top: '-6px' } as CSSStyleDeclaration;
    if (el.matches('main')) return { paddingTop: '80px', overflowY: 'auto' } as CSSStyleDeclaration;
    return real(el, pseudo);
  });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(72);
  render(
    <main id="main" data-shell-outlet="">
      <Tools ref={ref}>
        <button type="button">All</button>
      </Tools>
    </main>,
  );
  return screen.getByRole('main');
}

describe('Tools', () => {
  it('is held right under the bar, counted from inside the padding that keeps clear of it', () => {
    const page = renderTools('sticky');
    // 80 - 6 px down the scroller, not a bar and that again.
    expect(FakeIO.margins).toEqual(['-74px 0px 0px 0px']);
    // What the page scrolls to stops 12 px below the row.
    expect(page.style.scrollPaddingTop).toBe('158px');
    // Its own controls stand in what is kept clear, and are counted from under it: focus on them scrolls nothing.
    const row = page.querySelector<HTMLElement>('[data-page-tools]')!;
    expect(row.style.getPropertyValue('--tools-kept')).toBe('84px');
    expect(row.className).toContain('data-stuck:[&_:is(a,button,input)]:[scroll-margin-block:calc(var(--tools-kept)*-1)_var(--tools-kept)]');
  });

  it('gives the page its row as well, and measures it all the same', () => {
    const ref = createRef<HTMLDivElement>();
    expect(renderTools('sticky', ref).style.scrollPaddingTop).toBe('158px');
    expect(ref.current).toBe(document.querySelector('[data-page-tools]'));
  });

  it('keeps nothing clear where it scrolls away with the page', () => {
    expect(renderTools('static').style.scrollPaddingTop).toBe('');
    expect(FakeIO.margins).toEqual([]);
  });

  it('scrolls away on a phone, unless the page is about what is in it', () => {
    renderTools('sticky');
    const row = () => document.querySelector('[data-page-tools]')!.className.split(' ');
    expect(row()).toContain('sm:sticky');
    expect(row()).not.toContain('sticky');
    cleanup();
    render(
      <main>
        <Tools pinned />
      </main>,
    );
    expect(row()).toContain('sticky');
  });
});

describe('what the bar is told of a held row', () => {
  const told = () => document.documentElement.hasAttribute('data-tools-stuck');
  /** Page name -> tells its row whether the mark over it has left the page, as the browser does. */
  const marks = new Map<string, (gone: boolean) => void>();
  class MarkIO {
    constructor(private readonly cb: (entries: Partial<IntersectionObserverEntry>[]) => void) {}
    observe(mark: Element) {
      const at = (top: number) => ({ top }) as DOMRectReadOnly;
      marks.set(mark.parentElement!.id, (gone) => this.cb([{ isIntersecting: !gone, boundingClientRect: at(gone ? 10 : 90), rootBounds: at(74) }]));
    }
    disconnect() {}
  }
  const page = (id: string) => (
    <div key={id} id={id}>
      <Tools pinned />
    </div>
  );
  const show = (...ids: string[]) => <main>{ids.map(page)}</main>;

  beforeEach(() => {
    marks.clear();
    vi.stubGlobal('IntersectionObserver', MarkIO);
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({ position: 'sticky', top: '-6px', paddingTop: '80px', overflowY: 'auto' } as CSSStyleDeclaration);
  });

  it('is said on <html> while the row is held, and taken back when it is let go', () => {
    render(show('a'));
    expect(told()).toBe(false);
    marks.get('a')!(true);
    expect(document.querySelector('#a [data-page-tools]')!.hasAttribute('data-stuck')).toBe(true);
    expect(told()).toBe(true);
    marks.get('a')!(false);
    expect(told()).toBe(false);
  });

  it('goes with the page whose row was held', () => {
    const { rerender } = render(show('a'));
    marks.get('a')!(true);
    rerender(<main />);
    expect(told()).toBe(false);
  });

  it('holds for as long as either of two pages has a held row', () => {
    const { rerender } = render(show('a'));
    marks.get('a')!(true);
    rerender(show('a', 'b'));
    // The one that arrives is at its top: it does not speak for the one still held.
    marks.get('b')!(false);
    expect(told()).toBe(true);
    // And the one that leaves does not speak for the one that is held by then.
    marks.get('b')!(true);
    rerender(show('b'));
    expect(told()).toBe(true);
    marks.get('b')!(false);
    expect(told()).toBe(false);
  });

  it('is right where every effect runs twice', () => {
    const { unmount } = render(<StrictMode>{show('a')}</StrictMode>);
    marks.get('a')!(true);
    expect(told()).toBe(true);
    unmount();
    expect(told()).toBe(false);
  });
});

describe("a channel's own card", () => {
  it('puts the logo in the middle, or in the place the card names for it', () => {
    const { container, rerender } = render(<Ident name="Apex" logo="http://cdn.example/apex.png" />);
    const place = () => container.querySelector('img')!.parentElement!.className;
    expect(place()).toContain('justify-center');
    rerender(<Ident name="Apex" logo="http://cdn.example/apex.png" logoAt="top-5 end-5 h-16 w-28" />);
    expect(place()).toContain('end-5');
    expect(place()).not.toContain('justify-center');
    // The place is measured by its own size, which the logo may fill.
    expect(place()).toContain('[container-type:size]');
  });
});
