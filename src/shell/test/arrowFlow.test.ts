import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { arrowMove, arrowTarget, enterPage, focusBar, leaveUp, nextBox, skipToContent, type ArrowDir, type Box } from '../arrowFlow';

const box = (left: number, top: number, width = 100, height = 40): Box => ({ left, top, right: left + width, bottom: top + height });

describe('nextBox', () => {
  // Two rows: three cards, and under them two wider ones.
  const cards = [box(0, 0), box(120, 0), box(240, 0)];
  const under = [box(0, 60, 160), box(180, 60, 160)];
  const all = [...cards, ...under];
  const next = (from: Box, dir: ArrowDir) => nextBox(from, all.filter((b) => b !== from), dir);
  const at = (from: Box, dir: ArrowDir) => all.filter((b) => b !== from)[next(from, dir)];

  it('goes straight down and up', () => {
    expect(at(cards[0]!, 'down')).toBe(under[0]);
    expect(at(cards[2]!, 'down')).toBe(under[1]);
    expect(at(under[0]!, 'up')).toBe(cards[0]);
  });

  it('stays in the row to the left and right, and stops at its ends', () => {
    expect(at(cards[0]!, 'right')).toBe(cards[1]);
    expect(at(cards[1]!, 'left')).toBe(cards[0]);
    expect(next(cards[2]!, 'right')).toBe(-1);
    expect(next(cards[0]!, 'left')).toBe(-1);
  });

  it('a row close by comes before one straight below that is further, a little to the side or not', () => {
    const short = box(0, 60);
    const far = box(300, 200);
    expect(nextBox(box(300, 0), [far, short], 'down')).toBe(1);
  });

  it('neighbours may overlap a little (a focus frame), not more', () => {
    expect(nextBox(box(0, 0), [box(0, 34)], 'down')).toBe(0);
    expect(nextBox(box(0, 0), [box(0, 20)], 'down')).toBe(-1);
  });
});

/**
 * A page out of `data-at="left,top,width,height"` boxes: jsdom lays nothing out. What has no box takes no
 * room, as with `display: none`.
 */
function page(html: string) {
  document.body.innerHTML = html;
}
const el = (id: string) => document.getElementById(id)!;
const focused = () => document.activeElement?.id;
const press = (key: string): KeyboardEvent => new KeyboardEvent('keydown', { key });
/** Presses an arrow the way the shell does: what it leads to, if anything. */
function arrow(key: string): string | undefined | null {
  const move = arrowMove(press(key));
  move?.();
  return move ? focused() : null;
}

beforeEach(() => {
  const rect = (e: Element) => {
    const at = e.getAttribute('data-at')?.split(',').map(Number);
    return at ? { ...box(at[0]!, at[1]!, at[2] ?? 100, at[3] ?? 40), width: at[2] ?? 100, height: at[3] ?? 40 } : null;
  };
  vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
    return (rect(this) ? [rect(this)] : []) as unknown as DOMRectList;
  });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return (rect(this) ?? { ...box(0, 0, 0, 0), width: 0, height: 0 }) as DOMRect;
  });
  Element.prototype.scrollIntoView = () => undefined;
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('what the arrows skip', () => {
  const from = '<button id="from" data-at="0,0">from</button>';

  it('a row of tabs is entered at the chosen one; the others are for its own arrow keys', () => {
    page(`<main id="main" tabindex="-1">${from}
      <div role="tablist">
        <button id="t1" role="tab" tabindex="-1" data-at="0,60">1</button>
        <button id="t2" role="tab" tabindex="0" aria-selected="true" data-at="120,60">2</button>
        <button id="t3" role="tab" tabindex="-1" data-at="240,60">3</button>
      </div>
      <button id="after" data-at="0,120">after</button></main>`);
    expect(arrowTarget(el('from'), 'down')?.id).toBe('t2');
    expect(arrowTarget(el('after'), 'up')?.id).toBe('t2');
    // Down from the chosen tab leaves the row, and left and right are the tab list's.
    el('t2').focus();
    expect(arrow('ArrowRight')).toBeNull();
    expect(arrow('ArrowDown')).toBe('after');
  });

  it('the same for a group of radio buttons, but not for the cards of a row, which are all in reach', () => {
    page(`<main id="main" tabindex="-1">${from}
      <button id="r1" role="radio" tabindex="-1" data-at="0,60">1</button>
      <button id="r2" role="radio" tabindex="0" data-at="300,60">2</button></main>`);
    expect(arrowTarget(el('from'), 'down')?.id).toBe('r2');
    page(`<main id="main" tabindex="-1">${from}
      <a id="c1" href="/1" tabindex="-1" data-at="0,60">1</a>
      <a id="c2" href="/2" tabindex="0" data-at="300,60">2</a></main>`);
    expect(arrowTarget(el('from'), 'down')?.id).toBe('c1');
  });

  it('what is hidden, inert, switched off or says so', () => {
    page(`<main id="main" tabindex="-1">${from}
      <button id="none">no box</button>
      <button id="unseen" style="visibility:hidden" data-at="0,60">unseen</button>
      <button id="off" disabled data-at="0,60">off</button>
      <div inert><button id="inert" data-at="0,60">inert</button></div>
      <div aria-hidden="true"><button id="quiet" data-at="0,60">quiet</button></div>
      <div data-arrow-skip><button id="skip" data-at="0,60">skip</button></div>
      <button id="next" data-at="0,200">next</button></main>
      <button id="outside" data-at="0,60">outside the page</button>`);
    expect(arrowTarget(el('from'), 'down')?.id).toBe('next');
    expect(arrowTarget(el('outside'), 'down')).toBeNull();
  });
});

const HOME = `
  <nav data-testid="top-nav"><a id="search" href="/search" data-at="0,0">Search</a><a id="home" href="/" aria-current="page" data-at="120,0">Home</a></nav>
  <main id="main" tabindex="-1">
    <section data-hero="home">
      <div data-hero-actions><button id="off" disabled>Play</button><button id="play" data-at="0,100">Watch</button></div>
    </section>
    <section data-skip-target=""><a id="one" href="/1" tabindex="-1" data-at="0,200">1</a><a id="two" href="/2" tabindex="0" data-at="120,200">2</a></section>
  </main>`;

describe('into the page and out of it', () => {
  it('down from the bar, or from nowhere, goes to the main button of the picture', () => {
    page(HOME);
    expect(arrow('ArrowDown')).toBe('play');
    el('main').focus();
    expect(arrow('ArrowDown')).toBe('play');
    // Up from nowhere is the browser's.
    (document.activeElement as HTMLElement).blur();
    expect(arrow('ArrowUp')).toBeNull();
  });

  it('once the picture is scrolled away, to the first row, at the item that takes Tab', () => {
    page(HOME.replace('0,100', '0,-400'));
    enterPage();
    expect(focused()).toBe('two');
  });

  it('up from the first thing goes to the bar, at the page one is on', () => {
    page(HOME);
    el('play').focus();
    expect(arrow('ArrowUp')).toBe('home');
    expect(focusBar()).toBe(true);
    page('<main id="main" tabindex="-1"></main>');
    expect(focusBar()).toBe(false);
  });

  it('a page without a picture, or without a list: its first control under the head', () => {
    page(`<main id="main" tabindex="-1"><div data-testid="page-head"><button id="sort" data-at="0,0">Sort</button></div><button id="first" data-at="0,60">First</button></main>`);
    enterPage();
    expect(focused()).toBe('first');
  });

  it('the skip link lands in the first list, on its first control where the list says so, else on the page', () => {
    page(HOME);
    skipToContent();
    expect(focused()).toBe('two');
    page('<main id="main" tabindex="-1"><div data-skip-target="first"><button id="b" tabindex="-1" disabled>x</button><input id="i" /></div></main>');
    skipToContent();
    expect(focused()).toBe('i');
    page('<main id="main" tabindex="-1"><p>words</p></main>');
    skipToContent();
    expect(focused()).toBe('main');
  });

  it('a list whose rows take no focus hands it on from its first row', () => {
    page(HOME);
    const e = { preventDefault: vi.fn(), currentTarget: el('two') };
    leaveUp(e);
    expect(focused()).toBe('play');
    expect(e.preventDefault).toHaveBeenCalled();
  });
});

describe('whose arrows they are', () => {
  it('a field keeps left and right for its caret, a slider and a list box keep all of them', () => {
    page(`<main id="main" tabindex="-1">
      <input id="text" data-at="0,0" /><button id="b" data-at="120,0">b</button>
      <div id="slider" role="slider" tabindex="0" data-at="0,60">s</div><button id="c" data-at="0,120">c</button></main>`);
    el('text').focus();
    expect(arrow('ArrowRight')).toBeNull();
    expect(arrow('ArrowDown')).toBe('slider');
    expect(arrow('ArrowDown')).toBeNull();
    expect(focused()).toBe('slider');
  });

  it('one that something else has used already moves nothing', () => {
    page(HOME);
    const e = new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true });
    e.preventDefault();
    expect(arrowMove(e)).toBeNull();
    expect(arrowMove(press('Enter'))).toBeNull();
  });
});
