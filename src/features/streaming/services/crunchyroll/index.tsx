/*
 * Crunchyroll's look: a black page under a solid charcoal top bar, upright posters with square
 * corners and their titles always beneath, orange fills on square uppercase buttons, and Lato
 * throughout.
 *
 * Layout. The web app's bar is solid and stays put, with the sections right after the wordmark.
 * The banner is full-bleed key art with the copy at the start edge. Catalogue rows are 2:3
 * posters with the title and a short meta line under each, which suits the provider art (mostly
 * posters). Continue watching uses wide episode frames with an orange bar along the foot. The top
 * rated row is an ordinary row: the service has no numbered chart.
 *
 * Motion. Cards neither grow nor lift: a dark sheet with the synopsis fades over the poster in
 * place (the TitleCard override in ./Card). The banner crossfades, its copy rising in after the
 * art, with a slow push-in and short slide bars filling in orange. Rows page by arrows alone, with
 * no page marks, as on the service.
 */

import './theme.css';

import type { ServiceTheme } from '../../kit';
import { brand } from './brand';
import { CrunchyrollCard } from './Card';
import { CrunchyrollIdent } from './Ident';

export const theme: ServiceTheme = {
  id: 'crunchyroll',
  brand,
  layout: {
    topBar: 'solid',
    navAlign: 'start',
    hero: 'billboard',
    card: 'poster',
    continueCard: 'landscape',
    topRow: 'plain',
    caption: 'always',
  },
  motion: {
    cardHover: 'lift',
    heroChange: 'fade',
    heroDwellMs: 7000,
    heroDrift: true,
    // Rows page with a quick, firm glide that settles softly, the same curve as the card sheet.
    pageMs: 520,
    pageEase: [0.25, 0.8, 0.25, 1],
  },
  components: { TitleCard: CrunchyrollCard },
  Ident: CrunchyrollIdent,
};
