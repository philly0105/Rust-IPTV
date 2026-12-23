/*
 * Viaplay's look. The service's web app puts a transparent bar over a full-bleed banner with its
 * links at the start, rows of rounded 2:3 tiles that grow a little under the pointer, and a banner
 * that crossfades between featured titles. Movies and most series in the catalogue carry only a
 * poster, so ordinary rows use poster cards; the continue row keeps its wide frames with the
 * progress along the foot. The kit's variants cover the structure, so the look needs no component
 * overrides: its character is in theme.css.
 */

import './theme.css';

import type { ServiceTheme } from '../../kit/theme';
import { brand } from './brand';
import { ViaplayIdent } from './Ident';

export const theme: ServiceTheme = {
  id: 'viaplay',
  brand,
  layout: {
    topBar: 'overlay',
    navAlign: 'start',
    hero: 'billboard',
    card: 'poster',
    continueCard: 'landscape',
    topRow: 'plain',
    // The service's rows carry no title lines under the tiles: the art names the title, the hover
    // ring marks the one in hand, and the title stays in the card's accessible name.
    caption: 'none',
  },
  motion: {
    cardHover: 'scale',
    heroChange: 'fade',
    heroDwellMs: 7000,
    heroDrift: true,
    // Rows page along the same standard ease as everything else, a little longer than a hover so
    // a full page of tiles reads as one glide. No page marks: the service shows only the arrows.
    pageMs: 520,
    pageEase: [0.4, 0, 0.2, 1],
  },
  Ident: ViaplayIdent,
};
