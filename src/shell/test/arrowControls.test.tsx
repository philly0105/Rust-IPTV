/**
 * The shell's arrow keys on a page of settings: up and down go from row to row past every kind of
 * control and change none of them; left and right stay with the ones that lie flat. A page with a
 * list beside its rows is two columns.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import '@/i18n';
import { SegmentedControl, Select, Slider } from '@/ui';

import { arrowMove, arrowTarget, skipToContent } from '../arrowFlow';

afterEach(cleanup);

/** What the shell does with a key while `el` has focus: true when it moves on. */
function movesOn(el: HTMLElement, key: string): boolean {
  el.focus();
  // Shown focus, as after a key; jsdom has no notion of it.
  const matches = el.matches.bind(el);
  el.matches = ((selector: string) => (selector === ':focus-visible' ? true : matches(selector))) as typeof el.matches;
  // Laid out in one column, so there is always something above and below.
  return arrowMove(new KeyboardEvent('keydown', { key })) !== null;
}

function page(children: React.ReactNode) {
  render(
    <main id="main">
      <button type="button">Above</button>
      {children}
      <button type="button">Below</button>
    </main>,
  );
  const all = [...document.querySelectorAll<HTMLElement>('#main button, #main input, #main select, #main textarea')];
  all.forEach((el, i) => {
    const box = { left: 0, right: 100, top: i * 50, bottom: i * 50 + 40, width: 100, height: 40, x: 0, y: i * 50, toJSON: () => ({}) } as DOMRect;
    el.getBoundingClientRect = () => box;
    el.getClientRects = () => [box] as unknown as DOMRectList;
  });
}

const rows = [
  { value: 'a', label: 'First' },
  { value: 'b', label: 'Second' },
];

describe('up and down pass a control without changing it', () => {
  it('a closed list', () => {
    page(<Select aria-label="Language" options={rows} defaultValue="a" />);
    const list = screen.getByRole('combobox');
    for (const key of ['ArrowDown', 'ArrowUp']) expect(movesOn(list, key), key).toBe(true);
  });

  it('a slider, which keeps left and right', () => {
    page(<Slider aria-label="Size" min={0} max={10} value={5} onValueChange={() => {}} />);
    const slider = screen.getByRole('slider');
    for (const key of ['ArrowDown', 'ArrowUp']) expect(movesOn(slider, key), key).toBe(true);
    for (const key of ['ArrowLeft', 'ArrowRight']) expect(movesOn(slider, key), key).toBe(false);
  });

  it('a row of choices, which takes left and right itself', () => {
    const onChange = vi.fn();
    page(<SegmentedControl label="Theme" value="a" options={rows} onChange={onChange} />);
    const chosen = screen.getByRole('radio', { checked: true });
    // Not claimed by the control, so the key reaches the shell.
    for (const key of ['ArrowDown', 'ArrowUp']) {
      expect(fireEvent.keyDown(chosen, { key }), key).toBe(true);
      expect(movesOn(chosen, key), key).toBe(true);
    }
    expect(onChange).not.toHaveBeenCalled();
    expect(fireEvent.keyDown(chosen, { key: 'ArrowRight' })).toBe(false);
    expect(onChange).toHaveBeenCalledWith('b');
  });

  it('a radio button, whose row the browser moves through sideways', () => {
    page(<input type="radio" name="r" defaultChecked />);
    const radio = screen.getByRole('radio');
    for (const key of ['ArrowDown', 'ArrowUp']) expect(movesOn(radio, key), key).toBe(true);
    for (const key of ['ArrowLeft', 'ArrowRight']) expect(movesOn(radio, key), key).toBe(false);
  });

  it('a box for several lines, once the caret stands where its text begins or ends', () => {
    page(<textarea aria-label="Message" defaultValue="" />);
    const box = screen.getByRole<HTMLTextAreaElement>('textbox');
    const moves = (at: number, to = at) => {
      box.setSelectionRange(at, to);
      return ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].filter((key) => movesOn(box, key));
    };
    // Empty: a remote control has only the arrows to get past it.
    expect(moves(0)).toEqual(['ArrowUp', 'ArrowDown']);
    box.value = 'one\ntwo';
    expect(moves(0)).toEqual(['ArrowUp']);
    expect(moves(5)).toEqual([]);
    expect(moves(7)).toEqual(['ArrowDown']);
    // The keys of a selection are the browser's: they end it at one side or the other.
    expect(moves(0, 7)).toEqual([]);
  });
});

describe('columns', () => {
  /** A list of sections at the start; beside it cards from the start, a switch at the end, swatches from the start. */
  function columns() {
    render(
      <main id="main">
        <input type="search" aria-label="Search" data-box="500,20,700,60" />
        <div data-arrow-column="">
          <a href="/a" data-box="0,100,200,140">
            One
          </a>
          <a href="/b" data-box="0,150,200,190">
            Two
          </a>
          <a href="/c" data-box="0,200,200,240">
            Three
          </a>
        </div>
        <div data-arrow-column="" data-skip-target="first">
          <input type="radio" name="t" aria-label="Dark" data-box="300,110,301,111" />
          <input type="radio" name="t" aria-label="Light" defaultChecked data-box="450,110,451,111" />
          <button type="button" data-box="900,300,950,330">
            Switch
          </button>
          <button type="button" data-box="300,400,360,440">
            Swatch
          </button>
        </div>
      </main>,
    );
    for (const el of document.querySelectorAll<HTMLElement>('[data-box]')) {
      const [left, top, right, bottom] = el.dataset['box']!.split(',').map(Number) as [number, number, number, number];
      const box = { left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top, toJSON: () => ({}) } as DOMRect;
      el.getBoundingClientRect = () => box;
      el.getClientRects = () => [box] as unknown as DOMRectList;
    }
  }
  const light = () => screen.getByRole('radio', { name: 'Light' });
  const toggle = () => screen.getByRole('button', { name: 'Switch' });
  const swatch = () => screen.getByRole('button', { name: 'Swatch' });
  const link = (name: string) => screen.getByRole('link', { name });

  it('up and down take every row of a column in turn, whichever end its control is at', () => {
    columns();
    expect(arrowTarget(light(), 'down')).toBe(toggle());
    expect(arrowTarget(toggle(), 'down')).toBe(swatch());
    expect(arrowTarget(swatch(), 'up')).toBe(toggle());
    // Back to the row of radio buttons at the chosen one.
    expect(arrowTarget(toggle(), 'up')).toBe(light());
    expect(arrowTarget(link('One'), 'down')).toBe(link('Two'));
  });

  it('they leave a column for what is above both, never for the column beside it', () => {
    columns();
    expect(arrowTarget(light(), 'up')).toBe(screen.getByRole('searchbox'));
    expect(arrowTarget(swatch(), 'down')).toBeNull();
    expect(arrowTarget(link('Three'), 'down')).toBeNull();
  });

  it('left and right cross from one to the other', () => {
    columns();
    expect(arrowTarget(light(), 'left')).toBe(link('One'));
    expect(arrowTarget(link('One'), 'right')).toBe(light());
  });

  it('the skip link lands on the chosen radio button of a first row of them', () => {
    columns();
    skipToContent();
    expect(document.activeElement).toBe(light());
  });
});

describe('a list that the arrows pass', () => {
  it('opens with Enter, once, and leaves other keys alone', () => {
    const showPicker = vi.fn();
    const onKeyDown = vi.fn();
    render(<Select aria-label="Language" options={rows} defaultValue="a" onKeyDown={onKeyDown} />);
    const list = screen.getByRole('combobox') as HTMLSelectElement;
    list.showPicker = showPicker;
    expect(fireEvent.keyDown(list, { key: 'Enter' })).toBe(false);
    expect(showPicker).toHaveBeenCalledTimes(1);
    expect(fireEvent.keyDown(list, { key: 'l' })).toBe(true);
    expect(showPicker).toHaveBeenCalledTimes(1);
    expect(onKeyDown).toHaveBeenCalledTimes(2);
  });

  it('lets Enter through where the browser cannot open a list for it', () => {
    render(<Select aria-label="Language" options={rows} defaultValue="a" />);
    expect(fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' })).toBe(true);
  });
});
