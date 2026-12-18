/*
 * The Netflix look: a near-black screening room, the brand red kept for marks and fills, white
 * and grey type in Hanken Grotesk, Bebas Neue numerals on the top 10.
 *
 * Layout follows the service's web app: the bar floats over a full-bleed billboard and turns solid
 * on scroll, section links sit right after the wordmark, rows are wide box art with no caption,
 * Continue watching is wide with the red bar at its foot, and the top rated row is the numbered
 * top 10. A title with only a poster gets the kit's wide box (poster at the end, title beside it),
 * restyled in theme.css.
 *
 * Motion: the expanding card is the signature, so cards hold still until the pointer rests about
 * half a second and then open the preview panel; the billboard crossfades slowly with a gentle
 * drift, and rows page with a long, soft slide. NetflixIdent is the entrance.
 */

import './theme.css';

import type { ServiceTheme } from '../../kit/theme';
import { brand } from './brand';
import { NetflixIdent } from './NetflixIdent';

export const theme: ServiceTheme = {
  id: 'netflix',
  brand,
  layout: {
    topBar: 'overlay',
    navAlign: 'start',
    hero: 'billboard',
    card: 'landscape',
    continueCard: 'landscape',
    topRow: 'numbered',
    caption: 'none',
    // The profile's own rows sit high, as on the service: Continue watching first, My List right
    // after the new releases and the top 10, then series, movies and the facet rows.
    rowOrder: ['continue', 'new', 'top', 'my-list', 'new-series', 'new-movies', 'facet-'],
  },
  motion: {
    cardHover: 'expand',
    hoverDelayMs: 500,
    heroChange: 'fade',
    heroDwellMs: 10000,
    heroDrift: true,
    // The service's rows slide a page slowly, on the same quick-start, long-settle curve as the billboard.
    pageMs: 750,
    pageEase: [0.5, 0, 0.1, 1],
  },
  Ident: NetflixIdent,
};
