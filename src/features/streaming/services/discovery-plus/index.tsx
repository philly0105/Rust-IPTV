/*
 * The Discovery+ look: a graphite page lit by the service's button blue, wide 16:9 tiles with the
 * title under them, a billboard that pushes its slides along, and the white tile ring the service
 * draws around the title under the pointer or the remote.
 *
 * Layout and motion come from a study of the service's web app and its public design-system
 * tokens: the page colour, the button blues, 6 px tile corners, 150 ms ease-in-out control
 * feedback and a hover that opens a short preview of the title.
 */

import './theme.css';

import type { ServiceTheme } from '../../kit/theme';
import { brand } from './brand';
import { DiscoveryPlusIdent } from './Ident';

export const theme: ServiceTheme = {
  id: 'discovery-plus',
  brand,
  layout: {
    topBar: 'overlay',
    navAlign: 'start',
    hero: 'billboard',
    card: 'landscape',
    continueCard: 'landscape',
    topRow: 'plain',
    caption: 'always',
    // A series-first service: new episodes and series lead, then the docu, reality and other
    // shelves, with films last.
    rowOrder: ['new-series', 'new', 'facet-', 'top', 'new-movies'],
  },
  motion: {
    cardHover: 'expand',
    hoverDelayMs: 600,
    heroChange: 'slide',
    heroDwellMs: 7000,
    heroDrift: true,
  },
  Ident: DiscoveryPlusIdent,
};
