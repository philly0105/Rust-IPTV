/**
 * The Search page's field and results: the field takes focus on entry, ArrowDown reaches the results,
 * Back lands on the opened title, a new query keeps the previous results on screen, one catalog.search
 * per query, and long names give way.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { Link, MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Channel, SeriesItem, Source, VodItem } from '@/api/types';
import { arrowTarget } from '@/shell/arrowFlow';
import { SEARCH_FIELD } from '@/shell/focusSearch';
import { useShellStore } from '@/shell/store';

import { SearchPage } from '../pages/SearchPage';
import { forgetSpots } from '../hooks/useScrollMemory';
import { i18n, installDomStubs, makeSource, settings } from './harness';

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
  return {
    ...actual,
    rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
    rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  };
});
vi.mock('@/api/events', () => ({
  onAppEvent: () => () => undefined,
  onAnyAppEvent: () => () => undefined,
}));
vi.mock('@/features/player', async () => (await import('./harness')).playerModule);

const movie = (i: number, sourceId = 'src1'): VodItem => ({
  ref: { sourceId, contentType: 'movie', itemId: `m${i}` },
  title: `Alpha Movie ${i}`,
  categoryId: 'c1',
});
const channel = (i: number, sourceId: string): Channel =>
  ({ ref: { sourceId, contentType: 'live', itemId: `c${i}` }, name: `News ${i}`, categoryId: 'g', isRadio: false }) as Channel;
const portalShow: SeriesItem = { ref: { sourceId: 'src2', contentType: 'series', itemId: 'p1' }, title: 'Portal Show', categoryId: 'x' };
const never = () => new Promise<never>(() => undefined);

let sources: Source[] = [];

beforeAll(installDomStubs);
beforeEach(() => {
  forgetSpots();
  const h = rpcMock.handlers;
  for (const k of Object.keys(h)) delete h[k];
  rpcMock.calls.length = 0;
  sources = [makeSource('src1', 'xtream', 'Alpha IPTV'), makeSource('src2', 'm3u', 'Zed M3U with a very long provider name')];
  h['sources.list'] = () => sources;
  h['sources.get'] = () => sources[1];
  h['settings.get'] = () => settings();
  h['stalker.search'] = () => ({ items: [], total: 0, offset: 0, limit: 14 });
  h['catalog.search'] = () => ({ live: [], movies: [movie(0), movie(1), movie(2)], series: [] });
  // The guide finds nothing (a failed guide search now shows its own error on the page).
  h['epg.search'] = () => [];
});
afterEach(() => cleanup());

const callsOf = (cmd: string) => rpcMock.calls.filter((c) => c.cmd === cmd);

function BackStub() {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => void navigate(-1)}>
      Back
    </button>
  );
}

function GuideStub() {
  const location = useLocation();
  const title = (location.state as { guideHit?: { program: { title: string } } } | null)?.guideHit?.program.title;
  return <p>{`guide ${location.search} ${title ?? ''}`}</p>;
}

/** The app frame: a link that stays mounted, the shell's scroller and the routes. */
function renderApp(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const utils = render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={[path]}>
          <nav>
            <Link to="/search?q=movie">Rail search</Link>
          </nav>
          <main id="main" data-shell-outlet="">
            <Routes>
              <Route path="/start" element={<p>start</p>} />
              <Route path="/search" element={<SearchPage />} />
              <Route path="/s/:sourceId/search" element={<SearchPage scoped />} />
              <Route path="/s/:sourceId/movie/:itemId" element={<BackStub />} />
              <Route path="/epg" element={<GuideStub />} />
            </Routes>
          </main>
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>,
  );
  return { ...utils, client };
}

const field = () => screen.getByRole('searchbox') as HTMLInputElement;
/** The result that has focus: its place, in which part of the page. */
const focused = () => [document.activeElement?.closest('[data-search-section]')?.getAttribute('data-search-section'), document.activeElement?.getAttribute('data-grid-index')];
/** The poster under the cursor of the grid that has focus. */
const underCursor = () => document.getElementById(document.activeElement?.getAttribute('aria-activedescendant') ?? '');
/** The sources to pick from, as the menu lists them. */
const sourceMenu = async () => (await screen.findByRole('combobox', { name: 'Filter by source' })) as HTMLSelectElement;

/** Gives an element a place on the screen, which jsdom has none of and the arrow keys go by. */
function place(el: HTMLElement, top: number, height: number): void {
  const rect = { left: 60, right: 860, top, bottom: top + height, width: 800, height } as DOMRect;
  el.getBoundingClientRect = () => rect;
  el.getClientRects = () => [rect] as unknown as DOMRectList;
}

describe('L1-vod-3: search focus and keyboard', () => {
  it("the field is the page's top: one of its own, whole on a phone too, where the search keys find it", async () => {
    renderApp('/search?q=movie');
    await screen.findByTestId('vod-search-results');
    // The head draws neither a title nor a second field over it (v-shell-home-10).
    expect(useShellStore.getState().header).toEqual({ title: 'Search', subtitle: undefined, bare: true });
    expect(field().matches(SEARCH_FIELD)).toBe(true);
    expect(field().parentElement!.className).toContain('w-full');
  });

  it('opened from a link, the field takes focus even from the link that opened it', async () => {
    renderApp('/start');
    const rail = screen.getByRole('link', { name: 'Rail search' });
    rail.focus();
    fireEvent.click(rail);
    await waitFor(() => expect(document.activeElement).toBe(field()));
  });

  it('a page opened without a link (start-up, reload) leaves focus alone', async () => {
    renderApp('/search?q=movie');
    await screen.findByTestId('search-best');
    await new Promise((r) => setTimeout(r, 120));
    expect(document.activeElement).toBe(document.body);
  });

  it('ArrowDown in the field moves to the best answer; Up from it leads back to the field', async () => {
    renderApp('/start');
    fireEvent.click(screen.getByRole('link', { name: 'Rail search' }));
    await screen.findByTestId('search-best');
    await waitFor(() => expect(document.activeElement).toBe(field()));

    fireEvent.keyDown(field(), { key: 'ArrowDown' });
    expect(focused()).toEqual(['best', '0']);
    // Nothing on the page keeps the key to itself, so the shell's arrows go to what is above.
    const button = document.activeElement as HTMLElement;
    expect(fireEvent.keyDown(button, { key: 'ArrowUp' })).toBe(true);
    place(field(), 90, 64);
    place(button, 520, 50);
    expect(arrowTarget(button, 'up')).toBe(field());
  });

  it('Enter goes on to the best answer once what was typed has been answered', async () => {
    let release: (() => void) | undefined;
    rpcMock.handlers['catalog.search'] = (a) =>
      (a as { query: string }).query === 'movie'
        ? { live: [], movies: [movie(0), movie(1), movie(2)], series: [] }
        : new Promise((r) => (release = () => r({ live: [], movies: [movie(1)], series: [] })));
    renderApp('/start');
    fireEvent.click(screen.getByRole('link', { name: 'Rail search' }));
    await screen.findByTestId('search-best');
    await waitFor(() => expect(document.activeElement).toBe(field()));

    fireEvent.change(field(), { target: { value: 'alpha movie 1' } });
    fireEvent.keyDown(field(), { key: 'Enter' });
    await waitFor(() => expect(release).toBeDefined());
    expect(document.activeElement).toBe(field());
    release!();
    await waitFor(() => expect(focused()).toEqual(['best', '0']));
    expect(within(screen.getByTestId('search-best')).getByRole('heading', { name: 'Alpha Movie 1' })).toBeTruthy();
  });

  it('ArrowDown does nothing while there are no results', async () => {
    rpcMock.handlers['catalog.search'] = () => ({ live: [], movies: [], series: [] });
    renderApp('/start');
    fireEvent.click(screen.getByRole('link', { name: 'Rail search' }));
    // "movie" matches a setting, so the page says in one line that nothing else did (v-shell-home-03).
    await screen.findByText('No channels, movies, series or programmes match "movie".');
    await waitFor(() => expect(document.activeElement).toBe(field()));
    const ev = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
    field().dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(field());
  });

  it('Back from a title puts focus on the result that was opened', async () => {
    renderApp('/start');
    fireEvent.click(screen.getByRole('link', { name: 'Rail search' }));
    const grid = await screen.findByTestId('vod-search-movies');
    fireEvent.click(within(grid).getByRole('option', { name: /Alpha Movie 2/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Back' }));
    const again = await screen.findByTestId('vod-search-movies');
    await waitFor(() => expect(again.contains(document.activeElement)).toBe(true));
    expect(within(underCursor()!).getByText('Alpha Movie 2')).toBeTruthy();
  });

  it('Back from the best answer puts focus on it', async () => {
    renderApp('/start');
    fireEvent.click(screen.getByRole('link', { name: 'Rail search' }));
    fireEvent.click(within(await screen.findByTestId('search-best')).getByRole('link', { name: /Alpha Movie 0/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Back' }));
    await screen.findByTestId('search-best');
    await waitFor(() => expect(focused()).toEqual(['best', '1']));
    expect(document.activeElement?.getAttribute('href')).toBe('/s/src1/movie/m0');
  });
});

describe('L2-perf-ui-5: a new query never blanks the results', () => {
  it('keeps the previous results on screen, without the skeleton, while the next query runs', async () => {
    rpcMock.handlers['catalog.search'] = (a) => ((a as { query: string }).query === 'movie' ? { live: [], movies: [movie(1)], series: [] } : never());
    renderApp('/start');
    fireEvent.click(screen.getByRole('link', { name: 'Rail search' }));
    await screen.findByText('Alpha Movie 1');
    fireEvent.change(field(), { target: { value: 'movies' } });
    await waitFor(() => expect(callsOf('catalog.search').some((c) => (c.args as { query: string }).query === 'movies')).toBe(true));
    expect(screen.getByText('Alpha Movie 1')).toBeTruthy();
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it('keeps a portal\'s results while the portal answers the next query', async () => {
    sources = [makeSource('src2', 'stalker', 'Beta Portal')];
    rpcMock.handlers['catalog.search'] = () => ({ live: [], movies: [], series: [] });
    rpcMock.handlers['stalker.search'] = (a) => {
      const { query, contentType } = a as { query: string; contentType: string };
      if (query !== 'show') return never();
      return { items: contentType === 'series' ? [portalShow] : [], total: 1, offset: 0, limit: 14 };
    };
    renderApp('/s/src2/search?q=show');
    await screen.findByText('Portal Show');
    fireEvent.change(field(), { target: { value: 'shows' } });
    await waitFor(() => expect(callsOf('stalker.search').some((c) => (c.args as { query: string }).query === 'shows')).toBe(true));
    expect(screen.getByText('Portal Show')).toBeTruthy();
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  });
});

describe('VD-6: portal searches wait for a pause and three characters', () => {
  const portalQueries = () => [...new Set(callsOf('stalker.search').map((c) => (c.args as { query: string }).query))];

  it('sends one portal search for the word typed, not one per keystroke', async () => {
    sources = [makeSource('src2', 'stalker', 'Beta Portal')];
    rpcMock.handlers['catalog.search'] = () => ({ live: [], movies: [], series: [] });
    renderApp('/s/src2/search?q=d');
    await screen.findByRole('searchbox');
    // Typed letter by letter, faster than the portal pause.
    for (const q of ['du', 'dun', 'dune', 'dune ', 'dune p', 'dune pa']) {
      fireEvent.change(field(), { target: { value: q } });
      await new Promise((r) => setTimeout(r, 120));
    }
    await waitFor(() => expect(portalQueries()).toEqual(['dune pa']), { timeout: 2000 });
    // The library search still follows the field at its own pace.
    expect(callsOf('catalog.search').length).toBeGreaterThan(1);
  });

  it('opens a link with a long enough query at once, and keeps short ones off the portal', async () => {
    sources = [makeSource('src2', 'stalker', 'Beta Portal')];
    rpcMock.handlers['catalog.search'] = () => ({ live: [], movies: [], series: [] });
    renderApp('/s/src2/search?q=ab');
    await screen.findByText('No results for "ab"');
    expect(callsOf('stalker.search')).toHaveLength(0);
    cleanup();
    renderApp('/s/src2/search?q=dune');
    await waitFor(() => expect(portalQueries()).toEqual(['dune']));
  });
});

describe('L2-perf-desktop-11: one catalog.search per query', () => {
  it('a capped query sends exactly one catalog.search, and its source menu reads "N+"', async () => {
    // 61 rows for a 60 cap, alternating sources: each holds 30 of the shown rows, a lower bound.
    rpcMock.handlers['catalog.search'] = () => ({ live: [], movies: Array.from({ length: 61 }, (_, i) => movie(i, i % 2 ? 'src2' : 'src1')), series: [] });
    renderApp('/search?q=movie');
    const menu = await sourceMenu();
    expect([...menu.options].map((o) => o.text)).toEqual(['All sources', 'Alpha IPTV (30+)', 'Zed M3U with a very long provider name (30+)']);
    await new Promise((r) => setTimeout(r, 50));
    expect(callsOf('catalog.search').map((c) => c.args)).toEqual([{ query: 'movie', limit: 61 }]);
  });
});

describe('L2-visual-8: long source names truncate with an ellipsis and a tooltip', () => {
  it('the source menu keeps to a width of its own, with the full name in its title', async () => {
    rpcMock.handlers['catalog.search'] = () => ({ live: [], movies: [movie(1), movie(2, 'src2')], series: [] });
    renderApp('/search?q=movie&source=src2');
    const menu = await sourceMenu();
    await waitFor(() => expect(menu.title).toBe('Zed M3U with a very long provider name (1)'));
    expect(menu.className).toContain('max-w-72');
    expect(menu.className).toContain('truncate');
  });

  it('a poster is named with its source; one that looks like another says so on itself too', async () => {
    rpcMock.handlers['catalog.search'] = () => ({
      live: [],
      movies: [{ ...movie(9), title: 'Movie' }, movie(1, 'src2'), movie(1), movie(2, 'src2')],
      series: [],
    });
    renderApp('/search?q=movie');
    const grid = await screen.findByTestId('vod-search-movies');
    const names = within(grid).getAllByRole('option').map((o) => within(o).getByRole('group').getAttribute('aria-label'));
    expect(names).toEqual(['Alpha Movie 1, Zed M3U with a very long provider name', 'Alpha Movie 1, Alpha IPTV', 'Alpha Movie 2, Zed M3U with a very long provider name']);
    // Two copies of one film: the badge keeps inside its poster and gives way there.
    const badge = within(grid).getByText('Zed M3U with a very long provider name');
    expect(badge.className).toContain('truncate');
    expect(badge.parentElement!.className).toContain('min-w-0');
    expect(badge.parentElement!.parentElement!.className).toContain('max-w-[calc(100%-1rem)]');
    expect(within(grid).getByText('Alpha IPTV')).toBeTruthy();
  });

  it('channel source names truncate with the full name in the title', async () => {
    rpcMock.handlers['catalog.search'] = () => ({ live: [channel(1, 'src1'), channel(2, 'src2')], movies: [], series: [] });
    renderApp('/search?q=news');
    const grid = await screen.findByTestId('vod-search-channels');
    // The source is quiet text in the channel's last line; it still gives way first.
    const name = grid.querySelector<HTMLElement>('[title="Zed M3U with a very long provider name"]')!;
    expect(name.className).toContain('truncate');
    expect(name.className).toContain('max-w-[60%]');
  });

  it('a long group name truncates on its own, between the number and the source (realdata-01)', async () => {
    const group = 'ALL CHANNELS | EVERYTHING ᴴᴰ/ᴿᴬᵂ (MIXED COUNTRIES, NO EPG ON MOST, UPDATED DAILY)';
    rpcMock.handlers['catalog.search'] = () => ({ live: [channel(9, 'src1'), { ...channel(1, 'src2'), number: 930, categoryName: group }], movies: [], series: [] });
    renderApp('/search?q=news');
    const grid = await screen.findByTestId('vod-search-channels');
    const meta = grid.querySelector<HTMLElement>('[data-testid="search-channel-meta"]')!;
    expect(meta.className).toContain('overflow-hidden');
    const parts = [...meta.children] as HTMLElement[];
    expect(parts.map((p) => p.textContent)).toEqual(['930', group, '·', 'Zed M3U with a very long provider name']);
    expect(parts[0]!.className).toContain('shrink-0');
    expect(parts[1]!.title).toBe(group);
    expect(parts[1]!.className).toContain('min-w-0');
    expect(parts[1]!.className).toContain('truncate');
  });

  it("draws a group's place tag after its name, quiet, as Live TV's groups column does (shell4)", async () => {
    rpcMock.handlers['catalog.search'] = () => ({ live: [{ ...channel(1, 'src2'), number: 1, categoryName: 'US| SPORTS' }, { ...channel(9, 'src1'), name: 'News' }], movies: [], series: [] });
    renderApp('/search?q=news');
    const grid = await screen.findByTestId('vod-search-channels');
    const meta = grid.querySelector<HTMLElement>('[data-testid="search-channel-meta"]')!;
    const tag = within(meta).getByTestId('channel-name-tag');
    expect(tag.textContent).toBe('US');
    expect(tag.previousElementSibling!.textContent).toBe('SPORTS');
    expect(within(meta).getByText('SPORTS (US)')).toBeTruthy();
    expect(within(meta).getByTitle('US| SPORTS')).toBeTruthy();
  });
});

describe('VD-1: poster results scroll without re-rendering every card', () => {
  it('the cards share one My List subscription, however many there are', async () => {
    rpcMock.handlers['watchlist.list'] = () => [];
    rpcMock.handlers['positions.watchedContains'] = () => [];
    const subscriptions = async (movies: number) => {
      rpcMock.handlers['catalog.search'] = () => ({ live: [], movies: Array.from({ length: movies }, (_, i) => movie(i)), series: [] });
      const { client } = renderApp('/search?q=movie');
      const grid = await screen.findByTestId('vod-search-movies');
      await waitFor(() => expect(within(grid).getAllByRole('option').length).toBeGreaterThan(movies > 10 ? 10 : 1));
      const count = client
        .getQueryCache()
        .findAll({ predicate: (q) => q.queryKey[0] === 'watchlist.list' })
        .reduce((n, q) => n + q.getObserversCount(), 0);
      cleanup();
      return count;
    };
    const few = await subscriptions(3);
    expect(few).toBeGreaterThan(0);
    expect(await subscriptions(40)).toBe(few);
  });
});

describe('L3-vod-5: the results narrow to the typed query within a frame of the key', () => {
  const titled = (i: number, title: string): VodItem => ({ ...movie(i), title });

  it('filters the answered results at once while the longer query loads, then shows its answer', async () => {
    let answerShort = true;
    let release: (() => void) | undefined;
    rpcMock.handlers['catalog.search'] = (a) => {
      const q = (a as { query: string }).query;
      if (q === 'black') return { live: [], movies: [titled(0, 'Black Harbor'), titled(1, 'Black Coast'), titled(2, 'Blackout')], series: [] };
      answerShort = false;
      return new Promise((r) => (release = () => r({ live: [], movies: [titled(0, 'Black Harbor'), titled(3, 'Black Hills')], series: [] })));
    };
    renderApp('/search?q=black');
    await screen.findByText('Black Coast');
    fireEvent.change(field(), { target: { value: 'black h' } });
    // Same frame as the key: no debounce, no answer yet.
    const results = screen.getByTestId('vod-search-results');
    expect(within(results).getByText('Black Harbor')).toBeTruthy();
    expect(within(results).queryByText('Black Coast')).toBeNull();
    expect(within(results).queryByText('Blackout')).toBeNull();
    await waitFor(() => expect(answerShort).toBe(false));
    release!();
    await screen.findByText('Black Hills');
    expect(screen.getByText('Black Harbor')).toBeTruthy();
  });

  it('keeps the old results when none of them match, and never says "No results" before the answer', async () => {
    rpcMock.handlers['catalog.search'] = (a) =>
      (a as { query: string }).query === 'black' ? { live: [], movies: [titled(0, 'Black Harbor')], series: [] } : never();
    renderApp('/search?q=black');
    await screen.findByText('Black Harbor');
    fireEvent.change(field(), { target: { value: 'black z' } });
    expect(screen.getByText('Black Harbor')).toBeTruthy();
    expect(screen.queryByText(/No results/)).toBeNull();
  });
});

describe('guide programmes in search (F-SEARCH-PROGRAMMES)', () => {
  const start = Date.now() + 3_600_000;
  const programmeHit = (sourceId: string, title: string, at: number) => ({
    ref: { sourceId, contentType: 'live', itemId: 'c1' },
    channelName: `News ${sourceId}`,
    program: { channelId: 'n', title, start: new Date(at).toISOString(), end: new Date(at + 1_800_000).toISOString() },
  });
  beforeEach(() => {
    rpcMock.handlers['epg.search'] = (a) => {
      const { sourceId } = a as { sourceId: string };
      return sourceId === 'src1' ? [programmeHit('src1', 'Alpha Report', start + 600_000)] : [programmeHit('src2', 'Alpha Hour', start)];
    };
  });

  it('a Programmes tab lists every source’s hits by start, and one opens the guide at it', async () => {
    renderApp('/search?q=alpha');
    const tab = await screen.findByRole('tab', { name: /Programmes/ });
    expect(tab.textContent).toContain('2');
    expect(callsOf('epg.search').map((c) => (c.args as { sourceId: string }).sourceId).sort()).toEqual(['src1', 'src2']);
    fireEvent.click(tab);
    const list = await screen.findByTestId('search-programmes');
    // A row's own press opens the guide; the buttons after it do what can be done with the programme.
    const rows = within(list).getAllByTestId('search-programme').map((r) => within(r).getAllByRole('button')[0]!);
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining('Alpha Hour'), expect.stringContaining('Alpha Report')]);
    // Two sources: each row names its source.
    expect(rows[1]!.textContent).toContain('Alpha IPTV');
    fireEvent.click(rows[1]!);
    expect(await screen.findByText(`guide ?source=src1&at=${start + 600_000} Alpha Report`)).toBeTruthy();
  });

  it('with nothing else matching, the programmes show at once', async () => {
    rpcMock.handlers['catalog.search'] = () => ({ live: [], movies: [], series: [] });
    renderApp('/search?q=alpha');
    expect(within(await screen.findByTestId('search-best')).getByRole('heading', { name: 'Alpha Hour' })).toBeTruthy();
    expect(within(screen.getByTestId('search-programme')).getByText('Alpha Report')).toBeTruthy();
    expect(screen.queryByText(/No results/)).toBeNull();
  });
});
