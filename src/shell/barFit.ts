import { useLayoutEffect, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';

/**
 * How much room the top bar has to save, from 0 (everything written out) to {@link BAR_TIGHTEST}
 * (icons, with the word of the page on show). The words differ a lot between languages and the user
 * scales them, so the steps cannot be window widths: the bar tries each step until it fits.
 */
export const BAR_TIGHTEST = 4;

/**
 * The three parts fit side by side. The grid keeps the middle one in the middle while it can; short of
 * room it stands a little to the side, which costs less than the words at the bar's ends.
 */
function fits(bar: HTMLElement): boolean {
  const [start, middle, end] = Array.from(bar.querySelectorAll<HTMLElement>(':scope > [data-bar]'));
  if (!start || !middle || !end) return true;
  const style = getComputedStyle(bar);
  const room = bar.clientWidth - (parseFloat(style.paddingInlineStart) || 0) - (parseFloat(style.paddingInlineEnd) || 0);
  const gap = parseFloat(style.columnGap) || 0;
  return start.offsetWidth + middle.offsetWidth + end.offsetWidth + 2 * gap <= room;
}

/**
 * The step the bar needs now, for its `data-fit` and for the words it writes out at that step. `key`
 * is what the bar says (the language, the links, Back): it is measured again when that changes, when the
 * window or the text size does, and once the fonts are in. The measuring waits for the browser's own
 * layout (a ResizeObserver callback, before paint), so opening a page never forces one.
 */
export function useBarFit(ref: RefObject<HTMLElement | null>, key: string): number {
  const [fit, setFit] = useState(0);
  useLayoutEffect(() => {
    const bar = ref.current;
    if (!bar || typeof ResizeObserver === 'undefined') return;
    // A span one rem wide: the text size can change without the window doing so.
    const rem = bar.querySelector<HTMLElement>('[data-bar-rem]');
    let live = true;
    let step = 0;
    let room = 0;
    const measure = () => {
      if (!live) return;
      const now = bar.clientWidth / (rem?.offsetWidth || 1);
      // With less room it can only need the step it has, or a tighter one.
      if (now >= room) step = 0;
      room = now;
      for (; ; step++) {
        // Drawn before it is measured: a step also takes words out, not only their margins.
        flushSync(() => setFit(step));
        if (step === BAR_TIGHTEST || fits(bar)) return;
      }
    };
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    if (rem) observer.observe(rem);
    void document.fonts?.ready.then(measure);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [ref, key]);
  return fit;
}
