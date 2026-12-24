/** Moving with the arrow keys alone: which control an arrow leads to, from where things stand on the screen. */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { arrowTarget, nextBox } from '../arrowFlow';

const box = (left: number, top: number, width: number, height: number) => ({ left, top, right: left + width, bottom: top + height });

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('nextBox', () => {
  it('goes to the nearest row, and in it to what is straight above or below', () => {
    const from = box(100, 100, 100, 40);
    // A short row between two long ones is not jumped over, though it is off to the side.
    const boxes = [box(400, 160, 100, 40), box(100, 400, 100, 40), box(120, 0, 60, 40)];
    expect(nextBox(from, boxes, 'down')).toBe(0);
    expect(nextBox(from, boxes, 'up')).toBe(2);
  });

  it('stays in the row for left and right', () => {
    const from = box(100, 100, 100, 40);
    expect(nextBox(from, [box(210, 145, 50, 40), box(300, 100, 50, 40)], 'right')).toBe(1);
    expect(nextBox(from, [box(300, 100, 50, 40)], 'left')).toBe(-1);
  });
});

describe('a row of tools held under the bar', () => {
  /** A page scrolled by 300: its field (at 90 in the page) is held at 80, the first row is hidden behind it. */
  function page() {
    document.body.innerHTML = `
      <main id="main" data-shell-outlet="">
        <span></span>
        <div data-page-tools="" data-stuck=""><input id="field"></div>
        <button id="hidden">Play</button>
        <button id="shown">See all</button>
      </main>`;
    const at: Record<string, ReturnType<typeof box>> = { field: box(60, 86, 1300, 60), hidden: box(90, 60, 200, 50), shown: box(200, 200, 60, 20) };
    vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.matches('span')) return box(0, -210, 1440, 1) as DOMRect;
      if (this.matches('[data-page-tools]')) return box(0, 80, 1440, 72) as DOMRect;
      return (at[this.id] ?? box(0, 0, 0, 0)) as DOMRect;
    });
    return (id: string) => document.getElementById(id)!;
  }

  it('is passed on the way up only after what is hidden behind it', () => {
    const el = page();
    expect(arrowTarget(el('shown'), 'up')?.id).toBe('hidden');
    expect(arrowTarget(el('hidden'), 'up')?.id).toBe('field');
  });

  it('leads down to what shows under it, and up out of the page', () => {
    const el = page();
    expect(arrowTarget(el('field'), 'down')?.id).toBe('shown');
    expect(arrowTarget(el('field'), 'up')).toBeNull();
  });
});
