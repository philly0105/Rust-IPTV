/*
 * The Apple TV+ look: a black screening room where the artwork carries all the colour, large
 * confident type, a centred glass tab pill over a tall billboard, upright posters that grow
 * slowly under the pointer and catch a glancing highlight, and a floating glass tab bar on phones.
 *
 * Choices, from a study of the Apple TV app and tv.apple.com (sources in the build report):
 * - Posters for ordinary rows: the 2025 redesign moved the app to upright poster art, which is
 *   also what most playlist titles carry. Continue watching stays landscape, like Up Next.
 * - A numbered top row, after the app's Top 10 charts.
 * - Captions always: a title and a quiet second line under each card.
 * - 'scale' hover with a small scale and a slow ease, the tvOS focus feel; nothing expands.
 * - A slow crossfade between banner slides with a gentle drift.
 */

import './theme.css';

import type { ServiceTheme } from '../../kit/theme';
import { brand } from './brand';
import { AppleIdent } from './Ident';
import { AppleRowHeader } from './RowHeader';
import { AppleTopBar } from './TopBar';

export const theme: ServiceTheme = {
  id: 'apple-tv-plus',
  brand,
  layout: {
    topBar: 'overlay',
    navAlign: 'center',
    hero: 'billboard',
    card: 'poster',
    continueCard: 'landscape',
    topRow: 'numbered',
    caption: 'always',
  },
  motion: {
    cardHover: 'scale',
    heroChange: 'fade',
    heroDwellMs: 7000,
    heroDrift: true,
    // A row's page glides on the same soft ease as the rest of the look and takes its time to settle.
    pageMs: 600,
    pageEase: [0.25, 0.1, 0.25, 1],
  },
  components: {
    TopBar: AppleTopBar,
    RowHeader: AppleRowHeader,
  },
  Ident: AppleIdent,
};
