import { createContext, useContext } from 'react';

/** How far a page scrolls before an overlay top bar takes its fill, in CSS pixels at 100 % scale. */
export const SCROLLED_AFTER_PX = 8;

export interface ChromeScroll {
  /** The page area has scrolled away from the top. */
  scrolled: boolean;
  /**
   * A page reports its own scroll position. The chrome already listens to every vertical scroller
   * inside the page area, so a page needs this only when it scrolls something that is not an
   * element (a virtual list driven by transforms).
   */
  report(scrollTop: number): void;
}

export const ChromeScrollContext = /* @__PURE__ */ createContext<ChromeScroll>({ scrolled: false, report: () => {} });

/** The top bar's scroll signal, for pages that change with it (a banner that fades as the bar fills). */
export function useChromeScroll(): ChromeScroll {
  return useContext(ChromeScrollContext);
}
