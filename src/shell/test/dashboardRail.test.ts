import { afterEach, describe, expect, it, vi } from 'vitest';

import { stepShelf } from '@/ui';

function stubMotion(reduce: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: reduce && q.includes('prefers-reduced-motion: reduce'), media: q }));
}

/** A track 1000 px wide with cards 300 px apart, scrolled `at` px from its start. */
function track(at: number, dir: 'ltr' | 'rtl' = 'ltr') {
  const el = document.createElement('ul');
  el.style.direction = dir;
  for (let i = 0; i < 20; i++) {
    const card = document.createElement('li');
    Object.defineProperty(card, 'offsetLeft', { value: dir === 'rtl' ? 1000 - 300 * (i + 1) : 300 * i });
    el.append(card);
  }
  Object.defineProperties(el, { clientWidth: { value: 1000 }, scrollWidth: { value: 6000 }, scrollLeft: { value: dir === 'rtl' ? -at : at } });
  const scrollTo = vi.fn();
  el.scrollTo = scrollTo as unknown as typeof el.scrollTo;
  document.body.append(el);
  return { el, scrollTo };
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('stepping a row of cards with its arrows', () => {
  it('jumps instantly under prefers-reduced-motion: reduce, and glides otherwise', () => {
    for (const [reduce, behavior] of [[true, 'auto'], [false, 'smooth']] as const) {
      stubMotion(reduce);
      const { el, scrollTo } = track(0);
      stepShelf(el, 1);
      expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior }));
    }
  });

  it('moves by whole cards, forward and back, and the other way round in a right-to-left page', () => {
    stubMotion(false);
    const left = (el: ReturnType<typeof track>) => (el.scrollTo.mock.calls[0]![0] as { left: number }).left;
    const forward = track(0);
    stepShelf(forward.el, 1);
    const step = left(forward);
    expect(step).toBeGreaterThan(0);
    expect(step % 300).toBe(0);
    const back = track(step);
    stepShelf(back.el, -1);
    expect(left(back)).toBe(0);
    const rtl = track(0, 'rtl');
    stepShelf(rtl.el, 1);
    expect(left(rtl)).toBe(-step);
  });
});
