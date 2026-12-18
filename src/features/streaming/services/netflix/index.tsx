/*
 * The Netflix look: a near-black screening room, the brand red kept for marks and fills, white
 * and grey type in Hanken Grotesk, Bebas Neue numerals on the top 10.
 *
 * Layout follows the service's web app: the bar floats over a full-bleed billboard and turns solid
 * on scroll, section links sit right after the wordmark, rows are wide box art with no caption
 * (the title sits on the art), Continue watching is wide with the red bar at its foot, and the
 * top rated row is the numbered top 10.
 *
 * Motion: the expanding card is the signature, so cards hold still until the pointer rests about
 * half a second and then open the preview panel; the billboard crossfades slowly with a gentle
 * drift. NetflixCard is the one override (see its header for why); NetflixIdent is the entrance.
 */

import './theme.css';

import type { ServiceTheme } from '../../kit/theme';
import { brand } from './brand';
import { NetflixCard } from './NetflixCard';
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
    // New releases lead, the top 10 comes second, then series and movies, then the facet rows.
    rowOrder: ['new', 'top', 'new-series', 'new-movies', 'facet-'],
  },
  motion: {
    cardHover: 'expand',
    hoverDelayMs: 500,
    heroChange: 'fade',
    heroDwellMs: 10000,
    heroDrift: true,
  },
  components: { TitleCard: NetflixCard },
  Ident: NetflixIdent,
};
