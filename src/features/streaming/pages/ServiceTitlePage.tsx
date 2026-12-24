/**
 * Movie and series pages inside a tab: the app's own MovieDetailPage and SeriesDetailPage, drawn
 * in the tab's look, with every title link kept in the tab (similar titles, other copies, More in
 * category, redirects) through the TitleLinks seam. A cold Back or Escape lands on the tab's
 * Movies or Series; a warm one goes back to where the user was in the tab.
 *
 * The detail pages load in their own chunks, the same ones the hover prefetch warms, so the
 * tab's pages chunk carries no player code.
 */

import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react';
import { Navigate, useLocation, useParams } from 'react-router';

import { batchedItemQuery } from '@/api/query';
import type { ItemRef, ServiceGroup, ServiceId } from '@/api/types';
import { DETAIL_STALE_MS } from '@/features/vod/hooks/queries';
import { DEFAULT_TITLE_LINKS, TitleLinksContext, type TitleLinks } from '@/features/vod/lib/titleLinks';
import { loadMovieDetailPage, loadSeriesDetailPage } from '@/features/vod/routes';
import { Skeleton } from '@/ui';

import { useServiceGroups } from '../hooks/queries';
import { markActionElements } from '../kit/content/actions';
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

/** The detail page's action row (Play, My List and the menu), by its stable test hook. */
const TITLE_ACTIONS = "[data-testid='vod-hero-actions']";

/**
 * Gives the detail page's actions the kit's action hooks, as the banner's carry, so a look that
 * styles `[data-svc='action'][data-variant]` draws a title page's Play like its banner's: the first
 * is primary, the rest secondary, and the menu's button, which shows no words, icon-only. The row is
 * named `title-actions` so a look can scope its rules to it.
 *
 * Only the tab's wrapper calls this; the same pages outside a tab carry none of it. Writes only
 * what differs, so the observer that calls it again settles after one pass.
 */
export function markTitleActions(root: ParentNode): void {
  for (const row of Array.from(root.querySelectorAll(TITLE_ACTIONS))) {
    if (row.getAttribute('data-svc') !== 'title-actions') row.setAttribute('data-svc', 'title-actions');
    for (const group of Array.from(row.children)) markActionElements(group as HTMLElement);
  }
}

/** Keeps the hooks on the detail page's actions as it renders, re-renders and changes width. */
function useTitleActionHooks(root: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const mark = () => markTitleActions(el);
    mark();
    // Mutation callbacks run before the next paint, so a new button never shows a frame without its hook.
    const observer = new MutationObserver(mark);
    observer.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-variant', 'data-svc', 'class'] });
    window.addEventListener('resize', mark);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', mark);
    };
  }, [root]);
}

/** The group a catalog answer puts the title in: a bare row, or a detail wrapping one. */
function categoryOfAnswer(data: unknown): string | undefined {
  if (typeof data !== 'object' || data === null) return undefined;
  const row = 'item' in data && typeof data.item === 'object' && data.item !== null ? data.item : data;
  return 'categoryId' in row && typeof row.categoryId === 'string' ? row.categoryId : undefined;
}

/** True when `groups` feed the title in `category` to the tab: matched, not hidden, not left out. */
export function groupsHold(groups: readonly ServiceGroup[], ref: ItemRef, category: string): boolean {
  return groups.some((g) => g.sourceId === ref.sourceId && g.contentType === ref.contentType && g.categoryId === category && !g.hidden && !g.excluded);
}

/**
 * Whether the tab holds the title of this address: its catalog row's group is one of the tab's
 * groups. Any address under any service id opens a page (a typed or shared URL, a similar title, a
 * copy on another source), and a title the service does not carry must not wear its look. Both
 * reads are local, and the row is the one the detail page and the player read too. Undefined while
 * they answer; a failed read counts as held, so a passing error never throws the user out of the tab.
 */
function useHeldByTab(service: ServiceId, ref: ItemRef): boolean | undefined {
  const item = useQuery(batchedItemQuery(ref, DETAIL_STALE_MS));
  const groups = useServiceGroups(service);
  if (item.isError || groups.isError) return true;
  if (item.data === undefined || groups.data === undefined) return undefined;
  const category = categoryOfAnswer(item.data);
  if (category === undefined || !Array.isArray(groups.data)) return true;
  return groupsHold(groups.data, ref, category);
}

function TitleFrame({ contentType, children }: { contentType: 'movie' | 'series'; children: ReactNode }) {
  const service = useServiceId();
  const { sourceId = '', itemId = '' } = useParams();
  const { search, hash, state } = useLocation();
  const ref = useMemo<ItemRef>(() => ({ sourceId, contentType, itemId }), [sourceId, contentType, itemId]);
  const held = useHeldByTab(service, ref);
  const links = useMemo(() => serviceTitleLinks(service), [service]);
  const frame = useRef<HTMLDivElement>(null);
  useTitleActionHooks(frame);
  // Not this service's title: its own page in the app, in place of this address, so Back skips it.
  const appPath = held === false ? DEFAULT_TITLE_LINKS.detailHref(ref) : undefined;
  if (appPath) return <Navigate to={appPath + search + hash} state={state as unknown} replace />;
  return (
    <TitleLinksContext.Provider value={links}>
      {/* The tab's own scroller. Its padding keeps the page clear of an overlay top bar, which the
          page's picture goes up behind, as it does behind the app's. It keeps its scrollbar's room
          even when the page fits, so the content ends on the line of the bar's Exit (see chrome.css). */}
      <div
        ref={frame}
        data-own-scroll-memory=""
        data-page-scroller=""
        data-svc-page="title"
        className="absolute inset-0 flex flex-col overflow-x-hidden overflow-y-auto pt-(--top-bar) [--top-bar:var(--svc-top-bar-offset)] [scrollbar-gutter:stable]"
      >
        {held === undefined ? <TitleSkeleton /> : <Suspense fallback={<TitleSkeleton />}>{children}</Suspense>}
      </div>
    </TitleLinksContext.Provider>
  );
}

/** The title page while its chunk loads: its words' places on the look's gutter. */
function TitleSkeleton() {
  return (
    <div aria-busy="true" className="flex flex-col gap-4 px-(--svc-gutter)" style={{ paddingTop: '6rem' }}>
      <Skeleton className="h-10 w-80 max-w-full" />
      <Skeleton className="h-4 w-full max-w-xl" />
      <Skeleton className="h-4 w-2/3 max-w-lg" />
      <Skeleton className="mt-4 h-12 w-40" />
    </div>
  );
}

export function ServiceMoviePage() {
  return (
    <TitleFrame contentType="movie">
      <MovieDetailPage />
    </TitleFrame>
  );
}

export function ServiceSeriesPage() {
  return (
    <TitleFrame contentType="series">
      <SeriesDetailPage />
    </TitleFrame>
  );
}
