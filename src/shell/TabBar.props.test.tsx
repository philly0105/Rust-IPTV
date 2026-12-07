import { cleanup, configure, fireEvent, screen, within } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { PlaybackPosition, RecentEntry } from '@/api/types';

import { installDomStubs, makeSource, Page, renderRoutes, rpcMock, settings } from './test/harness';

configure({ asyncUtilTimeout: 4000 });

vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<typeof import('@/api/transport')>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  isDesktop: false,
}));
vi.mock('@/api/events', () => ({
  onAppEvent: () => () => undefined,
  onAnyAppEvent: () => () => undefined,
  onConnectionState: () => () => undefined,
}));
vi.mock('@/features/player', () => ({
  playItem: async () => undefined,
  restorePlayback: async () => false,
  PlayerDock: () => null,
  ExternalPlaybackFooter: () => null,
}));

const { ShellLayout } = await import('./ShellLayout');

// Each run renders the whole shell and opens the sheet.
vi.setConfig({ testTimeout: 60_000 });

const routes = () => [
  {
    path: '/',
    element: <ShellLayout />,
    children: [
      ...['dashboard', 'favorites', 'my-list', 'downloads', 'stats', 'sources', 'search', 'epg'].map((path) => ({ path, element: <Page>{path}</Page> })),
      { path: 's/:sourceId/*', element: <Page>source page</Page> },
    ],
  },
];

const PHONE = ['(max-width: 639px)', '(max-width: 1099px)'];
let matchMedia: typeof window.matchMedia;
beforeAll(() => {
  installDomStubs();
  matchMedia = window.matchMedia;
});
afterEach(() => {
  cleanup();
  window.matchMedia = matchMedia;
});

const path = fc.oneof(
  fc.constantFrom('/dashboard', '/favorites', '/my-list', '/downloads', '/stats', '/sources', '/s/s1/movies', '/s/s1/series', '/s/s1/live'),
  fc.tuple(fc.constantFrom('movie', 'series', 'movies', 'series/cat', 'movies/cat'), fc.integer({ min: 1, max: 99_999 })).map(([kind, id]) => `/s/s1/${kind}/${id}`),
);

describe('More sheet props (15acc599: a tile drawn as current did not say so to screen readers)', () => {
  it('on any page, each Watch and Library tile says it is the current page exactly when it is drawn as current', async () => {
    const run = async (at: string) => {
      cleanup();
      localStorage.clear();
      window.matchMedia = ((query: string) => ({ ...matchMedia(query), matches: PHONE.includes(query) })) as typeof window.matchMedia;
      rpcMock.reset();
      const h = rpcMock.handlers;
      h['settings.get'] = () => settings();
      h['sources.list'] = () => [makeSource('s1', { name: 'Night Portal' })];
      h['parental.status'] = () => ({ enabled: false, mode: 'hide', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
      h['recent.list'] = (): RecentEntry[] => [];
      h['positions.continueWatching'] = (): PlaybackPosition[] => [];
      h['favorites.list'] = () => [];
      renderRoutes(routes(), at);
      const bar = await screen.findByTestId('tab-bar');
      fireEvent.click(within(bar).getByRole('button', { name: 'More' }));
      const sheet = await screen.findByRole('dialog', { name: 'More' });
      await within(within(sheet).getByRole('region', { name: 'Watch' })).findByRole('link', { name: 'Movies' });
      const tiles = within(sheet).getAllByRole('link').filter((l) => l.closest('ul[class*="grid"]'));
      expect(tiles.length).toBeGreaterThan(2);
      for (const tile of tiles) {
        expect(tile.getAttribute('aria-current') === 'page', `${at}: ${tile.textContent}`).toBe(tile.className.includes('bg-selected'));
      }
    };
    // The concrete case: a movie's detail page draws the Movies tile as current.
    await run('/s/s1/movie/9');
    await fc.assert(fc.asyncProperty(path, run), { numRuns: 15 });
  });
});
