/*
 * The Showtime look: a black screening room cut by one signal red. The top bar floats over a
 * full-bleed billboard and turns black with a red hairline once the page moves; headings and
 * buttons are heavy, widely tracked capitals; posters are near-square-cornered and grow a red bar
 * beneath them under the pointer. The banner slides like a library carousel rather than fading,
 * and the entrance animation snaps a red bar open across the screen to reveal the wordmark.
 *
 * Posters, not landscape tiles: most real titles carry only 2:3 art, and the poster card shows it
 * whole. The top rated row stays plain because the service never ran a numbered top ten.
 */

import './theme.css';

import type { ServiceTheme } from '../../kit/theme';
import { brand } from './brand';
import { ShowtimeIdent } from './Ident';

export const theme: ServiceTheme = {
  id: 'showtime',
  brand,
  layout: {
    topBar: 'overlay',
    navAlign: 'start',
    hero: 'billboard',
    card: 'poster',
    continueCard: 'landscape',
    topRow: 'plain',
    // Always shown: a hover-only caption keeps its room empty on every row and never appears on a
    // touch screen, and the Continue row needs its time left.
    caption: 'always',
    // Series lead: the service sold itself on its original drama, with films behind.
    rowOrder: ['new-series', 'top', 'new-movies', 'new', 'facet-', 'year-'],
  },
  motion: {
    cardHover: 'scale',
    heroChange: 'slide',
    heroDwellMs: 7000,
    heroDrift: true,
    // A row pages with the banner's reel curve: a quick start, a long settle onto the next poster.
    // No page marks: the service's rows never showed them.
    pageMs: 560,
    pageEase: [0.77, 0, 0.18, 1],
  },
  Ident: ShowtimeIdent,
};
