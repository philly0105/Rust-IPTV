/**
 * The pages inside a Streaming tab, on a mocked transport: Home's row order and the numbered top
 * row, rows that load as they near the view, the language menu (its choices, and that a choice
 * reaches every query), the groups sheet writing the left-out groups, the empty, gone and failed
 * states, Search (debounce, prompt, no result), See all (count, sparse paging, sort in the URL),
 * one h1 and the header on every page, the Live row, locked titles in Ask mode, and title links
 * that stay in the tab.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { createMemoryRouter, Outlet, RouterProvider, useLocation, type RouteObject } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ItemRef, Page, ParentalStatus, ServiceId, ServiceRow, ServiceTitle, ServiceTitlesArgs, Settings, Source, VodDetail, VodItem } from '@/api/types';
import { DEFAULT_SETTINGS } from '@/api/types';

import { makeGroups, makeRows, makeServiceTitle, makeStreamingSettings, makeSummary, makeTitles } from './fixtures';

configure({ asyncUtilTimeout: 8000 });
vi.setConfig({ testTimeout: 30_000 });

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

const player = vi.hoisted(() => ({ played: [] as unknown[] }));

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
vi.mock('@/features/player', async () => {
  const harness = await import('@/features/vod/test/harness');
  return {
    ...harness.playerModule,
    playItem: async (args: unknown) => {
      player.played.push(args);
    },
  };
});

await import('@/i18n');
const { default: i18n } = await import('i18next');
const { useShellStore } = await import('@/shell/store');
const { ServiceThemeProvider, serviceBrand } = await import('../kit');
const { referenceTheme } = await import('../services/_default');
const pages = await import('../pages');
const { TitleLinksContext, DEFAULT_TITLE_LINKS } = await import('@/features/vod/lib/titleLinks');
const { serviceTitleLinks } = await import('../pages/ServiceTitlePage');
const { OtherSourcesList } = await import('@/features/vod/components/detail/OtherSourcesDialog');
const { langToRemember } = await import('../pages/shared');
const { orderSections } = await import('../pages/rows');
const { forgetSpots } = await import('@/features/vod/hooks/useScrollMemory');
const { MovieDetailPage } = await import('@/features/vod/pages/MovieDetailPage');
const { matchKey } = await import('@/features/vod/lib/pins');
const { cachedCatalogRow } = await import('@/features/vod/hooks/queries');
const { buildPageRequest } = await import('@/features/vod/lib/paging');
const { PreviewActions } = await import('../pages/PreviewActions');
const { PlayAction } = await import('../pages/Banner');
const { StreamingStart } = await import('../pages/StreamingStart');
const { PreviewPanel, titleView } = await import('../kit/content');
type ServiceTheme = import('../kit').ServiceTheme;
type HeroLayoutProps = import('../kit/content').HeroLayoutProps;

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

const SOURCE: Source = {
  id: 'src-fixture',
  kind: 'xtream',
  name: 'Fixture TV',
  position: 0,
  autoRefresh: false,
  createdAt: '2026-01-01T00:00:00Z',
  channelCount: 10,
  radioCount: 0,
  movieCount: 400,
  seriesCount: 200,
  epg: { urls: [] } as unknown as Source['epg'],
};

const SRC1: Source = { ...SOURCE, id: 'src1', name: 'Fixture One' };

let settings: Settings;
let parental: ParentalStatus;
let rows: ServiceRow[];
let total: number;
let titlesFor: (args: ServiceTitlesArgs) => ServiceTitle[];

function settingsWith(patch: Partial<Settings> = {}): Settings {
  return { ...DEFAULT_SETTINGS, streaming: makeStreamingSettings(), ...patch };
}

function mockBackend() {
  const h = rpcMock.handlers;
  h['settings.get'] = () => settings;
  h['settings.update'] = (args) => {
    const { patch } = args as { patch: Partial<Settings> };
    settings = { ...settings, ...patch };
    return settings;
  };
  h['sources.list'] = () => [SOURCE, SRC1];
  h['sources.get'] = (args) => ((args as { sourceId: string }).sourceId === 'src1' ? SRC1 : SOURCE);
  h['services.list'] = () => [makeSummary('netflix'), makeSummary('disney-plus')];
  h['services.groups'] = (args) => makeGroups((args as { service: ServiceId }).service);
  h['services.rows'] = () => rows;
  h['services.titles'] = (args) => {
    const a = args as ServiceTitlesArgs;
    const offset = a.offset ?? 0;
    const limit = a.limit ?? 40;
    const all = titlesFor(a);
    const n = Math.min(total, all.length === 0 ? 0 : total);
    const items: ServiceTitle[] = [];
    for (let i = offset; i < Math.min(n, offset + limit); i++) items.push(all[i % all.length]!);
    return { items, total: n, offset, limit };
  };
  h['services.continueWatching'] = () => [
    {
      ref: { sourceId: 'src-fixture', contentType: 'movie', itemId: 'movie-1' },
      positionSeconds: 600,
      durationSeconds: 3600,
      updatedAt: '2026-12-01T00:00:00Z',
      watched: false,
      snapshot: { title: 'Cobalt Foundry', contentType: 'movie' },
    },
  ];
  h['services.myList'] = () => [
    { ref: { sourceId: 'src-fixture', contentType: 'series', itemId: 'series-2' }, snapshot: { title: 'Saffron Almanac', contentType: 'series' }, addedAt: '2026-12-01T00:00:00Z', watched: false },
  ];
  h['watchlist.list'] = () => [];
  h['watchlist.contains'] = () => [];
  h['positions.continueWatching'] = () => [];
  h['positions.watchedContains'] = () => [];
  h['parental.status'] = () => parental;
  h['parental.locks'] = () =>
    parental.mode === 'ask'
      ? [{ sourceId: 'src-fixture', contentType: 'movie', kind: 'category', targetId: 'cat-movies', name: 'FIXTURE MOVIES', createdAt: '2026-01-01T00:00:00Z' }]
      : [];
  h['parental.adultCategories'] = () => [];
  h['catalog.channels'] = (args) => {
    const a = args as { sourceId: string; categoryId: string };
    return {
      items: [1, 2, 3].map((n) => ({
        ref: { sourceId: a.sourceId, contentType: 'live', itemId: `ch-${n}` },
        name: `Channel ${n}`,
        categoryId: a.categoryId,
        categoryName: 'LIVE',
        isRadio: false,
      })),
      total: 3,
      offset: 0,
      limit: 30,
    };
  };
  h['tmdb.movie'] = () => null;
  h['tmdb.tv'] = () => null;
}

const titleCalls = () => rpcMock.calls.filter((c) => c.cmd === 'services.titles').map((c) => c.args as ServiceTitlesArgs);
const callsOf = (cmd: string) => rpcMock.calls.filter((c) => c.cmd === cmd).map((c) => c.args);

let location = '';
function LocationProbe() {
  const l = useLocation();
  location = l.pathname + l.search;
  return null;
}

/** The header's actions, drawn as the chrome draws them. */
function HeaderActions() {
  const actions = useShellStore((s) => s.header?.actions);
  return <div data-testid="header-actions">{actions}</div>;
}

function Frame({ children, searchField = false }: { children?: ReactNode; searchField?: boolean }) {
  return (
    <div className="relative" style={{ height: 800 }}>
      <LocationProbe />
      <HeaderActions />
      {/* The top bar's field, which the shell's Ctrl+F and the search page find by this mark. */}
      {searchField && <input type="search" aria-label="Search Netflix" data-page-search="" />}
      {children ?? <Outlet />}
    </div>
  );
}

interface MountOptions {
  /** Parts of the look besides its layout (component overrides). */
  look?: Partial<ServiceTheme>;
  /** Draw the real movie and series pages on the title routes, and the app's own movie page. */
  titlePages?: boolean;
  /** Draw the top bar's search field above the pages. */
  searchField?: boolean;
}

function mount(path: string, layout: Partial<ReturnType<typeof referenceTheme>['layout']> = {}, service: ServiceId = 'netflix', opts: MountOptions = {}) {
  const base = referenceTheme(serviceBrand(service));
  const theme = { ...base, ...opts.look, layout: { ...base.layout, ...layout } };
  const routes: RouteObject[] = [
    {
      path: '/streaming/:serviceId',
      element: (
        <ServiceThemeProvider theme={theme}>
          <Frame searchField={opts.searchField} />
        </ServiceThemeProvider>
      ),
      children: [
        { index: true, element: <pages.ServiceHomePage /> },
        { path: 'series', element: <pages.ServiceBrowsePage kind="series" /> },
        { path: 'movies', element: <pages.ServiceBrowsePage kind="movie" /> },
        { path: 'my-list', element: <pages.ServiceMyListPage /> },
        { path: 'search', element: <pages.ServiceSearchPage /> },
        { path: 'browse/:rowId', element: <pages.ServiceGridPage /> },
        { path: 'movie/:sourceId/:itemId', element: opts.titlePages ? <pages.ServiceMoviePage /> : <div data-testid="title-page" /> },
        { path: 'series/:sourceId/:itemId', element: opts.titlePages ? <pages.ServiceSeriesPage /> : <div data-testid="title-page" /> },
      ],
    },
    ...(opts.titlePages ? [{ path: '/s/:sourceId/movie/:itemId', element: <Frame>{<MovieDetailPage />}</Frame> }] : []),
    { path: '*', element: <Frame>{<div data-testid="elsewhere" />}</Frame> },
  ];
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <RouterProvider router={router} />
      </I18nextProvider>
    </QueryClientProvider>,
  );
  return router;
}

/** An IntersectionObserver the test drives: nothing is in view until `reveal()`. */
function fakeIntersection() {
  const observers = new Set<{ cb: IntersectionObserverCallback; els: Set<Element>; self: IntersectionObserver }>();
  class FakeIO {
    private entry: { cb: IntersectionObserverCallback; els: Set<Element>; self: IntersectionObserver };
    constructor(cb: IntersectionObserverCallback) {
      this.entry = { cb, els: new Set(), self: this as unknown as IntersectionObserver };
      observers.add(this.entry);
    }
    observe(el: Element) {
      this.entry.els.add(el);
    }
    unobserve(el: Element) {
      this.entry.els.delete(el);
    }
    disconnect() {
      observers.delete(this.entry);
    }
    takeRecords() {
      return [];
    }
  }
  const saved = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = FakeIO as unknown as typeof IntersectionObserver;
  return {
    reveal() {
      act(() => {
        for (const o of [...observers]) {
          const entries = [...o.els].map((target) => ({ target, isIntersecting: true, intersectionRatio: 1 }) as unknown as IntersectionObserverEntry);
          if (entries.length) o.cb(entries, o.self);
        }
      });
    },
    restore() {
      if (saved) globalThis.IntersectionObserver = saved;
      else delete (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver;
    },
  };
}

beforeAll(async () => {
  const { installDomStubs } = await import('@/features/vod/test/harness');
  installDomStubs();
  Element.prototype.scrollBy ??= function scrollBy() {};
  await i18n.changeLanguage('en');
  await i18n.loadNamespaces(['streaming', 'vod', 'common', 'mylist', 'parental', 'shell', 'settings']);
  // The sheet loads on its first open; fetch it now so a loaded machine does not time the test out.
  await import('../pages/GroupsSheet');
});

beforeEach(() => {
  for (const k of Object.keys(rpcMock.handlers)) delete rpcMock.handlers[k];
  rpcMock.calls.length = 0;
  player.played.length = 0;
  localStorage.clear();
  sessionStorage.clear();
  forgetSpots();
  useShellStore.setState({ header: null, headerOwner: null });
  settings = settingsWith({ englishOnly: true });
  parental = { enabled: false, mode: 'hide', autoAdult: false, unlockMinutes: 15, unlocked: false, failedAttempts: 0 } as ParentalStatus;
  rows = makeRows();
  total = 24;
  const pool = makeTitles(40, 3);
  titlesFor = () => pool;
  mockBackend();
});

afterEach(() => cleanup());

const sectionOrder = () => [...document.querySelectorAll('[data-section]')].map((el) => el.getAttribute('data-section'));

// ---------------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------------

describe('Home', () => {
  it('shows Continue watching, My List, the core rows in order and the Live row', async () => {
    mount('/streaming/netflix');
    await waitFor(() => expect(sectionOrder()).toContain('year-2025'));
    expect(sectionOrder()).toEqual(['continue', 'my-list', 'new', 'top', 'new-series', 'new-movies', 'facet-kids', 'facet-uhd', 'facet-marvel', 'year-2026', 'year-2025', 'live']);
    expect(await screen.findByRole('heading', { name: 'Continue watching' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'New on Netflix' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Kids and family' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'From 2026' })).toBeTruthy();
  });

  it('draws the top rated row beside numerals when the look asks for it', async () => {
    mount('/streaming/netflix', { topRow: 'numbered' });
    await waitFor(() => expect(document.querySelector('[data-svc="row"][data-row="top"]')?.getAttribute('data-variant')).toBe('numbered'));
    expect(document.querySelector('[data-svc="row"][data-row="new"]')?.getAttribute('data-variant')).toBe('plain');
  });

  it('keeps the top rated row plain under a plain look', async () => {
    mount('/streaming/netflix', { topRow: 'plain' });
    await waitFor(() => expect(document.querySelector('[data-svc="row"][data-row="top"]')?.getAttribute('data-variant')).toBe('plain'));
  });

  it("follows the look's row order, prefixes included", async () => {
    mount('/streaming/netflix', { rowOrder: ['top', 'facet-', 'continue'] });
    await waitFor(() => expect(sectionOrder()).toContain('live'));
    // The look names Continue watching, so it moves; My List it leaves alone, so it stays at the top.
    expect(sectionOrder().slice(0, 6)).toEqual(['my-list', 'top', 'facet-kids', 'facet-uhd', 'facet-marvel', 'continue']);
  });

  it('gives Disney+ brand tiles in place of brand rows', async () => {
    mount('/streaming/disney-plus', {}, 'disney-plus');
    await waitFor(() => expect(sectionOrder()).toContain('brands'));
    expect(sectionOrder()).not.toContain('facet-marvel');
    const tiles = document.querySelector('[data-section="brands"]')!;
    const marvel = within(tiles as HTMLElement).getByRole('link', { name: /Marvel/ });
    expect(marvel.getAttribute('href')).toBe('/streaming/disney-plus/browse/facet-marvel');
  });

  it('loads a row only as it nears the view, holding its place meanwhile', async () => {
    const io = fakeIntersection();
    try {
      mount('/streaming/netflix');
      await waitFor(() => expect(titleCalls().some((a) => a.sort === 'rating' && !a.withBackdrop)).toBe(true));
      // The first two rows load at once; the rest wait for the view.
      const rowAsks = () => titleCalls().filter((a) => !a.withBackdrop && a.limit === 30);
      expect(rowAsks().map((a) => (a.facet ? `facet-${a.facet}` : a.yearFrom ? `year-${a.yearFrom}` : `${a.sort}${a.kind ? `-${a.kind}` : ''}`))).toEqual(['added', 'rating']);
      expect(document.querySelector('[data-svc="row"][data-row="facet-kids"]')).toBeTruthy();
      io.reveal();
      await waitFor(() => expect(rowAsks().some((a) => a.facet === 'kids')).toBe(true));
      expect(rowAsks().some((a) => a.yearFrom === 2025)).toBe(true);
    } finally {
      io.restore();
    }
  });

  it('plays a Live row channel through the player, and offers Live TV for its group', async () => {
    mount('/streaming/netflix');
    const live = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-section="live"]');
      if (!el || !within(el).queryByText('Channel 2')) throw new Error('no live row yet');
      return el;
    });
    expect(callsOf('catalog.channels')).toEqual([expect.objectContaining({ sourceId: 'src1', categoryId: 'netflix-l1' })]);
    expect(within(live).getByRole('link', { name: 'Open in Live TV' }).getAttribute('href')).toBe('/s/src1/live/netflix-l1');
    fireEvent.click(within(live).getByRole('button', { name: /Channel 2/ }));
    await waitFor(() => expect(player.played).toHaveLength(1));
    expect(player.played[0]).toMatchObject({ isLive: true, title: 'Channel 2', ref: { itemId: 'ch-2' } });
  });

  it('marks locked titles in Ask mode', async () => {
    parental = { ...parental, enabled: true, mode: 'ask' };
    mount('/streaming/netflix');
    await waitFor(() => expect(document.querySelector('[data-svc="card"][data-locked]')).toBeTruthy());
    const locked = document.querySelectorAll('[data-svc="card"][data-locked]');
    // Movies sit in the locked group; series do not.
    for (const card of locked) expect(card.querySelector('[data-svc="card-link"]')?.getAttribute('href')).toContain('/movie/');
  });

  it('says plainly when nothing is in the chosen language, with a one-press switch', async () => {
    const everything = makeRows();
    rpcMock.handlers['services.rows'] = (args) => ((args as { lang?: string }).lang === 'all' ? everything : []);
    mount('/streaming/netflix');
    expect(await screen.findByRole('heading', { name: 'Nothing in English on Netflix' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show all languages' }));
    await waitFor(() => expect(localStorage.getItem('tsrust.streaming.lang.netflix')).toBe('all'));
    await waitFor(() => expect(sectionOrder()).toContain('new'));
  });

  it('shows the gone state, not the language switch, when no language has anything left, and stores no language', async () => {
    // English only is on (beforeEach), and a refresh took every Netflix group away.
    rows = [];
    mount('/streaming/netflix');
    expect(await screen.findByRole('heading', { name: 'No titles from Netflix any more' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show all languages' })).toBeNull();
    expect(callsOf('services.rows')).toContainEqual({ service: 'netflix', lang: 'all' });
    expect(localStorage.getItem('tsrust.streaming.lang.netflix')).toBeNull();
  });

  it('ignores a stored language that is not one and follows the setting', async () => {
    localStorage.setItem('tsrust.streaming.lang.netflix', 'zz zz');
    mount('/streaming/netflix');
    expect(await screen.findByRole('button', { name: 'Language: English' })).toBeTruthy();
    await waitFor(() => expect(sectionOrder()).toContain('new'));
    expect(callsOf('services.rows')).toContainEqual({ service: 'netflix' });
  });

  it('follows a language picked in another window of the app', async () => {
    mount('/streaming/netflix');
    await screen.findByRole('button', { name: 'Language: English' });
    act(() => {
      localStorage.setItem('tsrust.streaming.lang.netflix', 'fr');
      window.dispatchEvent(new StorageEvent('storage', { key: 'tsrust.streaming.lang.netflix', newValue: 'fr', storageArea: localStorage }));
    });
    expect(await screen.findByRole('button', { name: 'Language: French' })).toBeTruthy();
    await waitFor(() => expect(callsOf('services.rows')).toContainEqual({ service: 'netflix', lang: 'fr' }));
  });

  it("names the banner's Episodes button with its own word first, then the title", () => {
    const view = titleView(makeServiceTitle({ kind: 'series', item: { ref: { sourceId: 'src1', contentType: 'series', itemId: 's9' }, title: 'Saffron Almanac', titleBase: 'Saffron Almanac' } }));
    renderInTab(<PlayAction view={view} href="/streaming/netflix/series/src1/s9" />);
    const button = screen.getByRole('button', { name: 'Episodes: Saffron Almanac' });
    expect(button.textContent).toBe('Episodes');
  });

  it('says when the service has no titles any more, with the way out', async () => {
    rows = [];
    settings = settingsWith({ englishOnly: false });
    sessionStorage.setItem('tsrust.streaming.entry', '/epg');
    mount('/streaming/netflix');
    expect(await screen.findByRole('heading', { name: 'No titles from Netflix any more' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Leave Netflix' }));
    await waitFor(() => expect(location).toBe('/epg'));
  });

  it('names what is missing on an empty Series or Movies page, and points Home', async () => {
    rows = [];
    settings = settingsWith({ englishOnly: false });
    mount('/streaming/netflix/series');
    expect(await screen.findByRole('heading', { name: 'No series on Netflix' })).toBeTruthy();
    expect(screen.getByText('The playlist groups feeding this tab hold no series. Home shows everything the tab has.')).toBeTruthy();
    cleanup();
    mount('/streaming/netflix/movies');
    expect(await screen.findByRole('heading', { name: 'No movies on Netflix' })).toBeTruthy();
    expect(screen.getByText('The playlist groups feeding this tab hold no movies. Home shows everything the tab has.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Go to Netflix home' }));
    await waitFor(() => expect(location).toBe('/streaming/netflix'));
  });

  it('shows a failure with Retry', async () => {
    let fail = true;
    rpcMock.handlers['services.rows'] = () => {
      if (fail) throw new Error('down');
      return rows;
    };
    mount('/streaming/netflix');
    expect(await screen.findByRole('alert')).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(sectionOrder()).toContain('new'));
  });

  it('plays a movie from the banner through the player', async () => {
    mount('/streaming/netflix');
    const play = await screen.findAllByRole('button', { name: /^(Play|Resume) / });
    fireEvent.click(play[0]!);
    await waitFor(() => expect(player.played).toHaveLength(1));
    expect(player.played[0]).toMatchObject({ isLive: false, sourceKind: 'xtream' });
  });
});

// ---------------------------------------------------------------------------
// Language and groups
// ---------------------------------------------------------------------------

describe('the language menu', () => {
  it('offers English, All languages and the languages of the groups', async () => {
    mount('/streaming/netflix');
    const trigger = await screen.findByRole('button', { name: 'Language: English' });
    fireEvent.click(trigger);
    const items = await screen.findAllByRole('menuitem');
    const names = items.map((i) => i.textContent?.replace('(shown now)', '').trim());
    expect(names.slice(0, 2)).toEqual(['English', 'All languages']);
    expect(names).toContain('French');
    expect(names).toContain('Multi-sub');
  });

  it('feeds the choice to every query of the tab and says it differs from the setting', async () => {
    mount('/streaming/netflix');
    await waitFor(() => expect(sectionOrder()).toContain('new'));
    fireEvent.click(await screen.findByRole('button', { name: 'Language: English' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'French' }));
    await waitFor(() => expect(callsOf('services.rows')).toContainEqual({ service: 'netflix', lang: 'fr' }));
    await waitFor(() => expect(titleCalls().filter((a) => a.lang === 'fr').length).toBeGreaterThan(2));
    expect(localStorage.getItem('tsrust.streaming.lang.netflix')).toBe('fr');
    fireEvent.click(await screen.findByRole('button', { name: 'Language: French' }));
    expect(await screen.findByText('English only is on in Settings. This tab shows a different choice.')).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: /Follows the English only setting/ }));
    await waitFor(() => expect(localStorage.getItem('tsrust.streaming.lang.netflix')).toBeNull());
  });

  it('remembers no choice that equals the setting', () => {
    expect(langToRemember('en', true)).toBeUndefined();
    expect(langToRemember('all', true)).toBe('all');
    expect(langToRemember('all', false)).toBeUndefined();
    expect(langToRemember('en', false)).toBe('en');
  });
});

describe('the groups sheet', () => {
  it('lists the groups by kind and writes a left-out group to the settings', async () => {
    mount('/streaming/netflix');
    fireEvent.click(await screen.findByRole('button', { name: 'Groups in this tab' }));
    // The sheet is its own chunk: preloaded in beforeAll, and given room on a loaded machine.
    const sheet = await screen.findByTestId('streaming-groups-sheet', {}, { timeout: 20_000 });
    await within(sheet).findByText('NETFLIX SERIES');
    expect(within(sheet).getAllByRole('heading', { level: 3 }).map((h) => h.textContent?.replace(/\d+$/, ''))).toEqual(['Series', 'Movies', 'Live']);
    fireEvent.click(within(sheet).getByRole('switch', { name: 'Show NETFLIX SERIES in this tab' }));
    await waitFor(() => expect(callsOf('settings.update')).toHaveLength(1));
    expect(callsOf('settings.update')[0]).toEqual({ patch: { streaming: expect.objectContaining({ excludedGroups: ['src1|series|netflix-s1'] }) } });
    // The hidden group has no switch and says where it is unhidden.
    const hidden = within(sheet).getByText('NETFLIX DOCU-MOVIES').closest('[data-testid="streaming-group-row"]') as HTMLElement;
    expect(within(hidden).queryByRole('switch')).toBeNull();
    expect(within(hidden).getByRole('link', { name: 'Open Movies' }).getAttribute('href')).toBe('/s/src2/movies');
  });

  it('filters the list', async () => {
    mount('/streaming/netflix');
    fireEvent.click(await screen.findByRole('button', { name: 'Groups in this tab' }));
    const sheet = await screen.findByTestId('streaming-groups-sheet');
    await within(sheet).findByText('NETFLIX SERIES');
    fireEvent.change(within(sheet).getByPlaceholderText('Filter groups'), { target: { value: 'kids' } });
    await waitFor(() => expect(within(sheet).queryByText('NETFLIX SERIES')).toBeNull());
    expect(within(sheet).getByText('NETFLIX KIDS SERIES')).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Search, See all, My List
// ---------------------------------------------------------------------------

describe('Search', () => {
  it('asks for words without a query', async () => {
    mount('/streaming/netflix/search');
    expect(await screen.findByRole('heading', { name: 'Search Netflix', level: 2 })).toBeTruthy();
    expect(titleCalls().filter((a) => a.search !== undefined)).toHaveLength(0);
  });

  it('searches once the words rest, and follows the URL', async () => {
    const router = mount('/streaming/netflix/search?q=c');
    await act(async () => {
      await router.navigate('/streaming/netflix/search?q=co', { replace: true });
      await router.navigate('/streaming/netflix/search?q=cob', { replace: true });
    });
    await waitFor(() => expect(titleCalls().some((a) => a.search === 'cob')).toBe(true));
    expect(titleCalls().some((a) => a.search === 'co')).toBe(false);
    expect(await screen.findByRole('heading', { name: 'Results for “cob”', level: 1 })).toBeTruthy();
  });

  it('says when nothing matches, and offers all languages', async () => {
    total = 0;
    mount('/streaming/netflix/search?q=zzz');
    expect(await screen.findByRole('heading', { name: 'No titles match “zzz”' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Search all languages' }));
    await waitFor(() => expect(titleCalls().some((a) => a.search === 'zzz' && a.lang === 'all')).toBe(true));
  });

  it('puts the cursor in the field when the page opens, but not on Back', async () => {
    const router = mount('/streaming/netflix', {}, 'netflix', { searchField: true });
    await waitFor(() => expect(sectionOrder()).toContain('new'));
    await act(async () => {
      await router.navigate('/streaming/netflix/search');
    });
    await waitFor(() => expect(document.activeElement?.hasAttribute('data-page-search')).toBe(true));
    (document.activeElement as HTMLElement).blur();
    await act(async () => {
      await router.navigate('/streaming/netflix');
    });
    await act(async () => {
      await router.navigate(-1);
    });
    await waitFor(() => expect(location).toBe('/streaming/netflix/search'));
    await new Promise((r) => setTimeout(r, 120));
    expect(document.activeElement?.hasAttribute('data-page-search')).toBe(false);
  });

  it("leaves the tab's actions out of a phone's bar on the search page, so the field has the room", async () => {
    const saved = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query === '(max-width: 639px)',
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    try {
      mount('/streaming/netflix/search?q=cob');
      await waitFor(() => expect(useShellStore.getState().header?.title).toBe('Search'));
      expect(useShellStore.getState().header?.actions).toBeUndefined();
      expect(within(screen.getByTestId('header-actions')).queryByRole('button', { name: 'Groups in this tab' })).toBeNull();
    } finally {
      window.matchMedia = saved;
    }
  });

  it('shows a failed search with Retry', async () => {
    rpcMock.handlers['services.titles'] = () => {
      throw new Error('down');
    };
    mount('/streaming/netflix/search?q=cob');
    expect(await screen.findByRole('heading', { name: "Search didn't finish" })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});

describe('See all', () => {
  it('counts the whole row and pages sparsely', async () => {
    total = 20_000;
    mount('/streaming/netflix/browse/top');
    expect(await screen.findByText('20,000 titles')).toBeTruthy();
    await screen.findByRole('listbox', { name: 'Top rated, 20,000 titles' });
    const asked = titleCalls().map((a) => a.offset ?? 0);
    expect(Math.max(...asked)).toBeLessThan(1000);
    expect(titleCalls().every((a) => a.sort === 'rating')).toBe(true);
  });

  it('names the grid with the count in agreement: one title, several titles', async () => {
    total = 1;
    mount('/streaming/netflix/browse/top');
    expect(await screen.findByRole('listbox', { name: 'Top rated, 1 title' })).toBeTruthy();
    cleanup();
    total = 3;
    mount('/streaming/netflix/browse/top');
    expect(await screen.findByRole('listbox', { name: 'Top rated, 3 titles' })).toBeTruthy();
  });

  it("gives every language's grid label the title and the count phrase, and nothing else", () => {
    const locales = import.meta.glob<Record<string, string>>('@/i18n/*/streaming.json', { eager: true, import: 'default' });
    expect(Object.keys(locales)).toHaveLength(19);
    for (const [file, strings] of Object.entries(locales)) {
      const holes = (strings.gridLabel ?? '').match(/\{\{[^}]*\}\}/g) ?? [];
      expect([file, holes.sort()]).toEqual([file, ['{{countLabel}}', '{{title}}']]);
    }
  });

  it('keeps the sort in the URL and asks with it', async () => {
    mount('/streaming/netflix/browse/new?kind=movie');
    const select = (await screen.findByTestId('streaming-sort')) as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'name' } });
    await waitFor(() => expect(location).toBe('/streaming/netflix/browse/new?kind=movie&sort=name'));
    await waitFor(() => expect(titleCalls().some((a) => a.sort === 'name' && a.kind === 'movie')).toBe(true));
  });

  it('offers all languages only when another language has the row, and says the row is gone otherwise', async () => {
    const answer = rpcMock.handlers['services.titles']!;
    let elsewhere = 5;
    total = 0;
    rpcMock.handlers['services.titles'] = (args) => {
      const a = args as ServiceTitlesArgs;
      if (a.lang === 'all') return { items: [], total: elsewhere, offset: 0, limit: a.limit ?? 40 };
      return answer(args);
    };
    mount('/streaming/netflix/browse/new');
    expect(await screen.findByRole('heading', { name: 'Nothing in English on Netflix' })).toBeTruthy();
    cleanup();
    elsewhere = 0;
    mount('/streaming/netflix/browse/top');
    expect(await screen.findByRole('heading', { name: 'No titles from Netflix any more' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show all languages' })).toBeNull();
  });

  it('wraps a long page name under narrow tools instead of cutting it', async () => {
    mount('/streaming/netflix/browse/new');
    const h1 = await screen.findByRole('heading', { level: 1, name: 'New on Netflix' });
    expect(h1.className).not.toMatch(/\btruncate\b/);
    expect(h1.className).toMatch(/\bbreak-words\b/);
    expect(h1.parentElement!.className).toMatch(/\bbasis-64\b/);
  });

  it('gives the grid the focus back on the title opened, on Back', async () => {
    const router = mount('/streaming/netflix/browse/new');
    const grid = await screen.findByRole('listbox');
    const option = await waitFor(() => {
      const second = within(grid).getAllByRole('option')[1];
      if (!second?.querySelector('[data-svc="card"]')) throw new Error('no card yet');
      return second;
    });
    fireEvent.click(option);
    await waitFor(() => expect(location).toMatch(/^\/streaming\/netflix\/(movie|series)\//));
    await act(async () => {
      await router.navigate(-1);
    });
    await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('listbox'));
    const active = document.activeElement!.getAttribute('aria-activedescendant');
    expect(active && document.getElementById(active)?.getAttribute('aria-posinset')).toBe('2');
  });

  it('says so for a row the service does not have', async () => {
    mount('/streaming/netflix/browse/facet-nonsense');
    expect(await screen.findByRole('heading', { name: "This row isn't here", level: 2 })).toBeTruthy();
  });
});

describe('My List', () => {
  it("lists the service's saved titles", async () => {
    mount('/streaming/netflix/my-list');
    expect(await screen.findByRole('listbox', { name: 'My List on Netflix, 1 title' })).toBeTruthy();
    expect(await screen.findByText('Saffron Almanac')).toBeTruthy();
  });

  it('invites saving when empty', async () => {
    rpcMock.handlers['services.myList'] = () => [];
    mount('/streaming/netflix/my-list');
    expect(await screen.findByRole('heading', { name: 'Nothing saved from Netflix yet' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Browse Netflix' }));
    await waitFor(() => expect(location).toBe('/streaming/netflix'));
  });
});

// ---------------------------------------------------------------------------
// Every page: one h1 and the header
// ---------------------------------------------------------------------------

describe('every page', () => {
  const cases: [string, string, string, boolean][] = [
    ['/streaming/netflix', 'Netflix', 'Netflix', false],
    ['/streaming/netflix/series', 'Series', 'Series · Netflix', false],
    ['/streaming/netflix/movies', 'Movies', 'Movies · Netflix', false],
    ['/streaming/netflix/my-list', 'My List', 'My List · Netflix', false],
    ['/streaming/netflix/search?q=cob', 'Search', 'Search · Netflix', true],
    ['/streaming/netflix/browse/new', 'New on Netflix', 'New on Netflix · Netflix', true],
  ];
  for (const [path, title, documentTitle, back] of cases) {
    it(`${path}: one h1, the header and the tab's actions`, async () => {
      mount(path);
      await waitFor(() => expect(useShellStore.getState().header?.title).toBe(title));
      const header = useShellStore.getState().header!;
      expect(header.documentTitle).toBe(documentTitle);
      expect(!!header.back).toBe(back);
      await waitFor(() => expect(document.querySelectorAll('h1')).toHaveLength(1));
      expect(within(screen.getByTestId('header-actions')).getByRole('button', { name: 'Groups in this tab' })).toBeTruthy();
      expect(document.querySelector('[data-own-scroll-memory]')).toBeTruthy();
    });
  }
});

// ---------------------------------------------------------------------------
// Title pages
// ---------------------------------------------------------------------------

describe('title links', () => {
  const ref: ItemRef = { sourceId: 'src 1', contentType: 'movie', itemId: 'm/7' };

  it('stay in the tab inside a service and keep app paths outside', () => {
    const links = serviceTitleLinks('netflix');
    expect(links.detailHref(ref)).toBe('/streaming/netflix/movie/src%201/m%2F7');
    expect(links.detailHref({ ...ref, contentType: 'series' })).toBe('/streaming/netflix/series/src%201/m%2F7');
    expect(links.sectionHref('movie', 'src1')).toBe('/streaming/netflix/movies');
    expect(links.sectionHref('series', 'src1')).toBe('/streaming/netflix/series');
    expect(DEFAULT_TITLE_LINKS.detailHref(ref)).toBe('/s/src%201/movie/m%2F7');
    expect(DEFAULT_TITLE_LINKS.sectionHref('movie', 'src1')).toBe('/s/src1/movies');
  });

  it("reach the detail page's own links through the provider", () => {
    const copy = makeServiceTitle({ item: { ref: { sourceId: 'src1', contentType: 'movie', itemId: 'other' } } }).item;
    const current = makeServiceTitle().item;
    const client = new QueryClient();
    const router = createMemoryRouter(
      [
        {
          path: '*',
          element: (
            <TitleLinksContext.Provider value={serviceTitleLinks('hulu')}>
              <OtherSourcesList
                current={current as never}
                currentSourceName="Fixture TV"
                others={[copy as never]}
                sources={new Map([['src1', SRC1]])}
                pin={undefined}
                onPin={() => undefined}
                onPlay={() => undefined}
                onOpen={() => undefined}
              />
            </TitleLinksContext.Provider>
          ),
        },
      ],
      { initialEntries: ['/x'] },
    );
    render(
      <QueryClientProvider client={client}>
        <I18nextProvider i18n={i18n}>
          <RouterProvider router={router} />
        </I18nextProvider>
      </QueryClientProvider>,
    );
    const open = screen.getAllByRole('link').map((a) => a.getAttribute('href'));
    expect(open).toContain('/streaming/hulu/movie/src1/other');
  });

  it('open from a card inside the tab', async () => {
    mount('/streaming/netflix/browse/new');
    const grid = await screen.findByRole('listbox');
    const option = await waitFor(() => {
      const first = within(grid).getAllByRole('option')[0];
      if (!first?.querySelector('[data-svc="card"]')) throw new Error('no card yet');
      return first;
    });
    fireEvent.click(option);
    await waitFor(() => expect(location).toMatch(/^\/streaming\/netflix\/(movie|series)\/src-fixture\//));
  });
});

// ---------------------------------------------------------------------------
// Names from the core, action hooks, the slide on show and source pins
// ---------------------------------------------------------------------------

const HARBOR_REF: ItemRef = { sourceId: 'src-fixture', contentType: 'movie', itemId: 'm-harbor' };
const HARBOR_RAW = 'D+ - Harbor Lights (2026) (US)';

/** A title as `services.titles` gives it: the raw provider title, and the cleaned name and year beside it. */
function harbor(): ServiceTitle {
  return makeServiceTitle({ item: { ref: HARBOR_REF, title: HARBOR_RAW, titleBase: 'Harbor Lights', year: 2026, categoryId: 'cat-movies' } });
}

/** The same title as the catalog and the provider's detail know it, with the catalog's own base. */
const HARBOR_DETAIL: VodItem = { ref: HARBOR_REF, title: HARBOR_RAW, titleBase: 'Harbor Lights (US)', year: 2026, categoryId: 'cat-movies' };

const tmdbOn = () => settingsWith({ englishOnly: true, tmdb: { ...DEFAULT_SETTINGS.tmdb, enabled: true, apiKey: 'k' } });

/** What the movie page asks for besides the tab's own commands. */
function mockDetailPage() {
  const h = rpcMock.handlers;
  h['xtream.vodDetail'] = (): VodDetail => ({ item: HARBOR_DETAIL, cast: [], backdrops: [], providerDetailsUnavailable: false });
  h['catalog.categories'] = () => [];
  h['favorites.contains'] = () => [];
  h['downloads.list'] = () => [];
  h['catalog.sameTitle'] = () => [];
  h['sourcePins.get'] = () => null;
  h['positions.get'] = () => null;
  h['positions.forSeries'] = () => [];
  h['tmdb.similar'] = () => [];
}

/** Renders `element` on a tab's path, inside the look, as a page of the tab would sit. */
function renderInTab(element: ReactNode, service: ServiceId = 'netflix') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [{ path: '/streaming/:serviceId', element: <ServiceThemeProvider theme={referenceTheme(serviceBrand(service))}>{element}</ServiceThemeProvider> }],
    { initialEntries: [`/streaming/${service}`] },
  );
  render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <RouterProvider router={router} />
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

const hooksOf = (els: Iterable<Element>) => [...els].map((el) => [el.getAttribute('data-svc'), el.getAttribute('data-variant'), el.getAttribute('data-icon-only')]);

describe('names from the core', () => {
  it('shows and looks up the cleaned name and the year as given, never the raw title', async () => {
    settings = tmdbOn();
    const entry = harbor();
    titlesFor = () => [entry];
    total = 1;
    mount('/streaming/netflix');
    expect((await screen.findAllByRole('heading', { name: 'Harbor Lights' })).length).toBeGreaterThan(0);
    await waitFor(() => expect(callsOf('tmdb.movie')).toContainEqual(expect.objectContaining({ title: 'Harbor Lights', year: 2026 })));
    for (const args of callsOf('tmdb.movie')) expect(args).toMatchObject({ title: 'Harbor Lights', year: 2026 });
    await waitFor(() => expect(document.querySelector('[data-svc="card"]')).toBeTruthy());
    const cardNames = [...document.querySelectorAll('[data-svc="card"] [aria-label]')].map((el) => el.getAttribute('aria-label') ?? '');
    expect(cardNames.some((n) => n.includes('Harbor Lights'))).toBe(true);
    // The raw title never reaches the screen or an accessible name.
    expect(document.body.textContent).not.toContain(HARBOR_RAW);
    expect([...document.querySelectorAll('[aria-label]')].some((el) => el.getAttribute('aria-label')!.includes('D+ -'))).toBe(false);
    expect(screen.getAllByRole('button', { name: /Harbor Lights/ }).length).toBeGreaterThan(0);
  });

  it('keeps the cleaned name and year in what a card, the preview and My List carry', () => {
    const view = titleView(harbor());
    expect(view.title).toBe('Harbor Lights');
    expect(view.year).toBe(2026);
    // A name that only looks decorated is not cleaned a second time.
    const plain = makeServiceTitle({ item: { ref: HARBOR_REF, title: 'NF - 2093 (2024)', titleBase: 'NF - 2093', year: 2024 } });
    expect(titleView(plain).title).toBe('NF - 2093');
  });
});

describe('actions the pages build', () => {
  it("carry the kit's action hooks in the banner: Play primary, More info and an icon-only My List secondary", async () => {
    const entry = harbor();
    titlesFor = () => [entry];
    total = 1;
    mount('/streaming/netflix');
    const box = await waitFor(() => {
      const el = document.querySelector('[data-svc="hero-slide"][data-state="active"] [data-svc="hero-actions"]');
      if (!el?.querySelector('[data-testid="mylist-button"]')) throw new Error('no My List yet');
      return el;
    });
    await waitFor(() => expect(hooksOf(box.querySelectorAll('a[href], button'))).toEqual([
      ['action', 'primary', null],
      ['action', 'secondary', null],
      ['action', 'secondary', 'true'],
    ]));
    expect(box.querySelector('[data-testid="mylist-button"]')!.getAttribute('aria-label')).toContain('Harbor Lights');
  });

  it('carry them in the preview panel: Play primary, then My List and More info as icons', async () => {
    const view = titleView(harbor());
    renderInTab(<PreviewPanel pinned id="p" label={view.title} view={view} labels={{}} actions={<PreviewActions view={view} />} />);
    const box = await waitFor(() => {
      const el = document.querySelector('[data-svc="preview-actions"]');
      if (!el?.querySelector('[data-testid="mylist-button"]')) throw new Error('no My List yet');
      return el;
    });
    await waitFor(() => expect(hooksOf(box.querySelectorAll('a[href], button'))).toEqual([
      ['action', 'primary', null],
      ['action', 'secondary', 'true'],
      ['action', 'secondary', 'true'],
    ]));
    // One pair: More info is the same small icon button My List is, so size and corner match in every look.
    const myList = box.querySelector('[data-testid="mylist-button"]')!;
    const moreInfo = within(box as HTMLElement).getByRole('link', { name: 'More info' });
    const shape = (el: Element) => el.className.split(/\s+/).filter((c) => /^(h|w|size|rounded|px)-|^rounded$/.test(c)).sort();
    expect(shape(moreInfo)).toEqual(shape(myList));
    expect(shape(moreInfo)).toContain('size-9');
  });

  it('reach the buttons of the empty and error panels', async () => {
    mount('/streaming/netflix/browse/facet-nothing');
    const panel = await waitFor(() => {
      const el = document.querySelector('[data-svc="panel-actions"]');
      if (!el) throw new Error('no panel yet');
      return el;
    });
    expect(hooksOf(panel.querySelectorAll('button'))).toEqual([['action', 'primary', null]]);
  });
});

describe('the banner and the slide on show', () => {
  it('names each slide by its place counted from 1, the last one "N of N"', async () => {
    const pool = makeTitles(6, 5);
    titlesFor = () => pool;
    total = 6;
    mount('/streaming/netflix');
    const position = () => document.querySelector('[data-svc="hero"]:not([data-skeleton]) [data-svc="hero-frame"][role="group"]')?.getAttribute('aria-label');
    await waitFor(() => expect(position()).toBe('1 of 6'));
    fireEvent.click(document.querySelector<HTMLElement>('[data-svc="hero"] [data-control="previous"]')!);
    await waitFor(() => expect(position()).toBe('6 of 6'));
  });

  it("asks TMDB for the slide on show and the next as the banner reports them, under a look's layout without slide marks", async () => {
    settings = tmdbOn();
    // A look's own banner layout: only the active slide's copy and the controls, no data-state.
    function Bare({ slides, active, controls }: HeroLayoutProps) {
      return (
        <div data-testid="bare-banner">
          {slides[active]?.copy}
          {controls}
        </div>
      );
    }
    const pool = makeTitles(12, 5);
    titlesFor = () => pool;
    total = 12;
    const lookupName = (i: number) => pool[i]!.item.titleBase || pool[i]!.item.title;
    const asked = () => [...callsOf('tmdb.movie'), ...callsOf('tmdb.tv')].map((a) => (a as { title: string }).title);
    mount('/streaming/netflix', {}, 'netflix', { look: { components: { HeroLayout: Bare } } });
    await screen.findByTestId('bare-banner');
    expect(document.querySelector('[data-svc="hero-slide"]')).toBeNull();
    await waitFor(() => expect(asked()).toEqual(expect.arrayContaining([lookupName(0), lookupName(1)])));
    expect(asked()).not.toContain(lookupName(2));
    fireEvent.click(document.querySelector<HTMLElement>('[data-control="next"]')!);
    await waitFor(() => expect(asked()).toContain(lookupName(2)));
    fireEvent.click(document.querySelector<HTMLElement>('[data-control="next"]')!);
    await waitFor(() => expect(asked()).toContain(lookupName(3)));
    expect(asked()).not.toContain(lookupName(5));
  });
});

describe('source pins of a title opened from a tab', () => {
  it("use the key the app's own movie page uses: from the title's detail, not the card's cleaned name", async () => {
    const entry = harbor();
    titlesFor = () => [entry];
    total = 1;
    mockDetailPage();
    mount('/streaming/netflix/browse/new', {}, 'netflix', { titlePages: true });
    const grid = await screen.findByRole('listbox');
    const option = await waitFor(() => {
      const first = within(grid).getAllByRole('option')[0];
      if (!first?.querySelector('[data-svc="card"]')) throw new Error('no card yet');
      return first;
    });
    fireEvent.click(option);
    await waitFor(() => expect(location).toBe('/streaming/netflix/movie/src-fixture/m-harbor'));
    await waitFor(() => expect(callsOf('sourcePins.get').length).toBeGreaterThan(0));
    const fromTab = new Set(callsOf('sourcePins.get').map((a) => (a as { matchKey: string }).matchKey));

    cleanup();
    rpcMock.calls.length = 0;
    mount('/s/src-fixture/movie/m-harbor', {}, 'netflix', { titlePages: true });
    await waitFor(() => expect(callsOf('sourcePins.get').length).toBeGreaterThan(0));
    const fromApp = new Set(callsOf('sourcePins.get').map((a) => (a as { matchKey: string }).matchKey));

    expect(fromTab).toEqual(new Set([matchKey(HARBOR_DETAIL)]));
    expect(fromApp).toEqual(fromTab);
    // The card's cleaned name would have made another key, so a pin made on one page would not hold on the other.
    expect(matchKey(entry.item)).not.toBe(matchKey(HARBOR_DETAIL));
  });

  it("never takes a tab's answer as the movie page's placeholder row, which would seed the key", () => {
    const client = new QueryClient();
    client.setQueryData(['services.titles', { service: 'netflix' }], { items: [harbor()], total: 1, offset: 0, limit: 40 });
    expect(cachedCatalogRow(client, HARBOR_REF)).toBeUndefined();
    const req = buildPageRequest({ sourceKind: 'xtream', kind: 'movie', sourceId: 'src-fixture', categoryId: 'cat-movies', sort: 'added', dir: 'desc' }, 0);
    client.setQueryData<Page<VodItem>>([req.cmd, req.args], { items: [HARBOR_DETAIL], total: 1, offset: 0, limit: 60 });
    expect(cachedCatalogRow(client, HARBOR_REF)?.titleBase).toBe('Harbor Lights (US)');
  });
});

describe('/streaming with every tab hidden', () => {
  function start() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const router = createMemoryRouter(
      [
        { path: '/streaming', element: <Frame>{<StreamingStart />}</Frame> },
        { path: '*', element: <Frame>{<div data-testid="elsewhere" />}</Frame> },
      ],
      { initialEntries: ['/streaming'] },
    );
    render(
      <QueryClientProvider client={client}>
        <I18nextProvider i18n={i18n}>
          <RouterProvider router={router} />
        </I18nextProvider>
      </QueryClientProvider>,
    );
  }

  it('says the tabs are hidden and leads to Settings > Streaming, not to the sources', async () => {
    settings = settingsWith({ streaming: makeStreamingSettings({ hidden: ['netflix', 'disney-plus'] }) });
    start();
    expect(await screen.findByRole('heading', { name: 'Every streaming tab is hidden' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Manage sources' })).toBeNull();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    fireEvent.click(screen.getByRole('link', { name: 'Open Streaming settings' }));
    await waitFor(() => expect(location).toBe('/settings/streaming'));
  });

  it('leaves every other case to the index: a visible tab opens', async () => {
    settings = settingsWith({ streaming: makeStreamingSettings({ hidden: ['netflix'] }) });
    start();
    await waitFor(() => expect(location).toBe('/streaming/disney-plus'));
  });

  it('still says no service was found when the playlists have none', async () => {
    rpcMock.handlers['services.list'] = () => [];
    start();
    expect(await screen.findByRole('heading', { name: 'No streaming services in your playlists yet' })).toBeTruthy();
  });
});

describe('a title under a service that does not hold it', () => {
  /** The catalog row of Harbor Lights in `categoryId`, as `catalog.items` answers. */
  function catalogRowIn(categoryId: string) {
    rpcMock.handlers['catalog.items'] = () => [{ item: { ...HARBOR_DETAIL, categoryId } }];
  }
  /** Netflix's groups plus the one Harbor Lights is in, flagged as given. */
  function netflixHolds(flags: { hidden?: boolean; excluded?: boolean } = {}) {
    rpcMock.handlers['services.groups'] = (args) => [
      ...makeGroups((args as { service: ServiceId }).service),
      ...((args as { service: ServiceId }).service === 'netflix'
        ? [{ sourceId: 'src-fixture', contentType: 'movie' as const, categoryId: 'cat-movies', name: 'NETFLIX FILMS', itemCount: 1, facets: [], excluded: !!flags.excluded, hidden: !!flags.hidden }]
        : []),
    ];
  }

  beforeEach(() => {
    mockDetailPage();
    catalogRowIn('cat-movies');
  });

  it("opens the title's own page in the app instead of drawing it in the other service's look", async () => {
    netflixHolds();
    mount('/streaming/hbo-max/movie/src-fixture/m-harbor', {}, 'hbo-max', { titlePages: true });
    await waitFor(() => expect(location).toBe('/s/src-fixture/movie/m-harbor'));
    expect(document.querySelector('[data-svc-page="title"]')).toBeNull();
  });

  it('draws it in the look of a tab whose groups hold it', async () => {
    netflixHolds();
    mount('/streaming/netflix/movie/src-fixture/m-harbor', {}, 'netflix', { titlePages: true });
    await waitFor(() => expect(document.querySelector('[data-svc-page="title"] [data-testid="vod-hero-actions"]')).toBeTruthy());
    expect(location).toBe('/streaming/netflix/movie/src-fixture/m-harbor');
  });

  it("scrolls it in the tab's own frame, clear of an overlay top bar", async () => {
    netflixHolds();
    mount('/streaming/netflix/movie/src-fixture/m-harbor', {}, 'netflix', { titlePages: true });
    const actions = await waitFor(() => {
      const el = document.querySelector('[data-svc-page="title"] [data-testid="vod-hero-actions"]');
      if (!el) throw new Error('no page yet');
      return el;
    });
    const frame = actions.closest<HTMLElement>('[data-svc-page="title"]')!;
    // By the height the chrome says its bar takes: nothing under a solid one.
    expect(frame.className.split(' ')).toEqual(expect.arrayContaining(['pt-(--top-bar)', '[--top-bar:var(--svc-top-bar-offset)]', 'overflow-y-auto', '[scrollbar-gutter:stable]']));
    // The page finds it as its scroller, and the shell leaves its place to the page.
    expect(frame.hasAttribute('data-page-scroller')).toBe(true);
    expect(frame.hasAttribute('data-own-scroll-memory')).toBe(true);
  });

  it('counts a left-out or hidden group as not holding it', async () => {
    netflixHolds({ excluded: true });
    mount('/streaming/netflix/movie/src-fixture/m-harbor', {}, 'netflix', { titlePages: true });
    await waitFor(() => expect(location).toBe('/s/src-fixture/movie/m-harbor'));
    cleanup();
    netflixHolds({ hidden: true });
    mount('/streaming/netflix/movie/src-fixture/m-harbor', {}, 'netflix', { titlePages: true });
    await waitFor(() => expect(location).toBe('/s/src-fixture/movie/m-harbor'));
  });

  it('keeps the page in the tab when the check cannot answer', async () => {
    rpcMock.handlers['services.groups'] = () => {
      throw new Error('down');
    };
    mount('/streaming/netflix/movie/src-fixture/m-harbor', {}, 'netflix', { titlePages: true });
    await waitFor(() => expect(document.querySelector('[data-svc-page="title"] [data-testid="vod-hero-actions"]')).toBeTruthy());
    expect(location).toBe('/streaming/netflix/movie/src-fixture/m-harbor');
  });
});

describe('row order helper', () => {
  it('keeps unlisted sections in their order', () => {
    const s = ['continue', 'my-list', 'new', 'top', 'facet-kids', 'year-2025', 'live'].map((id) => ({ id }));
    expect(orderSections(s, undefined).map((x) => x.id)).toEqual(s.map((x) => x.id));
    expect(orderSections(s, ['live', 'year-']).map((x) => x.id)).toEqual(['continue', 'my-list', 'live', 'year-2025', 'new', 'top', 'facet-kids']);
  });

  it('keeps Continue watching and My List at the top unless the look names them', () => {
    const s = ['continue', 'my-list', 'new', 'new-series', 'top', 'new-movies', 'facet-kids', 'year-2025'].map((id) => ({ id }));
    // Showtime's order names neither: the viewer's rows stay first, not after every listed row.
    expect(orderSections(s, ['new-series', 'top', 'new-movies', 'new', 'facet-', 'year-']).map((x) => x.id)).toEqual([
      'continue',
      'my-list',
      'new-series',
      'top',
      'new-movies',
      'new',
      'facet-kids',
      'year-2025',
    ]);
    // Netflix places both itself, My List after the top ten.
    expect(orderSections(s, ['continue', 'new', 'top', 'my-list', 'new-series', 'new-movies', 'facet-']).map((x) => x.id)).toEqual([
      'continue',
      'new',
      'top',
      'my-list',
      'new-series',
      'new-movies',
      'facet-kids',
      'year-2025',
    ]);
    // A look that names only one keeps the other at the top.
    expect(orderSections(s, ['new', 'my-list']).map((x) => x.id)).toEqual(['continue', 'new', 'my-list', 'new-series', 'top', 'new-movies', 'facet-kids', 'year-2025']);
  });
});

// ---------------------------------------------------------------------------
// One gutter, the banner's More info, and the title page's actions in a tab
// ---------------------------------------------------------------------------

describe('one gutter in a tab', () => {
  it('pads a grid page once, by the look gutter: the heading and the grid start on the same line', async () => {
    mount('/streaming/netflix/browse/new');
    await screen.findByRole('listbox');
    const head = document.querySelector('[data-svc-page="grid-head"]')!;
    const body = document.querySelector('[data-svc-page="grid-body"]')!;
    expect(head.className).toContain('ps-(--svc-gutter)');
    expect(head.className).toContain('pe-(--svc-gutter-end)');
    expect(body.className).toContain('px-(--svc-gutter)');
    // Nothing inside pads by the app's page gutter a second time.
    expect(document.querySelector('[data-svc-page="see-all"], [data-testid="streaming-see-all"]')!.outerHTML).not.toContain('--page-gutter');
  });

  it('draws More info as the Button beside it: the same size and type, a link with the hooks', async () => {
    const { buttonClass } = await import('@/ui');
    titlesFor = () => [harbor()];
    total = 1;
    mount('/streaming/netflix');
    const more = await waitFor(() => {
      const el = document.querySelector<HTMLAnchorElement>('[data-svc="hero-slide"][data-state="active"] [data-svc-page="more-info"]');
      if (!el) throw new Error('no More info yet');
      return el;
    });
    expect(more.tagName).toBe('A');
    expect(more.className).toBe(buttonClass('secondary', 'lg'));
    expect([more.getAttribute('data-svc'), more.getAttribute('data-variant')]).toEqual(['action', 'secondary']);
    const play = document.querySelector('[data-svc="hero-slide"][data-state="active"] [data-svc-page="play"]')!;
    for (const cls of ['h-13', 'px-5.5', 'text-base']) {
      expect(more.classList.contains(cls), cls).toBe(true);
      expect(play.classList.contains(cls), cls).toBe(true);
    }
  });

  it("gives a title page's actions the banner's hooks inside a tab, and leaves the same page alone outside", async () => {
    titlesFor = () => [harbor()];
    total = 1;
    mockDetailPage();
    mount('/streaming/netflix/movie/src-fixture/m-harbor', {}, 'netflix', { titlePages: true });
    const row = await waitFor(() => {
      const el = document.querySelector('[data-testid="vod-hero-actions"]');
      if (!el?.querySelector('[data-testid="mylist-button"]')) throw new Error('no actions yet');
      return el;
    });
    await waitFor(() => expect(row.getAttribute('data-svc')).toBe('title-actions'));
    const hooks = hooksOf(row.querySelectorAll('button, a[href]'));
    expect(hooks.length).toBeGreaterThan(2);
    // Play first and primary; the others step back, and More alone shows no words.
    expect(within(row as HTMLElement).getByRole('button', { name: /^(Play|Resume)/ })).toBe(row.querySelector('button, a[href]'));
    expect(hooks[0]).toEqual(['action', 'primary', null]);
    for (const hook of hooks.slice(1, -1)) expect(hook).toEqual(['action', 'secondary', null]);
    expect(hooks.at(-1)).toEqual(['action', 'secondary', 'true']);

    cleanup();
    mount('/s/src-fixture/movie/m-harbor', {}, 'netflix', { titlePages: true });
    const outside = await waitFor(() => {
      const el = document.querySelector('[data-testid="vod-hero-actions"]');
      if (!el?.querySelector('[data-testid="mylist-button"]')) throw new Error('no actions yet');
      return el;
    });
    expect(outside.getAttribute('data-svc')).toBeNull();
    expect(outside.querySelector('[data-svc]')).toBeNull();
    expect(within(outside as HTMLElement).getByTestId('mylist-button').getAttribute('data-variant')).toBe('button');
  });

  it('marks the first of a row of actions primary, one without words icon-only, and settles after one pass', async () => {
    const { markTitleActions } = await import('../pages/ServiceTitlePage');
    const root = document.createElement('div');
    root.innerHTML =
      '<div data-testid="vod-hero-actions"><div><button>Trailer</button>' +
      '<span><button data-variant="round" aria-label="Save"><svg></svg></button><span aria-hidden="true">My List</span></span></div></div>';
    markTitleActions(root);
    const before = root.innerHTML;
    markTitleActions(root);
    expect(root.innerHTML).toBe(before);
    const [trailer, save] = root.querySelectorAll('button');
    expect(hooksOf([trailer!, save!])).toEqual([
      ['action', 'primary', null],
      ['action', 'secondary', 'true'],
    ]);
  });
});
