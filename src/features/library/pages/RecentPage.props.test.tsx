/**
 * Property tests for Clear history on Recently watched (RecentPage): clearing the whole history
 * clears the search page's recent searches too, and Undo brings them back in order; clearing one
 * source's history leaves them alone (searches have no source).
 */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { queryClient } from '@/api/query';
import { useToastStore } from '@/ui';

import { makeRecent } from '../test/fixtures';
import { installDomStubs, renderAt } from '../test/harness';
import { RecentPage } from './RecentPage';

vi.setConfig({ testTimeout: 120_000 });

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
    isDesktop: true,
    RpcError,
    proxiedUrl: (s: { url: string }) => s.url,
  };
});
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/shell', async () => (await import('../test/harness')).shellModule);
vi.mock('@/features/player', async () => (await import('../test/harness')).playerModule);

const harness = await import('../test/harness');
rpcMock.current = harness.createRpcMock();
const rpc = rpcMock.current;
const { recentSearchList, rememberSearch, resetRecentSearchCache } = await import('@/features/vod/lib/recentSearches');

const sources = [{ id: 'src1', name: 'Northwind', kind: 'xtream' }];

function reset() {
  cleanup();
  rpc.reset();
  queryClient.clear();
  localStorage.clear();
  resetRecentSearchCache();
  useToastStore.setState({ toasts: [] });
  rpc.handlers['sources.list'] = () => sources;
  rpc.handlers['settings.get'] = () => ({ epgOffsetMinutes: 0, coverSize: 'medium' });
  rpc.handlers['positions.continueWatching'] = () => [];
  rpc.handlers['recent.list'] = () => [makeRecent('a', new Date().toISOString())];
  rpc.handlers['recent.clear'] = () => undefined;
  rpc.handlers['recent.add'] = () => undefined;
}

beforeAll(() => {
  installDomStubs();
  // A wide screen: Clear history sits in the header.
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

/** Zero to four distinct searches, newest first as the search page keeps them. */
const searches = fc.uniqueArray(fc.stringMatching(/^[a-z]{3,10}$/), { minLength: 0, maxLength: 4 });

describe('Clear history', () => {
  it('takes the recent searches with the whole history, Undo restores them; one source leaves them', async () => {
    await fc.assert(
      fc.asyncProperty(searches, fc.boolean(), async (queries, whole) => {
        reset();
        for (const q of [...queries].reverse()) rememberSearch(q);
        expect(recentSearchList()).toEqual(queries);
        if (whole) renderAt('/recent', [{ path: '/recent', element: <RecentPage /> }]);
        else renderAt('/s/src1/recent', [{ path: '/s/:sourceId/recent', element: <RecentPage /> }]);
        fireEvent.click(await within(screen.getByTestId('fake-header')).findByRole('button', { name: 'Clear history' }));
        const dialog = await screen.findByRole('dialog');
        fireEvent.click(within(dialog).getByRole('button', { name: 'Clear history' }));
        await waitFor(() => expect(rpc.callsOf('recent.clear')).toHaveLength(1));
        await waitFor(() => expect(useToastStore.getState().toasts).toHaveLength(1));
        expect(recentSearchList()).toEqual(whole ? [] : queries);
        const undo = useToastStore.getState().toasts[0]!.action!;
        await act(async () => undo.onClick());
        await waitFor(() => expect(rpc.callsOf('recent.add')).toHaveLength(1));
        expect(recentSearchList()).toEqual(queries);
      }),
      { numRuns: 12, examples: [[['copper', 'harbor'], true]] },
    );
  });
});
