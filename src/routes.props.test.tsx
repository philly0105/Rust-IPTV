import { act, cleanup, render, screen } from '@testing-library/react';
import fc from 'fast-check';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { installDomStubs, rpcMock } from './shell/test/harness';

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
vi.mock('@/features/player', () => ({ playItem: async () => undefined, restorePlayback: async () => false, PlayerDock: () => null, ExternalPlaybackFooter: () => null }));

const { RouteErrorPage, resetChunkFailureForTests } = await import('./routes');
const { useConnectionStore } = await import('./shell/connection');
const { useShellStore } = await import('./shell/store');

beforeAll(installDomStubs);
afterEach(() => {
  cleanup();
  act(() => useConnectionStore.setState({ offline: false, backOnline: false }));
  resetChunkFailureForTests();
});

const CHUNK = [
  'Failed to fetch dynamically imported module: /assets/stats.js',
  'Importing a module script failed.',
  'error loading dynamically imported module: /assets/vod.js',
];
const OTHER = ['Cannot read properties of undefined (reading "map")', 'boom'];

describe('RouteErrorPage props (01fef3a5: a page chunk that failed behind the offline strip showed a second error title and Try again)', () => {
  it('for any failure and any run of offline changes, the page waits quietly with an empty header exactly while offline after a chunk failure', () => {
    const run = (message: string, offlineSteps: boolean[]) => {
      cleanup();
      resetChunkFailureForTests();
      act(() => useConnectionStore.setState({ offline: offlineSteps[0]!, backOnline: false }));
      function Boom(): never {
        throw new Error(message);
      }
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        render(<RouterProvider router={createMemoryRouter([{ path: '/', element: <Boom />, errorElement: <RouteErrorPage /> }])} />);
        const chunk = CHUNK.includes(message);
        for (const offline of offlineSteps) {
          act(() => useConnectionStore.setState({ offline }));
          const waiting = offline && chunk;
          expect(screen.queryByRole('button', { name: 'Try again' }) === null, `offline=${offline} ${message}`).toBe(waiting);
          expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
          const header = useShellStore.getState().header?.title;
          if (waiting) {
            expect(header).toBe('');
            expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Waiting for the server');
          } else {
            expect(header).not.toBe('');
          }
        }
      } finally {
        spy.mockRestore();
      }
    };
    // The concrete case: the stats chunk fails while offline, then the server answers.
    run(CHUNK[0]!, [true, false]);
    fc.assert(fc.property(fc.constantFrom(...CHUNK, ...OTHER), fc.array(fc.boolean(), { minLength: 1, maxLength: 6 }), run), { numRuns: 40 });
  });
});
