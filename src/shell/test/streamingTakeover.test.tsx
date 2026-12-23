/**
 * A streaming service taking over the window: what the shell draws while it does (no rail, header
 * or phone tab bar; the shell root names the service), the document's colours (dark in the
 * service's look, no OLED, then the user's theme back), the rail sliding away and back, where Exit
 * leads, and the Streaming row in the rail, the palette and Alt+Shift+S.
 */

import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useNavigate } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ServiceId, ServiceSummary, Settings, Theme } from '@/api/types';
import { DEFAULT_SETTINGS } from '@/api/types';

import { installDomStubs, makeSource, Page, renderRoutes, rpcMock, settings } from './harness';

/**
 * The rail row and the palette entries wait on settings and services.list, then on the rail's or
 * the palette's own render. On a busy machine that chain outlasts the library's one-second default,
 * so these waits get room; what they wait for is unchanged.
 */
const SLOW = { timeout: 10_000 };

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
  playItem: async () => {},
  restorePlayback: async () => false,
  PlayerDock: () => null,
  ExternalPlaybackFooter: () => null,
}));

const { ShellLayout, RAIL_TRANSIT_MS } = await import('../ShellLayout');
const { useShellStore, useTakeover } = await import('../store');
const { useThemeStore, useAppearanceStore } = await import('../theme');
const { streamingNavVisible } = await import('../streamingNav');
const { streamingExitTarget } = await import('@/features/streaming/nav');

function summary(id: ServiceId, titles = 10): ServiceSummary {
  return { id, movies: titles, series: 0, liveChannels: 0, groups: 1 };
}

/** A page that hands the window to a service while mounted, with links to leave. */
function TakeoverPage({ service }: { service: ServiceId }) {
  useTakeover(service);
  const navigate = useNavigate();
  return (
    <div data-testid="takeover-page">
      <button type="button" onClick={() => navigate('/plain')}>
        Leave
      </button>
    </div>
  );
}

function PlainPage() {
  const navigate = useNavigate();
  return (
    <Page>
      <button type="button" onClick={() => navigate('/streaming/netflix')}>
        Open
      </button>
    </Page>
  );
}

function routes() {
  return [
    {
      path: '/',
      element: <ShellLayout />,
      children: [
        { path: 'plain', element: <PlainPage /> },
        { path: 'dashboard', element: <PlainPage /> },
        { path: 'streaming', element: <Page /> },
        { path: 'streaming/netflix', element: <TakeoverPage service="netflix" /> },
        { path: 'streaming/hulu', element: <TakeoverPage service="hulu" /> },
      ],
    },
  ];
}

let phone = false;
function stubMedia() {
  window.matchMedia = ((query: string) => ({
    matches: phone && /max-width: (639|1099)px/.test(query),
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

function mockApp(over: Partial<Settings> = {}, services: ServiceSummary[] | null = [summary('netflix'), summary('hulu', 5)]) {
  rpcMock.handlers['settings.get'] = () => settings(over);
  rpcMock.handlers['sources.list'] = () => [makeSource('s1')];
  rpcMock.handlers['services.list'] = services === null ? () => new Promise(() => undefined) : () => services;
}

beforeAll(installDomStubs);
beforeEach(() => {
  phone = false;
  stubMedia();
  rpcMock.reset();
  localStorage.clear();
  sessionStorage.clear();
  useShellStore.setState({ takeover: null, railHidden: false, railPeek: false, railCollapsed: false, header: null, headerOwner: null });
  const html = document.documentElement;
  delete html.dataset['service'];
  delete html.dataset['oled'];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('takeover', () => {
  it('draws no rail, header or tab bar while a service has the window, and brings them back after', async () => {
    mockApp();
    const view = renderRoutes(routes(), '/plain');
    await screen.findByTestId('page');
    expect(screen.getByTestId('shell-rail')).toBeTruthy();
    expect(screen.getByTestId('shell-header')).toBeTruthy();

    await act(() => view.router.navigate('/streaming/netflix'));
    await screen.findByTestId('takeover-page');
    const shell = screen.getByTestId('shell');
    expect(shell.dataset['takeover']).toBe('netflix');
    expect(screen.queryByTestId('shell-header')).toBeNull();
    expect(screen.getByTestId('shell-header-aside')).toBeTruthy();
    // Opened at once on the shell's first frames: no slide, the rail is simply gone.
    await waitFor(() => expect(screen.queryByTestId('shell-rail')).toBeNull());
    expect(screen.queryByTestId('rail-aside')).toBeNull();

    await act(() => view.router.navigate('/plain'));
    await screen.findByTestId('page');
    expect(shell.dataset['takeover']).toBeUndefined();
    await waitFor(() => expect(screen.getByTestId('shell-rail')).toBeTruthy());
    expect(screen.getByTestId('shell-header')).toBeTruthy();
  });

  it('a tab switch hands the window from one service to the next without letting go', async () => {
    mockApp();
    const view = renderRoutes(routes(), '/streaming/netflix');
    await screen.findByTestId('takeover-page');
    const seen: (ServiceId | null)[] = [];
    const off = useShellStore.subscribe((s) => seen.push(s.takeover));
    await act(() => view.router.navigate('/streaming/hulu'));
    off();
    expect(useShellStore.getState().takeover).toBe('hulu');
    expect(document.documentElement.dataset['service']).toBe('hulu');
    // Rendered state never went back to "no takeover" in between.
    expect(screen.getByTestId('shell').dataset['takeover']).toBe('hulu');
    expect(seen.at(-1)).toBe('hulu');
  });

  it('the rail slides away and back once the shell has been on screen a while', async () => {
    mockApp();
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const view = renderRoutes(routes(), '/plain');
    await screen.findByTestId('page');
    now += 5000;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await act(() => view.router.navigate('/streaming/netflix'));
    const rail = screen.getByTestId('shell-rail');
    expect(rail.dataset['transit']).toBe('out');
    expect(rail.hasAttribute('inert')).toBe(true);
    expect(rail.className).toContain('motion-safe:transition-[width,opacity]');
    act(() => vi.advanceTimersByTime(RAIL_TRANSIT_MS));
    expect(screen.queryByTestId('shell-rail')).toBeNull();
    vi.useRealTimers();
  });

  it('with reduced motion the rail goes at once', async () => {
    mockApp();
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const base = window.matchMedia;
    window.matchMedia = ((q: string) => ({ ...base(q), matches: q.includes('prefers-reduced-motion') })) as typeof window.matchMedia;
    const view = renderRoutes(routes(), '/plain');
    await screen.findByTestId('page');
    now += 5000;
    await act(() => view.router.navigate('/streaming/netflix'));
    expect(screen.queryByTestId('shell-rail')).toBeNull();
  });

  it('on a phone the tab bar gives way, while the bottom inset stays for the mini player', async () => {
    phone = true;
    stubMedia();
    mockApp();
    const view = renderRoutes(routes(), '/plain');
    await screen.findByTestId('tab-bar');
    const inset = document.documentElement.style.getPropertyValue('--shell-bottom-inset');
    await act(() => view.router.navigate('/streaming/netflix'));
    await screen.findByTestId('takeover-page');
    expect(screen.queryByTestId('tab-bar')).toBeNull();
    expect(document.querySelector('[data-player-bar-spacer]')).not.toBeNull();
    expect(document.documentElement.style.getPropertyValue('--shell-bottom-inset')).toBe(inset);
  });

  it.each<[Theme, boolean, string]>([
    ['light', false, 'light'],
    ['dark', false, 'dark'],
    ['dark', true, 'dark'],
    ['system', false, 'dark'],
  ])('forces dark without OLED during a takeover, then restores the %s theme (OLED %s)', async (theme, oledBlack, resolved) => {
    useThemeStore.setState({ theme });
    useAppearanceStore.setState({ appearance: { ...useAppearanceStore.getState().appearance, oledBlack } });
    mockApp({ theme, oledBlack });
    const view = renderRoutes(routes(), '/plain');
    await screen.findByTestId('page');
    const html = document.documentElement;
    await waitFor(() => expect(html.dataset['theme']).toBe(resolved));
    expect('oled' in html.dataset).toBe(oledBlack);

    await act(() => view.router.navigate('/streaming/netflix'));
    await screen.findByTestId('takeover-page');
    expect(html.dataset['service']).toBe('netflix');
    expect(html.dataset['theme']).toBe('dark');
    expect('oled' in html.dataset).toBe(false);

    await act(() => view.router.navigate('/plain'));
    await screen.findByTestId('page');
    expect(html.dataset['service']).toBeUndefined();
    expect(html.dataset['theme']).toBe(resolved);
    expect('oled' in html.dataset).toBe(oledBlack);
  });

  it('remembers the page outside Streaming that Exit leads back to', async () => {
    mockApp();
    const view = renderRoutes(routes(), '/plain?tab=2');
    await screen.findByTestId('page');
    await waitFor(() => expect(streamingExitTarget()).toBe('/plain?tab=2'));
    await act(() => view.router.navigate('/streaming/netflix'));
    await screen.findByTestId('takeover-page');
    expect(streamingExitTarget()).toBe('/plain?tab=2');
  });
});

describe('the Streaming row', () => {
  const on = DEFAULT_SETTINGS.streaming;

  it('shows by the rule: page on and at least one service not hidden', () => {
    expect(streamingNavVisible(undefined, undefined)).toBeUndefined();
    expect(streamingNavVisible(on, undefined)).toBeUndefined();
    expect(streamingNavVisible({ ...on, enabled: false }, undefined)).toBe(false);
    expect(streamingNavVisible(on, [])).toBe(false);
    expect(streamingNavVisible(on, [summary('netflix')])).toBe(true);
    expect(streamingNavVisible({ ...on, hidden: ['netflix'] }, [summary('netflix')])).toBe(false);
    expect(streamingNavVisible({ ...on, hidden: ['netflix'] }, [summary('netflix'), summary('hulu')])).toBe(true);
  });

  const railTexts = () => [...within(screen.getByTestId('shell-rail')).getAllByRole('link')].map((a) => a.textContent?.trim());

  it('appears in the rail after Series once known, and is remembered for the next start', async () => {
    mockApp();
    renderRoutes(routes(), '/plain');
    await waitFor(() => expect(railTexts()).toContain('Streaming'), SLOW);
    const texts = railTexts();
    expect(texts.indexOf('Streaming')).toBe(texts.indexOf('Series') + 1);
    expect(localStorage.getItem('tsrust.streaming.navVisible')).toBe('1');
  });

  it('stays out while the page is off or every service is hidden', async () => {
    mockApp({ streaming: { ...on, hidden: ['netflix', 'hulu'] } });
    renderRoutes(routes(), '/plain');
    await waitFor(() => expect(localStorage.getItem('tsrust.streaming.navVisible')).toBe('0'), SLOW);
    expect(railTexts()).not.toContain('Streaming');
    cleanup();
    localStorage.clear();
    rpcMock.reset();
    mockApp({ streaming: { ...on, enabled: false } });
    renderRoutes(routes(), '/plain');
    await waitFor(() => expect(localStorage.getItem('tsrust.streaming.navVisible')).toBe('0'), SLOW);
    expect(railTexts()).not.toContain('Streaming');
    expect(rpcMock.calls.some((c) => c.cmd === 'services.list')).toBe(false);
  });

  it('holds the remembered answer while services.list is still out', async () => {
    localStorage.setItem('tsrust.streaming.navVisible', '1');
    mockApp({}, null);
    renderRoutes(routes(), '/plain');
    await screen.findByTestId('page', undefined, SLOW);
    expect(railTexts()).toContain('Streaming');
    cleanup();
    localStorage.clear();
    mockApp({}, null);
    renderRoutes(routes(), '/plain');
    await screen.findByTestId('page', undefined, SLOW);
    // Never known: hidden, so a first start does not grow a row.
    expect(railTexts()).not.toContain('Streaming');
  });

  it('is a tile in the phone More sheet', async () => {
    phone = true;
    stubMedia();
    mockApp();
    renderRoutes(routes(), '/plain');
    fireEvent.click(await screen.findByRole('button', { name: 'More' }, SLOW));
    const sheet = await screen.findByTestId('more-sheet', undefined, SLOW);
    await waitFor(() => expect(within(sheet).getByRole('link', { name: 'Streaming' })).toBeTruthy(), SLOW);
  });

  it('Alt+Shift+S opens Streaming while the row shows', async () => {
    mockApp();
    const view = renderRoutes(routes(), '/plain');
    await waitFor(() => expect(railTexts()).toContain('Streaming'), SLOW);
    fireEvent.keyDown(window, { key: 'S', code: 'KeyS', altKey: true, shiftKey: true });
    await waitFor(() => expect(view.router.state.location.pathname).toBe('/streaming'), SLOW);
  });

  it('Alt+Shift+S does nothing while the row is hidden', async () => {
    mockApp({ streaming: { ...on, enabled: false } });
    const view = renderRoutes(routes(), '/plain');
    await waitFor(() => expect(localStorage.getItem('tsrust.streaming.navVisible')).toBe('0'), SLOW);
    fireEvent.keyDown(window, { key: 'S', code: 'KeyS', altKey: true, shiftKey: true });
    expect(view.router.state.location.pathname).toBe('/plain');
  });
});

describe('the palette', () => {
  it('offers Streaming and one entry per visible service under its own group', async () => {
    mockApp({ streaming: { ...DEFAULT_SETTINGS.streaming, hidden: ['hulu'] } }, [summary('netflix'), summary('hulu'), summary('peacock')]);
    const view = renderRoutes(routes(), '/plain');
    await screen.findByTestId('page', undefined, SLOW);
    act(() => useShellStore.getState().setPaletteOpen(true));
    const dialog = await screen.findByRole('dialog', undefined, SLOW);
    await waitFor(() => expect(within(dialog).getByRole('option', { name: /^Streaming/ })).toBeTruthy(), SLOW);
    const field = within(dialog).getByRole('combobox');
    fireEvent.change(field, { target: { value: 'peacock' } });
    const option = await within(dialog).findByRole('option', { name: /Peacock/ }, SLOW);
    expect(within(dialog).queryByRole('option', { name: /Hulu/ })).toBeNull();
    fireEvent.click(option);
    await waitFor(() => expect(view.router.state.location.pathname).toBe('/streaming/peacock'), SLOW);
  });
});
