/**
 * The Streaming frame inside the real shell: the index redirect and its two states, an unknown
 * service id, the takeover with its tab strip, switching tabs (the section stays), the keyboard on
 * the strip (mirrored right to left), its overflow fades, digits, Escape on each kind of page, and
 * where Exit leads.
 */

import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useNavigate } from 'react-router';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { queryClient } from '@/api/query';
import type { ServiceId, Settings } from '@/api/types';
import { DEFAULT_SETTINGS, SERVICE_IDS } from '@/api/types';

import { TabStrip } from '../frame/TabStrip';
import { makeStreamingSettings, makeSummary } from './fixtures';

// Each case mounts the frame and loads a look's module: on a busy machine a tab switch can take
// several seconds to land, so waits and cases get room beyond the defaults. The assertions are
// the same; only how long they may take to come true changes.
configure({ asyncUtilTimeout: 10_000 });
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
const preloadSpy = vi.hoisted(() => ({ fn: null as null | ((id: ServiceId) => void) }));
vi.mock('../kit/loader/load', async (orig) => {
  const actual = await orig<typeof import('../kit/loader/load')>();
  const fn = vi.fn((id: ServiceId) => actual.preloadServiceTheme(id));
  preloadSpy.fn = fn;
  return { ...actual, preloadServiceTheme: fn };
});
const preloaded = () => (preloadSpy.fn as unknown as ReturnType<typeof vi.fn>).mock.calls.map(([id]) => id as ServiceId);
vi.mock('@/features/player', () => ({
  playItem: async () => {},
  restorePlayback: async () => false,
  PlayerDock: () => null,
  ExternalPlaybackFooter: () => null,
}));

const { ShellLayout } = await import('@/shell/ShellLayout');
const { useShellStore } = await import('@/shell/store');
const { NotFoundPage } = await import('@/routes');
const { streamingRoutes } = await import('../routes');
const { markIdentPlayed, rememberLastService, rememberStreamingEntry } = await import('../nav');
const { digitTab } = await import('../frame/shortcuts');
const { switchTarget } = await import('../frame/ServiceFrame');
const { FrameSkeleton, readCardShapes, SKELETON_CARD_GAP, SKELETON_CARD_WIDTHS } = await import('../frame/FrameSkeleton');
const { CARD_GAP, CARD_WIDTHS } = await import('../kit/content/Row');
const { setLookLoadersForTest } = await import('../kit/loader/load');
const { serviceBrand } = await import('../kit');
const { identPlayed } = await import('../nav');

function Plain() {
  const navigate = useNavigate();
  return (
    <div data-testid="plain">
      <button type="button" onClick={() => navigate('/streaming/netflix')}>
        Open Netflix
      </button>
    </div>
  );
}

const routes: RouteObject[] = [
  {
    path: '/',
    element: <ShellLayout />,
    children: [
      { path: 'plain', element: <Plain /> },
      { path: 'dashboard', element: <Plain /> },
      { path: 'sources', element: <Plain /> },
      { path: 'settings/:section', element: <Plain /> },
      ...streamingRoutes,
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];

function mount(path: string | string[]) {
  queryClient.clear();
  queryClient.setDefaultOptions({ queries: { retry: false, gcTime: Infinity } });
  const router = createMemoryRouter(routes, { initialEntries: Array.isArray(path) ? path : [path], initialIndex: Array.isArray(path) ? path.length - 1 : 0 });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

function mockApp(over: Partial<Settings> = {}, services: ServiceId[] = ['netflix', 'hulu', 'peacock']) {
  rpcMock.handlers['settings.get'] = () => ({ ...DEFAULT_SETTINGS, ...over });
  rpcMock.handlers['sources.list'] = () => [];
  rpcMock.handlers['services.list'] = () => services.map((id) => makeSummary(id));
}

const tabs = () => within(screen.getByRole('tablist')).getAllByRole('tab');
const tabNames = () => tabs().map((t) => t.getAttribute('aria-label'));
const press = (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(document.activeElement ?? window, { key, ...init });

/** The frame with its look loaded (the chrome's Exit is on screen, not the loading skeleton's). */
async function frameReady() {
  await screen.findByRole('tablist');
  return waitFor(() => {
    const exit = screen.getAllByRole('button', { name: 'Exit' }).find((b) => b.getAttribute('data-svc') === 'exit');
    if (!exit) throw new Error('the chrome is not on screen yet');
    return exit;
  });
}

/** And its other tabs, which come with `services.list` (until then the strip holds the open one). */
async function stripReady() {
  await frameReady();
  await screen.findByRole('tab', { name: 'Peacock' });
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollTo ??= function scrollTo() {};
  Element.prototype.scrollBy ??= function scrollBy() {};
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
});

beforeEach(() => {
  for (const k of Object.keys(rpcMock.handlers)) delete rpcMock.handlers[k];
  rpcMock.calls.length = 0;
  localStorage.clear();
  sessionStorage.clear();
  // Every look ships an entrance, and its first press only ends it. These tests are about the
  // frame, not the entrance, so each starts with every entrance already played this session; the
  // tests about the entrance clear the marks themselves.
  for (const id of SERVICE_IDS) markIdentPlayed(id);
  useShellStore.setState({ takeover: null, header: null, headerOwner: null });
  document.documentElement.style.direction = '';
});

afterEach(() => {
  cleanup();
});

describe('the index', () => {
  it('opens the remembered tab, else the first one', async () => {
    mockApp();
    rememberLastService('hulu');
    const router = mount('/streaming');
    await waitFor(() => expect(router.state.location.pathname).toBe('/streaming/hulu'));
    cleanup();
    localStorage.clear();
    // A remembered tab that is hidden now does not count.
    rememberLastService('hulu');
    mockApp({ streaming: makeStreamingSettings({ hidden: ['hulu'] }) });
    const again = mount('/streaming');
    await waitFor(() => expect(again.state.location.pathname).toBe('/streaming/netflix'));
  });

  it('with no service found says so inside the app frame, with the way to the sources', async () => {
    mockApp({}, []);
    const router = mount('/streaming');
    const heading = await screen.findByRole('heading', { level: 2, name: /No streaming services/ });
    expect(heading).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(useShellStore.getState().takeover).toBeNull();
    expect(screen.getByTestId('top-nav')).toBeTruthy();
    fireEvent.click(within(screen.getByRole('main')).getByRole('link', { name: 'Manage sources' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/sources'));
  });

  it('turned off in Settings says so and leads there', async () => {
    mockApp({ streaming: makeStreamingSettings({ enabled: false }) });
    const router = mount('/streaming');
    await screen.findByRole('heading', { level: 2, name: /turned off/ });
    expect(rpcMock.calls.some((c) => c.cmd === 'services.list')).toBe(false);
    fireEvent.click(screen.getByRole('link', { name: 'Open Streaming settings' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings/streaming'));
  });

  it('a service tab opened while the page is off goes to the index', async () => {
    mockApp({ streaming: makeStreamingSettings({ enabled: false }) });
    const router = mount('/streaming/netflix');
    await waitFor(() => expect(router.state.location.pathname).toBe('/streaming'));
  });
});

describe('the frame', () => {
  it('an unknown service id is the app not-found page, with no takeover', async () => {
    mockApp();
    mount('/streaming/videoland');
    await screen.findByRole('heading', { level: 1, name: 'Page not found' });
    expect(useShellStore.getState().takeover).toBeNull();
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.getByTestId('top-nav')).toBeTruthy();
  });

  it('takes the window and draws one tab per visible service, the open one selected', async () => {
    mockApp();
    mount('/streaming/hulu');
    await stripReady();
    expect(screen.getByTestId('shell').dataset['takeover']).toBe('hulu');
    expect(document.documentElement.dataset['service']).toBe('hulu');
    expect(screen.queryByTestId('top-bar')).toBeNull();
    expect(screen.getByRole('tablist').getAttribute('aria-label')).toBe('Streaming services');
    expect(tabNames()).toEqual(['Netflix', 'Hulu', 'Peacock']);
    const selected = tabs().filter((t) => t.getAttribute('aria-selected') === 'true');
    expect(selected.map((t) => t.getAttribute('aria-label'))).toEqual(['Hulu']);
    // Roving: only the open tab takes Tab.
    expect(tabs().map((t) => t.tabIndex)).toEqual([-1, 0, -1]);
    const panel = screen.getByRole('tabpanel');
    expect(panel.getAttribute('aria-labelledby')).toBe(selected[0]!.id);
    expect(localStorage.getItem('tsrust.streaming.lastService')).toBe('hulu');
  });

  it('keeps a hidden service on show among the tabs', async () => {
    mockApp({ streaming: makeStreamingSettings({ hidden: ['peacock'] }) });
    mount('/streaming/peacock');
    await frameReady();
    await waitFor(() => expect(tabNames()).toEqual(['Netflix', 'Hulu', 'Peacock']));
  });

  it('the window title names the page and the service', async () => {
    mockApp();
    mount('/streaming/netflix/series');
    await frameReady();
    await waitFor(() => expect(document.title).toBe('Series · Netflix · Tsrust IPTV'));
  });

  it('switching tabs keeps the section, and from search, See all or a title lands on Home', () => {
    expect(switchTarget('hulu', '/streaming/netflix')).toBe('/streaming/hulu');
    expect(switchTarget('hulu', '/streaming/netflix/series')).toBe('/streaming/hulu/series');
    expect(switchTarget('hulu', '/streaming/netflix/movies')).toBe('/streaming/hulu/movies');
    expect(switchTarget('hulu', '/streaming/netflix/my-list')).toBe('/streaming/hulu/my-list');
    expect(switchTarget('hulu', '/streaming/netflix/search')).toBe('/streaming/hulu');
    expect(switchTarget('hulu', '/streaming/netflix/browse/new')).toBe('/streaming/hulu');
    expect(switchTarget('hulu', '/streaming/netflix/movie/s1/42')).toBe('/streaming/hulu');
  });

  it('a press on a tab switches with the section kept, and the takeover follows', async () => {
    mockApp();
    const router = mount('/streaming/netflix/movies');
    await stripReady();
    fireEvent.click(screen.getByRole('tab', { name: 'Peacock' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/streaming/peacock/movies'));
    await waitFor(() => expect(document.documentElement.dataset['service']).toBe('peacock'));
    expect(useShellStore.getState().takeover).toBe('peacock');
  });

  it('starts loading a look when its tab is hovered or focused, once per tab, never for the open one', async () => {
    mockApp();
    mount('/streaming/netflix');
    await stripReady();
    (preloadSpy.fn as unknown as ReturnType<typeof vi.fn>).mockClear();
    const hulu = screen.getByRole('tab', { name: 'Hulu' });
    const peacock = screen.getByRole('tab', { name: 'Peacock' });
    fireEvent.pointerEnter(hulu);
    fireEvent.pointerEnter(hulu);
    fireEvent.focus(hulu);
    fireEvent.focus(peacock);
    fireEvent.pointerEnter(peacock);
    fireEvent.pointerEnter(screen.getByRole('tab', { name: 'Netflix' }));
    expect(preloaded()).toEqual(['hulu', 'peacock']);
  });

  it('arrow keys move along the strip and open the tab they land on, wrapping at the ends', async () => {
    mockApp();
    const router = mount('/streaming/netflix');
    await stripReady();
    const first = screen.getByRole('tab', { name: 'Netflix' });
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    await waitFor(() => expect(router.state.location.pathname).toBe('/streaming/hulu'));
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Hulu' }));
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    await waitFor(() => expect(router.state.location.pathname).toBe('/streaming/peacock'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    await waitFor(() => expect(router.state.location.pathname).toBe('/streaming/netflix'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    await waitFor(() => expect(router.state.location.pathname).toBe('/streaming/peacock'));
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    await waitFor(() => expect(router.state.location.pathname).toBe('/streaming/netflix'));
  });

  it('right to left, the arrows follow the reading direction', async () => {
    mockApp();
    const real = window.getComputedStyle.bind(window);
    const style = vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string | null) => {
      const computed = real(el, pseudo);
      const rtl = el instanceof HTMLElement && el.getAttribute('role') === 'tablist';
      return new Proxy(computed, {
        get: (target, prop) => {
          if (prop === 'direction') return rtl ? 'rtl' : 'ltr';
          const value: unknown = Reflect.get(target, prop);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    });
    const router = mount('/streaming/netflix');
    await stripReady();
    const first = screen.getByRole('tab', { name: 'Netflix' });
    first.focus();
    // Re-measure with the direction in place (the strip reads it as it lays out).
    fireEvent.scroll(screen.getByRole('tablist'));
    fireEvent.keyDown(first, { key: 'ArrowLeft' });
    await waitFor(() => expect(router.state.location.pathname).toBe('/streaming/hulu'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    await waitFor(() => expect(router.state.location.pathname).toBe('/streaming/netflix'));
    style.mockRestore();
  });

  it('fades the ends with tabs scrolled out of view', async () => {
    mockApp({}, ['netflix', 'hulu', 'peacock', 'showtime', 'viaplay', 'crunchyroll']);
    mount('/streaming/netflix');
    await frameReady();
    const list = screen.getByRole('tablist');
    expect(list.dataset['overflowEnd']).toBeUndefined();
    Object.defineProperty(list, 'clientWidth', { configurable: true, value: 300 });
    Object.defineProperty(list, 'scrollWidth', { configurable: true, value: 900 });
    Object.defineProperty(list, 'scrollLeft', { configurable: true, value: 0 });
    fireEvent.scroll(list);
    expect(list.dataset['overflowEnd']).toBe('true');
    expect(list.dataset['overflowStart']).toBeUndefined();
    expect(list.style.maskImage).toContain('linear-gradient');
    Object.defineProperty(list, 'scrollLeft', { configurable: true, value: 600 });
    fireEvent.scroll(list);
    expect(list.dataset['overflowStart']).toBe('true');
    expect(list.dataset['overflowEnd']).toBeUndefined();
  });

  it('brings the open tab into view when the rest of the tabs arrive after it, and only then', () => {
    // Tabs 100 px wide in a strip 300 px wide.
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const tab = this.matches('[data-service-tab]');
      const x = tab ? [...this.parentElement!.children].indexOf(this) * 100 : 0;
      return new DOMRect(x, 0, tab ? 100 : 300, 34);
    });
    const scrollBy = vi.spyOn(Element.prototype, 'scrollBy').mockImplementation(() => {});
    const strip = (services: ServiceId[]) => <TabStrip services={services} active="peacock" onSelect={() => {}} label="Services" />;
    try {
      const { rerender } = render(strip(['peacock']));
      scrollBy.mockClear();
      rerender(strip(['netflix', 'hulu', 'viaplay', 'showtime', 'peacock']));
      expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ left: 248 });
      // The same tabs in a new array (a refetch) leave the strip where the user scrolled it.
      rerender(strip(['netflix', 'hulu', 'viaplay', 'showtime', 'peacock']));
      expect(scrollBy).toHaveBeenCalledOnce();
    } finally {
      rect.mockRestore();
      scrollBy.mockRestore();
    }
  });

  it('digits open the tab with that number, 0 the tenth; not while typing', async () => {
    expect([1, 2, 9, 0].map((n) => digitTab(String(n)))).toEqual([0, 1, 8, 9]);
    expect(digitTab('a')).toBeNull();
    mockApp();
    const router = mount('/streaming/netflix/series');
    await stripReady();
    fireEvent.keyDown(document.body, { key: '3', code: 'Digit3' });
    await waitFor(() => expect(router.state.location.pathname).toBe('/streaming/peacock/series'));
    // No tenth tab: nothing happens.
    fireEvent.keyDown(document.body, { key: '0', code: 'Digit0' });
    expect(router.state.location.pathname).toBe('/streaming/peacock/series');
    const field = screen.getByRole('searchbox');
    field.focus();
    fireEvent.keyDown(field, { key: '1', code: 'Digit1' });
    expect(router.state.location.pathname).toBe('/streaming/peacock/series');
  });

  it('Exit and Escape on Home lead back to the page the user came from', async () => {
    mockApp();
    rememberStreamingEntry('/plain');
    const router = mount('/streaming/netflix');
    fireEvent.click(await frameReady());
    await waitFor(() => expect(router.state.location.pathname).toBe('/plain'));
    expect(useShellStore.getState().takeover).toBeNull();
    expect(document.documentElement.dataset['service']).toBeUndefined();

    await act(() => router.navigate('/streaming/netflix/my-list'));
    await frameReady();
    press('Escape');
    await waitFor(() => expect(router.state.location.pathname).toBe('/plain'));
  });

  it('with no page to go back to, Exit leads Home', async () => {
    mockApp();
    const router = mount('/streaming/netflix');
    fireEvent.click(await frameReady());
    await waitFor(() => expect(router.state.location.pathname).toBe('/dashboard'));
  });

  it('Escape on Search and See all goes back inside the service', async () => {
    mockApp();
    rememberStreamingEntry('/plain');
    const router = mount('/streaming/netflix/series');
    await frameReady();
    await act(() => router.navigate('/streaming/netflix/browse/new'));
    press('Escape');
    await waitFor(() => expect(router.state.location.pathname).toBe('/streaming/netflix/series'));
    // Opened cold: to the service's Home.
    cleanup();
    const cold = mount('/streaming/netflix/search?q=star');
    await frameReady();
    press('Escape');
    await waitFor(() => expect(cold.state.location.pathname).toBe('/streaming/netflix'));
  });

  it('Escape in the search field leaves the field first', async () => {
    mockApp();
    rememberStreamingEntry('/plain');
    const router = mount('/streaming/netflix');
    await frameReady();
    const field = screen.getByRole('searchbox');
    field.focus();
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(document.activeElement).not.toBe(field);
    // Held a little long, it is still the same press.
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape', repeat: true });
    await new Promise((r) => setTimeout(r, 50));
    expect(router.state.location.pathname).toBe('/streaming/netflix');
    press('Escape');
    await waitFor(() => expect(router.state.location.pathname).toBe('/plain'));
  });

  it('Escape during the entrance ends the entrance only; the next Escape leaves', async () => {
    sessionStorage.removeItem('tsrust.streaming.ident');
    mockApp();
    rememberStreamingEntry('/plain');
    const router = mount('/streaming/netflix');
    await frameReady();
    // The look settles on screen under a cover, then the entrance plays.
    await waitFor(() => expect(document.querySelector('[data-streaming-ident="netflix"]')?.getAttribute('data-stage')).toBe('playing'));
    press('Escape');
    expect(document.querySelector('[data-streaming-ident]')).toBeNull();
    fireEvent.keyUp(document.activeElement ?? window, { key: 'Escape' });
    await new Promise((r) => setTimeout(r, 50));
    expect(router.state.location.pathname).toBe('/streaming/netflix');
    press('Escape');
    await waitFor(() => expect(router.state.location.pathname).toBe('/plain'));
  });

  it('a digit or an arrow during the entrance ends it; pressed again, it acts', async () => {
    sessionStorage.removeItem('tsrust.streaming.ident');
    mockApp();
    const router = mount('/streaming/netflix');
    await stripReady();
    await waitFor(() => expect(document.querySelector('[data-streaming-ident]')).not.toBeNull());
    fireEvent.keyDown(document.body, { key: '2', code: 'Digit2' });
    fireEvent.keyUp(document.body, { key: '2', code: 'Digit2' });
    expect(document.querySelector('[data-streaming-ident]')).toBeNull();
    expect(router.state.location.pathname).toBe('/streaming/netflix');
    fireEvent.keyDown(document.body, { key: '2', code: 'Digit2' });
    await waitFor(() => expect(router.state.location.pathname).toBe('/streaming/hulu'));
    // Hulu's entrance has not played yet: an arrow on the strip ends it and stays put.
    await waitFor(() => expect(document.querySelector('[data-streaming-ident="hulu"]')).not.toBeNull());
    const tab = screen.getByRole('tab', { name: 'Hulu' });
    tab.focus();
    fireEvent.keyDown(tab, { key: 'ArrowRight' });
    fireEvent.keyUp(tab, { key: 'ArrowRight' });
    expect(document.querySelector('[data-streaming-ident]')).toBeNull();
    expect(router.state.location.pathname).toBe('/streaming/hulu');
    fireEvent.keyDown(tab, { key: 'ArrowRight' });
    await waitFor(() => expect(router.state.location.pathname).toBe('/streaming/peacock'));
  });

  it('title pages keep Escape for themselves', async () => {
    mockApp();
    rememberStreamingEntry('/plain');
    const router = mount('/streaming/netflix/movie/s1/42');
    await frameReady();
    press('Escape');
    await new Promise((r) => setTimeout(r, 50));
    expect(router.state.location.pathname).toBe('/streaming/netflix/movie/s1/42');
  });

  it('typing in the service search opens its search page with the words in the URL', async () => {
    mockApp();
    const router = mount('/streaming/netflix');
    await frameReady();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ha' } });
    await waitFor(() => expect(router.state.location.pathname).toBe('/streaming/netflix/search'));
    expect(router.state.location.search).toBe('?q=ha');
  });
});

describe('a look that loads late', () => {
  function lateLook(id: ServiceId, card: 'poster' | 'landscape') {
    return {
      id,
      brand: serviceBrand(id),
      layout: { topBar: 'solid', navAlign: 'start', hero: 'billboard', card, continueCard: 'landscape', topRow: 'plain', caption: 'always' },
      motion: { cardHover: 'lift', heroChange: 'fade', heroDrift: false },
      Ident: ({ brand }: { brand: { name: string } }) => <div data-testid="late-ident">{brand.name}</div>,
    } as const;
  }

  it('shows the skeleton with no entrance while it loads, then plays the whole entrance once it is on screen', async () => {
    sessionStorage.removeItem('tsrust.streaming.ident');
    let arrive: () => void = () => {};
    const gate = new Promise<void>((resolve) => (arrive = resolve));
    const restore = setLookLoadersForTest({ netflix: () => gate.then(() => ({ theme: lateLook('netflix', 'landscape') })) });
    try {
      mockApp();
      mount('/streaming/netflix');
      const skeleton = await screen.findByRole('status', { name: /Netflix/ });
      // Never seen on this device: posters.
      expect([...skeleton.querySelectorAll('[data-skeleton-row]')].map((r) => r.getAttribute('data-skeleton-row'))).toEqual(['poster', 'poster']);
      await new Promise((r) => setTimeout(r, 300));
      expect(document.querySelector('[data-streaming-ident]')).toBeNull();
      expect(identPlayed('netflix')).toBe(false);
      act(() => arrive());
      await frameReady();
      await screen.findByTestId('late-ident');
      await waitFor(() => expect(identPlayed('netflix')).toBe(true));
      // Its shapes stay behind for the next cold start.
      expect(readCardShapes('netflix')).toEqual({ card: 'landscape', continueCard: 'landscape', caption: 'always' });
    } finally {
      restore();
    }
  });

  it('offers a working Exit while the look is still on its way, outside the loading message', async () => {
    const restore = setLookLoadersForTest({ netflix: () => new Promise(() => {}) });
    try {
      mockApp();
      rememberStreamingEntry('/plain');
      const router = mount('/streaming/netflix');
      const skeleton = await screen.findByRole('status', { name: /Netflix/ });
      expect(useShellStore.getState().takeover).toBe('netflix');
      const exit = screen.getByRole('button', { name: 'Exit' });
      expect(exit.hasAttribute('data-skeleton-exit')).toBe(true);
      expect(skeleton.contains(exit)).toBe(false);
      expect(exit.closest('[aria-hidden]')).toBeNull();
      fireEvent.click(exit);
      await waitFor(() => expect(router.state.location.pathname).toBe('/plain'));
    } finally {
      restore();
    }
  });

  it('a look that fails to load plays nothing and leaves the frame usable', async () => {
    sessionStorage.removeItem('tsrust.streaming.ident');
    const restore = setLookLoadersForTest({ netflix: () => Promise.reject(new Error('chunk failed')) });
    try {
      mockApp();
      rememberStreamingEntry('/plain');
      const router = mount('/streaming/netflix');
      await frameReady();
      await new Promise((r) => setTimeout(r, 150));
      expect(document.querySelector('[data-streaming-ident]')).toBeNull();
      press('Escape');
      await waitFor(() => expect(router.state.location.pathname).toBe('/plain'));
    } finally {
      restore();
    }
  });
});

describe('the frame skeleton', () => {
  const rowShapes = () => [...document.querySelectorAll('[data-skeleton-row]')].map((r) => r.getAttribute('data-skeleton-row'));

  it('draws posters until the look is known, then the Continue row and a title row in its shapes', () => {
    render(<FrameSkeleton label="Loading Netflix" phone={false} />);
    expect(rowShapes()).toEqual(['poster', 'poster']);
    cleanup();
    render(<FrameSkeleton label="Loading Netflix" phone={false} cards={{ card: 'poster', continueCard: 'landscape' }} />);
    expect(rowShapes()).toEqual(['landscape', 'poster']);
    const [continueRow, titleRow] = document.querySelectorAll('[data-skeleton-row]');
    expect(continueRow!.querySelector('.aspect-video')).not.toBeNull();
    expect(titleRow!.querySelector('[class~="aspect-[2/3]"]')).not.toBeNull();
  });

  it('sizes its cards as the kit sizes the real ones, so nothing jumps when the rows arrive', () => {
    expect(SKELETON_CARD_WIDTHS).toEqual({ poster: CARD_WIDTHS.poster, landscape: CARD_WIDTHS.landscape });
    expect(SKELETON_CARD_GAP).toBe(CARD_GAP);
  });

  it('reads remembered shapes only when they are whole', () => {
    localStorage.setItem('tsrust.streaming.cards.hulu', 'landscape,poster');
    expect(readCardShapes('hulu')).toEqual({ card: 'landscape', continueCard: 'poster' });
    localStorage.setItem('tsrust.streaming.cards.hulu', 'square,poster');
    expect(readCardShapes('hulu')).toBeNull();
    expect(readCardShapes('peacock')).toBeNull();
  });
});
