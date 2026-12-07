/**
 * Property tests for recent searches and parental controls on the search page (recentSearches.ts
 * and SearchPage): the stored searches are offered only once the parental status says controls are
 * off; with a PIN set they are cleared, and while the status is unknown or unreadable none show.
 */
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { Category } from '@/api/types';
import { useToastStore } from '@/ui';

import { forgetSpots } from '../hooks/useScrollMemory';
import { SearchPage } from '../pages/SearchPage';
import { installDomStubs, makeSource, played, renderAt, settings, usePlayerStore } from '../test/harness';
import { RECENT_SEARCHES_KEY, rememberSearch, resetRecentSearchCache } from './recentSearches';

vi.setConfig({ testTimeout: 120_000 });

const rpcMock = vi.hoisted(() => {
  const handlers: Record<string, (args: unknown) => unknown> = {};
  const calls: { cmd: string; args: unknown }[] = [];
  const call = async (cmd: string, args?: unknown) => {
    calls.push({ cmd, args });
    const h = handlers[cmd];
    if (!h) throw new Error(`unmocked rpc ${cmd}`);
    return h(args);
  };
  return { handlers, calls, call };
});

vi.mock('@/api/transport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/transport')>();
  return { ...actual, rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args), rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args) };
});
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/features/player', async () => (await import('../test/harness')).playerModule);

const OFF = { enabled: false, mode: 'hide', autoAdult: false, unlockMinutes: 15, unlocked: false, failedAttempts: 0 };
const cat = (id: string, name: string, itemCount: number, position = 0): Category => ({ id, sourceId: 'src1', contentType: 'movie', name, hidden: false, itemCount, position });

function reset() {
  cleanup();
  forgetSpots();
  localStorage.clear();
  resetRecentSearchCache();
  played.length = 0;
  usePlayerStore.getState().stop();
  rpcMock.calls.length = 0;
  useToastStore.setState({ toasts: [] });
  const h = rpcMock.handlers;
  for (const k of Object.keys(h)) delete h[k];
  const src = makeSource('src1', 'xtream', 'Alpha IPTV');
  h['sources.get'] = () => src;
  h['sources.list'] = () => [src];
  h['settings.get'] = () => settings();
  h['parental.status'] = () => OFF;
  h['catalog.categories'] = () => [cat('c1', 'Action', 30)];
  h['catalog.recentlyAdded'] = () => [];
  h['positions.continueWatching'] = () => [];
  h['positions.watchedContains'] = () => [];
  h['watchlist.list'] = () => [];
  h['recent.list'] = () => [];
  h['favorites.contains'] = () => [];
  h['downloads.list'] = () => [];
}

beforeAll(installDomStubs);
afterEach(cleanup);
afterAll(() => localStorage.clear());

const statusCalls = () => rpcMock.calls.filter((c) => c.cmd === 'parental.status');
/** Lets pending queries settle, so a chip that would show has had its chance to. */
const settle = () => act(async () => new Promise((r) => setTimeout(r, 20)));

/** One to three distinct lowercase searches, as a person types them. */
const searches = fc.uniqueArray(fc.stringMatching(/^[a-z]{3,10}( [a-z]{3,8})?$/), { minLength: 1, maxLength: 3 });
/** What the parental status says: controls on, off, off after a wait, or an error (may be on). */
const status = fc.constantFrom('on', 'off', 'late-off', 'error');

describe('recent searches on the search page', () => {
  it('are offered only once the parental status says controls are off', async () => {
    await fc.assert(
      fc.asyncProperty(searches, status, async (queries, state) => {
        reset();
        let answer: (s: typeof OFF) => void = () => undefined;
        if (state === 'on') rpcMock.handlers['parental.status'] = () => ({ ...OFF, enabled: true });
        if (state === 'late-off') rpcMock.handlers['parental.status'] = () => new Promise((resolve) => (answer = resolve));
        if (state === 'error')
          rpcMock.handlers['parental.status'] = () => {
            throw new Error('core busy');
          };
        for (const q of [...queries].reverse()) rememberSearch(q);
        renderAt('/search', [{ path: '/search', element: <SearchPage /> }]);
        await waitFor(() => expect(statusCalls().length).toBeGreaterThan(0));
        await settle();
        if (state === 'late-off') {
          // Not known yet: nothing offered while the answer is outstanding.
          for (const q of queries) expect(screen.queryByRole('button', { name: q })).toBeNull();
          await act(async () => answer(OFF));
        }
        if (state === 'off' || state === 'late-off') {
          for (const q of queries) expect(await screen.findByRole('button', { name: q })).toBeTruthy();
          expect(JSON.parse(localStorage.getItem(RECENT_SEARCHES_KEY)!)).toEqual(queries);
          return;
        }
        for (const q of queries) expect(screen.queryByRole('button', { name: q })).toBeNull();
        expect(screen.queryByText('Recent searches')).toBeNull();
        // A PIN set clears what was kept; an unreadable status only holds the list back.
        if (state === 'on') await waitFor(() => expect(localStorage.getItem(RECENT_SEARCHES_KEY)).toBeNull());
      }),
      { numRuns: 16, examples: [[['after dark'], 'on'], [['harbor'], 'late-off'], [['after dark'], 'error']] },
    );
  });
});
