import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { computeMpvLayout, measureMpvLayout, rectOf, type Rect } from './mpvBounds';

const R = (left: number, top: number, width: number, height: number): Rect => rectOf({ left, top, width, height });

/** A rect on a small integer grid, so pixels can be counted. */
const gridRect = (max: number) =>
  fc
    .tuple(fc.integer({ min: 0, max: max - 1 }), fc.integer({ min: 0, max: max - 1 }), fc.integer({ min: 1, max }), fc.integer({ min: 1, max }))
    .map(([l, t, w, h]) => R(l, t, w, h));

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
const overlapArea = (a: Box, b: Box): number =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
const covers = (b: Box, x: number, y: number): boolean => x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height;

describe('computeMpvLayout props (71f11953: overlapping cutouts showed the video again on macOS)', () => {
  it('holes never overlap one another, and still cover every pixel of every cut inside the video', () => {
    const check = (surface: Rect, reserved: Rect[], overlays: Rect[]) => {
      const { bounds, holes } = computeMpvLayout(surface, { reserved, overlays, float: true });
      if (!bounds) return;
      for (let i = 0; i < holes.length; i++) for (let j = i + 1; j < holes.length; j++) expect(overlapArea(holes[i]!, holes[j]!)).toBe(0);
      for (const cut of [...reserved, ...overlays]) {
        for (let x = Math.max(cut.left, bounds.x); x < Math.min(cut.right, bounds.x + bounds.width); x++) {
          for (let y = Math.max(cut.top, bounds.y); y < Math.min(cut.bottom, bounds.y + bounds.height); y++) {
            expect(holes.some((h) => covers(h, x - bounds.x, y - bounds.y))).toBe(true);
          }
        }
      }
    };
    // The concrete case: a tooltip crossing the control bar.
    check(R(0, 0, 800, 500), [R(0, 440, 800, 60)], [R(250, 420, 230, 35)]);
    fc.assert(
      fc.property(gridRect(40), fc.array(gridRect(40), { maxLength: 2 }), fc.array(gridRect(40), { maxLength: 3 }), (surface, reserved, overlays) =>
        check(surface, reserved, overlays),
      ),
    );
  });
});

describe('measureMpvLayout props (7d1e7ca0: window fill hid the control bar under the native video)', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('in window fill the video fills the window and the control bar is cut out of it, whatever clips the page behind', () => {
    let rects: Record<string, { left: number; top: number; width: number; height: number }> = {};
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const r = rects[this.id] ?? rects['surface']!;
      return { ...r, x: r.left, y: r.top, right: r.left + r.width, bottom: r.top + r.height, toJSON: () => r } as DOMRect;
    });
    const width = vi.spyOn(window, 'innerWidth', 'get');
    const height = vi.spyOn(window, 'innerHeight', 'get');
    const check = (w: number, h: number, bar: number, scroller: { left: number; top: number; width: number; height: number }) => {
      // The docked page's scroller clips; window fill raises the player out of it.
      document.body.innerHTML = `
        <div id="scroller" style="overflow: hidden"><div data-player-window-layer="" id="layer"><div data-player-host="" id="host">
          <div data-mpv-surface="" id="surface"></div>
          <div data-player-controls="" id="controls"></div>
        </div></div></div>`;
      width.mockReturnValue(w);
      height.mockReturnValue(h);
      rects = {
        scroller,
        layer: { left: 0, top: 0, width: w, height: h },
        host: { left: 0, top: 0, width: w, height: h },
        surface: { left: 0, top: 0, width: w, height: h },
        controls: { left: 0, top: h - bar, width: w, height: bar },
      };
      expect(measureMpvLayout(document.getElementById('surface')!)).toEqual({
        bounds: { x: 0, y: 0, width: w, height: h },
        holes: [{ x: 0, y: h - bar, width: w, height: bar }],
      });
    };
    // The concrete case from the fix.
    check(1000, 600, 100, { left: 0, top: 0, width: 1000, height: 600 });
    fc.assert(
      fc.property(
        fc.integer({ min: 200, max: 3000 }),
        fc.integer({ min: 200, max: 2000 }),
        fc.integer({ min: 20, max: 150 }),
        fc.record({ left: fc.integer({ min: 0, max: 100 }), top: fc.integer({ min: 0, max: 100 }), width: fc.integer({ min: 100, max: 3000 }), height: fc.integer({ min: 100, max: 2000 }) }),
        check,
      ),
    );
  });
});
