/** How Live lays its channels out: cards or a list, and the sizes of both. Lengths are in rem, as the stylesheet has them. */

import { useMemo } from 'react';

import { DENSITY_FACTOR, useDensity, useUiScale } from '@/ui';

/** Pictures of what is on, or one line per channel. */
export type LiveLayout = 'cards' | 'list';

const LAYOUT_KEY = 'live.layout';

export function readLayout(): LiveLayout {
  try {
    return localStorage.getItem(LAYOUT_KEY) === 'list' ? 'list' : 'cards';
  } catch {
    return 'cards';
  }
}

export function writeLayout(layout: LiveLayout): void {
  try {
    localStorage.setItem(LAYOUT_KEY, layout);
  } catch {
    // Storage is blocked: the choice holds until the page closes.
  }
}

/** The two lengths everything is made of, in px: a rem, and the same after compact density has tightened it. */
export interface Size {
  /** For what holds text. */
  rem: number;
  /** For gaps, padding and the width of cards. */
  space: number;
}

export function useSize(): Size {
  const rem = 15 * useUiScale();
  const space = rem * DENSITY_FACTOR[useDensity()];
  return useMemo(() => ({ rem, space }), [rem, space]);
}

/** A card in a shelf. In a grid the cards share the width, and none is narrower than this. */
export const CARD_WIDTH = 14.25;
export const CARD_GAP = 1;
/** Between two lines of a grid of cards. */
export const CARD_LINE_GAP = 1.375;
/** How much wider a card gets when it opens. */
export const CARD_OPENS = 1.86;

/** A card's height for its width in px: the 16:9 picture, the air under it, and two lines of words. */
export function cardHeight(width: number, { rem, space }: Size): number {
  return Math.round((width * 9) / 16 + 2.775 * rem + 0.625 * space);
}

/** How many cards stand side by side in `width` px, at least two, and how wide each is. */
export function cardColumns(width: number, { space }: Size): { columns: number; cell: number } {
  const gap = CARD_GAP * space;
  const columns = Math.max(2, Math.floor((width + gap) / ((CARD_WIDTH + CARD_GAP) * space)));
  return { columns, cell: Math.max(1, Math.floor((width - gap * (columns - 1)) / columns)) };
}

/** One line of the list: two lines of words and the air around them. */
export function lineHeight({ rem, space }: Size): number {
  return Math.round(2.5 * rem + space);
}

/** The narrowest column of lines, and the space between two. */
const LINE_WIDTH = 33;
export const LINE_GAP = 1.5;
/** The lines' own padding: it stands outside the page's margin, so the words line up with it and not the hover fill. */
export const LINE_INSET = 0.75;
/** A line this wide has room for what comes next. */
const LINE_NEXT = 30;

/** How many columns of lines fit in `width` px (their padding not counted), and whether each has room for the next programme. */
export function lineColumns(width: number, { rem, space }: Size): { columns: number; next: boolean } {
  const room = width + 2 * LINE_INSET * space;
  const gap = LINE_GAP * space;
  const columns = Math.max(1, Math.floor((room + gap) / (LINE_WIDTH * rem + gap)));
  return { columns, next: (room - gap * (columns - 1)) / columns >= LINE_NEXT * rem };
}

/** The heading over a shelf or a block of lines, and the space above and below it, in px. */
export function headHeights({ rem, space }: Size): { above: number; head: number; below: number; all: number } {
  const above = Math.round(1.625 * space);
  const head = Math.round(2.75 * rem);
  const below = Math.round(0.625 * space);
  return { above, head, below, all: above + head + below };
}

/** The page's margin in px, before anything is measured (--page-gutter in tokens.css). */
export function gutterPx(windowWidth: number, { rem }: Size): number {
  return windowWidth < 640 ? 1.25 * rem : Math.min(Math.max(2 * rem, windowWidth * 0.045), 7 * rem);
}
