/*
 * HBO Max: a black screening room with white type, white buttons with black text, and a pale
 * violet-to-blue wash used only as light (the banner's glow, the top ten numerals, the entrance).
 *
 * Layout follows the web app: a quiet top bar laid over a full-bleed billboard, links after the
 * wordmark, tall posters in the rows, landscape stills in Continue watching, and a numbered top ten.
 * Cards carry no caption: the art already shows the title. Motion is fast and clean: a card grows a
 * little and takes a crisp white outline, the banner dissolves slowly from one title to the next.
 */

import './theme.css';

import type { ServiceTheme } from '../../kit/theme';
import { brand } from './brand';
import { HboMaxIdent } from './Ident';

export const theme: ServiceTheme = {
  id: 'hbo-max',
  brand,
  layout: {
    topBar: 'overlay',
    navAlign: 'start',
    hero: 'billboard',
    card: 'poster',
    continueCard: 'landscape',
    topRow: 'numbered',
    caption: 'none',
    rowOrder: ['new', 'top'],
  },
  motion: {
    cardHover: 'scale',
    heroChange: 'fade',
    heroDwellMs: 10000,
    heroDrift: true,
    // A row page glides and settles hard, on the same decelerating curve as the cards' hover.
    pageMs: 600,
    pageEase: [0.2, 0, 0, 1],
  },
  Ident: HboMaxIdent,
};
