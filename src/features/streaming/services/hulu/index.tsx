/*
 * The Hulu look. Layout and motion follow the service's web app: a top bar laid over a tall
 * billboard that turns solid black once the page scrolls, section links at the start, the
 * service's wide tiles with the title always underneath (a title that has only a poster gets the
 * kit's wide fallback, the whole poster standing at the end of the tile), a plain top row, and a
 * quick 1.04 scale under the pointer with a one-second cross-dissolve between banner slides and
 * no drift. Rows page with a short flat slide on the look's standard curve and show no page marks,
 * as the service's own rows do.
 */

import './theme.css';

import type { ServiceTheme } from '../../kit/theme';
import { brand } from './brand';
import { HuluIdent } from './Ident';

export const theme: ServiceTheme = {
  id: 'hulu',
  brand,
  layout: {
    topBar: 'overlay',
    navAlign: 'start',
    hero: 'billboard',
    card: 'landscape',
    continueCard: 'landscape',
    topRow: 'plain',
    caption: 'always',
    // Hulu leads with what is newly added, series before movies, and ranks further down.
    rowOrder: ['new', 'new-series', 'new-movies', 'top'],
  },
  motion: {
    cardHover: 'scale',
    heroChange: 'fade',
    heroDwellMs: 10000,
    heroDrift: false,
    pageMs: 520,
    pageEase: [0.4, 0, 0.2, 1],
  },
  Ident: HuluIdent,
};
