/*
 * The Paramount+ look. The service's web app floats its bar over a large sliding marquee with the
 * copy and a blue Watch Now button at the start edge, then stacks rows of tall posters with no
 * captions; a poster grows a little and lights a blue edge under the pointer. Continue watching
 * keeps wide frames, and the top rated row is an ordinary row, as on the service.
 */

import './theme.css';

import type { ServiceTheme } from '../../kit/theme';
import { brand } from './brand';
import { ParamountIdent } from './Ident';

export const theme: ServiceTheme = {
  id: 'paramount-plus',
  brand,
  layout: {
    topBar: 'overlay',
    navAlign: 'start',
    hero: 'billboard',
    card: 'poster',
    continueCard: 'landscape',
    topRow: 'plain',
    caption: 'none',
    rowOrder: ['new', 'new-series', 'top', 'new-movies'],
  },
  motion: {
    cardHover: 'scale',
    heroChange: 'slide',
    heroDwellMs: 7000,
    heroDrift: true,
    // Row arrows slide on the marquee's own curve, a touch quicker than its 720 ms change.
    pageMs: 600,
    pageEase: [0.7, 0, 0.2, 1],
  },
  Ident: ParamountIdent,
};
