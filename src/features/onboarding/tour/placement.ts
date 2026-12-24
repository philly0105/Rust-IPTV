/**
 * Where the tour card goes next to its anchor. Pure geometry in viewport
 * pixels (physical left/top, as `getBoundingClientRect` reports them), so it
 * is unit-tested without layout.
 *
 * Preference order: under the anchor (the bar and Home's buttons), then over
 * it (a phone's tabs), then beside it on the inline-end and the inline-start
 * side (a low, wide window). The first side where the whole card fits inside
 * the margins wins; along the other axis the card is centred on the anchor
 * and clamped into the viewport. When no side fits, the card is centred in
 * the window.
 */

export interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

export type CardSide = 'bottom' | 'top' | 'end' | 'start' | 'center';

export interface CardPlacement {
  top: number;
  left: number;
  side: CardSide;
}

/** Space between the spotlight and the card. */
export const CARD_GAP = 16;
/** Least distance between the card and the window edge. */
export const VIEWPORT_MARGIN = 12;
/** Room the spotlight leaves around its anchor. */
export const SPOTLIGHT_PAD = 5;
/** Least distance between the spotlight and the window edge, which its 3 px ring never touches. */
export const SPOTLIGHT_EDGE = 4;

const clamp = (v: number, lo: number, hi: number) => (hi < lo ? lo : Math.min(Math.max(v, lo), hi));

/** The card's top-left corner when it sits centred in a `vw` x `vh` window. */
export function centred(card: { width: number; height: number }, vw: number, vh: number): CardPlacement {
  return {
    left: Math.max(VIEWPORT_MARGIN, Math.round((vw - card.width) / 2)),
    top: Math.max(VIEWPORT_MARGIN, Math.round((vh - card.height) / 2)),
    side: 'center',
  };
}

/** The spotlight box around an anchor: padded, then kept SPOTLIGHT_EDGE inside the window. */
export function spotlightBox(anchor: Box, vw: number, vh: number): Box {
  const e = SPOTLIGHT_EDGE;
  const left = clamp(anchor.left - SPOTLIGHT_PAD, e, vw - e - 2);
  const top = clamp(anchor.top - SPOTLIGHT_PAD, e, vh - e - 2);
  const right = clamp(anchor.left + anchor.width + SPOTLIGHT_PAD, left + 2, vw - e);
  const bottom = clamp(anchor.top + anchor.height + SPOTLIGHT_PAD, top + 2, vh - e);
  return { left, top, width: right - left, height: bottom - top };
}

export function placeCard(
  anchor: Box,
  card: { width: number; height: number },
  vw: number,
  vh: number,
  rtl = false,
): CardPlacement {
  const m = VIEWPORT_MARGIN;
  const right = anchor.left + anchor.width;
  const alongX = clamp(Math.round(anchor.left + anchor.width / 2 - card.width / 2), m, vw - card.width - m);
  const alongY = clamp(Math.round(anchor.top + anchor.height / 2 - card.height / 2), m, vh - card.height - m);
  const onRight = right + CARD_GAP;
  const onLeft = anchor.left - CARD_GAP - card.width;

  // Inline-end is the right in LTR and the left in RTL.
  const sides: readonly CardPlacement[] = [
    { side: 'bottom', left: alongX, top: anchor.top + anchor.height + CARD_GAP },
    { side: 'top', left: alongX, top: anchor.top - CARD_GAP - card.height },
    { side: 'end', left: rtl ? onLeft : onRight, top: alongY },
    { side: 'start', left: rtl ? onRight : onLeft, top: alongY },
  ];
  const fits = (p: CardPlacement) => p.left >= m && p.top >= m && p.left + card.width <= vw - m && p.top + card.height <= vh - m;
  const best = sides.find(fits);
  return best ? { ...best, left: Math.round(best.left), top: Math.round(best.top) } : centred(card, vw, vh);
}
