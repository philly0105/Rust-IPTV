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
    caption: 'hover',
  },
  motion: {
    cardHover: 'scale',
    heroChange: 'fade',
    heroDwellMs: 7000,
    heroDrift: true,
  },
  Ident: ViaplayIdent,
};
