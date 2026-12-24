/**
 * Property tests for how Favorites and Recently watched name a channel in what is read aloud and in
 * toasts (`spokenEntryTitle` in open.ts): the cleaned name, never the provider's "US| " prefix.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FavoriteEntry, RecentEntry, Source } from '@/api/types';
import { plainChannelName } from '@/lib/channelName';
import { useToastStore } from '@/ui';

import { FavoritesPage } from '../pages/FavoritesPage';
import { RecentPage } from '../pages/RecentPage';
import { makeFavorite, makeRecent } from '../test/fixtures';
import { favoritesAsLines, installDomStubs, renderAt } from '../test/harness';

vi.setConfig({ testTimeout: 60_000 });

const rpcMock = vi.hoisted(() => ({ current: null as null | ReturnType<typeof import('../test/harness')['createRpcMock']> }));

vi.mock('@/api/transport', () => {
  class RpcError extends Error {
    code = 'internal';
    static from(err: unknown) {
      return err instanceof RpcError ? err : new RpcError(err instanceof Error ? err.message : String(err));
    }
  }
  return {
    rpc: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
    rpcRaw: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
    isDesktop: false,
    RpcError,
    proxiedUrl: (s: { url: string }) => s.url,
  };
});
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/shell', () => ({ useShell: () => ({ setHeader: () => undefined }), useShortcut: () => undefined }));
vi.mock('@/features/player', async () => (await import('../test/harness')).playerModule);

const harness = await import('../test/harness');
rpcMock.current = harness.createRpcMock();
const rpc = rpcMock.current;

const sources: Partial<Source>[] = [{ id: 'src1', kind: 'xtream', name: 'Home portal' }];

beforeAll(installDomStubs);
beforeEach(() => {
  rpc.reset();
  useToastStore.setState({ toasts: [] });
  rpc.handlers['sources.list'] = () => sources;
  rpc.handlers['positions.continueWatching'] = () => [];
  rpc.handlers['favorites.remove'] = () => undefined;
  rpc.handlers['recent.remove'] = () => undefined;
  localStorage.clear();
});
afterEach(cleanup);

const lastToast = () => useToastStore.getState().toasts.at(-1)?.title;

/** A provider's channel name with a place prefix: "UK| BBC Two", "US: News HD", "[FR] TF1". */
const prefixed = fc
  .record({
    tag: fc.constantFrom('UK', 'US', 'DE', 'FR', 'CA', 'LAT', 'EX-YU'),
    sep: fc.constantFrom('| ', '|', ' | ', ': '),
    words: fc.array(fc.stringMatching(/^[A-Z][a-z]{1,8}$/), { minLength: 1, maxLength: 3 }),
  })
  .map(({ tag, sep, words }) => ({ title: `${tag}${sep}${words.join(' ')}`, tag }));

/** Every button in the row is named with the cleaned name, never with the raw prefix. */
function checkLabels(row: HTMLElement, title: string, tag: string) {
  const spoken = plainChannelName(title, false);
  // A tile's name isolates its parts (U+2068 … U+2069) for mixed scripts.
  expect(within(row).getByRole('button', { name: (n) => n.replace(/[\u2068\u2069]/g, '') === `Play ${spoken}` })).toBeTruthy();
  expect(within(row).getByRole('button', { name: `Actions for ${spoken}` })).toBeTruthy();
  // A prefix the name rules take for a place moves behind the name; one they keep ("EX-YU: …" is
  // not read as a place) is part of the name, in the labels as on screen.
  if (spoken === title) return;
  for (const b of within(row).getAllByRole('button')) {
    const label = b.getAttribute('aria-label');
    if (label) expect(label.startsWith(tag) || label.includes(`${tag}|`) || label.includes(`${tag}:`)).toBe(false);
  }
}

/** The row's labels, its Remove and the toast after it all say the cleaned name. */
async function checkRow(title: string, tag: string, removeName: (s: string) => string, toast: (s: string) => string) {
  const spoken = plainChannelName(title, false);
  const remove = await screen.findByRole('button', { name: removeName(spoken) });
  checkLabels(remove.closest<HTMLElement>('[role="listitem"]')!, title, tag);
  fireEvent.click(remove);
  await waitFor(() => expect(lastToast()).toBe(toast(spoken)));
}

describe('channel names on library rows', () => {
  it('Favorites: the row labels and the removal toast use the cleaned name', async () => {
    favoritesAsLines();
    await fc.assert(
      fc.asyncProperty(prefixed, async ({ title, tag }) => {
        cleanup();
        useToastStore.setState({ toasts: [] });
        const fav: FavoriteEntry = makeFavorite('live', 'c1', 0);
        fav.snapshot = { title, contentType: 'live' };
        rpc.handlers['favorites.list'] = () => [fav];
        renderAt('/favorites', [{ path: '/favorites', element: <FavoritesPage /> }]);
        await checkRow(title, tag, (s) => `Remove ${s} from favorites`, (s) => `Removed ${s} from favorites`);
      }),
      { numRuns: 12, examples: [[{ title: 'UK| BBC Two', tag: 'UK' }]] },
    );
  });

  it("Favorites: a channel's tile and its menu's button use the cleaned name", async () => {
    await fc.assert(
      fc.asyncProperty(prefixed, async ({ title, tag }) => {
        cleanup();
        const fav: FavoriteEntry = makeFavorite('live', 'c1', 0);
        fav.snapshot = { title, contentType: 'live' };
        rpc.handlers['favorites.list'] = () => [fav];
        renderAt('/favorites', [{ path: '/favorites', element: <FavoritesPage /> }]);
        checkLabels(await screen.findByTestId('channel-tile'), title, tag);
      }),
      { numRuns: 12, examples: [[{ title: 'UK| BBC Two', tag: 'UK' }]] },
    );
  });

  it('Recently watched: the row labels and the removal toast use the cleaned name', async () => {
    await fc.assert(
      fc.asyncProperty(prefixed, async ({ title, tag }) => {
        cleanup();
        useToastStore.setState({ toasts: [] });
        const recent: RecentEntry = makeRecent('c1', new Date().toISOString(), 'live');
        recent.snapshot = { title, contentType: 'live' };
        rpc.handlers['recent.list'] = () => [recent];
        renderAt('/recent', [{ path: '/recent', element: <RecentPage /> }]);
        await checkRow(title, tag, (s) => `Remove ${s} from history`, (s) => `Removed ${s} from history`);
      }),
      { numRuns: 12, examples: [[{ title: 'US: News HD', tag: 'US' }]] },
    );
  });
});
