/*
 * The reference look: shown when a service's own look is missing or fails to load, and the worked
 * example a look author starts from.
 *
 * A look author copies this file to `services/<id>/index.tsx` and changes it to export
 * `const theme: ServiceTheme` for that service: import `./theme.css` and `{ brand }` from
 * `./brand`, set `id` and `brand`, pick the `layout` and `motion` variants the service uses, and
 * add `components` overrides or an `Ident` only where CSS against the kit's hooks cannot get there.
 * THEMING.md in the kit folder lists every field, hook and override.
 *
 * Unlike a service look, this module exports a function: the loader hands it the brand of
 * whichever service fell back to it.
 */

import './theme.css';

import type { ServiceBrand, ServiceLayout, ServiceMotion, ServiceTheme } from '../../kit/theme';

export const REFERENCE_LAYOUT: ServiceLayout = {
  topBar: 'overlay',
  navAlign: 'start',
  hero: 'billboard',
  card: 'poster',
  continueCard: 'landscape',
  topRow: 'plain',
  caption: 'always',
};

export const REFERENCE_MOTION: ServiceMotion = {
  cardHover: 'lift',
  heroChange: 'fade',
  heroDwellMs: 8000,
  heroDrift: true,
  // A row's page slide: the kit's own length and curve, written out as the example to change.
  pageMs: 450,
  pageEase: [0.4, 0, 0.2, 1],
};

/** The reference look dressed in `brand`: no overrides and no entrance animation. */
export function referenceTheme(brand: ServiceBrand): ServiceTheme {
  return { id: brand.id, brand, layout: REFERENCE_LAYOUT, motion: REFERENCE_MOTION };
}
