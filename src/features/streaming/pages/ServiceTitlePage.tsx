/**
 * Movie and series pages inside a tab: the app's own MovieDetailPage and SeriesDetailPage, drawn
 * in the tab's look, with every title link kept in the tab (similar titles, other copies, More in
 * category, redirects) through the TitleLinks seam. A cold Back or Escape lands on the tab's
 * Movies or Series; a warm one goes back to where the user was in the tab.
 *
 * The detail pages load in their own chunks, the same ones the hover prefetch warms, so the
 * tab's pages chunk carries no player code.
 */

import { lazy, Suspense, useMemo, type ReactNode } from 'react';

import type { ItemRef, ServiceId } from '@/api/types';
import { TitleLinksContext, type TitleLinks } from '@/features/vod/lib/titleLinks';
import { loadMovieDetailPage, loadSeriesDetailPage } from '@/features/vod/routes';
import { Skeleton } from '@/ui';

import { servicePath, serviceTitlePath } from '../nav';
import { useServiceId } from './shared';

const MovieDetailPage = lazy(async () => ({ default: (await loadMovieDetailPage()).MovieDetailPage }));
const SeriesDetailPage = lazy(async () => ({ default: (await loadSeriesDetailPage()).SeriesDetailPage }));

/** Title links that stay inside the tab of `service`. */
export function serviceTitleLinks(service: ServiceId): TitleLinks {
  return {
    detailHref: (ref: ItemRef) => serviceTitlePath(service, ref),
    sectionHref: (kind) => servicePath(service, kind === 'movie' ? 'movies' : 'series'),
  };
}

function TitleFrame({ children }: { children: ReactNode }) {
  const service = useServiceId();
  const links = useMemo(() => serviceTitleLinks(service), [service]);
  return (
    <TitleLinksContext.Provider value={links}>
      {/* The banner art runs under an overlay top bar; the player stage, whose title line sits at its top, starts below it. */}
      <div data-own-scroll-memory="" data-svc-page="title" className="absolute inset-0 flex flex-col has-[[data-player-stage]]:pt-(--svc-top-bar-offset)">
        <Suspense fallback={<TitleSkeleton />}>{children}</Suspense>
      </div>
    </TitleLinksContext.Provider>
  );
}

function TitleSkeleton() {
  return (
    <div aria-busy="true" className="flex flex-col gap-4 px-(--page-gutter)" style={{ paddingTop: 'calc(var(--svc-top-bar-offset) + 6rem)' }}>
      <Skeleton className="h-10 w-80 max-w-full" />
      <Skeleton className="h-4 w-full max-w-xl" />
      <Skeleton className="h-4 w-2/3 max-w-lg" />
      <Skeleton className="mt-4 h-12 w-40" />
    </div>
  );
}

export function ServiceMoviePage() {
  return (
    <TitleFrame>
      <MovieDetailPage />
    </TitleFrame>
  );
}

export function ServiceSeriesPage() {
  return (
    <TitleFrame>
      <SeriesDetailPage />
    </TitleFrame>
  );
}
