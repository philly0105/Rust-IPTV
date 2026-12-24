/**
 * The tour's steps (contract C7), each about something on screen: the places in the bar (the tabs
 * at the foot of a phone), the white button at the top of Home, and Search. While a step's anchor
 * is not there (Home has nothing to play yet), its card stands in the middle of the window, so its
 * words have to hold on their own.
 */

export type TourAnchor = 'places' | 'play' | 'search';

export interface TourStep {
  anchor: TourAnchor;
  /** Keys in `onboarding.json`. */
  titleKey: string;
  textKey: string;
  /** The text under `sm`, where a phone's tabs hold fewer places than the bar. */
  phoneTextKey?: string;
}

const SEARCH_STEP: TourStep = { anchor: 'search', titleKey: 'tourSearchTitle', textKey: 'tourSearchText' };

export const TOUR_STEPS: readonly TourStep[] = [
  { anchor: 'places', titleKey: 'tourPlacesTitle', textKey: 'tourPlacesText', phoneTextKey: 'tourPlacesTextPhone' },
  { anchor: 'play', titleKey: 'tourPlayTitle', textKey: 'tourPlayText' },
  SEARCH_STEP,
];

/**
 * The tour that opens by itself after the first source is added (SS-6): one card on Search, the
 * quickest way to something in it. The new source's page is already on screen behind it; the full
 * tour stays one press away on the card.
 */
export const COACH_STEPS: readonly TourStep[] = [{ ...SEARCH_STEP, titleKey: 'tourCoachTitle' }];

/** Where a step points. Both of the shell's layouts carry the two of `data-tour`. */
const SELECTORS: Record<TourAnchor, string> = {
  places: '[data-tour="places"]',
  play: '[data-hero-actions] > :first-child',
  search: '[data-tour="search"]',
};

/**
 * The anchor to point at: the first match that is laid out and inside the window, else the first
 * laid-out one (Home scrolled down; the tour scrolls it in), else null. Hidden matches (the other
 * layout's) have an empty rect.
 */
export function findAnchor(anchor: TourAnchor, root: ParentNode = document): HTMLElement | null {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let fallback: HTMLElement | null = null;
  for (const el of root.querySelectorAll<HTMLElement>(SELECTORS[anchor])) {
    if (el.closest('[inert], [aria-hidden="true"]')) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    if (r.right > 0 && r.bottom > 0 && r.left < vw && r.top < vh) return el;
    fallback ??= el;
  }
  return fallback;
}
