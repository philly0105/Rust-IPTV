import { useLayoutEffect, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';

/**
 * How wide a list is, in px: `guess` until the browser has laid the page out, then its real width,
 * corrected before the first paint. Reading it as the list mounts would lay the whole page out twice.
 */
export function useListWidth(ref: RefObject<HTMLElement | null>, guess: number): number {
  const [measured, setMeasured] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let first = true;
    const observer = new ResizeObserver((entries) => {
      const width = Math.floor(entries[0]?.contentRect.width ?? 0);
      if (width <= 0) return;
      if (first) flushSync(() => setMeasured(width));
      else setMeasured(width);
      first = false;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return measured ?? guess;
}
