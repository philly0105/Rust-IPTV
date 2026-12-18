/*
 * The Peacock look. The bar floats over a full-bleed billboard and turns black, with a spectrum
 * hairline, once the page scrolls. Rows are upright posters with no caption under them: the
 * library's art is mostly 2:3 posters, which carry their own titles, and a wide card would crop
 * those through the middle. Continue watching keeps the service's wide tiles with the progress
 * along their foot. Under the pointer a card grows five percent and takes a white ring, as the
 * service's tiles do; the banner slides to the next title rather than fading.
 */

import './theme.css';

import type { ServiceTheme } from '../../kit/theme';
import { brand } from './brand';
import { PeacockIdent } from './Ident';

export const theme: ServiceTheme = {
  id: 'peacock',
  brand,
  layout: {
    topBar: 'overlay',
    navAlign: 'start',
    hero: 'billboard',
    card: 'poster',
    continueCard: 'landscape',
    topRow: 'plain',
    caption: 'none',
  },
  motion: {
    cardHover: 'scale',
    heroChange: 'slide',
    heroDwellMs: 7000,
    heroDrift: true,
    // The service's rows glide a page in a little over half a second on its toolkit curve, and show no page dots.
    pageMs: 560,
    pageEase: [0.4, 0, 0.2, 1],
  },
  Ident: PeacockIdent,
};
