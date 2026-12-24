import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';

export interface Clamped {
  /** For the element that clamps (`line-clamp-*`) while `open` is false. */
  ref: RefObject<HTMLParagraphElement | null>;
  /** The text is longer than its room, so there is something to open. */
  cut: boolean;
  open: boolean;
  toggle(): void;
}

/**
 * A text that shows its first lines, with the rest one press away. Only the browser knows whether it
 * fits: until the element has been laid out, a text of more than `letters` counts as too long. Another
 * text starts shut.
 */
export function useClamped(text: string | undefined, letters: number): Clamped {
  const ref = useRef<HTMLParagraphElement>(null);
  const [opened, setOpened] = useState<string | undefined>(undefined);
  const open = !!text && opened === text;
  const [read, setRead] = useState<{ text: string; cut: boolean } | undefined>(undefined);
  const cut = read && read.text === text ? read.cut : (text?.length ?? 0) > letters;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !text || open || typeof ResizeObserver === 'undefined') return;
    // The first callback comes after the browser's own layout and before the paint, so nothing jumps.
    const ro = new ResizeObserver(() => {
      const now = el.scrollHeight > el.clientHeight + 1;
      flushSync(() => setRead((was) => (was && was.text === text && was.cut === now ? was : { text, cut: now })));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, open]);
  const toggle = useCallback(() => setOpened((was) => (was === text ? undefined : text)), [text]);
  return { ref, cut: cut || open, open, toggle };
}
