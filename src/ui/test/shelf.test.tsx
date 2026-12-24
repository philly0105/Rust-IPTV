/**
 * The arrows of a shelf (Shelf.tsx): a step shows whole cards again, with the last one seen still
 * there, in both directions of writing, and there are none where there is nothing to step to.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ShelfArrows, shelfStep, stepShelf } from '..';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);

describe('shelfStep', () => {
  // Cards of 200 with a gap of 16, in a window that shows five and a bit.
  const pitch = 216;
  const shown = 1200;

  it('ends at the start of a card, and the last whole one seen is seen again', () => {
    let at = 0;
    for (let i = 0; i < 6; i++) {
      const to = shelfStep(at, 1, shown, pitch);
      expect(to % pitch).toBe(0);
      const lastWhole = Math.floor((at + shown) / pitch) - 1;
      expect(to / pitch).toBeLessThanOrEqual(lastWhole);
      expect(to).toBeGreaterThan(at);
      at = to;
    }
    for (let i = 0; i < 8; i++) at = shelfStep(at, -1, shown, pitch);
    expect(at).toBe(0);
  });

  it('straightens a shelf that was swiped to somewhere between two cards', () => {
    expect(shelfStep(250, 1, shown, pitch) % pitch).toBe(0);
    expect(shelfStep(250, -1, shown, pitch)).toBe(0);
  });

  it('one card at least, where a card is wider than most of the window', () => {
    expect(shelfStep(0, 1, 300, 320)).toBe(320);
    expect(shelfStep(320, -1, 300, 320)).toBe(0);
  });

  it('most of what shows, before the cards have a width', () => {
    expect(shelfStep(0, 1, 1000, 0)).toBe(800);
    expect(shelfStep(100, -1, 1000, NaN)).toBe(0);
  });
});

describe('stepShelf', () => {
  function track(rtl: boolean, scrollLeft: number) {
    const el = document.createElement('ul');
    el.style.direction = rtl ? 'rtl' : 'ltr';
    for (let i = 0; i < 12; i++) {
      const li = document.createElement('li');
      Object.defineProperty(li, 'offsetLeft', { value: rtl ? 1000 - i * 216 : i * 216 });
      el.append(li);
    }
    Object.defineProperty(el, 'clientWidth', { value: 1200 });
    el.scrollLeft = scrollLeft;
    el.scrollTo = vi.fn() as never;
    document.body.append(el);
    return el;
  }

  it('to the left in a language written from the right, where the scroll counts down from nought', () => {
    const ltr = track(false, 0);
    stepShelf(ltr, 1);
    expect(ltr.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ left: 864 }));
    const rtl = track(true, -864);
    stepShelf(rtl, 1);
    expect(rtl.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ left: -1728 }));
    stepShelf(rtl, -1);
    expect(rtl.scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ left: -0 }));
  });
});

describe('ShelfArrows', () => {
  it('none where everything fits', () => {
    const view = render(<ShelfArrows back={false} next={false} onStep={() => undefined} />);
    expect(view.container.innerHTML).toBe('');
  });

  it('both stay where they are, and the one with nothing to step to is off', () => {
    const onStep = vi.fn();
    const view = render(<ShelfArrows back={false} next onStep={onStep} />);
    const [back, next] = screen.getAllByRole<HTMLButtonElement>('button') as [HTMLButtonElement, HTMLButtonElement];
    expect(back.getAttribute('aria-label')).toBe('shelfBack');
    expect(back.disabled).toBe(true);
    fireEvent.click(next);
    expect(onStep).toHaveBeenLastCalledWith(1);
    view.rerender(<ShelfArrows back next={false} onStep={onStep} />);
    fireEvent.click(screen.getAllByRole('button')[0]!);
    expect(onStep).toHaveBeenLastCalledWith(-1);
    expect(screen.getAllByRole<HTMLButtonElement>('button')[1]!.disabled).toBe(true);
  });

  it('are passed by with the arrow keys, and by Tab too where the shelf has keys of its own', () => {
    const view = render(<ShelfArrows back next onStep={() => undefined} mouseOnly />);
    expect(view.container.querySelector('[data-arrow-skip]')).not.toBeNull();
    for (const b of screen.getAllByRole('button')) expect(b.tabIndex).toBe(-1);
    view.rerender(<ShelfArrows back next onStep={() => undefined} />);
    for (const b of screen.getAllByRole('button')) expect(b.tabIndex).toBe(0);
  });
});
