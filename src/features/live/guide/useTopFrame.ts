/**
 * The guide's top gives way to the grid once that is scrolled down, and takes its room back at the
 * grid's first rows. The layout changes in one step, so a scroll never lays the page out frame by
 * frame; what moved is then drawn on its way from where it was. The sheet slides over the picture, the
 * title shrinks to its line.
 *
 * On the way back the sheet slides first and its layout follows (`raised` outlasts `tall`): the other
 * way round, its shorter box would leave the foot of the page empty until it got there.
 */

import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';

import { motionOff } from '@/ui';

/** As `--ease-enter`. */
const MOVE: KeyframeAnimationOptions = { duration: 260, easing: 'cubic-bezier(0.22, 0.8, 0.26, 1)' };
/** The grid takes the room this many rows down, and gives it back this near its first row. */
const TAKE_AT = 0.6;
const GIVE_AT = 0.25;
/** It takes it only with this many rows more than it could show then: a short list has no use for it. */
const SPARE_ROWS = 2;

/** Whether the grid has the top's room, scrolled `y` px down with `spare` px more than it could show with it. */
export function takesRoom(had: boolean, y: number, spare: number, row: number): boolean {
  return had ? y > GIVE_AT * row : y > TAKE_AT * row && spare > SPARE_ROWS * row;
}

interface Place {
  left: number;
  right: number;
  top: number;
  /** What its size goes by: the letters of the title, the width of the corner's picture. */
  size: number;
}

/** The parts of the top that travel (`data-top-part`), where they are drawn now. */
function placesIn(top: HTMLElement): Map<string, Place> {
  const out = new Map<string, Place>();
  for (const el of top.querySelectorAll<HTMLElement>('[data-top-part]')) {
    const { left, right, top: y, width } = el.getBoundingClientRect();
    const part = el.dataset.topPart!;
    out.set(part, { left, right, top: y, size: part === 'title' ? parseFloat(getComputedStyle(el).fontSize) : width });
  }
  return out;
}

export interface TopFrame {
  /** The top keeps to its one line. */
  tall: boolean;
  /** The sheet's layout has the rest of it. */
  raised: boolean;
  /** The grid is scrolled (see {@link takesRoom}). */
  follow(y: number, spare: number, row: number): void;
  /** The grid starts over at its first row, or is gone. */
  reset(): void;
}

export function useTopFrame(top: RefObject<HTMLElement | null>, sheet: RefObject<HTMLElement | null>): TopFrame {
  const [frame, setFrame] = useState({ tall: false, raised: false });
  const { tall, raised } = frame;
  /** What was last asked for: scroll events outrun renders. */
  const wanted = useRef(false);
  const before = useRef<{ sheet: number; parts: Map<string, Place> } | null>(null);
  const running = useRef<Animation[]>([]);
  const stop = () => {
    for (const a of running.current) a.cancel();
    running.current = [];
  };

  const change = useCallback(
    (next: boolean, moves: boolean) => {
      if (next === wanted.current) return;
      wanted.current = next;
      const from = top.current;
      const box = sheet.current;
      const drawn = moves && !!from && !!box && typeof box.animate === 'function' && !motionOff();
      before.current = drawn ? { sheet: box.getBoundingClientRect().top, parts: placesIn(from) } : null;
      setFrame({ tall: next, raised: next || drawn });
    },
    [top, sheet],
  );

  const shown = useRef(tall);
  useLayoutEffect(() => {
    if (shown.current === tall) return;
    shown.current = tall;
    const from = before.current;
    before.current = null;
    stop();
    const root = top.current;
    const box = sheet.current;
    if (!from || !root || !box) return;
    const run = (el: HTMLElement, frames: Keyframe[], options?: KeyframeAnimationOptions) => {
      const a = el.animate(frames, { ...MOVE, ...options });
      running.current.push(a);
      return a;
    };
    // The sheet, from where it is drawn to where its layout is, or to where that is about to go.
    const y = from.sheet - box.getBoundingClientRect().top;
    const slide = run(box, [{ transform: `translateY(${y}px)` }, { transform: `translateY(${tall ? 0 : root.offsetHeight - box.offsetTop}px)` }], tall ? undefined : { fill: 'forwards' });
    if (!tall) slide.onfinish = () => setFrame((f) => (f.tall ? f : { tall: false, raised: false }));
    const rtl = getComputedStyle(root).direction === 'rtl';
    const places = placesIn(root);
    for (const el of root.querySelectorAll<HTMLElement>('[data-top-part]')) {
      const part = el.dataset.topPart!;
      const was = from.parts.get(part);
      const now = places.get(part);
      if (!was || !now || !(now.size > 0)) continue;
      if (part === 'actions') {
        // They change sides, and would cross the title on the way.
        run(el, [{ opacity: 0 }, { opacity: 1 }]);
        continue;
      }
      const x = rtl ? was.right - now.right : was.left - now.left;
      const scale = part === 'facts' ? 1 : was.size / now.size;
      const transformOrigin = rtl ? '100% 0' : '0 0';
      run(el, [{ transform: `translate(${x}px, ${was.top - now.top}px) scale(${scale})`, transformOrigin }, { transform: 'none', transformOrigin }]);
    }
  }, [tall, top, sheet]);
  // The sheet's layout has caught up with its slide: in the same frame, one replaces the other.
  useLayoutEffect(() => {
    if (!raised) stop();
  }, [raised]);
  useLayoutEffect(() => stop, []);

  const follow = useCallback((y: number, spare: number, row: number) => change(takesRoom(wanted.current, y, spare, row), true), [change]);
  const reset = useCallback(() => change(false, false), [change]);
  return { tall, raised, follow, reset };
}
