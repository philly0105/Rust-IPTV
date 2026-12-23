/**
 * Where title pages link to. Movie and series pages, their similar titles, other copies and
 * redirects take their links from here, so the same pages can live under `/s/<source>/...` (the
 * default) or inside a Streaming tab, whose provider keeps every title link in that tab.
 *
 * Links with no place in a tab (cast pages, Downloads, Settings, a category's See all) keep their
 * app paths; following one leaves the tab.
 */

import { createContext, useContext, type Context } from 'react';

import type { ItemRef } from '@/api/types';

import { detailHref } from './search';

export interface TitleLinks {
  /** Where a title's page lives. */
  detailHref(ref: ItemRef): string | undefined;
  /** Where a cold Back or Escape leads from a title page. */
  sectionHref(kind: 'movie' | 'series', sourceId: string): string;
}

/** The app's own paths: `/s/<source>/movie/<id>`, and the source's Movies or Series landing. */
export const DEFAULT_TITLE_LINKS: TitleLinks = {
  detailHref,
  sectionHref: (kind, sourceId) => `/s/${encodeURIComponent(sourceId)}/${kind === 'movie' ? 'movies' : 'series'}`,
};

export const TitleLinksContext: Context<TitleLinks> = /* @__PURE__ */ createContext<TitleLinks>(DEFAULT_TITLE_LINKS);

export function useTitleLinks(): TitleLinks {
  return useContext(TitleLinksContext);
}
