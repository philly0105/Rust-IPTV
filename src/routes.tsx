import { CloudOff, Compass, Unplug } from 'lucide-react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { createBrowserRouter, isRouteErrorResponse, Link, matchRoutes, Navigate, Outlet, useLocation, useParams, useRouteError, type RouteObject } from 'react-router';

import { prefetchScreenData } from '@/api/bootPrefetch';
import { getConnectionState, onConnectionState } from '@/api/events';
import { useRpcQuery } from '@/api/query';
import { isServiceId, type Source } from '@/api/types';
import { isDesktop, RpcError } from '@/api/transport';
import { libraryRoutes } from '@/features/library/routes';
import { listsRoutes } from '@/features/lists/routes';
import { liveRoutes } from '@/features/live/routes';
import { multiviewRoutes } from '@/features/multiview/routes';
import { myListRoutes } from '@/features/mylist/routes';
import { settingsRoutes } from '@/features/settings/routes';
import { sourcesRoutes } from '@/features/sources/routes';
import { sportsRoutes } from '@/features/sports/routes';
import { statsRoutes } from '@/features/stats/routes';
import { streamingDevRoutes, streamingRoutes } from '@/features/streaming/routes';
import { vodRoutes } from '@/features/vod/routes';
import { ShellLayout, sourceHomePath, useShellHeader, useShellStore } from '@/shell';
import { useOffline } from '@/shell/connection';
import { liveTabTarget, PHONE_QUERY, RAIL_DOCK_QUERY, readLastSource } from '@/shell/navigation';
import { routeSourceId } from '@/shell/railLinks';
import { setRouteWarmer } from '@/shell/routeIntent';
import { ShellSkeleton } from '@/shell/ShellLayout';
import { loadDashboard, StartupRedirect } from '@/shell/StartupRedirect';
import { useMediaQuery } from '@/shell/useMediaQuery';
import { buttonClass, EmptyState, ERROR_TITLE_KEYS, ErrorState } from '@/ui';

/**
 * Unknown paths inside the shell: say so and offer the way home.
 *
 * C16: each page owns exactly one `<h1>`. The shell header renders the title
 * as a styled paragraph and `EmptyState` renders its (required) title as an
 * `<h2>`, so the page carries a screen-reader-only `<h1>` with the same text.
 * The visible title stays the EmptyState's, which keeps its centered layout.
 * The header keeps the short `errorTitleNotFound` ("Not found"), matching the
 * title ErrorState uses for `not_found`; the heading spells it out.
 */
export function NotFoundPage() {
  const { t } = useTranslation(['common', 'shell']);
  const title = t('common:pageNotFound');
  const headerTitle = t('common:errorTitleNotFound');
  useShellHeader({ title: headerTitle }, [headerTitle]);
  return (
    <>
      <h1 className="sr-only">{title}</h1>
      <EmptyState
        icon={<Compass size={28} aria-hidden />}
        title={title}
        description={t('common:pageNotFoundHint')}
        action={
          <Link to="/dashboard" className={buttonClass('primary')}>
            {t('shell:navDashboard')}
          </Link>
        }
      />
    </>
  );
}

/**
 * Text-free first frame while the router loads the lazy page chunks a deep link needs (initial
 * hydration). The shell's own skeleton (SH-boot-skeletons), so the frame, the shell's language
 * wait and the real shell all share one geometry and nothing jumps between them.
 */
export function AppLoading() {
  const railPref = useShellStore((s) => s.railCollapsed);
  const railHiddenPref = useShellStore((s) => s.railHidden);
  const narrow = useMediaQuery(RAIL_DOCK_QUERY);
  const phone = useMediaQuery(PHONE_QUERY);
  // Home's blocks only where Home is coming; any other page gets the neutral line, so its own
  // layout (Live's columns, a grid) does not replace a Home-shaped placeholder.
  const { pathname } = window.location;
  const home = pathname === '/' || pathname === '/dashboard';
  return <ShellSkeleton collapsed={railPref || narrow} railHidden={railHiddenPref && narrow && !phone} phone={phone} homeBody={home} testId="app-loading" />;
}

/** A lazy page chunk that failed to download (offline, or a stale build after an update). */
function isChunkLoadError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : '';
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported|Failed to fetch/i.test(message);
}

/**
 * The route error as an RpcError so ErrorState can title it by code. A page chunk that failed
 * to download in server mode means the app's own server did not answer: it is marked like
 * transport.ts marks an unreachable server, so the page says so in plain words (the raw browser
 * text moves into the technical details) instead of blaming the provider.
 */
export function routeErrorAsRpc(err: unknown): RpcError {
  if (err instanceof RpcError) return err;
  if (isRouteErrorResponse(err)) {
    return new RpcError(err.status === 404 ? 'not_found' : 'internal', err.statusText || String(err.status), false);
  }
  if (isChunkLoadError(err)) {
    const raw = err instanceof Error ? err.message : String(err);
    return isDesktop ? new RpcError('network', raw, true) : new RpcError('network', raw, true, { transport: 'unreachable' });
  }
  return new RpcError('internal', err instanceof Error ? err.message : String(err), false);
}

/**
 * Set once a page chunk failed to load. The browser keeps a failed module import failed for the
 * life of the document, so the next in-app navigation loads the app afresh (createAppRouter)
 * once the server answers again.
 */
let chunkFailedAt: string | null = null;

/** Test hook. */
export function resetChunkFailureForTests(): void {
  chunkFailedAt = null;
}

/**
 * Error boundary for every page (a render crash, a failed lazy chunk, a
 * loader error). It renders inside the shell, so the rail and the player
 * stay usable; Try again reloads the page, which refetches the chunk.
 *
 * A page chunk that failed while the shell's offline strip is up waits quietly
 * instead (SH-offline-stack), as Home does: the strip already names the cause
 * and has its own Try again, and the page loads by itself once the server
 * answers. A second error title and Try again under the strip said the same
 * thing three times.
 */
export function RouteErrorPage() {
  const { t } = useTranslation(['common', 'shell']);
  const raw = useRouteError();
  const error = routeErrorAsRpc(raw);
  const chunk = isChunkLoadError(raw);
  const waiting = useOffline() && chunk && !isDesktop;
  const title = t(error.code === 'not_found' ? 'pageNotFound' : (ERROR_TITLE_KEYS[error.code] ?? 'errorTitleInternal'));
  // The header names the failure too, instead of keeping a blank (or the last page's) title.
  // While waiting it stays empty: the strip under it names the cause.
  const headerTitle = waiting ? '' : title;
  useShellHeader({ title: headerTitle }, [headerTitle]);

  useEffect(() => {
    if (!chunk || isDesktop) return;
    chunkFailedAt = window.location.href;
    // The server came back: load the page again by itself once the events connection reopens.
    let down = false;
    return onConnectionState((s) => {
      if (s !== 'open') down = true;
      else if (down) window.location.reload();
    });
  }, [chunk]);

  if (waiting) {
    const waitTitle = t('shell:dashboardWaitingTitle');
    return (
      <>
        <h1 className="sr-only">{waitTitle}</h1>
        <EmptyState icon={<CloudOff size={28} aria-hidden />} title={waitTitle} description={t('shell:routeWaitingBody')} className="min-h-[60vh]" />
      </>
    );
  }
  return (
    <>
      <h1 className="sr-only">{title}</h1>
      <ErrorState error={error} onRetry={() => window.location.reload()} />
    </>
  );
}

/**
 * Shell-owned child routes (C7), wired here instead of `@/shell/routes` so the
 * dashboard is a lazy chunk: the index route performs the startup redirect,
 * and prefetches the dashboard only when that is where it goes.
 */
const shellChildRoutes: RouteObject[] = [
  { index: true, element: <StartupRedirect isKnownPath={isKnownPath} /> },
  { path: 'dashboard', lazy: async () => ({ Component: (await loadDashboard()).DashboardPage }) },
];

/**
 * C7: a source opens on its live view, or on its first section with anything in it when it has
 * no live channels (a VOD-only Xtream account opens on Movies, not an empty channel list).
 */
export function SourceIndexRedirect() {
  const { sourceId = '' } = useParams();
  const sources = useRpcQuery('sources.list', undefined);
  // The list is prefetched at boot, so this rarely waits; a failed list opens Live as before.
  if (sources.isPending) return null;
  const source = sources.data?.find((s) => s.id === sourceId);
  return <Navigate to={source ? sourceHomePath(source) : 'live'} replace />;
}

const sourceRootRoutes: RouteObject[] = [{ path: 's/:sourceId', element: <SourceIndexRedirect /> }];

/**
 * Every page of a source (`/s/:sourceId/...` and the catch-up archive) when that source is not
 * there: an old bookmark, a stale link, a source removed from another window. The page would show
 * a bare "Not found"; this says what happened and leads on, to Live TV of a source that is there
 * (or to adding one) and to the Sources page. While the list loads, or when it failed, the page
 * renders as before: the list is prefetched at boot, so that rarely waits.
 */
export function SourceGuard() {
  const { pathname } = useLocation();
  const sources = useRpcQuery('sources.list', undefined);
  const id = routeSourceId(pathname);
  const gone = !!id && !!sources.data && !sources.data.some((s) => s.id === id);
  return gone ? <SourceGone sources={sources.data!} /> : <Outlet />;
}

function SourceGone({ sources }: { sources: readonly Source[] }) {
  const { t } = useTranslation(['shell', 'common']);
  // The header and the route announcement say what the page says, not a vaguer 'Not found'.
  const title = t('shell:sourceMissing');
  useShellHeader({ title }, [title]);
  const live = liveTabTarget(sources, readLastSource());
  return (
    <>
      <h1 className="sr-only">{title}</h1>
      <EmptyState
        icon={<Unplug size={28} aria-hidden />}
        title={title}
        description={t('common:errorHintNotFound')}
        action={
          <div className="flex flex-wrap justify-center gap-2">
            {live ? (
              <>
                <Link to={live} className={buttonClass('primary')}>
                  {t('shell:railLive')}
                </Link>
                <Link to="/sources" className={buttonClass('secondary')}>
                  {t('shell:manageSources')}
                </Link>
              </>
            ) : (
              <Link to="/sources?add=1" className={buttonClass('primary')}>
                {t('shell:addSource')}
              </Link>
            )}
          </div>
        }
      />
    </>
  );
}

/** A page of one source: under SourceGuard. */
const isSourcePage = (r: RouteObject) => /^(s|live\/archive)\/:sourceId(\/|$)/.test(r.path ?? '');

const featureRoutes: RouteObject[] = [
  ...sourcesRoutes,
  ...settingsRoutes,
  ...liveRoutes,
  ...vodRoutes,
  ...libraryRoutes,
  ...multiviewRoutes,
  ...myListRoutes,
  ...listsRoutes,
  ...statsRoutes,
  ...sportsRoutes,
  // Outside SourceGuard (no `:sourceId` at the root): a Streaming tab draws on every source.
  ...streamingRoutes,
];

/** C7 route tree: the shell layout at `/` with every feature's relative routes. */
export const routes: RouteObject[] = [
  {
    path: '/',
    element: <ShellLayout />,
    HydrateFallback: AppLoading,
    // A crash in the shell itself: the whole window shows the error and a reload.
    errorElement: <RouteErrorPage />,
    children: [
      {
        // Pathless boundary: a page error renders inside the shell's outlet.
        errorElement: <RouteErrorPage />,
        children: [
          ...shellChildRoutes,
          ...featureRoutes.filter((r) => !isSourcePage(r)),
          // Pathless: the pages keep their paths, and a source that is not there gets one answer.
          { element: <SourceGuard />, children: [...featureRoutes.filter(isSourcePage), ...sourceRootRoutes] },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
  // Development only: the Streaming kit's gallery, a page of its own outside the shell.
  ...streamingDevRoutes,
];

/**
 * True when a route other than the not-found page renders `pathname`. Startup uses it to drop a
 * saved screen whose path no longer exists.
 *
 * A Streaming path matches its route whatever the service id says, but the frame draws the
 * not-found page for an id that is not one of the twelve, so such a path counts as unknown too.
 */
export function isKnownPath(pathname: string): boolean {
  const matched = matchRoutes(routes, pathname);
  const last = matched?.[matched.length - 1];
  if (!last || last.route.path === '*') return false;
  const serviceId = last.params['serviceId'];
  return serviceId === undefined || isServiceId(serviceId);
}

/**
 * Starts downloading the lazy page chunks of `path` without rendering anything (L3-ui-data-x5).
 * The router starts its first location's chunks itself as it is created, the startup target
 * included (main.tsx creates it there, BOOT-1). When settings came too late for that and the
 * router started at `/`, main.tsx calls this as soon as they arrive, so the page chunk downloads
 * while StartupRedirect waits. The shell's intent prefetch uses it too. A failed download is left
 * to the route, which tries again and shows the error.
 */
export function preloadRoute(path: string): void {
  for (const { route } of matchRoutes(routes, path) ?? []) {
    if (typeof route.lazy === 'function') void route.lazy().catch(() => undefined);
  }
}

// The shell's intent prefetch (a link rested on) loads a page's chunks through this.
setRouteWarmer(preloadRoute);

/**
 * Starts the first data of the screen a navigation is loading, while its page chunks download
 * (NAV-1). The rail, the palette, keyboard shortcuts and Back otherwise asked for it only once the
 * chunk had loaded and the page had rendered. Once per location: the state changes several times
 * while one navigation loads. A navigation with nothing to load commits at once, and its page asks
 * for itself.
 */
export function prefetchNavigations(router: Pick<ReturnType<typeof createBrowserRouter>, 'subscribe'>): () => void {
  let started: string | null = null;
  return router.subscribe((state) => {
    const next = state.navigation.state === 'loading' ? state.navigation.location : undefined;
    if (!next) {
      started = null;
      return;
    }
    const path = next.pathname + next.search;
    if (path === started) return;
    started = path;
    prefetchScreenData(path);
  });
}

type RouterSubscriber = Parameters<ReturnType<typeof createBrowserRouter>['subscribe']>[0];

/**
 * Takes Back and Forward out of the `popstate` event (NAV-2). React renders a transition that
 * starts inside a `popstate` event synchronously, before the event returns, so that the browser
 * can restore the document's scroll position against the new content. The router's state updates
 * are transitions, so going Back to a poster grid rendered the whole page in one task (150 to
 * 290 ms at a 4x CPU slowdown) during which no frame could paint and no input was handled. The app
 * scrolls inside `main`, not the document, and every page restores its own scroll position, so
 * that synchronous render bought nothing.
 *
 * A subscriber wrapped here gets the updates the router sends during a `popstate` event in the
 * next task instead, where React renders them as an ordinary transition: in slices between which
 * the browser paints and handles input. Updates that arrive while some are still waiting queue
 * behind them, so the subscriber sees every update in order. Everything else passes straight
 * through.
 */
export function deferPopstateUpdates(subscriber: RouterSubscriber, schedule: (run: () => void) => void = (run) => void setTimeout(run, 0)): RouterSubscriber {
  let queue: Parameters<RouterSubscriber>[] | null = null;
  return (...args) => {
    if (queue) {
      queue.push(args);
      return;
    }
    if (typeof window === 'undefined' || window.event?.type !== 'popstate') {
      subscriber(...args);
      return;
    }
    queue = [args];
    schedule(() => {
      const waiting = queue ?? [];
      queue = null;
      for (const update of waiting) subscriber(...update);
    });
  };
}

export function createAppRouter() {
  const router = createBrowserRouter(routes);
  prefetchNavigations(router);
  // After a failed page chunk, the next navigation (to anywhere else) is a full load, so every
  // chunk downloads afresh, but only while the server answers: offline it would leave the app.
  router.subscribe((state) => {
    if (chunkFailedAt === null || getConnectionState() !== 'open') return;
    const target = state.navigation.location ?? state.location;
    const href = new URL(router.createHref(target), window.location.href).href;
    if (href === chunkFailedAt) return;
    chunkFailedAt = null;
    window.location.assign(href);
  });
  // Subscribers from here on (RouterProvider's) render Back and Forward outside `popstate`. The
  // two above keep reading every update at once.
  const subscribe = router.subscribe.bind(router);
  router.subscribe = (subscriber) => subscribe(deferPopstateUpdates(subscriber));
  return router;
}
