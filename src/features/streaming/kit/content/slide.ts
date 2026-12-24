/**
 * The scripted page slide of a row's track. The browser's own smooth scroll has a length and curve
 * a look cannot set, and several services are known by a long, eased page slide, so the track moves
 * itself one frame at a time along the look's `pageMs` and `pageEase`.
 *
 * Positions here are distances from the track's inline start, always positive: in right-to-left
 * `scrollLeft` runs negative, and `writeScroll` turns the distance back into it.
 */

/** A cubic-bezier timing function, as CSS defines it: x is time, y is progress. */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  // Polynomial coefficients of x(s) and y(s) for the curve through (0,0), (x1,y1), (x2,y2), (1,1).
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const xAt = (s: number) => ((ax * s + bx) * s + cx) * s;
  const yAt = (s: number) => ((ay * s + by) * s + cy) * s;
  const slopeAt = (s: number) => (3 * ax * s + 2 * bx) * s + cx;
  /** The curve parameter whose x is `t`: Newton's method, then bisection where the slope is flat. */
  const solve = (t: number) => {
    let s = t;
    for (let i = 0; i < 8; i++) {
      const err = xAt(s) - t;
      if (Math.abs(err) < 1e-6) return s;
      const d = slopeAt(s);
      if (Math.abs(d) < 1e-6) break;
      s -= err / d;
    }
    let lo = 0;
    let hi = 1;
    s = t;
    for (let i = 0; i < 30 && hi - lo > 1e-6; i++) {
      if (xAt(s) < t) lo = s;
      else hi = s;
      s = (lo + hi) / 2;
    }
    return s;
  };
  return (t: number) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    return yAt(solve(t));
  };
}

/** The track's scroll distance from its inline start. */
export function readScroll(el: HTMLElement): number {
  return Math.abs(el.scrollLeft);
}

/** Moves the track to `pos` px from its inline start, at once. */
export function writeScroll(el: HTMLElement, pos: number, rtl: boolean): void {
  el.scrollLeft = rtl ? -pos : pos;
}

/** The farthest the track can scroll. */
export function maxScroll(el: HTMLElement): number {
  return Math.max(0, el.scrollWidth - el.clientWidth);
}

/** One page: the track's width less one card, so the card cut at the edge comes in whole. */
export function pageLength(clientWidth: number, step: number): number {
  return Math.max(step, clientWidth - step);
}

/** How far one page moves: the page length rounded to whole cards, at least one. */
export function pageStride(clientWidth: number, step: number): number {
  if (step <= 0) return Math.max(1, clientWidth);
  return Math.max(1, Math.round(pageLength(clientWidth, step) / step)) * step;
}

/**
 * Where a page step from `from` lands: one stride on from the nearest card start (the snap points
 * sit on whole steps), never past either end.
 */
export function pageTarget(from: number, dir: 1 | -1, clientWidth: number, step: number, max: number): number {
  const stride = pageStride(clientWidth, step);
  const at = step > 0 ? Math.round(from / step) * step : from;
  return Math.min(max, Math.max(0, at + dir * stride));
}

/** Page marks: how many pages the track holds and which one is in view. */
export interface TrackPages {
  count: number;
  current: number;
}

/** The page marks for a track scrolled `pos` px of `max`, one page being `page` px. */
export function trackPages(pos: number, max: number, page: number): TrackPages {
  if (max <= 1 || page <= 0) return { count: 1, current: 0 };
  const count = 1 + Math.ceil((max - 1) / page);
  // At the very end the last page is in view, even when it is shorter than the others.
  const current = pos >= max - 1 ? count - 1 : Math.min(count - 1, Math.round(pos / page));
  return { count, current };
}

export interface SlideOptions {
  from: number;
  to: number;
  ms: number;
  ease: (t: number) => number;
  rtl: boolean;
  /** Called once when the slide reaches `to`, is cut short by `cancel`, or jumps. */
  onEnd(reason: 'done' | 'cancelled'): void;
}

export interface SlideHandle {
  /** Where the slide is heading. */
  readonly to: number;
  /** Stops where the track is now. */
  cancel(): void;
  /** Goes straight to `to`. */
  finish(): void;
}

/**
 * Slides `el` from `from` to `to` over `ms`. Snap scrolling is off while it runs, so the browser
 * does not pull the track to a snap point on every frame; it comes back at the end, on a position
 * that is itself a snap point, so nothing moves then.
 */
export function slideScroll(el: HTMLElement, { from, to, ms, ease, rtl, onEnd }: SlideOptions): SlideHandle {
  const style = el.style;
  const saved = { snap: style.scrollSnapType, behavior: style.scrollBehavior };
  style.scrollSnapType = 'none';
  style.scrollBehavior = 'auto';
  // The clock starts on the first frame, not at the press: the press may draw cards first, and a
  // slow commit would otherwise eat the slide and leave a jump.
  let start = -1;
  let frame = 0;
  let ended = false;
  const end = (reason: 'done' | 'cancelled') => {
    if (ended) return;
    ended = true;
    cancelAnimationFrame(frame);
    style.scrollSnapType = saved.snap;
    style.scrollBehavior = saved.behavior;
    onEnd(reason);
  };
  const tick = () => {
    const now = performance.now();
    if (start < 0) start = now;
    const t = ms <= 0 ? 1 : (now - start) / ms;
    if (t >= 1) {
      writeScroll(el, to, rtl);
      end('done');
      return;
    }
    writeScroll(el, from + (to - from) * ease(t), rtl);
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  return {
    to,
    cancel: () => end('cancelled'),
    finish: () => {
      if (ended) return;
      writeScroll(el, to, rtl);
      end('done');
    },
  };
}
