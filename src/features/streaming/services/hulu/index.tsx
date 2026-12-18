/*
 * The Hulu look. Layout and motion follow the service's web app: a top bar laid over a tall
 * billboard that turns solid black once the page scrolls, section links at the start, poster cards
 * with the title always underneath (real titles are mostly posters, so the service's wide tiles
 * are kept for Keep Watching, where a backdrop is the norm), a plain top row, and a quick 1.04
 * scale under the pointer with a one-second cross-dissolve between banner slides and no drift.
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
    card: 'poster',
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
  },
  Ident: HuluIdent,
};
