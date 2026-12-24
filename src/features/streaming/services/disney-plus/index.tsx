/*
 * The Disney+ look: a deep navy sky with a faint starfield, a quiet bar of small tracked capitals,
 * a carousel of large rounded banner cards with the neighbours peeking in, and cards that answer
 * the pointer with the service's signature: a gentle 5 % grow, a hairline border that turns
 * nearly white, and a deep soft shadow underneath.
 *
 * Choices, and why:
 * - The bar is solid but carries no fill of its own at the top, so the sky runs through it; the
 *   carousel cards sit below it, as they do on the service, rather than under it.
 * - Ordinary rows use posters. The service moved its rows to upright, poster-style art in its
 *   2025 redesign, and most titles here have only a poster, so the cards never fall back.
 * - Continue watching stays wide, as the service draws it, with the progress along the foot.
 * - No captions: the service shows art alone and keeps the title for the accessible name.
 * - The banner slides its track; it does not drift.
 * - Home opens on the brand tiles, straight under the banner, then Continue watching and My List,
 *   as the service lays out its home page.
 * - Rows page with an unhurried slide on the same soft in-out curve the banner track uses, and
 *   show no page marks: the service's rows have none.
 */

import './theme.css';

import type { ServiceTheme } from '../../kit/theme';
import { brand } from './brand';
import { DisneyPlusIdent } from './Ident';

export const theme: ServiceTheme = {
  id: 'disney-plus',
  brand,
  layout: {
    topBar: 'solid',
    navAlign: 'start',
    hero: 'carousel',
    card: 'poster',
    continueCard: 'landscape',
    topRow: 'plain',
    caption: 'none',
    rowOrder: ['brands', 'continue', 'my-list'],
  },
  motion: {
    cardHover: 'scale',
    heroChange: 'slide',
    heroDwellMs: 7000,
    heroDrift: false,
    pageMs: 650,
    pageEase: [0.45, 0, 0.2, 1],
  },
  Ident: DisneyPlusIdent,
};
