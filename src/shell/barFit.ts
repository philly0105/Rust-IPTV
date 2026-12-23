import { useLayoutEffect, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';

/**
 * How much room the top bar has to save, from 0 (everything written out) to {@link BAR_TIGHTEST}
 * (icons, with the word of the page on show). The words differ a lot between languages and the user
 * scales them, so the steps cannot be window widths: the bar tries each step until it fits.
 */
export const BAR_TIGHTEST = 4;

/** The three parts fit side by side, with the middle one in the middle. */
function fits(bar: HTMLElement): boolean {
  const [start, middle, end] = Array.from(bar.querySelectorAll<HTMLElement>(':scope > [data-bar]'));
  if (!start || !middle || !end) return true;
  const style = getComputedStyle(bar);
  const room = bar.clientWidth - (parseFloat(style.paddingInlineStart) || 0) - (parseFloat(style.paddingInlineEnd) || 0);
  const gap = parseFloat(style.columnGap) || 0;
  return middle.offsetWidth + 2 * (Math.max(start.offsetWidth, end.offsetWidth) + gap) <= room;
}

/**
 * The step the bar needs now, written to its `data-fit` as well, so its own classes
 * (`group-data-[fit=2]/bar:`) follow in the same frame. `key` is what the bar says (the language and
 * the links): it is measured again when that changes, when the window or the text size does, and once
 * the fonts are in. The measuring waits for the browser's own layout (a ResizeObserver callback, before
 * paint), so opening a page never forces one.
 */
export function useBarFit(ref: RefObject<HTMLElement | null>, key: string): number {
  const [fit, setFit] = useState(0);
  useLayoutEffect(() => {
    const bar = ref.current;
    if (!bar || typeof ResizeObserver === 'undefined') return;
    let live = true;
    const measure = () => {
      if (!live) return;
      let step = 0;
      for (; step < BAR_TIGHTEST; step++) {
        bar.dataset['fit'] = String(step);
        if (fits(bar)) break;
      }
      bar.dataset['fit'] = String(step);
      flushSync(() => setFit(step));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    // A span one rem wide: the text size changed without the window doing so.
    const rem = bar.querySelector('[data-bar-rem]');
    if (rem) observer.observe(rem);
    void document.fonts?.ready.then(measure);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [ref, key]);
  return fit;
}
