import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  capacityOf,
  directionOf,
  fitLayout,
  isLayout,
  layoutFits,
  LAYOUTS,
  MAX_TILES,
  nextLayout,
  neighbour,
  sameSizeLayout,
  type Box,
} from '../layout';

const box = (left: number, top: number, width: number, height: number): Box => ({ left, top, width, height });

describe('layouts', () => {
  it('has three layouts of two or four slots', () => {
    expect(LAYOUTS).toEqual(['1x2', '2x2', '1+3']);
    expect(LAYOUTS.map(capacityOf)).toEqual([2, 4, 4]);
    expect(MAX_TILES).toBe(4);
    expect(isLayout('2x2')).toBe(true);
    expect(isLayout('4x4')).toBe(false);
    expect(isLayout(undefined)).toBe(false);
  });

  it('fits a tile count, falling back to the grid', () => {
    expect(layoutFits('1x2', 2)).toBe(true);
    expect(layoutFits('1x2', 3)).toBe(false);
    expect(fitLayout('1x2', 3)).toBe('2x2');
    expect(fitLayout('1+3', 4)).toBe('1+3');
  });

  it('cycles only through layouts that hold the tiles', () => {
    expect(nextLayout('1x2', 2)).toBe('2x2');
    expect(nextLayout('2x2', 2)).toBe('1+3');
    expect(nextLayout('1+3', 2)).toBe('1x2');
    expect(nextLayout('1+3', 3)).toBe('2x2');
    expect(nextLayout('2x2', 4)).toBe('1+3');
  });

  it('takes "Same size" for two in a row while two channels are up, and for the grid from the third on', () => {
    expect([1, 2, 3, 4].map(sameSizeLayout)).toEqual(['1x2', '1x2', '2x2', '2x2']);
  });
});

/** What a sum of the stylesheet comes to: + - * / ( ), min(), max() and calc() over named lengths. */
function sum(text: string, lengths: Record<string, number>): number {
  const tokens = text.match(/100cq[wh]|[\d.]+|--[a-z-]+|min|max|calc|var|[-+*/(),]/g)!;
  let i = 0;
  const list = (): number[] => {
    const out = [add()];
    while (tokens[i] === ',') {
      i += 1;
      out.push(add());
    }
    i += 1; // )
    return out;
  };
  const one = (): number => {
    const token = tokens[i++]!;
    if (token === '(') return list()[0]!;
    if (token === 'min' || token === 'max' || token === 'calc') {
      i += 1;
      const values = list();
      return token === 'calc' ? values[0]! : Math[token](...values);
    }
    if (token === 'var') {
      const name = tokens[i + 1]!;
      i += 3;
      return lengths[name]!;
    }
    return token in lengths ? lengths[token]! : Number(token);
  };
  const times = (): number => {
    let n = one();
    while (tokens[i] === '*' || tokens[i] === '/') n = tokens[i++] === '*' ? n * one() : n / one();
    return n;
  };
  function add(): number {
    let n = times();
    while (tokens[i] === '+' || tokens[i] === '-') n = tokens[i++] === '+' ? n + times() : n - times();
    return n;
  }
  return add();
}

describe('the sizes in wall.css', () => {
  const css = readFileSync(join(process.cwd(), 'src/features/multiview/wall.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const G = 14;
  /** The rule of `layout` in the block for this kind of room: its own lengths, and its columns. */
  const rule = (block: string, layout: string): string => {
    const from = css.slice(css.indexOf(block));
    const at = from.indexOf(`.wall[data-layout='${layout}'] {`);
    return from.slice(at, from.indexOf('}', at));
  };
  const BESIDE = '(aspect-ratio >= 16 / 9)';
  const ON_TOP = '(aspect-ratio < 16 / 9)';
  const FITTED = '@container wall (width >= 42rem) {';

  /** Each place's box in a room of W x H, large one first; `total` is the whole wall. */
  function places(layout: '1x2' | '2x2' | '1+3', W: number, H: number, block = layout !== '1+3' ? FITTED : W / H >= 16 / 9 ? BESIDE : ON_TOP) {
    const text = rule(block, layout);
    const lengths: Record<string, number> = { '--g': G, '100cqw': W, '100cqh': H };
    for (const [, name, value] of text.matchAll(/(--[thw]):([^;]+);/g)) lengths[name!] = sum(value!, lengths);
    const h = lengths['--h']!;
    const columns = /grid-template-columns:([^;]+);/.exec(text)![1]!.trim();
    if (layout === '1+3' && block === ON_TOP) {
      const w = lengths['--w']!;
      const small = (w - 2 * G) / 3;
      return { sizes: [w, small], h, total: { w, h: (w * 9) / 16 + G + (small * 9) / 16 } };
    }
    if (layout === '1+3') {
      const [large, small] = columns.split(/\) calc\(/).map((c, i) => sum(i ? `calc(${c}` : `${c})`, lengths)) as [number, number];
      return { sizes: [large, small], h, total: { w: large + G + small, h: Math.max((large * 9) / 16, 3 * ((small * 9) / 16) + 2 * G) } };
    }
    const each = sum(columns.replace(/^repeat\(2, /, '').replace(/\)$/, ''), lengths);
    const rows = layout === '2x2' ? 2 : 1;
    return { sizes: [each], h, total: { w: 2 * each + G, h: (rows * each * 9) / 16 + (rows - 1) * G } };
  }

  // From a small window's room to a large screen, square to very wide.
  const ROOMS = [
    [700, 420],
    [1100, 480],
    [1100, 900],
    [1440, 662],
    [1600, 900],
    [1920, 1080],
    [2560, 1100],
    [900, 1400],
  ] as const;

  it.each(LAYOUTS)('%s fits every room, every picture 16:9, and is as large as the room allows', (layout) => {
    for (const [W, H] of ROOMS) {
      const { total, h } = places(layout, W, H);
      const room = `${layout} in ${W}x${H}`;
      // The height the margin is worked out from is the height there is.
      expect(h, room).toBeCloseTo(total.h, 6);
      expect(total.w, room).toBeLessThanOrEqual(W + 0.001);
      expect(total.h, room).toBeLessThanOrEqual(H + 0.001);
      // It touches the room's sides, or its top and bottom.
      expect(Math.min(W - total.w, H - total.h), room).toBeCloseTo(0, 6);
    }
  });

  it('puts the large one beside the others in a wide room and across the top in a tall one, whichever makes it larger', () => {
    for (const [W, H] of ROOMS) {
      const chosen = places('1+3', W, H).sizes[0]!;
      const other = places('1+3', W, H, W / H >= 16 / 9 ? ON_TOP : BESIDE).sizes[0]!;
      expect(chosen, `${W}x${H}`).toBeGreaterThanOrEqual(other - G);
    }
  });
});

describe('arrow focus (neighbour)', () => {
  it('maps arrow keys to directions', () => {
    expect(directionOf('ArrowLeft')).toBe('left');
    expect(directionOf('ArrowDown')).toBe('down');
    expect(directionOf('Enter')).toBeNull();
  });

  // 2x2: 0 1 / 2 3
  const grid = [box(0, 0, 100, 56), box(104, 0, 100, 56), box(0, 60, 100, 56), box(104, 60, 100, 56)];

  it('moves within a 2x2 grid and stops at the edges', () => {
    expect(neighbour(grid, 0, 'right')).toBe(1);
    expect(neighbour(grid, 0, 'down')).toBe(2);
    expect(neighbour(grid, 3, 'left')).toBe(2);
    expect(neighbour(grid, 3, 'up')).toBe(1);
    expect(neighbour(grid, 0, 'left')).toBeNull();
    expect(neighbour(grid, 0, 'up')).toBeNull();
  });

  it('follows the screen in 1+3: right from the large tile goes to the small one level with its middle', () => {
    const wall = [box(0, 0, 300, 169), box(304, 0, 100, 56), box(304, 60, 100, 56), box(304, 120, 100, 56)];
    expect(neighbour(wall, 0, 'right')).toBe(2);
    expect(neighbour(wall, 1, 'left')).toBe(0);
    expect(neighbour(wall, 2, 'left')).toBe(0);
    expect(neighbour(wall, 1, 'down')).toBe(2);
    expect(neighbour(wall, 3, 'down')).toBeNull();
  });

  it('walks a stacked column on narrow screens', () => {
    const stack = [box(0, 0, 360, 202), box(0, 206, 360, 202), box(0, 412, 360, 202)];
    expect(neighbour(stack, 0, 'down')).toBe(1);
    expect(neighbour(stack, 2, 'up')).toBe(1);
    expect(neighbour(stack, 1, 'right')).toBeNull();
  });

  it('mirrors in right-to-left layouts because it reads the boxes, not the order', () => {
    // RTL 2x2: slot 0 sits on the right.
    const rtl = [box(104, 0, 100, 56), box(0, 0, 100, 56), box(104, 60, 100, 56), box(0, 60, 100, 56)];
    expect(neighbour(rtl, 0, 'left')).toBe(1);
    expect(neighbour(rtl, 0, 'right')).toBeNull();
  });

  it('skips slots that were not measured', () => {
    expect(neighbour([box(0, 0, 10, 10), null, box(40, 0, 10, 10)], 0, 'right')).toBe(2);
    expect(neighbour([null, box(0, 0, 10, 10)], 0, 'right')).toBeNull();
  });
});
