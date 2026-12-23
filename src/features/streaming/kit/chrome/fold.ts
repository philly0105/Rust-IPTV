/**
 * How much of a desktop top bar folds away so its parts never run into each other.
 *
 * The bar holds the wordmark, the section links and an end group (search, the page's controls,
 * Exit). How wide those are depends on the look, the language, the interface scale and the zoom,
 * so no fixed breakpoint holds for all of them. The bar is measured instead, in up to four steps,
 * all inside one layout pass so nothing flickers:
 *
 * - `none`: everything at full size.
 * - `search`: the search field folds to its icon until it takes focus or holds words.
 * - `labels`: also the page's labelled controls (the language menu) drop their visible words;
 *   their names stay in `aria-label`.
 * - `nav`: also the section links fold into one disclosure button that lists them, Back keeps
 *   only its arrow, the bar's copy of the page title goes (the page heads itself), and an open
 *   search field narrows.
 *
 * The step is written to the bar as `data-fold` and to the two navigations as `hidden`, outside
 * React, so measuring needs no re-render.
 */

export type BarFold = 'none' | 'search' | 'labels' | 'nav';

const STEPS: readonly BarFold[] = ['none', 'search', 'labels', 'nav'];

/**
 * A pixel of slack for the row and the end group, whose widths layout rounds to fractions of a
 * pixel. The section links get none: a link cut by one pixel at the scroller's edge still reads as
 * cut off.
 */
const SLACK = 1;

function overflows(el: Element | null, slack = SLACK): boolean {
  return !!el && el.scrollWidth > el.clientWidth + slack;
}

/** Shows one step on the bar. */
export function applyFold(bar: HTMLElement, fold: BarFold): void {
  if (fold === 'none') bar.removeAttribute('data-fold');
  else bar.setAttribute('data-fold', fold);
  const links = bar.querySelector<HTMLElement>("[data-svc='nav']");
  const folded = bar.querySelector<HTMLElement>("[data-svc='nav-fold']");
  if (links) links.hidden = fold === 'nav';
  if (folded) folded.hidden = fold !== 'nav';
  // A look may animate the search field's width. A running transition would report its old width
  // to the measurement, so it ends at once; the fold itself is a jump, not a slide.
  const inner = bar.querySelector("[data-svc='top-bar-inner']");
  if (inner && typeof inner.getAnimations === 'function') {
    for (const a of inner.getAnimations({ subtree: true })) {
      if (typeof CSSTransition !== 'undefined' && a instanceof CSSTransition) a.finish();
    }
  }
}

/** True when nothing in the bar is pushed past its room on the step on show. */
export function barFits(bar: HTMLElement): boolean {
  const inner = bar.querySelector("[data-svc='top-bar-inner']");
  const links = bar.querySelector<HTMLElement>("[data-svc='nav']");
  return (
    !overflows(inner) &&
    !overflows(bar.querySelector("[data-svc='top-bar-lead']")) &&
    !(links && !links.hidden && overflows(links, 0)) &&
    !overflows(bar.querySelector("[data-svc='top-bar-end']"))
  );
}

/** Finds the first step at which the bar fits, shows it and returns it. The last step stays when none fits. */
export function fitBar(bar: HTMLElement): BarFold {
  for (const step of STEPS) {
    applyFold(bar, step);
    if (barFits(bar)) return step;
  }
  return 'nav';
}
