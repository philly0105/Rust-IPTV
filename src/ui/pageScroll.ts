import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';

/** What a page scrolls with: ShellLayout's main, or a frame inside it that scrolls by itself (a title page in a Streaming tab). */
export const PAGE_SCROLLER = '[data-page-scroller], [data-shell-outlet]';

/** The element that scrolls `el`: the page's own scroller, else the nearest one. */
export function scrollerOf(el: HTMLElement): HTMLElement | null {
  const page = el.parentElement?.closest<HTMLElement>(PAGE_SCROLLER);
  if (page) return page;
  for (let cur = el.parentElement; cur; cur = cur.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(cur).overflowY)) return cur;
  }
  return document.scrollingElement as HTMLElement | null;
}

export interface PageScroll {
  /** What scrolls the list; null until it is mounted. */
  scroller(): HTMLElement | null;
  /** How far down the scrolled content the list begins, in px. */
  margin: number;
  /** Scrolls so that a stretch of the list, in px from its start, is on screen, clear of what sticks to the top. */
  reveal(from: number, to: number): void;
  /** How much of a list's height shows at a time. */
  page(): number;
}

/** What sticks over the top of a scroller (the bar, a page's tools) says so in its scroll padding. */
const clearTop = (scroller: HTMLElement) => parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0;

/**
 * For a virtualized list that is part of the page instead of a box that scrolls by itself: under a
 * picture and a row of tools, with one scrollbar for all of it. Whatever stands above the list may
 * change height (a picture that loads, filters that wrap), so its place is read again when that does.
 */
export function usePageScroll(ref: RefObject<HTMLElement | null>, enabled: boolean): PageScroll {
  const found = useRef<HTMLElement | null>(null);
  const [margin, setMargin] = useState(0);
  const scroller = useCallback(() => {
    if (!found.current?.isConnected) found.current = ref.current ? scrollerOf(ref.current) : null;
    return found.current;
  }, [ref]);
  const start = useCallback(() => {
    const el = ref.current;
    const page = scroller();
    return el && page ? el.getBoundingClientRect().top - page.getBoundingClientRect().top + page.scrollTop : 0;
  }, [ref, scroller]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!enabled || !el) return;
    const read = () => setMargin(Math.round(start()));
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    const page = scroller();
    for (let cur: HTMLElement | null = el; cur && cur !== page; cur = cur.parentElement) {
      if (cur !== el) ro.observe(cur);
      for (let above = cur.previousElementSibling; above; above = above.previousElementSibling) ro.observe(above);
    }
    return () => ro.disconnect();
  }, [enabled, ref, scroller, start]);

  return useMemo(
    () => ({
      scroller,
      margin,
      reveal: (from, to) => {
        const page = scroller();
        if (!page) return;
        const at = start();
        const top = page.scrollTop + clearTop(page);
        const bottom = page.scrollTop + page.clientHeight;
        if (at + from < top) page.scrollTop = at + from - clearTop(page);
        else if (at + to > bottom) page.scrollTop = Math.min(at + from - clearTop(page), at + to - page.clientHeight);
      },
      page: () => {
        const page = scroller();
        return page ? page.clientHeight - clearTop(page) : 0;
      },
    }),
    [scroller, margin, start],
  );
}
