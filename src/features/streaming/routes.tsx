/**
 * Streaming routes. Mount among the shell layout route's children, outside SourceGuard: a tab
 * draws on every source at once. Every page loads lazily; the pages share one chunk (the barrel),
 * which the frame's own chunk starts downloading as soon as it renders.
 */

import type { ComponentType } from 'react';
import type { RouteObject } from 'react-router';

import type { ServiceKind } from '@/api/types';

import { STREAMING_PATH } from './nav';

type Pages = typeof import('./pages');

let pagesModule: Promise<Pages> | null = null;

/** The page barrel, asked for once however many routes want it. */
export function loadStreamingPages(): Promise<Pages> {
  pagesModule ??= import('./pages').catch((err: unknown) => {
    // A failed download is tried again on the next navigation.
    pagesModule = null;
    throw err;
  });
  return pagesModule;
}

function page(pick: (pages: Pages) => ComponentType): RouteObject['lazy'] {
  return async () => ({ Component: pick(await loadStreamingPages()) });
}

/** Series and Movies are one page told its kind. */
function browse(kind: ServiceKind): RouteObject['lazy'] {
  return async () => {
    const { ServiceBrowsePage } = await loadStreamingPages();
    return { Component: () => <ServiceBrowsePage kind={kind} /> };
  };
}

export const streamingRoutes: RouteObject[] = [
  // Absolute paths, so they resolve the same wherever the table is mounted under `/`.
  // The frame's index page, behind the pages' own state for a playlist whose every tab is hidden.
  { path: STREAMING_PATH, lazy: async () => ({ Component: (await import('./pages/StreamingStart')).StreamingStart }) },
  {
    path: `${STREAMING_PATH}/:serviceId`,
    lazy: async () => ({ Component: (await import('./frame/ServiceFrame')).ServiceFrame }),
    children: [
      { index: true, lazy: page((p) => p.ServiceHomePage) },
      { path: 'series', lazy: browse('series') },
      { path: 'movies', lazy: browse('movie') },
      { path: 'my-list', lazy: page((p) => p.ServiceMyListPage) },
      { path: 'search', lazy: page((p) => p.ServiceSearchPage) },
      { path: 'browse/:rowId', lazy: page((p) => p.ServiceGridPage) },
      { path: 'movie/:sourceId/:itemId', lazy: page((p) => p.ServiceMoviePage) },
      { path: 'series/:sourceId/:itemId', lazy: page((p) => p.ServiceSeriesPage) },
    ],
  },
];

/**
 * The development gallery of the kit and the looks: a page of its own, outside the shell, so it
 * shows a look with nothing of the app around it. Registered only in development builds, and found
 * by a glob, so a build without the gallery simply has no such route.
 */
const GALLERY = import.meta.env.DEV ? import.meta.glob<{ GalleryPage: ComponentType }>('./kit/gallery/GalleryPage.tsx') : {};

export const streamingDevRoutes: RouteObject[] = Object.values(GALLERY).map((load) => ({
  path: `${STREAMING_PATH}/preview/:serviceId`,
  lazy: async () => ({ Component: (await load()).GalleryPage }),
}));
