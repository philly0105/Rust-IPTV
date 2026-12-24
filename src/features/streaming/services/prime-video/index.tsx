/*
 * The Prime Video look: a midnight blue-black page, a transparent bar that fills on scroll, a
 * full-bleed banner whose slides glide in sideways, upright poster rows that grow under the
 * pointer and open a dark detail panel, a numbered Top 10 row and landscape Continue watching
 * cards with a blue progress line.
 *
 * Ordinary rows use posters rather than the service's wide tiles: most titles in a playlist carry
 * only a 2:3 poster, and a poster cropped into 16:9 loses its title and faces. The wide shape
 * stays where the art is reliably wide (Continue watching frames) and in the detail panel.
 */

import './theme.css';

import type { ServiceTheme } from '../../kit/theme';
import { brand } from './brand';
import { PrimeVideoIdent } from './Ident';

export const theme: ServiceTheme = {
  id: 'prime-video',
  brand,
  layout: {
    topBar: 'overlay',
    navAlign: 'start',
    hero: 'billboard',
    card: 'poster',
    continueCard: 'landscape',
    topRow: 'numbered',
    caption: 'none',
    rowOrder: ['new-movies', 'top', 'new-series', 'new', 'facet-', 'year-'],
  },
  motion: {
    cardHover: 'expand',
    hoverDelayMs: 380,
    heroChange: 'slide',
    heroDwellMs: 7000,
    heroDrift: true,
    // Rows glide a page in a long, settling slide on the look's one easing. The service shows no
    // page marks on its rows, so the kit's marks stay hidden.
    pageMs: 650,
    pageEase: [0.2, 0.45, 0, 1],
  },
  Ident: PrimeVideoIdent,
};
