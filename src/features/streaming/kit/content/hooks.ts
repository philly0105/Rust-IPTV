/**
 * Small live readings the content parts share: window visibility and focus, idle input, whether an
 * element is on or near the screen, and whether the pointer can hover.
 */

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

/** `document.visibilityState !== 'hidden'`, live. */
export function useDocumentVisible(): boolean {
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
  useEffect(() => {
    const on = () => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return visible;
}

/**
 * Whether the window has focus, live. It starts true: a page cannot learn reliably that it opened
 * in the background, and the idle rest covers a window nobody returns to. A press counts as focus:
 * when an embedded frame that had it goes away, browsers send no `focus` event.
 */
export function useWindowFocused(): boolean {
  const [focused, setFocused] = useState(true);
  useEffect(() => {
    const on = () => setFocused(true);
    const off = () => setFocused(false);
    window.addEventListener('focus', on);
    window.addEventListener('blur', off);
    window.addEventListener('pointerdown', on, true);
    window.addEventListener('keydown', on, true);
    return () => {
      window.removeEventListener('pointerdown', on, true);
      window.removeEventListener('keydown', on, true);
      window.removeEventListener('focus', on);
      window.removeEventListener('blur', off);
    };
  }, []);
  return focused;
}

/** Input that shows someone is at the window. */
const INPUT_EVENTS = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

/**
 * Counts automatic turns since the last input in the window: `resting` turns true after `limit` of
 * them and false on the next input. The listeners only reset a counter, so a moving mouse costs no
 * renders.
 */
export function useInputRest(limit: number, enabled: boolean): { resting: boolean; countTurn: () => void } {
  const [resting, setResting] = useState(false);
  const turns = useRef(0);
  const restingRef = useRef(false);
  useEffect(() => {
    if (!enabled) return;
    const onInput = () => {
      turns.current = 0;
      if (restingRef.current) {
        restingRef.current = false;
        setResting(false);
      }
    };
    for (const type of INPUT_EVENTS) window.addEventListener(type, onInput, { capture: true, passive: true });
    return () => {
      for (const type of INPUT_EVENTS) window.removeEventListener(type, onInput, true);
    };
  }, [enabled]);
  const countTurn = useCallback(() => {
    turns.current += 1;
    if (turns.current >= limit && !restingRef.current) {
      restingRef.current = true;
      setResting(true);
    }
  }, [limit]);
  return { resting: enabled && resting, countTurn };
}

/**
 * Whether no input reached the window for `ms`. Coming back to the window (focus, or a hidden tab
 * shown again) counts as input. One timer that looks at the last input when it fires, so a moving
 * mouse re-arms nothing and costs no renders.
 */
export function useInputIdle(ms: number, enabled: boolean): boolean {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let last = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      const left = last + ms - Date.now();
      timer = left > 0 ? setTimeout(check, left) : undefined;
      if (timer === undefined) setIdle(true);
    };
    const onInput = () => {
      last = Date.now();
      if (timer !== undefined) return;
      setIdle(false);
      timer = setTimeout(check, ms);
    };
    timer = setTimeout(check, ms);
    for (const type of INPUT_EVENTS) window.addEventListener(type, onInput, { capture: true, passive: true });
    window.addEventListener('focus', onInput);
    document.addEventListener('visibilitychange', onInput);
    return () => {
      clearTimeout(timer);
      for (const type of INPUT_EVENTS) window.removeEventListener(type, onInput, true);
      window.removeEventListener('focus', onInput);
      document.removeEventListener('visibilitychange', onInput);
      setIdle(false);
    };
  }, [ms, enabled]);
  return idle;
}

/**
 * Whether the element is within `margin` of the viewport. True where IntersectionObserver is
 * missing, so a part always draws somewhere it cannot tell. `sticky` keeps it true once seen.
 */
export function useInView(ref: RefObject<Element | null>, { margin = '0px', threshold = 0, sticky = false }: { margin?: string; threshold?: number; sticky?: boolean } = {}): boolean {
  const [inView, setInView] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        const on = entries.some((e) => e.isIntersecting);
        setInView((was) => (sticky && was) || on);
        if (on && sticky) io.disconnect();
      },
      { rootMargin: margin, threshold },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [ref, margin, threshold, sticky]);
  return inView;
}

const HOVER_QUERY = '(hover: hover) and (pointer: fine)';

/** Whether the main pointer can hover (a mouse or trackpad), live. */
export function useCanHover(): boolean {
  const [can, setCan] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(HOVER_QUERY).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia(HOVER_QUERY);
    const on = () => setCan(mql.matches);
    mql.addEventListener?.('change', on);
    return () => mql.removeEventListener?.('change', on);
  }, []);
  return can;
}

/** Phones: rows use smaller cards and the banner its compact copy. */
export const PHONE_QUERY = '(max-width: 639px)';

/** A media query's answer, live. */
export function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia(query);
    const on = () => setMatches(mql.matches);
    on();
    mql.addEventListener?.('change', on);
    return () => mql.removeEventListener?.('change', on);
  }, [query]);
  return matches;
}

/** Whether the element lays out right to left. Read in event handlers only. */
export function isRtl(el: Element): boolean {
  return getComputedStyle(el).direction === 'rtl';
}
