/**
 * Moving around a page with the arrow keys alone, as with a remote (arrowFlow.ts): what is next to
 * what, how a page is entered from the bar and left again, and what keeps the arrows for itself.
 * jsdom has no layout, so each element says where it stands: `data-at="left top width height"`.
 */

import { act, cleanup, configure, fireEvent, render, screen } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { arrowMove, arrowMoveIn, arrowTarget, enterPage, focusBar, leaveUp, nextBox, type ArrowDir } from '../arrowFlow';
import { installDomStubs, Page, renderRoutes, rpcMock, settings } from './harness';

configure({ asyncUtilTimeout: 4000 });

vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<typeof import('@/api/transport')>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  isDesktop: false,
}));
vi.mock('@/api/events', () => ({
  onAppEvent: () => () => undefined,
  onAnyAppEvent: () => () => undefined,
  onConnectionState: () => () => undefined,
}));
vi.mock('@/features/player', () => ({
  playItem: async () => undefined,
  restorePlayback: async () => false,
  PlayerDock: () => null,
  ExternalPlaybackFooter: () => null,
}));

const { ShellLayout } = await import('../ShellLayout');
const { useShellStore } = await import('../store');

/** Whether the focus shows, as after a key; false as after a press with the mouse. */
let shows = true;

beforeAll(() => {
  installDomStubs();
  const rect = (el: Element): DOMRect => {
    const at = el.closest('[data-at]')?.getAttribute('data-at') ?? '0 0 0 0';
    const [left, top, width, height] = at.split(' ').map(Number) as [number, number, number, number];
    return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
  };
  Element.prototype.getBoundingClientRect = function (this: Element) {
    return rect(this);
  };
  Element.prototype.getClientRects = function (this: Element) {
    return (this.closest('[data-at]') ? [rect(this)] : []) as unknown as DOMRectList;
  };
  // jsdom guesses :focus-visible from earlier events: here the test says it.
  const matches = Element.prototype.matches;
  Element.prototype.matches = function (this: Element, sel: string) {
    return sel === ':focus-visible' ? shows && document.activeElement === this : matches.call(this, sel);
  } as typeof matches;
});
beforeEach(() => {
  shows = true;
});
afterEach(cleanup);

/** A box, from where it starts and how large it is. */
const box = (left: number, top: number, width = 100, height = 40) => ({ left, top, right: left + width, bottom: top + height });

describe('nextBox', () => {
  const row = (top: number, ...lefts: number[]) => lefts.map((l) => box(l, top));

  it('up and down take the nearest row, and in it what is straight above or below', () => {
    const boxes = [...row(100, 0, 120, 240), ...row(200, 0, 120, 240)];
    const from = box(120, 0);
    expect(nextBox(from, boxes, 'down')).toBe(1);
    expect(nextBox(box(240, 300), boxes, 'up')).toBe(5);
    expect(nextBox(from, boxes, 'up')).toBe(-1);
  });

  it('a short row is never jumped over, however far to the side it stands', () => {
    // Two filter chips at the start, a long grid below; coming down from the far right, and going back up.
    const boxes = [...row(100, 0, 120), ...row(150, 0, 120, 240, 360, 480, 600)];
    expect(nextBox(box(600, 0), boxes, 'down')).toBe(1);
    expect(nextBox(box(600, 150), boxes, 'up')).toBe(1);
  });

  it('a row is what shares its height: a card with its text beside two small buttons, not the row under it', () => {
    const boxes = [box(0, 100, 200, 120), box(400, 110, 100, 40), box(400, 160, 100, 40), box(400, 225, 100, 40)];
    expect(nextBox(box(400, 0), boxes, 'down')).toBe(1);
    // Up from below them: the lower one, straight above.
    expect(nextBox(box(400, 270), boxes.slice(0, 3), 'up')).toBe(2);
    expect(nextBox(box(0, 0), boxes, 'down')).toBe(0);
  });

  it('the link in a heading is on the way for what stands near it, and in nobody else\'s', () => {
    // "New movies  See all", and its posters under it.
    const boxes = [box(180, 100, 80, 30), ...row(140, 0, 220, 440, 660, 880)];
    const loose = (i: number) => i === 0;
    expect(nextBox(box(0, 40), boxes, 'down', loose)).toBe(0);
    expect(nextBox(box(660, 40), boxes, 'down', loose)).toBe(4);
    expect(nextBox(box(180, 100, 80, 30), boxes, 'down', loose)).toBe(2);
    // Back up from the first posters to it; from the others to the row above.
    const above = [box(180, 100, 80, 30), ...row(0, 0, 220, 440, 660)];
    expect(nextBox(box(0, 140), above, 'up', loose)).toBe(0);
    expect(nextBox(box(660, 140), above, 'up', loose)).toBe(4);
    // The last thing on a page all the same: there is no row beyond it.
    expect(nextBox(box(900, 200), [box(180, 100, 80, 30)], 'up', loose)).toBe(0);
  });

  it('of two under a wide one, the one under its middle', () => {
    expect(nextBox(box(0, 0, 400), row(100, 0, 150, 300), 'down')).toBe(1);
  });

  it('left and right stay in the row, at the nearest', () => {
    const boxes = [box(120, 0), box(240, 0), box(130, 60), box(0, 60)];
    expect(nextBox(box(0, 0), boxes, 'right')).toBe(0);
    expect(nextBox(box(360, 0), boxes, 'left')).toBe(1);
    // Nothing beside it: it stays, rather than land a row lower.
    expect(nextBox(box(360, 0), boxes, 'right')).toBe(-1);
  });

  it('neighbours may overlap by a focus frame, but what lies over the whole of it is not next to it', () => {
    expect(nextBox(box(0, 0), [box(95, 0)], 'right')).toBe(0);
    expect(nextBox(box(0, 0), [box(0, 35)], 'down')).toBe(0);
    expect(nextBox(box(0, 0, 100, 40), [box(10, 5, 60, 20)], 'down')).toBe(-1);
  });
});

/** A page as the shell draws it: the bar, a picture with its buttons, a shelf, a filter row. */
function Fixture({ children }: { children?: ReactNode }) {
  return (
    <>
      <nav data-testid="top-nav" data-at="300 0 600 40">
        <a href="/home" data-at="300 0 90 40">
          Home
        </a>
        <a href="/live" aria-current="page" data-at="400 0 90 40">
          Live
        </a>
      </nav>
      <main id="main" tabIndex={-1} data-shell-outlet="" data-at="0 0 1000 800">
        <section data-hero="home" data-at="0 0 1000 400">
          <div data-hero-actions="" data-at="20 300 400 50">
            <button type="button" data-at="20 300 120 50">
              Watch live
            </button>
            <button type="button" data-at="160 300 120 50">
              More info
            </button>
          </div>
        </section>
        <div data-at="0 420 1000 160">
          <div data-arrow-loose="" data-at="0 420 1000 30">
            <a href="/all" data-at="700 420 100 30">
              See all
            </a>
            <span data-arrow-skip="" data-at="920 420 60 30">
              <button type="button" data-at="920 420 30 30">
                Next
              </button>
            </span>
          </div>
          {[0, 1, 2].map((i) => (
            <button key={i} type="button" tabIndex={i === 0 ? 0 : -1} data-at={`${20 + i * 220} 460 200 110`}>
              {`Card ${i + 1}`}
            </button>
          ))}
        </div>
        {children}
      </main>
    </>
  );
}
const at = (name: string) => screen.getByRole('button', { name });
const press = (el: Element | null, key: string) => {
  (el as HTMLElement | null)?.focus();
  const e = new KeyboardEvent('keydown', { key, cancelable: true });
  return arrowMove(e);
};
const move = (el: Element | null, key: string) => {
  press(el, key)?.();
  return document.activeElement?.textContent;
};

describe('around a page', () => {
  it('from the picture to the shelf, along it, and back up', () => {
    render(<Fixture />);
    expect(move(at('Watch live'), 'ArrowRight')).toBe('More info');
    expect(move(at('More info'), 'ArrowDown')).toBe('Card 1');
    // Cards out of the Tab order are places all the same.
    expect(move(at('Card 1'), 'ArrowRight')).toBe('Card 2');
    expect(move(at('Card 2'), 'ArrowLeft')).toBe('Card 1');
    expect(move(at('Card 1'), 'ArrowUp')).toBe('Watch live');
    expect(move(at('Card 3'), 'ArrowUp')).toBe('See all');
    expect(move(screen.getByRole('link', { name: 'See all' }), 'ArrowDown')).toBe('Card 3');
  });

  it("passes by the shelf's own arrows, which step it for the mouse", () => {
    render(<Fixture />);
    expect(arrowTarget(screen.getByRole('link', { name: 'See all' }), 'right')).toBeNull();
  });

  it('up from the first row is the bar, at the place the page belongs to', () => {
    render(<Fixture />);
    expect(move(at('Watch live'), 'ArrowUp')).toBe('Live');
    // From something in the page's middle that has nothing above it too.
    expect(focusBar()).toBe(true);
    expect(document.activeElement?.textContent).toBe('Live');
  });

  it('shows the picture whole again for its own buttons, and scrolls no more than it takes for the rest', () => {
    render(<Fixture />);
    const main = document.getElementById('main')!;
    const into = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => undefined);
    main.scrollTop = 200;
    move(at('More info'), 'ArrowLeft');
    expect(main.scrollTop).toBe(0);
    expect(into).not.toHaveBeenCalled();
    move(at('More info'), 'ArrowDown');
    expect(into).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
    into.mockRestore();
  });

  it('with nothing focused, down enters the page at its main button and up is left to the page', () => {
    render(<Fixture />);
    (document.activeElement as HTMLElement | null)?.blur();
    expect(press(null, 'ArrowUp')).toBeNull();
    press(null, 'ArrowDown')?.();
    expect(document.activeElement?.textContent).toBe('Watch live');
    document.getElementById('main')!.focus();
    enterPage();
    expect(document.activeElement?.textContent).toBe('Watch live');
  });

  it('once the picture has scrolled away, the page is entered at its main list, or its first control', () => {
    render(
      <Fixture>
        <div data-skip-target="" data-at="0 600 1000 100">
          <button type="button" tabIndex={-1} data-at="0 600 1000 50">
            first row
          </button>
          <button type="button" tabIndex={0} data-at="0 650 1000 50">
            current row
          </button>
        </div>
      </Fixture>,
    );
    for (const el of document.querySelectorAll('[data-hero] [data-at], [data-hero]')) el.setAttribute('data-at', '20 -300 120 50');
    enterPage();
    expect(document.activeElement?.textContent).toBe('current row');
    document.querySelector('[data-skip-target]')!.remove();
    enterPage();
    expect(document.activeElement?.textContent).toBe('Watch live');
  });

  it('is only for a focus that shows: after a press with the mouse the arrows scroll, as anywhere', () => {
    render(<Fixture />);
    shows = false;
    for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) expect(press(at('More info'), key), key).toBeNull();
  });

  it('after a press on an empty part of a page that is scrolled, the arrows go on scrolling it', () => {
    render(<Fixture />);
    const main = document.getElementById('main')!;
    // At its top nothing is lost: they lead into the page.
    shows = false;
    expect(press(main, 'ArrowDown')).toBe(enterPage);
    main.scrollTop = 600;
    for (const key of ['ArrowDown', 'ArrowLeft', 'ArrowRight']) expect(press(main, key), key).toBeNull();
    // Given to it by a key (Escape out of something), or with nothing chosen at all, they do again.
    shows = true;
    expect(press(main, 'ArrowDown')).toBe(enterPage);
    main.blur();
    expect(press(null, 'ArrowDown')).toBe(enterPage);
  });

  it('passes by what only the app gives the focus to: a title, a message, a panel', () => {
    render(
      <Fixture>
        <button type="button" data-at="20 900 100 40">
          under them
        </button>
        <h1 tabIndex={-1} data-at="20 840 400 40">
          The title
        </h1>
        <div tabIndex={-1} data-at="20 800 400 30">
          It worked
        </div>
        <div role="tabpanel" tabIndex={-1} data-at="20 760 400 30">
          The chosen part
        </div>
        <div role="listitem" tabIndex={-1} data-at="20 700 400 40">
          A row
        </div>
      </Fixture>,
    );
    expect(move(at('under them'), 'ArrowUp')).toBe('A row');
    expect(move(screen.getByText('A row'), 'ArrowDown')).toBe('under them');
  });

  it('leaves alone a key something else took, any other key, and what is outside the page', () => {
    render(<Fixture />);
    at('More info').focus();
    const taken = new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true });
    taken.preventDefault();
    expect(arrowMove(taken)).toBeNull();
    expect(press(at('More info'), 'PageDown')).toBeNull();
    // The bar has its own arrow keys; the strip of what plays has the player's.
    expect(press(screen.getByRole('link', { name: 'Home' }), 'ArrowUp')).toBeNull();
  });
});

describe('what keeps the arrows', () => {
  const NONE: ArrowDir[] = [];
  const ALL: ArrowDir[] = ['up', 'down', 'left', 'right'];
  const SIDE: ArrowDir[] = ['left', 'right'];

  it.each<[string, ReactNode, ArrowDir[]]>([
    ['a slider', <div key="x" role="slider" aria-valuenow={1} tabIndex={0} data-own="" data-at="400 640 100 40" />, ALL],
    ['a list with a cursor of its own', <div key="x" role="listbox" tabIndex={0} data-own="" data-at="400 640 100 40" />, ALL],
    ["the guide's grid", <div key="x" role="grid" tabIndex={0} data-own="" data-at="400 640 100 40" />, ALL],
    ['a closed drop-down, none (Enter opens it)', <select key="x" data-own="" data-at="400 640 100 40" />, NONE],
    ['a box for a long text, around its caret', <textarea key="x" ref={(el) => el?.setSelectionRange(3, 3)} defaultValue="one two" data-own="" data-at="400 640 100 40" />, ALL],
    ['an empty box for a long text, along it', <textarea key="x" data-own="" data-at="400 640 100 40" />, SIDE],
    ['a number or a time', <input key="x" type="time" data-own="" data-at="400 640 100 40" />, ALL],
    ['a search field, along its text', <input key="x" type="search" data-own="" data-at="400 640 100 40" />, SIDE],
    ['a row of tabs, along it', <button key="x" type="button" role="tab" data-own="" data-at="400 640 100 40" />, SIDE],
    ['a check box, none', <input key="x" type="checkbox" data-own="" data-at="400 640 100 40" />, NONE],
  ])('%s', (_, widget, own) => {
    render(
      <Fixture>
        <button type="button" data-at="280 640 100 40">
          before
        </button>
        {widget}
        <button type="button" data-at="520 640 100 40">
          after
        </button>
        <button type="button" data-at="400 700 100 40">
          under
        </button>
      </Fixture>,
    );
    const el = document.querySelector('[data-own]');
    const keys = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };
    for (const dir of ALL) expect(press(el, keys[dir]) === null, dir).toBe(own.includes(dir));
  });

  it('a drop-down that shows its choices', () => {
    render(
      <Fixture>
        <select data-at="400 640 100 40" />
      </Fixture>,
    );
    const list = document.querySelector('select')!;
    // jsdom has no `:open`.
    const matches = list.matches.bind(list);
    list.matches = ((selector: string) => selector === ':open' || matches(selector)) as typeof list.matches;
    for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) expect(press(list, key), key).toBeNull();
  });

  it('a row of tabs is entered at the chosen one', () => {
    render(
      <Fixture>
        <div role="tablist" data-at="0 600 600 40">
          {['One', 'Two', 'Three'].map((n, i) => (
            <button key={n} type="button" role="tab" aria-selected={i === 2} tabIndex={i === 2 ? 0 : -1} data-at={`${20 + i * 200} 600 180 40`}>
              {n}
            </button>
          ))}
        </div>
      </Fixture>,
    );
    expect(move(at('Card 1'), 'ArrowDown')).toBe('Three');
  });

  it('a list with a cursor of its own is one place, whatever buttons its rows hold', () => {
    render(
      <Fixture>
        <div role="listbox" aria-label="Channels" tabIndex={0} data-at="0 600 1000 200">
          <div role="option" aria-selected={false} data-at="0 600 1000 40">
            <button type="button" tabIndex={-1} data-at="20 602 200 36">
              more for this one
            </button>
          </div>
        </div>
      </Fixture>,
    );
    press(at('Card 1'), 'ArrowDown')?.();
    expect(document.activeElement).toBe(screen.getByRole('listbox'));
  });

  it('what is inert, hidden or not drawn is no place to go', () => {
    render(
      <Fixture>
        <div inert data-at="0 600 200 40">
          <button type="button">inert</button>
        </div>
        <div aria-hidden="true" data-at="0 600 200 40">
          <button type="button">hidden</button>
        </div>
        <button type="button" disabled data-at="0 600 200 40">
          off
        </button>
        <button type="button" style={{ visibility: 'hidden' }} data-at="0 600 200 40">
          unseen
        </button>
        <button type="button" data-at="0 700 200 40">
          there
        </button>
      </Fixture>,
    );
    expect(move(at('Card 1'), 'ArrowDown')).toBe('there');
  });
});

describe('two columns side by side', () => {
  /** Settings: the sections at the start, and the one that is open beside them. */
  const columns = (
    <>
      <nav data-arrow-column="" data-at="20 600 200 200">
        {['Playback', 'Subtitles', 'Appearance', 'About'].map((n, i) => (
          <a key={n} href={`/${n}`} data-at={`20 ${600 + i * 44} 200 40`}>
            {n}
          </a>
        ))}
      </nav>
      <div data-arrow-column="" data-at="260 600 700 200">
        <button type="button" data-at="800 602 100 36">
          first switch
        </button>
        <button type="button" data-at="800 720 100 36">
          second switch
        </button>
      </div>
    </>
  );

  it('up and down stay in the one, however much nearer the other has something', () => {
    render(<Fixture>{columns}</Fixture>);
    expect(move(at('first switch'), 'ArrowDown')).toBe('second switch');
    expect(move(at('second switch'), 'ArrowUp')).toBe('first switch');
    expect(move(screen.getByRole('link', { name: 'Playback' }), 'ArrowDown')).toBe('Subtitles');
    // At the top of either, on to the row above both.
    expect(move(at('first switch'), 'ArrowUp')).toBe('Card 3');
    expect(move(screen.getByRole('link', { name: 'Playback' }), 'ArrowUp')).toBe('Card 1');
  });

  it('left and right lead from one to the other, at the same height or the nearest to it', () => {
    render(<Fixture>{columns}</Fixture>);
    expect(move(at('first switch'), 'ArrowLeft')).toBe('Playback');
    expect(move(screen.getByRole('link', { name: 'Playback' }), 'ArrowRight')).toBe('first switch');
    // Nothing stands beside Subtitles: the switch just above it is nearest.
    expect(move(screen.getByRole('link', { name: 'Subtitles' }), 'ArrowRight')).toBe('first switch');
    expect(move(screen.getByRole('link', { name: 'About' }), 'ArrowRight')).toBe('second switch');
    expect(arrowTarget(at('first switch'), 'right')).toBeNull();
  });
});

describe('the tools that hold under the bar', () => {
  /** Two shelves scrolled past, the third at the top of what shows, and the page's tools over it. */
  const scrolled = (
    <>
      <span data-at="0 -500 1000 1" />
      <div data-page-tools="" data-stuck="" data-at="0 40 1000 60">
        <button type="button" data-at="20 45 100 40">
          All channels
        </button>
      </div>
      {[-440, -190, 60, 310].map((top, i) => (
        <button key={top} type="button" data-at={`20 ${top + 60} 200 110`}>
          {`Shelf ${i + 1}`}
        </button>
      ))}
    </>
  );

  it('stand between the picture and the first shelf, not between any two further down', () => {
    render(<Fixture>{scrolled}</Fixture>);
    document.querySelectorAll('[data-hero] [data-at]').forEach((el) => el.setAttribute('data-at', '20 -700 100 40'));
    document.querySelectorAll('[data-hero] ~ div:not([data-page-tools])').forEach((el) => el.remove());
    expect(move(at('Shelf 4'), 'ArrowUp')).toBe('Shelf 3');
    expect(move(at('Shelf 3'), 'ArrowUp')).toBe('Shelf 2');
    expect(move(at('Shelf 2'), 'ArrowUp')).toBe('Shelf 1');
    expect(move(at('Shelf 1'), 'ArrowUp')).toBe('All channels');
    // Down from them is what shows under them now, and up is the bar, as it looks.
    expect(move(at('All channels'), 'ArrowDown')).toBe('Shelf 3');
    expect(move(at('All channels'), 'ArrowUp')).toBe('Live');
    // Back at the top of the page they are a row like any other, under the picture.
    document.querySelector('[data-page-tools]')!.removeAttribute('data-stuck');
    const place = (el: Element, top: number) => el.setAttribute('data-at', `20 ${top} 200 40`);
    place(at('Watch live'), 300);
    place(at('All channels'), 420);
    [1, 2, 3, 4].forEach((n) => place(at(`Shelf ${n}`), 300 + n * 200));
    expect(move(at('All channels'), 'ArrowUp')).toBe('Watch live');
  });
});

describe('inside something that lies over the page', () => {
  const key = (name: string, more = {}): KeyboardEvent => new KeyboardEvent('keydown', { key: name, ...more });
  const sheet = (): HTMLElement => screen.getByTestId('sheet');
  const press = (name: string): void => arrowMoveIn(sheet(), key(name))?.();

  beforeEach(() => {
    render(
      <>
        <main id="main">
          <button data-at="0 0 100 40">Page</button>
        </main>
        <div data-testid="sheet">
          <div role="tab" tabIndex={0} aria-selected data-at="0 200 100 40">
            Tab
          </div>
          <button data-at="0 260 100 40">First</button>
          <button data-at="120 260 100 40">Second</button>
          <input aria-label="Find" data-at="400 200 100 40" />
        </div>
      </>,
    );
  });

  it('goes from control to control, and stays in it at its edges', () => {
    screen.getByText('Tab').focus();
    press('ArrowDown');
    expect(document.activeElement).toBe(screen.getByText('First'));
    press('ArrowRight');
    expect(document.activeElement).toBe(screen.getByText('Second'));
    press('ArrowUp');
    expect(document.activeElement).toBe(screen.getByText('Tab'));
    // The page lies above it, and is not its business.
    expect(arrowMoveIn(sheet(), key('ArrowUp'))).toBeNull();
  });

  it('leaves alone what uses the arrows itself, a key with another one held, and a focus elsewhere', () => {
    screen.getByText('Tab').focus();
    expect(arrowMoveIn(sheet(), key('ArrowRight'))).toBeNull();
    expect(arrowMoveIn(sheet(), key('ArrowDown', { shiftKey: true }))).toBeNull();
    expect(arrowMoveIn(sheet(), key('Enter'))).toBeNull();
    screen.getByRole('textbox', { name: 'Find' }).focus();
    expect(arrowMoveIn(sheet(), key('ArrowLeft'))).toBeNull();
    press('ArrowDown');
    expect(document.activeElement).toBe(screen.getByText('Second'));
    screen.getByText('Page').focus();
    expect(arrowMoveIn(sheet(), key('ArrowDown'))).toBeNull();
  });
});

describe('leaving a list whose rows take no focus of their own', () => {
  it('goes to what is above it, else to the bar', () => {
    render(
      <Fixture>
        <div role="listbox" aria-label="Channels" tabIndex={0} data-at="0 600 1000 200" onKeyDown={(e) => e.key === 'ArrowUp' && leaveUp(e)}>
          <div role="option" id="first" aria-selected data-at="0 600 200 200" />
        </div>
      </Fixture>,
    );
    const list = screen.getByRole('listbox');
    list.focus();
    expect(fireEvent.keyDown(list, { key: 'ArrowUp' })).toBe(false);
    // Straight above its middle.
    expect(document.activeElement?.textContent).toBe('Card 3');
    // With a cursor, straight above that.
    list.setAttribute('aria-activedescendant', 'first');
    list.focus();
    fireEvent.keyDown(list, { key: 'ArrowUp' });
    expect(document.activeElement?.textContent).toBe('Card 1');
    list.removeAttribute('aria-activedescendant');
    document.querySelectorAll('main > :not([role="listbox"])').forEach((el) => el.remove());
    list.focus();
    fireEvent.keyDown(list, { key: 'ArrowUp' });
    expect(document.activeElement?.textContent).toBe('Live');
  });
});

describe('in the app', () => {
  function Buttons() {
    const [dialog, setDialog] = useState(false);
    return (
      <Page>
        <button type="button" data-at="0 100 100 40">
          one
        </button>
        <button type="button" data-at="0 200 100 40" onClick={() => setDialog(true)}>
          two
        </button>
        {dialog && (
          <div role="dialog" aria-modal="true" aria-label="over it">
            <button type="button" data-at="0 300 100 40">
              three
            </button>
          </div>
        )}
      </Page>
    );
  }
  const show = async () => {
    rpcMock.reset();
    rpcMock.handlers['settings.get'] = () => settings();
    rpcMock.handlers['sources.list'] = () => [];
    useShellStore.setState({ paletteOpen: false, helpOpen: false, takeover: null, header: null, headerOwner: null });
    renderRoutes([{ path: '/', element: <ShellLayout />, children: [{ path: 'here', element: <Buttons /> }] }], '/here');
    await screen.findByText('one');
  };

  it('the keys work on every page', async () => {
    await show();
    at('one').focus();
    expect(fireEvent.keyDown(at('one'), { key: 'ArrowDown' })).toBe(false);
    expect(document.activeElement).toBe(at('two'));
    fireEvent.keyDown(at('two'), { key: 'ArrowUp' });
    expect(document.activeElement).toBe(at('one'));
    // No sideways neighbour: the key stays the browser's.
    expect(fireEvent.keyDown(at('one'), { key: 'ArrowRight' })).toBe(true);
  });

  it('but not under a dialog, nor in a streaming service\'s look, which has keys of its own', async () => {
    await show();
    fireEvent.click(at('two'));
    at('one').focus();
    fireEvent.keyDown(at('one'), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(at('one'));
    cleanup();
    await show();
    act(() => useShellStore.getState().setTakeover('netflix'));
    at('one').focus();
    fireEvent.keyDown(at('one'), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(at('one'));
    act(() => useShellStore.getState().setTakeover(null));
  });
});
