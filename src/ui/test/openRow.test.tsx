/**
 * Cards that open in place (openRow.ts, OpenCard.tsx): a rest on a card widens it where it stands
 * into the title's wide picture, name and buttons, and its neighbours slide aside. When it opens and
 * shuts, where it goes, that the pointer, the keyboard and a listbox's cursor all work, that a finger
 * and a scroll do not open anything, and that nothing moves for those who asked for that.
 */

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { OpenCard, OpenLayer } from '../OpenCard';
import { OPEN_LEAVE_MS, OPEN_MS, OPEN_NEXT_MS, OPEN_REST_MS, openShift, useOpenRow, type OpenRowOptions } from '../openRow';

const CARD = { width: 180, height: 270, gap: 16, left: 48 };
let shows = true;
let still = false;

beforeAll(() => {
  // A window 1440 wide with a row of posters: every cell where the browser would have put it.
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  const leftOf = (el: Element) => CARD.left + Number(el.closest<HTMLElement>('[data-open-cell]')?.dataset['openCell'] ?? 0) * (CARD.width + CARD.gap);
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const inCell = this.closest('[data-open-cell]') !== null;
    const left = inCell ? leftOf(this) : 0;
    const [top, width, height] = inCell ? [400, CARD.width, CARD.height] : [380, 1440, 310];
    return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
  };
  Object.defineProperty(HTMLElement.prototype, 'offsetLeft', { configurable: true, get(this: HTMLElement) { return leftOf(this); } });
  const matches = Element.prototype.matches;
  Element.prototype.matches = function (this: Element, sel: string) {
    return sel === ':focus-visible' ? shows && document.activeElement === this : matches.call(this, sel);
  } as typeof matches;
  window.matchMedia = ((query: string) => ({ matches: still && query.includes('reduced-motion'), media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
beforeEach(() => {
  shows = true;
  still = false;
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const NAMES = ['Harbor Nine', 'Quiet Coast', 'Night Train', 'The Long Signal', 'No picture', 'Fresh Arrival'];

function Row({ enabled = true, ...options }: Partial<OpenRowOptions>) {
  const ref = useRef<HTMLDivElement>(null);
  const row = useOpenRow(ref, { enabled, ...options });
  return (
    <div ref={ref} {...row.handlers} data-testid="row">
      <div>
        {NAMES.map((name, i) => {
          const at = row.at(i);
          return (
            <div key={name} data-open-cell={i} className="relative" style={{ width: CARD.width }}>
              <a href={`/${i}`} {...(name === 'No picture' ? {} : { 'data-open-art': '' })}>
                {name}
              </a>
              {at && (
                <OpenCard box={at.box} open={at.open} art={<img alt="" src={`/${i}.jpg`} />}>
                  <button type="button">{`Play ${name}`}</button>
                </OpenCard>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const card = (name: string) => screen.getByRole('link', { name });
const cell = (name: string) => card(name).closest<HTMLElement>('[data-open-cell]')!;
const point = (name: string, x = 0, pointerType = 'mouse') => {
  const el = card(name);
  const i = Number(cell(name).dataset['openCell']);
  fireEvent.pointerMove(el, { clientX: x || CARD.left + i * (CARD.width + CARD.gap) + 90, clientY: 500 + i, pointerType });
};
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const opened = () => [...document.querySelectorAll<HTMLElement>('[data-open-card]')].filter((c) => c.dataset['open'] !== undefined).map((c) => within(c).getByRole('button', { hidden: true }).textContent);

describe('openShift', () => {
  const wide = 480;
  const base = { width: 180, wide, lo: 46, hi: 1394, pointer: null };

  it('opens toward the middle of the window: from the start edge to the right, from the end to the left', () => {
    expect(openShift({ ...base, left: 46 })).toBe(0);
    expect(openShift({ ...base, left: 1394 - 180 })).toBe(300);
    const middle = openShift({ ...base, left: 630 });
    expect(middle).toBeGreaterThan(130);
    expect(middle).toBeLessThan(170);
  });

  it('never past the edges of the window, nor out from under the pointer', () => {
    for (let left = -40; left <= 1300; left += 37) {
      const to = left - openShift({ ...base, left });
      expect(to, String(left)).toBeGreaterThanOrEqual(45);
      expect(to + wide, String(left)).toBeLessThanOrEqual(1395);
      for (const pointer of [left + 2, left + 90, left + 178]) {
        const at = left - openShift({ ...base, left, pointer });
        expect(pointer - at, `${left} ${pointer}`).toBeGreaterThanOrEqual(15);
        expect(at + wide - pointer, `${left} ${pointer}`).toBeGreaterThanOrEqual(15);
      }
    }
  });
});

describe('a rest on a card', () => {
  it('opens it in its place after a moment, and its neighbours make room without the row growing', () => {
    const onOpen = vi.fn();
    render(<Row onOpen={onOpen} />);
    point('Night Train');
    wait(OPEN_REST_MS - 1);
    expect(opened()).toEqual([]);
    wait(1);
    expect(opened()).toEqual(['Play Night Train']);
    expect(onOpen.mock.calls).toEqual([[2]]);
    const el = document.querySelector<HTMLElement>('[data-open-card]')!;
    // As high as the poster and as wide as a 16:9 picture of that height.
    expect(el.style.getPropertyValue('--open-h')).toBe('270px');
    expect(el.style.getPropertyValue('--open-w')).toBe('480px');
    const shift = parseInt(el.style.getPropertyValue('--open-d'), 10);
    const by = (name: string) => cell(name).style.transform;
    expect(by('Quiet Coast')).toBe(`translateX(${-shift}px)`);
    expect(by('Night Train')).toBe(`translateX(${-shift}px)`);
    expect(by('The Long Signal')).toBe(`translateX(${480 - 180 - shift}px)`);
    expect(cell('Night Train').style.zIndex).toBe('3');
    expect(cell('Night Train').style.transition).toContain(`${OPEN_MS}ms`);
  });

  it('the next card opens sooner, and only one is open at a time', () => {
    const onOpen = vi.fn();
    render(<Row onOpen={onOpen} />);
    point('Quiet Coast');
    wait(OPEN_REST_MS);
    point('Night Train');
    wait(OPEN_NEXT_MS);
    expect(opened()).toEqual(['Play Night Train']);
    // The one before is still on its way shut, and no longer to be pressed.
    const shutting = [...document.querySelectorAll('[data-open-card]')].filter((c) => c.hasAttribute('inert'));
    expect(shutting).toHaveLength(1);
    wait(OPEN_MS + 60);
    expect(document.querySelectorAll('[data-open-card]')).toHaveLength(1);
    expect(onOpen.mock.calls).toEqual([[1], [2]]);
  });

  it('a pointer that only passes over the row opens nothing', () => {
    const onOpen = vi.fn();
    render(<Row onOpen={onOpen} />);
    for (const name of ['Harbor Nine', 'Quiet Coast', 'Night Train', 'The Long Signal']) {
      point(name);
      wait(100);
    }
    fireEvent.pointerLeave(screen.getByTestId('row'));
    wait(2000);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('leaving shuts it a moment later, so crossing a gap does not, and puts everything back', () => {
    const onOpen = vi.fn();
    render(<Row onOpen={onOpen} />);
    point('Night Train');
    wait(OPEN_REST_MS);
    fireEvent.pointerLeave(screen.getByTestId('row'));
    wait(OPEN_LEAVE_MS - 1);
    expect(opened()).toEqual(['Play Night Train']);
    wait(1);
    expect(opened()).toEqual([]);
    expect(onOpen.mock.calls.at(-1)).toEqual([null]);
    wait(OPEN_MS + 60);
    expect(document.querySelector('[data-open-card]')).toBeNull();
    for (const name of NAMES) expect(cell(name).getAttribute('style'), name).toBe('width: 180px;');
  });

  it('a card without a picture to open from stays shut, and shuts the one that was open', () => {
    render(<Row />);
    point('Night Train');
    wait(OPEN_REST_MS);
    point('No picture');
    wait(OPEN_NEXT_MS);
    expect(opened()).toEqual([]);
  });

  it('never for a finger, which has no hover, nor in a window too narrow for it to grow', () => {
    render(<Row />);
    point('Night Train', 0, 'touch');
    wait(2000);
    expect(opened()).toEqual([]);
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 260 });
    try {
      point('Quiet Coast');
      wait(2000);
      expect(opened()).toEqual([]);
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
    }
  });

  it('a scroll shuts it, and puts off one about to open: the row moved, not the pointer', () => {
    render(<Row />);
    point('Night Train');
    wait(OPEN_REST_MS - 50);
    fireEvent.scroll(window);
    wait(OPEN_REST_MS - 1);
    expect(opened()).toEqual([]);
    wait(1);
    expect(opened()).toEqual(['Play Night Train']);
    fireEvent.scroll(window);
    expect(opened()).toEqual([]);
    // The page slides under a pointer that stands still: the browser says it moved, and it did not.
    fireEvent.pointerMove(card('Quiet Coast'), { clientX: CARD.left + 2 * 196 + 90, clientY: 502, pointerType: 'mouse' });
    wait(2000);
    expect(opened()).toEqual([]);
  });

  it('something else that scrolls leaves it open: the notification that its own button brought up', () => {
    render(<Row />);
    const notes = document.body.appendChild(document.createElement('ol'));
    point('Night Train');
    wait(OPEN_REST_MS);
    fireEvent.scroll(notes);
    expect(opened()).toEqual(['Play Night Train']);
    notes.remove();
    // Its own row, scrolled sideways, does not.
    fireEvent.scroll(screen.getByTestId('row').firstElementChild!);
    expect(opened()).toEqual([]);
  });

  it('other titles in the same places: the row is simply new', () => {
    const onOpen = vi.fn();
    const view = render(<Row onOpen={onOpen} resetKey="a" />);
    point('Night Train');
    wait(OPEN_REST_MS);
    view.rerender(<Row onOpen={onOpen} resetKey="b" />);
    expect(document.querySelector('[data-open-card]')).toBeNull();
    expect(onOpen.mock.calls.at(-1)).toEqual([null]);
    // At once, and with nothing of the shelf's own lost: its cards keep their width.
    for (const name of NAMES) expect(cell(name).getAttribute('style'), name).toBe('width: 180px;');
  });

  it('a page left with one open gives the room its colour back', () => {
    const onOpen = vi.fn();
    const view = render(<Row onOpen={onOpen} />);
    point('Night Train');
    wait(OPEN_REST_MS);
    view.unmount();
    expect(onOpen.mock.calls).toEqual([[2], [null]]);
  });

  it('without movement when that is switched off: it is open, or it is not', () => {
    still = true;
    render(<Row />);
    point('Night Train');
    wait(OPEN_REST_MS);
    expect(opened()).toEqual(['Play Night Train']);
    expect(cell('Quiet Coast').style.transition).toBe('none');
    fireEvent.pointerLeave(screen.getByTestId('row'));
    wait(OPEN_LEAVE_MS);
    wait(0);
    expect(document.querySelector('[data-open-card]')).toBeNull();
  });
});

describe('with the keyboard', () => {
  it('focus opens a card, Tab goes on into its buttons, and it stays open while focus is in it', () => {
    render(<Row />);
    act(() => card('Night Train').focus());
    wait(OPEN_REST_MS);
    expect(opened()).toEqual(['Play Night Train']);
    const play = screen.getByRole('button', { name: 'Play Night Train' });
    act(() => play.focus());
    // The pointer, wherever it was left, has no say now.
    fireEvent.pointerLeave(screen.getByTestId('row'));
    wait(2000);
    expect(opened()).toEqual(['Play Night Train']);
    act(() => play.blur());
    expect(opened()).toEqual([]);
  });

  it('a press with the mouse focuses a card without opening it', () => {
    shows = false;
    render(<Row />);
    act(() => card('Night Train').focus());
    wait(2000);
    expect(opened()).toEqual([]);
  });

  it('Escape puts it away before anything else hears the key', () => {
    const outer = vi.fn();
    window.addEventListener('keydown', outer);
    try {
      render(<Row />);
      act(() => card('Night Train').focus());
      wait(OPEN_REST_MS);
      expect(fireEvent.keyDown(card('Night Train'), { key: 'Escape' })).toBe(false);
      expect(opened()).toEqual([]);
      expect(outer).not.toHaveBeenCalled();
      // With none open the key is the page's again.
      fireEvent.keyDown(card('Night Train'), { key: 'Escape' });
      expect(outer).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('keydown', outer);
    }
  });

  it('leaves Escape to a menu that came up over it, not to the dialog it stands in', () => {
    render(
      <>
        <Row />
        <div role="menu">
          <button type="button" role="menuitem">
            Add to list
          </button>
        </div>
      </>,
    );
    point('Night Train');
    wait(OPEN_REST_MS);
    expect(fireEvent.keyDown(screen.getByRole('menuitem'), { key: 'Escape' })).toBe(true);
    expect(opened()).toEqual(['Play Night Train']);
    cleanup();
    render(
      <div role="dialog" aria-label="Pick one">
        <button type="button">Close</button>
        <Row />
      </div>,
    );
    point('Night Train');
    wait(OPEN_REST_MS);
    expect(fireEvent.keyDown(screen.getByRole('button', { name: 'Close' }), { key: 'Escape' })).toBe(false);
    expect(opened()).toEqual([]);
  });

  it('gives the focus on one of its buttons back to the card as it goes, and stays shut', () => {
    const view = render(<Row resetKey="a" />);
    const toButton = () => {
      act(() => card('Night Train').focus());
      wait(OPEN_REST_MS);
      act(() => screen.getByRole('button', { name: 'Play Night Train' }).focus());
    };
    toButton();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(document.activeElement).toBe(card('Night Train'));
    wait(2000);
    expect(opened()).toEqual([]);
    // The title left the row by its own button: what stands there now has the focus.
    act(() => card('Night Train').blur());
    toButton();
    view.rerender(<Row resetKey="b" />);
    expect(document.activeElement).toBe(card('Night Train'));
    // Another card opens under the pointer.
    act(() => card('Night Train').blur());
    toButton();
    point('Quiet Coast');
    wait(OPEN_NEXT_MS);
    expect(document.activeElement).toBe(card('Night Train'));
    wait(2000);
    expect(opened()).toEqual(['Play Quiet Coast']);
  });

  it("follows a listbox's cursor, whose cells take no focus", () => {
    const view = render(<Row cursor={null} />);
    view.rerender(<Row cursor={1} />);
    wait(OPEN_REST_MS);
    expect(opened()).toEqual(['Play Quiet Coast']);
    view.rerender(<Row cursor={2} />);
    wait(OPEN_NEXT_MS);
    expect(opened()).toEqual(['Play Night Train']);
    view.rerender(<Row cursor={null} />);
    expect(opened()).toEqual([]);
  });

  it('nothing opens where it is switched off', () => {
    render(<Row enabled={false} />);
    act(() => card('Night Train').focus());
    point('Quiet Coast');
    wait(2000);
    expect(opened()).toEqual([]);
  });
});

describe('a grid whose cells may not hold buttons', () => {
  function Grid() {
    const ref = useRef<HTMLDivElement>(null);
    const row = useOpenRow(ref, { enabled: true });
    return (
      <div ref={ref} {...row.handlers}>
        <div role="listbox" aria-label="Movies">
          {NAMES.map((name, i) => (
            <div key={name} role="option" aria-selected={false} data-open-cell={i}>
              <a href={`/${i}`} data-open-art="">
                {name}
              </a>
            </div>
          ))}
        </div>
        <OpenLayer
          row={row}
          render={(at) => (
            <OpenCard box={at.box} open={at.open} art={null}>
              <button type="button">{`Play ${NAMES[at.box.index]}`}</button>
            </OpenCard>
          )}
        />
      </div>
    );
  }

  it('draws the opened card beside the list, over the cell it belongs to', () => {
    render(<Grid />);
    point('Quiet Coast');
    wait(OPEN_REST_MS);
    const play = screen.getByRole('button', { name: 'Play Quiet Coast' });
    expect(screen.getByRole('listbox').contains(play)).toBe(false);
    const layer = play.closest<HTMLElement>('[data-open-cell]')!;
    expect(layer.dataset['openCell']).toBe('1');
    // Where the picture stands in the element round both.
    expect([layer.style.left, layer.style.top, layer.style.width, layer.style.height]).toEqual(['244px', '20px', '180px', '270px']);
    expect(layer.style.transform).toMatch(/^translateX\(-\d+px\)$/);
  });
});
