import type { RouteObject } from 'react-router';

/**
 * TV mode: `/tv`, outside the desktop shell. The Fire TV / Android TV app opens it full
 * screen; a browser can open it too. The page loads lazily, so the desktop app never downloads it.
 */
export const tvRoutes: RouteObject[] = [
  {
    path: '/tv',
    // A plain dark frame while the page chunk loads: the desktop shell's skeleton would flash a rail.
    HydrateFallback: TvLoading,
    lazy: async () => ({ Component: (await import('./TvPage')).TvPage }),
  },
];

function TvLoading() {
  return <div data-testid="tv-hydrating" className="fixed inset-0 bg-bg" />;
}
