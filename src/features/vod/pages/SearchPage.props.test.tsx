/**
 * Property tests for search's Top results (SearchPage): each heading counts what its tab counts
 * (every copy, with the "2 sources" chip explaining a folded card), the type found most leads, and
 * "See all" opens that type's tab with focus on its first result, never back in the search field.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import fc from 'fast-check';
import { I18nextProvider } from 'react-i18next';
import { Link, MemoryRouter, Route, Routes } from 'react-router';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { Channel, SeriesItem, VodItem } from '@/api/types';
import { useShellStore } from '@/shell/store';
import { useToastStore } from '@/ui';

import { forgetSpots } from '../hooks/useScrollMemory';
import { resetRecentSearchCache } from '../lib/recentSearches';
import { i18n, installDomStubs, makeSource, settings } from '../test/harness';
import { SearchPage } from './SearchPage';

vi.setConfig({ testTimeout: 120_000 });

const rpcMock = vi.hoisted(() => {
  const handlers: Record<string, (args: unknown) => unknown> = {};
  const call = async (cmd: string, args?: unknown) => {
    const h = handlers[cmd];
    if (!h) throw new Error(`unmocked rpc ${cmd}`);
    return h(args);
  };
  return { handlers, call };
});

vi.mock('@/api/transport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/transport')>();
  return { ...actual, rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args), rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args) };
});
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/features/player', async () => (await import('../test/harness')).playerModule);

const vod = (i: number): VodItem => ({ ref: { sourceId: 'src1', contentType: 'movie', itemId: `m${i}` }, title: `Harbor ${i}`, titleBase: `Harbor ${i}`, year: 2024, categoryId: 'c1' });
const show = (i: number): SeriesItem => ({ ref: { sourceId: 'src1', contentType: 'series', itemId: `s${i}` }, title: `Harbor Show ${i}`, year: 2012, categoryId: 'c1' });
const channel = (i: number): Channel => ({ ref: { sourceId: 'src1', contentType: 'live', itemId: `c${i}` }, name: `Harbor ${i} TV`, number: i, categoryId: 'news', isRadio: false }) as Channel;
const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

function reset() {
  cleanup();
  forgetSpots();
  localStorage.clear();
  resetRecentSearchCache();
  useToastStore.setState({ toasts: [] });
  const h = rpcMock.handlers;
  for (const k of Object.keys(h)) delete h[k];
  const a = makeSource('src1', 'xtream', 'Northwind');
  h['sources.get'] = () => a;
  h['sources.list'] = () => [a];
  h['settings.get'] = () => settings();
  h['parental.status'] = () => ({ enabled: false, mode: 'hide', autoAdult: false, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
  h['positions.continueWatching'] = () => [];
  h['positions.watchedContains'] = () => [];
  h['watchlist.list'] = () => [];
  h['epg.search'] = () => [];
  h['favorites.contains'] = () => [];
  h['downloads.list'] = () => [];
  h['catalog.categories'] = () => [];
  h['catalog.movies'] = () => ({ items: [], total: 0, offset: 0, limit: 60 });
}

/** The shell header's search field, fed by the page's usePageHeader. */
function FakeHeader() {
  const search = useShellStore((s) => s.header?.search);
  if (!search) return null;
  return <input data-shell-search="" aria-label="Header search" value={search.value} onChange={(e) => search.onChange(e.target.value)} />;
}

function renderSearch(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={['/start']}>
          <FakeHeader />
          <Link to={path}>Open search</Link>
          <Routes>
            <Route path="/start" element={<p>start</p>} />
            <Route path="/search" element={<SearchPage />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

beforeAll(installDomStubs);
afterEach(cleanup);
afterAll(() => localStorage.clear());

/** Enough movies and series that each keeps a rail (and a See all) of its own, a few channels, and the rail to open. */
const results = fc.record({
  movies: fc.integer({ min: 4, max: 7 }),
  series: fc.integer({ min: 4, max: 7 }),
  channels: fc.integer({ min: 0, max: 3 }),
  open: fc.constantFrom('movies' as const, 'series' as const),
});

const pool = ['Glass Harbor', 'Harbor Lights', 'Iron Harbor'];
/** Movies from two sources, so a title both offer folds into one card that stands for two copies. */
const movieHits = fc
  .uniqueArray(fc.record({ t: fc.nat({ max: pool.length - 1 }), src: fc.constantFrom('src1', 'src2') }), { minLength: 1, maxLength: 6, selector: (m) => `${m.t}@${m.src}` })
  .map((ms) => ms.map(({ t, src }, i): VodItem => ({ ref: { sourceId: src, contentType: 'movie', itemId: `m${i}` }, title: pool[t]!, titleBase: pool[t]!, year: 2024, categoryId: 'c1' })));

/** "Movies and series4" -> ["Movies and series", 4]. */
const split = (text: string | null): [string, number] => {
  const m = /^(.*?)(\d+)$/.exec(text ?? '');
  return m ? [m[1]!, Number(m[2])] : [text ?? '', NaN];
};
const KINDS: Record<string, string[]> = { Movies: ['Movies'], Series: ['Series'], Channels: ['Channels'], 'Movies and series': ['Movies', 'Series'] };

describe('Top results counts', () => {
  it('each heading counts what its tabs count, and the type found most leads', async () => {
    await fc.assert(
      fc.asyncProperty(movieHits, fc.integer({ min: 1, max: 5 }), fc.integer({ min: 0, max: 8 }), async (movies, series, channels) => {
        reset();
        const b = makeSource('src2', 'm3u', 'Harbor Lights TV');
        const a = makeSource('src1', 'xtream', 'Northwind');
        rpcMock.handlers['sources.get'] = (args) => ((args as { id: string }).id === 'src2' ? b : a);
        rpcMock.handlers['sources.list'] = () => [a, b];
        rpcMock.handlers['catalog.search'] = () => ({ live: range(channels).map(channel), movies, series: range(series).map(show) });
        renderSearch('/search?q=harbor');
        fireEvent.click(screen.getByRole('link', { name: 'Open search' }));
        const top = await screen.findByTestId('search-top');
        const tabs = new Map(screen.getAllByRole('tab').map((tab) => split(tab.textContent)));
        const counts = within(top)
          .getAllByRole('heading', { level: 2 })
          .map((h) => split(h.textContent));
        for (const [title, n] of counts) expect(n).toBe(KINDS[title]!.reduce((sum, k) => sum + tabs.get(k)!, 0));
        for (let i = 1; i < counts.length; i++) expect(counts[i - 1]![1]).toBeGreaterThanOrEqual(counts[i]![1]);
      }),
      // One film from both sources: one card, two copies, as the Movies tab counts them.
      { numRuns: 12, examples: [[[vod(1), { ...vod(1), ref: { sourceId: 'src2', contentType: 'movie', itemId: 'm2' } }], 2, 1]] },
    );
  });
});

describe('Top results See all', () => {
  it('opens the tab with focus on its first result, not in the search field', async () => {
    await fc.assert(
      fc.asyncProperty(results, async ({ movies, series, channels, open }) => {
        reset();
        rpcMock.handlers['catalog.search'] = () => ({ live: range(channels).map(channel), movies: range(movies).map(vod), series: range(series).map(show) });
        renderSearch('/search?q=harbor');
        fireEvent.click(screen.getByRole('link', { name: 'Open search' }));
        const field = screen.getByLabelText('Header search');
        await waitFor(() => expect(document.activeElement).toBe(field));
        const top = await screen.findByTestId('search-top');
        const heading = within(top).getByRole('heading', { name: open === 'movies' ? /^Movies/ : /^Series/ });
        const seeAll = within(heading.closest('section')!).getByRole('link', { name: /See all/ });
        seeAll.focus();
        fireEvent.click(seeAll);
        const grid = await screen.findByTestId(`vod-search-${open}`);
        await waitFor(() => expect(document.activeElement?.getAttribute('data-grid-index')).toBe('0'));
        expect(grid.contains(document.activeElement)).toBe(true);
        // The field's own focus-when-ready does not take it back a moment later.
        await new Promise((r) => setTimeout(r, 120));
        expect(document.activeElement).not.toBe(field);
      }),
      { numRuns: 8, examples: [[{ movies: 4, series: 4, channels: 0, open: 'series' }]] },
    );
  });
});
