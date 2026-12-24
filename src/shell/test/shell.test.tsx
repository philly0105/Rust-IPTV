import { act, cleanup, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FavoriteEntry, PlaybackPosition, RecentEntry, VodItem } from '@/api/types';

import { installDomStubs, makeSource, Page, playerMock, renderRoutes, rpcMock, settings } from './harness';

// The whole shell renders here, with Home and its lazy overlays (palette, shortcut help): a cold
// first render under a loaded full-suite run can pass the 1 s default.
configure({ asyncUtilTimeout: 4000 });

/** Matches toast text in the visible stack, not its copy in the screen-reader live region. */
const VISIBLE_TOAST = { ignore: 'script, style, [data-toast-live] *' };

/**
 * The event bus: `handlers.get(type)` emits to every subscriber of that type, like the real
 * bus (the shell and the parental hook both listen to `import.progress` and `sources.changed`).
 */
const events = vi.hoisted(() => {
  const listeners = new Map<string, Set<(p: unknown) => void>>();
  const handlers = new Map<string, (p: unknown) => void>();
  const open = (type: string) => {
    const subs = new Set<(p: unknown) => void>();
    listeners.set(type, subs);
    handlers.set(type, (p) => [...subs].forEach((fn) => fn(p)));
    return subs;
  };
  return {
    handlers,
    subscribe(type: string, h: (p: unknown) => void): () => void {
      const subs = listeners.get(type) ?? open(type);
      subs.add(h);
      return () => {
        subs.delete(h);
        if (subs.size === 0 && listeners.get(type) === subs) {
          listeners.delete(type);
          handlers.delete(type);
        }
      };
    },
    clear(): void {
      listeners.clear();
      handlers.clear();
    },
  };
});

vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<typeof import('@/api/transport')>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  isDesktop: false,
}));
vi.mock('@/api/events', () => ({
  onAppEvent: (type: string, h: (p: unknown) => void) => events.subscribe(type, h),
  onAnyAppEvent: () => () => undefined,
  onConnectionState: () => () => undefined,
}));
/** What the mocked player store reports to F11 (L2-desktop-8), and its way out of the full window. */
const playerState = vi.hoisted(() => ({ source: null as unknown, mode: 'web', toggleFullscreen: () => {}, leaveFullWindow: async () => {} }));
vi.mock('@/features/player', () => ({
  usePlayerStore: { getState: () => playerState },
  playItem: (...a: unknown[]) => (playerMock.playItem as (...x: unknown[]) => Promise<void>)(...a),
  restorePlayback: async () => false,
  leaveFullWindow: () => playerState.leaveFullWindow(),
  PlayerDock: () => <div data-testid="player-dock" />,
  ExternalPlaybackFooter: () => null,
}));

const { ROUTE_ANNOUNCE_DELAY_MS, ShellLayout } = await import('../ShellLayout');
const { shellRoutes } = await import('../routes');
const { IMPORT_TOAST_HOLD_GRACE_MS } = await import('../effects');
const { useShortcut } = await import('../shortcuts');
const { useShell, useShellHeader, useShellStore } = await import('../store');
const { useEffect, useState } = await import('react');

/** A page that fills the context panel with two links. */
function PanelPage() {
  const shell = useShell();
  useEffect(() => {
    shell.setHeader({ title: 'Panel' });
    shell.setContextPanel(
      <div>
        <a href="#one">Panel link one</a>
        <a href="#two">Panel link two</a>
      </div>,
    );
  }, [shell]);
  return <Page>panel page</Page>;
}
const { useThemeStore } = await import('../theme');
const { useToastStore } = await import('@/ui');

function routes(searchPage = <Page>search page</Page>) {
  return [
    {
      path: '/',
      element: <ShellLayout />,
      children: [
        ...shellRoutes,
        { path: 'favorites', element: <Page>favorites page</Page> },
        { path: 'panel', element: <PanelPage /> },
        { path: 'recent', element: <Page>recent page</Page> },
        { path: 'search', element: searchPage },
        { path: 'sources', element: <Page>sources page</Page> },
        { path: 's/:sourceId/*', element: <Page>source page</Page> },
      ],
    },
  ];
}

const snapshot = (title: string, contentType: 'movie' | 'series' | 'live' = 'movie') => ({ title, contentType, posterUrl: undefined });

function baseHandlers(opts: { sources?: number } = {}) {
  rpcMock.reset();
  const h = rpcMock.handlers;
  const sources = Array.from({ length: opts.sources ?? 2 }, (_, i) => makeSource(`s${i + 1}`, { name: i === 0 ? 'Night Portal' : `Backup ${i}`, position: i }));
  h['settings.get'] = () => settings();
  h['settings.update'] = (a) => settings((a as { patch: object }).patch);
  h['sources.list'] = () => sources;
  // An empty My List: its rail stays out of the way (mylist tests cover it).
  h['watchlist.list'] = () => [];
  h['parental.status'] = () => ({ enabled: false, mode: 'hide', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
  h['positions.continueWatching'] = (): PlaybackPosition[] => [
    { ref: { sourceId: 's1', contentType: 'movie', itemId: '10' }, positionSeconds: 1800, durationSeconds: 5400, watched: false, updatedAt: '2026-10-10T20:00:00Z', snapshot: snapshot('The Long Signal') },
  ];
  h['favorites.list'] = (): FavoriteEntry[] => [
    { ref: { sourceId: 's1', contentType: 'live', itemId: '1' }, addedAt: '2026-10-01T00:00:00Z', position: 0, snapshot: snapshot('Harbor News', 'live') },
    { ref: { sourceId: 's1', contentType: 'series', itemId: '7' }, addedAt: '2026-10-01T00:00:00Z', position: 1, snapshot: snapshot('Quiet Coast', 'series') },
  ];
  h['recent.list'] = (): RecentEntry[] => [
    { ref: { sourceId: 's2', contentType: 'live', itemId: '3' }, viewedAt: '2026-10-11T08:00:00Z', snapshot: snapshot('Metro Sport', 'live') },
  ];
  h['catalog.recentlyAdded'] = (a) =>
    (a as { contentType: string }).contentType === 'movie'
      ? ([{ ref: { sourceId: 's1', contentType: 'movie', itemId: '99' }, title: 'Fresh Arrival', added: '2026-10-09T00:00:00Z', categoryId: 'c' }] satisfies VodItem[])
      : [];
  h['epg.nowNext'] = () => ({ 's1|live|1': { now: { channelId: 'x', start: '2026-10-11T08:00:00Z', end: '2026-10-11T09:00:00Z', title: 'Morning Bulletin' } } });
}

beforeAll(installDomStubs);
beforeEach(() => {
  baseHandlers();
  playerMock.playItem.mockClear();
  events.clear();
  useShellStore.setState({ paletteOpen: false, helpOpen: false, panelOpen: false, navPeek: false });
  useThemeStore.setState({ theme: 'dark' });
  useToastStore.setState({ toasts: [] });
  localStorage.clear();
});
afterEach(() => {
  cleanup();
});

const key = (k: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(window, { key: k, ...init });
/** The top bar's places. */
const places = () => screen.findByRole('navigation', { name: 'Main navigation' });
/** The sources are in: Live leads to one of them. */
const sourcesIn = async () => {
  const live = within(await places()).getByRole('link', { name: 'Live' });
  await waitFor(() => expect(live.getAttribute('href')).toMatch(/^\/s\//));
};

describe('ShellLayout', () => {
  it('renders the bar, the outlet and the player dock', async () => {
    renderRoutes(routes(), '/favorites');
    expect(await screen.findByText('favorites page')).toBeTruthy();
    await sourcesIn();
    expect(document.getElementById('main')!.contains(screen.getByText('favorites page'))).toBe(true);
    // L3-perf-ui-6: the player chunks wait PLAYER_PREFETCH_DELAY_MS past the first route, so the
    // dock is not there yet; the first press loads it at once.
    expect(screen.queryByTestId('player-dock')).toBeNull();
    fireEvent.pointerDown(window);
    expect(await screen.findByTestId('player-dock')).toBeTruthy();
  });

  it('startup redirect sends / to the dashboard, or lastRoute when restoring', async () => {
    const first = renderRoutes(routes(), '/');
    await waitFor(() => expect(first.router.state.location.pathname).toBe('/dashboard'));
    cleanup();

    rpcMock.handlers['settings.get'] = () => settings({ startupBehavior: 'restore-last-view', lastRoute: '/recent' });
    const second = renderRoutes(routes(), '/');
    await waitFor(() => expect(second.router.state.location.pathname).toBe('/recent'));
  });

  it('mod+k opens the palette and running a command navigates', async () => {
    const { router } = renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    key('k', { ctrlKey: true });
    const palette = await screen.findByTestId('command-palette');
    const input = within(palette).getByPlaceholderText('Type a command or search');
    fireEvent.change(input, { target: { value: 'recently watched' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(router.state.location.pathname).toBe('/recent'));
    expect(screen.queryByTestId('command-palette')).toBeNull();
  });

  it('mod+f focuses the search field even when the search page mounts late (lazy chunk)', async () => {
    function LateSearchPage() {
      const [ready, setReady] = useState(false);
      useEffect(() => {
        const id = setTimeout(() => setReady(true), 300);
        return () => clearTimeout(id);
      }, []);
      return ready ? <input data-page-search="" aria-label="late search" /> : <Page>loading search</Page>;
    }
    const { router } = renderRoutes(routes(<LateSearchPage />), '/favorites');
    await screen.findByText('favorites page');
    key('f', { ctrlKey: true });
    await waitFor(() => expect(router.state.location.pathname).toBe('/search'));
    const field = await screen.findByLabelText('late search');
    await waitFor(() => expect(document.activeElement).toBe(field));
  });

  it('Ctrl+F and Ctrl+K do nothing over a dialog or in a text field; in a browser Ctrl+R stays the reload key (SH-ctrl-r-browser)', async () => {
    const { router } = renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    const dialog = document.createElement('div');
    dialog.setAttribute('aria-modal', 'true');
    const field = document.createElement('input');
    dialog.appendChild(field);
    document.body.appendChild(dialog);
    try {
      field.focus();
      expect(fireEvent.keyDown(field, { key: 'f', code: 'KeyF', ctrlKey: true })).toBe(false);
      fireEvent.keyDown(field, { key: 'k', code: 'KeyK', ctrlKey: true });
      expect(useShellStore.getState().paletteOpen).toBe(false);
      // Not claimed: the browser reloads, as the user asked.
      expect(fireEvent.keyDown(field, { key: 'r', code: 'KeyR', ctrlKey: true })).toBe(true);
    } finally {
      dialog.remove();
    }

    // Nor on the page: Ctrl+R never leaves for Recently watched in a browser.
    expect(fireEvent.keyDown(window, { key: 'r', code: 'KeyR', ctrlKey: true })).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(router.state.location.pathname).toBe('/favorites');
    // The palette still leads there, with no Ctrl+R hint on the row.
    act(() => useShellStore.getState().setPaletteOpen(true));
    const palette = await screen.findByTestId('command-palette');
    fireEvent.change(within(palette).getByPlaceholderText('Type a command or search'), { target: { value: 'recently watched' } });
    const row = await within(palette).findByText('Recently watched');
    expect(row.closest('[cmdk-item]')!.querySelector('kbd')).toBeNull();
  });

  it('mod+k toggles the palette closed from inside its input, and Escape still closes it', async () => {
    renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    key('k', { ctrlKey: true });
    const palette = await screen.findByTestId('command-palette');
    const input = within(palette).getByPlaceholderText('Type a command or search');
    await waitFor(() => expect(document.activeElement).toBe(input));
    fireEvent.keyDown(input, { key: 'k', ctrlKey: true });
    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull());
    expect(useShellStore.getState().paletteOpen).toBe(false);

    key('k', { ctrlKey: true });
    const again = await screen.findByTestId('command-palette');
    fireEvent.keyDown(within(again).getByPlaceholderText('Type a command or search'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull());
  });

  it('shell landmarks are unique, and the page has its one heading of the first level', async () => {
    renderRoutes(routes(), '/dashboard');
    await screen.findByTestId('dashboard');
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(screen.getAllByRole('banner')).toHaveLength(1);
    expect(screen.getAllByRole('navigation', { name: 'Main navigation' })).toHaveLength(1);
    const h1s = screen.getAllByRole('heading', { level: 1 });
    expect(h1s).toHaveLength(1);
    expect(h1s[0]!.textContent).toBe('Home');
    await waitFor(() => expect(document.title).toBe('Home · Tsrust IPTV'));

    // A dialog's title row and footer add no banner/contentinfo landmarks.
    act(() => useShellStore.getState().setPaletteOpen(true));
    await screen.findByTestId('command-palette');
    expect(screen.getAllByRole('banner')).toHaveLength(1);
    expect(screen.queryAllByRole('contentinfo')).toHaveLength(0);
  });

  it('palette offers a search fallback for free text', async () => {
    const { router } = renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    act(() => useShellStore.getState().setPaletteOpen(true));
    const palette = await screen.findByTestId('command-palette');
    const input = within(palette).getByPlaceholderText('Type a command or search');
    fireEvent.change(input, { target: { value: 'zzqx nothing' } });
    // Nothing else matches: one quiet line says so, just above the search row (not a tall block),
    // once the library and the guide have answered; until then it says they are still searching.
    const empty = await within(palette).findByTestId('palette-empty');
    await waitFor(() => expect(empty.textContent).toBe('Nothing found'));
    expect(empty.className).not.toMatch(/\bpy-10\b/);
    fireEvent.click(await within(palette).findByText('See all results for "zzqx nothing"'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/search'));
    expect(router.state.location.search).toBe('?q=zzqx%20nothing');
  });

  it('? opens the shortcut overlay grouped by area, and escape closes it', async () => {
    renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    key('?', { shiftKey: true });
    const overlay = await screen.findByTestId('shortcut-overlay');
    expect(within(overlay).getByText('Everywhere')).toBeTruthy();
    expect(within(overlay).getByText('Playback')).toBeTruthy();
    expect(overlay.querySelector('[data-combo="mod+k"]')).toBeTruthy();
    fireEvent.change(within(overlay).getByRole('searchbox', { name: 'Filter shortcuts' }), { target: { value: 'volume' } });
    expect(within(overlay).getByText('Volume up')).toBeTruthy();
    expect(within(overlay).queryByText('Search everything, or run a command')).toBeNull();
    // First Escape clears the filter, the second closes the overlay.
    fireEvent.keyDown(document.activeElement ?? window, { key: 'Escape' });
    expect(within(overlay).getByText('Search everything, or run a command')).toBeTruthy();
    fireEvent.keyDown(document.activeElement ?? window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('shortcut-overlay')).toBeNull());
  });

  it('the palette switches the theme and persists it through settings.update', async () => {
    renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    await waitFor(() => expect(document.documentElement.dataset['theme']).toBe('dark'));
    act(() => useShellStore.getState().setPaletteOpen(true));
    fireEvent.click(await within(await screen.findByTestId('command-palette')).findByRole('option', { name: /Switch to light theme/ }));
    await waitFor(() => expect(document.documentElement.dataset['theme']).toBe('light'));
    await waitFor(() =>
      expect(rpcMock.calls.some((c) => c.cmd === 'settings.update' && (c.args as { patch: { theme?: string } }).patch.theme === 'light')).toBe(true),
    );
  });

  it('deeplink.open navigates to the add-source flow', async () => {
    const { router } = renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    await waitFor(() => expect(events.handlers.has('deeplink.open')).toBe(true));
    act(() => events.handlers.get('deeplink.open')!({ urls: ['iptv://add?url=http%3A%2F%2Fexample.test%2Flist.m3u'] }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/sources'));
    expect(new URLSearchParams(router.state.location.search).get('add')).toBe('http://example.test/list.m3u');
  });

  it('import.progress shows one updating toast per source', async () => {
    renderRoutes(routes(), '/favorites');
    await sourcesIn();
    await waitFor(() => expect(events.handlers.has('import.progress')).toBe(true));
    const emit = events.handlers.get('import.progress')!;
    // Every run opens with `connecting`, before its first request.
    act(() => emit({ sourceId: 's1', phase: 'connecting', done: 0 }));
    expect(await screen.findByText('Importing Night Portal')).toBeTruthy();
    expect(screen.getByText('Starting…')).toBeTruthy();
    act(() => emit({ sourceId: 's1', phase: 'parsing', done: 50, total: 200 }));
    expect(await screen.findByText('Reading the playlist: 50 of 200')).toBeTruthy();
    act(() => emit({ sourceId: 's1', phase: 'done', done: 200 }));
    expect(await screen.findByText('Night Portal is ready')).toBeTruthy();
    expect(screen.queryByText('Importing Night Portal')).toBeNull();
  });

  it('import.progress does not toast progress or done on the Sources page (no duplicate of its own toast)', async () => {
    useToastStore.setState({ toasts: [] });
    const { router } = renderRoutes(routes(), '/favorites');
    await sourcesIn();
    await waitFor(() => expect(events.handlers.has('import.progress')).toBe(true));
    // Started elsewhere: the shell shows progress.
    act(() => events.handlers.get('import.progress')!({ sourceId: 's1', phase: 'parsing', done: 50, total: 200 }));
    expect(await screen.findByText('Importing Night Portal')).toBeTruthy();

    // On Sources the page owns progress and success: the stale toast goes, done adds nothing.
    await act(() => router.navigate('/sources'));
    await screen.findByText('sources page');
    act(() => events.handlers.get('import.progress')!({ sourceId: 's1', phase: 'saving', done: 150, total: 200 }));
    await waitFor(() => expect(screen.queryByText('Importing Night Portal')).toBeNull());
    act(() => events.handlers.get('import.progress')!({ sourceId: 's1', phase: 'done', done: 200 }));
    expect(screen.queryByText('Night Portal is ready')).toBeNull();
    expect(useToastStore.getState().toasts.some((t) => t.id === 'import-s1')).toBe(false);

    // Errors still surface on Sources, without the redundant "open Sources" action.
    act(() => events.handlers.get('import.progress')!({ sourceId: 's2', phase: 'error', done: 0, message: 'HTTP 503' }));
    const err = useToastStore.getState().toasts.find((t) => t.id === 'import-s2');
    expect(err?.variant).toBe('error');
    expect(err?.action).toBeUndefined();

    // Back elsewhere (background refresh), done toasts again.
    await act(() => router.navigate('/favorites'));
    await screen.findByText('favorites page');
    act(() => events.handlers.get('import.progress')!({ sourceId: 's1', phase: 'done', done: 200 }));
    expect(await screen.findByText('Night Portal is ready')).toBeTruthy();
  });

  it('import errors toast a translated summary, and stay quiet while the Add Source dialog shows them', async () => {
    useToastStore.setState({ toasts: [] });
    renderRoutes(routes(), '/favorites');
    await sourcesIn();
    await waitFor(() => expect(events.handlers.has('import.progress')).toBe(true));
    const emit = events.handlers.get('import.progress')!;

    act(() => emit({ sourceId: 's1', phase: 'error', done: 0, message: 'error sending request for url (http://127.0.0.1:7399/x.m3u)' }));
    const err = useToastStore.getState().toasts.find((t) => t.id === 'import-s1');
    expect(err?.title).toBe("Night Portal didn't import");
    expect(err?.description).toBe("Couldn't reach the server. Check the source URL and sign-in details, then refresh it.");
    expect(String(err?.description)).not.toContain('error sending request');

    // Unknown (just-created) source: the generic name, never a blank one.
    act(() => emit({ sourceId: 'new-one', phase: 'error', done: 0, message: 'boom' }));
    expect(useToastStore.getState().toasts.find((t) => t.id === 'import-new-one')?.title).toBe("This source didn't import");

    // The open Add Source dialog claims the source it created: no second error surface.
    const { claimImportErrors } = await import('@/features/sources/lib/errors');
    const release = claimImportErrors((id) => id === 'claimed');
    act(() => emit({ sourceId: 'claimed', phase: 'error', done: 0, message: 'HTTP 404 not found' }));
    expect(useToastStore.getState().toasts.some((t) => t.id === 'import-claimed')).toBe(false);
    release();
    act(() => emit({ sourceId: 'claimed', phase: 'error', done: 0, message: 'HTTP 404 not found' }));
    expect(useToastStore.getState().toasts.find((t) => t.id === 'import-claimed')?.description).toMatch(/^The address wasn't found on the server\./);
  });
});

describe('ContextPanel drawer (below 1440 px)', () => {
  it('is a modal dialog that traps focus, and the toggle exposes aria-expanded', async () => {
    renderRoutes(routes(), '/panel');
    await screen.findByText('panel page');
    const toggle = await screen.findByTestId('panel-toggle');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-haspopup')).toBe('dialog');
    expect(toggle.hasAttribute('aria-pressed')).toBe(false);
    toggle.focus();
    fireEvent.click(toggle);

    const drawer = await screen.findByRole('dialog', { name: 'Details' });
    expect(drawer.getAttribute('aria-modal')).toBe('true');
    expect(drawer.getAttribute('data-testid')).toBe('context-panel');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(within(drawer).getByText('Panel link one'));

    // Tab past the last link wraps inside the drawer instead of reaching the page behind the scrim.
    const last = within(drawer).getByText('Panel link two');
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(drawer.contains(document.activeElement)).toBe(true);

    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Details' })).toBeNull());
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(toggle);
  });
});

describe('route announcements and the skip link', () => {
  function Titled({ title, children }: { title: string; children?: React.ReactNode }) {
    useShellHeader({ title }, [title]);
    return <Page>{children}</Page>;
  }
  const titledRoutes = () => [
    {
      path: '/',
      element: <ShellLayout />,
      children: [
        { path: 'favorites', element: <Titled title="Favorites">favorites page</Titled> },
        {
          path: 'settings',
          element: (
            <Titled title="Settings">
              <a href="/settings/player">section nav</a>
              <div data-skip-target="first">
                <label>
                  Language
                  <select defaultValue="en">
                    <option value="en">English</option>
                  </select>
                </label>
                <button type="button" tabIndex={0}>
                  later segment
                </button>
              </div>
            </Titled>
          ),
        },
        {
          path: 'recent',
          element: (
            <Titled title="Recently watched">
              <div data-skip-target="" tabIndex={-1}>
                <button type="button" tabIndex={-1}>
                  first row
                </button>
                <button type="button" tabIndex={0}>
                  current row
                </button>
              </div>
            </Titled>
          ),
        },
      ],
    },
  ];
  const settle = () => act(() => new Promise((r) => setTimeout(r, ROUTE_ANNOUNCE_DELAY_MS + 50)));

  it('names the page a link opened, but not the first page or a page Back returned to', async () => {
    const { router } = renderRoutes(titledRoutes(), '/favorites');
    await screen.findByText('favorites page');
    const region = document.querySelector('[data-route-announcer]')!;
    expect(region.getAttribute('aria-live')).toBe('polite');
    await settle();
    expect(region.textContent).toBe('');
    await act(() => router.navigate('/recent'));
    await waitFor(() => expect(region.textContent).toBe('Recently watched'));
    // Focus stays where it was: the announcement does the telling.
    await act(() => router.navigate(-1));
    await screen.findByText('favorites page');
    await settle();
    expect(region.textContent).toBe('');
  });

  it("the skip link lands on the item of the page's marked target that takes Tab, and adds no history entry", async () => {
    const { router } = renderRoutes(titledRoutes(), '/recent');
    await screen.findByText('current row');
    fireEvent.click(screen.getByRole('link', { name: 'Skip to content' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'current row' }));
    expect(router.state.location.hash).toBe('');
  });

  it('a region of plain controls hands the skip link its first control', async () => {
    renderRoutes(titledRoutes(), '/settings');
    await screen.findByText('later segment');
    fireEvent.click(screen.getByRole('link', { name: 'Skip to content' }));
    expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Language' }));
  });

  it('without a marked target the skip link focuses main', async () => {
    renderRoutes(titledRoutes(), '/favorites');
    await screen.findByText('favorites page');
    fireEvent.click(screen.getByRole('link', { name: 'Skip to content' }));
    expect(document.activeElement).toBe(document.getElementById('main'));
  });
});

describe('the first run', () => {
  // The add dialog keeps the import toasts back for a moment after it has gone (holdImportToasts):
  // on a fast machine the import tests further down began inside that moment.
  afterAll(() => new Promise((r) => setTimeout(r, IMPORT_TOAST_HOLD_GRACE_MS + 50)));

  it('first run welcomes with one box for what the provider sent and the backup link, and adds a source right on Home (SH-welcome-generic)', async () => {
    baseHandlers({ sources: 0 });
    const { router } = renderRoutes(routes(), '/dashboard');
    const welcome = await screen.findByTestId('dashboard-welcome', {}, { timeout: 3000 });
    expect(within(welcome).getByRole('heading', { name: 'Welcome to Tsrust IPTV' })).toBeTruthy();
    expect(within(welcome).getByRole('textbox', { name: 'What your provider sent you' })).toBeTruthy();
    expect(within(welcome).getByRole('link', { name: 'Import a backup' }).getAttribute('href')).toBe('/settings/backup');
    // The browser build keeps its logins on the server, said once: the box's line, with no second
    // privacy sentence of the welcome's own under it.
    expect(within(welcome).getByText(/kept on the server that runs this app/)).toBeTruthy();
    expect(within(welcome).queryByText(/stay on your Tsrust server/)).toBeNull();

    // The details by hand open the add dialog here, with the kinds as its tabs; cancelling stays on
    // Home (SH-cancel-returns).
    fireEvent.click(within(welcome).getByRole('button', { name: 'Enter the details myself' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a source' }, { timeout: 3000 });
    expect(within(within(dialog).getByRole('tablist', { name: 'Source type' })).getAllByRole('tab')).toHaveLength(3);
    expect(router.state.location.pathname).toBe('/dashboard');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add a source' })).toBeNull());
    expect(router.state.location.pathname).toBe('/dashboard');
    expect(screen.getByTestId('dashboard-welcome')).toBeTruthy();
  });

  it("the first source added from the welcome opens on its channels, and the dialog outlasts the core's early 'added' news (SS-6)", async () => {
    baseHandlers({ sources: 0 });
    const { queryClient } = await import('@/api/query');
    let finishImport: (s: unknown) => void = () => {};
    rpcMock.handlers['sources.add'] = () => new Promise((resolve) => (finishImport = resolve));
    const added = makeSource('new', { kind: 'm3u', name: 'Sample', channelCount: 12, movieCount: 0 });
    const { router } = renderRoutes(routes(), '/dashboard');
    fireEvent.click(await screen.findByRole('button', { name: 'Enter the details myself' }, { timeout: 3000 }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a source' }, { timeout: 3000 });
    fireEvent.click(within(dialog).getByRole('tab', { name: 'M3U playlist' }));
    const type = (label: RegExp, value: string) => fireEvent.change(within(dialog).getByLabelText(label, { selector: 'input,textarea' }), { target: { value } });
    type(/^Name/, 'Sample');
    type(/^Playlist URL/, 'lists.example.com/tv.m3u');
    fireEvent.click(within(dialog).getByTestId('add-source-submit'));
    await waitFor(() => expect(rpcMock.calls.some((c) => c.cmd === 'sources.add')).toBe(true));

    // The core says sources.changed (added) before the import runs: sources.list now has the source.
    rpcMock.handlers['sources.list'] = () => [added];
    // Resolves once the new list has come in, so Home has had it too.
    await act(() => queryClient.invalidateQueries({ queryKey: ['sources.list'] }));
    // The welcome, and the dialog showing the import, stay until the import ends.
    expect(screen.getByRole('dialog', { name: 'Add a source' })).toBeTruthy();
    expect(screen.getByTestId('dashboard-welcome')).toBeTruthy();

    await act(async () => finishImport(added));
    await waitFor(() => expect(router.state.location.pathname).toBe('/s/new/live'));
  });
});

describe('keyboard reach (theme, toasts, outlet)', () => {
  it('mod+shift+l flips the theme and persists it', async () => {
    renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    key('L', { code: 'KeyL', ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(document.documentElement.dataset['theme']).toBe('light'));
    expect(useThemeStore.getState().theme).toBe('light');
    await waitFor(() => expect(rpcMock.calls.some((c) => c.cmd === 'settings.update' && JSON.stringify(c.args).includes('"theme":"light"'))).toBe(true));
    // Back to what the OS shows (dark here) is Match system again, not a fixed Dark.
    key('L', { code: 'KeyL', ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(useThemeStore.getState().theme).toBe('system'));
    expect(document.documentElement.dataset['theme']).toBe('dark');
  });

  it('F8 jumps into the toast stack, Escape dismisses and returns focus', async () => {
    const { toast } = await import('@/ui');
    renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    const origin = within(await places()).getByRole('link', { name: 'Home' });
    origin.focus();
    act(() => {
      toast({ id: 'a', title: 'First', duration: 0 });
      toast({ id: 'b', title: 'Second', duration: 0, action: { label: 'Open', onClick: () => {} } });
    });
    const second = await screen.findByText('Second', VISIBLE_TOAST);
    key('F8');
    expect(document.activeElement?.textContent).toBe('Open');

    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement?.closest('[data-toast-id]')?.getAttribute('data-toast-id')).toBe('a');

    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByText('First', VISIBLE_TOAST)).toBeNull());
    // Focus moved to the surviving toast, not <body>.
    expect(document.activeElement?.closest('[data-toast-id]')?.getAttribute('data-toast-id')).toBe('b');
    expect(second.isConnected).toBe(true);

    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByText('Second', VISIBLE_TOAST)).toBeNull());
    expect(document.activeElement).toBe(origin);
  });

  it('F8 does nothing harmful with no toasts', async () => {
    renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    const before = document.activeElement;
    key('F8');
    expect(document.activeElement).toBe(before);
  });

  it('keeps focus off <body> when a focused toast is dismissed from code', async () => {
    const { toast, dismissToast } = await import('@/ui');
    renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    act(() => void toast({ id: 'solo', title: 'Solo', duration: 0 }));
    await screen.findByText('Solo', VISIBLE_TOAST);
    key('F8');
    expect(document.activeElement?.closest('[data-toast-id]')).toBeTruthy();
    act(() => dismissToast('solo'));
    expect(document.activeElement).not.toBe(document.body);
  });

  it('gives the outlet a bounded flex column for virtualized pages', async () => {
    renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    const main = document.getElementById('main')!;
    for (const c of ['flex', 'flex-col', 'flex-1', 'min-h-0', 'overflow-y-auto']) expect(main.classList).toContain(c);
    for (const c of ['flex', 'min-h-0', 'flex-1']) expect(main.parentElement!.classList).toContain(c);
    const column = main.parentElement!.parentElement!;
    expect(column).toBe(screen.getByTestId('shell'));
    for (const c of ['flex', 'flex-col', 'min-h-0', 'h-dvh', 'overflow-hidden']) expect(column.classList).toContain(c);
    // The bar floats over it: the page starts below the bar, and so does what it scrolls to.
    for (const c of ['pt-(--top-bar)', 'scroll-pt-[calc(var(--top-bar)+0.75rem)]']) expect(main.classList).toContain(c);
  });

  it('lists the theme and notification shortcuts in the overlay', async () => {
    renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    act(() => useShellStore.getState().setHelpOpen(true));
    const overlay = await screen.findByTestId('shortcut-overlay');
    expect(overlay.querySelector('[data-combo="mod+shift+l"]')).toBeTruthy();
    expect(overlay.querySelector('[data-combo="f8"]')).toBeTruthy();
    expect(within(overlay).getByRole('region', { name: 'Shortcut list' }).tabIndex).toBe(0);
  });
});

describe('polish pass (B7)', () => {
  it('when the sources do not load, the places stay and lead to the Sources page, and come back with them', async () => {
    let fail = true;
    const ok = rpcMock.handlers['sources.list']!;
    rpcMock.handlers['sources.list'] = (a) => {
      if (fail) throw new Error('boom');
      return ok(a);
    };
    renderRoutes(routes(), '/favorites');
    const nav = await places();
    await waitFor(() => expect(rpcMock.calls.some((c) => c.cmd === 'sources.list')).toBe(true));
    const live = within(nav).getByRole('link', { name: 'Live' });
    // That page shows the error and its Try again. Not known is not none: nothing steps back.
    expect(live.getAttribute('href')).toBe('/sources?for=live');
    expect(live.className).not.toContain('text-fg-subtle');
    expect(within(nav).getAllByRole('link')).toHaveLength(8);
    fail = false;
    await act(async () => (await import('@/api/query')).queryClient.invalidateQueries({ queryKey: ['sources.list'] }));
    await waitFor(() => expect(live.getAttribute('href')).toBe('/s/s1/live'));
  });

  it('palette matches titles and keywords, not internal ids', async () => {
    const { paletteFilter } = await import('../CommandPalette');
    const sep = '\u001f';
    expect(paletteFilter(`Favorites${sep}nav.favorites`, 'nav')).toBe(0);
    expect(paletteFilter(`Favorites${sep}nav.favorites`, 'fav')).toBeGreaterThan(0);
    expect(paletteFilter(`Home${sep}nav.dashboard`, 'home')).toBeGreaterThan(0);
    expect(paletteFilter(`Add source${sep}nav.addSource`, 'm3u', ['playlist', 'm3u'])).toBeGreaterThan(0);
  });

  it('palette shows the empty state with a search fallback for unmatched text', async () => {
    renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    act(() => useShellStore.getState().setPaletteOpen(true));
    const palette = await screen.findByTestId('command-palette');
    fireEvent.change(within(palette).getByPlaceholderText('Type a command or search'), { target: { value: 'navx' } });
    expect(await within(palette).findByText('See all results for "navx"')).toBeTruthy();
    expect(within(palette).queryByText('Favorites')).toBeNull();
  });

  it('palette reaches every settings section and the Scheduled page', async () => {
    const { SETTINGS_SECTIONS } = await import('../CommandPalette');
    const { SECTION_IDS } = await import('@/features/settings/sections/types');
    expect([...SETTINGS_SECTIONS]).toEqual([...SECTION_IDS]);
    renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    act(() => useShellStore.getState().setPaletteOpen(true));
    const palette = await screen.findByTestId('command-palette');
    const input = within(palette).getByPlaceholderText('Type a command or search');
    fireEvent.change(input, { target: { value: 'recording' } });
    // The section, and as their detail the single settings it holds ("Recordings folder").
    expect((await within(palette).findAllByText('Settings: Recording and reminders')).length).toBeGreaterThan(0);
    fireEvent.change(input, { target: { value: 'scheduled' } });
    expect(await within(palette).findByText('Scheduled')).toBeTruthy();
  });

  it('overlay lists captions and channel zap, with labelled sections', async () => {
    renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    act(() => useShellStore.getState().setHelpOpen(true));
    const overlay = await screen.findByTestId('shortcut-overlay');
    for (const combo of ['c', 'pageup', 'pagedown', 'mod+b', 'digit']) expect(overlay.querySelector(`[data-combo="${combo}"]`), combo).toBeTruthy();
    // Ctrl+F and "/" are one rule everywhere (this page's search, or everything): one row.
    const searchRow = [...overlay.querySelectorAll('[data-combos]')].find((el) => el.getAttribute('data-combos')!.split(' ').includes('/'));
    expect(searchRow?.getAttribute('data-combos')!.split(' ')).toContain('mod+f');
    expect(within(overlay).getByText('Back 10 seconds')).toBeTruthy();
    expect(within(overlay).getByText('Exit picture in picture')).toBeTruthy();
    // Enter and Down do the same there: one row with both keys.
    const toList = within(overlay).getAllByText('In the search box: move to the list');
    expect(toList).toHaveLength(1);
    expect(toList[0]!.closest('[data-combos]')!.getAttribute('data-combos')).toBe('enter arrowdown');
    for (const section of overlay.querySelectorAll('section')) {
      const ids = section.getAttribute('aria-labelledby')!.split(/\s+/);
      expect(ids).toHaveLength(1);
      expect(document.getElementById(ids[0]!)?.textContent).toBeTruthy();
    }
    expect(within(overlay).getByRole('region', { name: 'Live TV' })).toBeTruthy();
  });
});

describe('startup without layout jumps (B7, SH-hero-skeleton-flash)', () => {
  it('the pending startup frame is a neutral line on the page gutter, not a hero that may never come', async () => {
    rpcMock.handlers['settings.get'] = () => new Promise(() => {});
    renderRoutes([{ path: '/', element: <StartupOnly /> }], '/');
    const pending = await screen.findByTestId('startup-pending');
    expect(pending.querySelector('[data-testid="hero-skeleton"]')).toBeNull();
    expect(pending.className).toContain('px-(--page-gutter)');
    expect(pending.getAttribute('aria-busy')).toBe('true');
  });
});

function StartupOnly() {
  const { StartupRedirect } = startupModule;
  return <StartupRedirect />;
}
const startupModule = await import('../StartupRedirect');

describe('B7 shell fixes', () => {
  it('digit zap accepts Shift so AZERTY number rows work', async () => {
    const { matches, parseCombo } = await import('../shortcuts');
    const p = parseCombo('digit');
    expect(matches(p, new KeyboardEvent('keydown', { key: '7', code: 'Digit7', shiftKey: true }))).toBe(true);
    // Shift+7 on QWERTY is "&": still not a digit.
    expect(matches(p, new KeyboardEvent('keydown', { key: '&', code: 'Digit7', shiftKey: true }))).toBe(false);
    expect(matches(p, new KeyboardEvent('keydown', { key: '7', ctrlKey: true }))).toBe(false);
  });

  it('an older theme reply arriving last does not undo the newer choice', async () => {
    const { persistTheme } = await import('../theme');
    const { queryClient, rpcKey } = await import('@/api/query');
    queryClient.setQueryData(rpcKey('settings.get'), settings({ theme: 'dark' }));
    const pending: { theme: string; resolve: (s: unknown) => void }[] = [];
    rpcMock.handlers['settings.update'] = (a) =>
      new Promise((resolve) => pending.push({ theme: (a as { patch: { theme: string } }).patch.theme, resolve }));
    const first = persistTheme('light');
    const second = persistTheme('dark');
    await waitFor(() => expect(pending).toHaveLength(2));
    pending[1]!.resolve(settings({ theme: 'dark' }));
    await second;
    pending[0]!.resolve(settings({ theme: 'light' }));
    await first;
    expect(queryClient.getQueryData<{ theme: string }>(rpcKey('settings.get'))?.theme).toBe('dark');
    expect(useThemeStore.getState().theme).toBe('dark');
  });

  it('saves the last screen at once when the window hides inside the debounce', async () => {
    renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    await waitFor(() => expect(rpcMock.calls.some((c) => c.cmd === 'settings.get')).toBe(true));
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(rpcMock.calls.some((c) => c.cmd === 'settings.update')).toBe(false);
    act(() => void window.dispatchEvent(new Event('pagehide')));
    expect(rpcMock.calls.some((c) => c.cmd === 'settings.update' && JSON.stringify(c.args).includes('"lastRoute":"/favorites"'))).toBe(true);
  });
  it('a cancelled import replaces the progress toast with a short notice that times out', async () => {
    renderRoutes(routes(), '/favorites');
    await sourcesIn();
    await waitFor(() => expect(events.handlers.has('import.progress')).toBe(true));
    const emit = events.handlers.get('import.progress')!;
    act(() => emit({ sourceId: 's1', phase: 'parsing', done: 50, total: 200 }));
    expect(await screen.findByText('Importing Night Portal', VISIBLE_TOAST)).toBeTruthy();
    act(() => emit({ sourceId: 's1', phase: 'cancelled', done: 50 }));
    expect(await screen.findByText('Import of Night Portal cancelled', VISIBLE_TOAST)).toBeTruthy();
    const rec = useToastStore.getState().toasts.find((t) => t.id === 'import-s1')!;
    expect(rec.progress).toBeUndefined();
    expect(rec.duration).toBeGreaterThan(0);
  });

  it('passes the classified error code to the import summary', async () => {
    renderRoutes(routes(), '/favorites');
    await sourcesIn();
    await waitFor(() => expect(events.handlers.has('import.progress')).toBe(true));
    const { importSummaryKey } = await import('@/features/sources/lib/errors');
    const { default: i18n } = await import('i18next');
    act(() => events.handlers.get('import.progress')!({ sourceId: 's1', phase: 'error', done: 0, message: 'something odd', code: 'auth' }));
    const expected = i18n.t(`sources:${importSummaryKey('something odd', 'auth')}`);
    await waitFor(() =>
      expect(String(useToastStore.getState().toasts.find((t) => t.id === 'import-s1')?.description)).toContain(expected),
    );
  });

  it('sources waiting out their delete-undo window leave the bar and the palette (Home: homePage.test.tsx)', async () => {
    const { usePendingRemovals } = await import('@/features/sources/lib/pendingRemoval');
    localStorage.setItem('tsrust.lastSource', 's2');
    act(() => usePendingRemovals.setState({ ids: new Set(['s2']) }));
    try {
      renderRoutes(routes(), '/favorites');
      const live = within(await places()).getByRole('link', { name: 'Live' });
      await waitFor(() => expect(live.getAttribute('href')).toBe('/s/s1/live'));
      act(() => useShellStore.getState().setPaletteOpen(true));
      const palette = await screen.findByTestId('command-palette');
      const input = within(palette).getByPlaceholderText('Type a command or search');
      fireEvent.change(input, { target: { value: 'backup 1' } });
      expect(await within(palette).findByText('See all results for "backup 1"')).toBeTruthy();
      expect(within(palette).queryByRole('option', { name: /^Backup 1:/ })).toBeNull();
      act(() => usePendingRemovals.setState({ ids: new Set() }));
      expect((await within(palette).findAllByRole('option', { name: /^Backup 1:/ })).length).toBeGreaterThan(0);
      expect(live.getAttribute('href')).toBe('/s/s2/live');
    } finally {
      act(() => usePendingRemovals.setState({ ids: new Set() }));
    }
  });
});


describe('B7 review round 1', () => {
  it('palette ranks a source named for the query above a keyword-only command', async () => {
    const { paletteFilter } = await import('../CommandPalette');
    const sep = '\u0000';
    const named = paletteFilter(`Mock Xtream: Live TV${sep}source.m.live`, 'xtream', ['Mock Xtream', 'xtream', 'live']);
    const keywordOnly = paletteFilter(`Add source${sep}nav.addSource`, 'xtream', ['playlist', 'm3u', 'xtream']);
    expect(keywordOnly).toBeGreaterThan(0);
    expect(named).toBeGreaterThan(keywordOnly);

    rpcMock.handlers['sources.list'] = () => [makeSource('m', { name: 'Mock Xtream' })];
    renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    // Sources loaded before the palette filters.
    await sourcesIn();
    key('k', { ctrlKey: true });
    const palette = await screen.findByTestId('command-palette');
    fireEvent.change(within(palette).getByPlaceholderText('Type a command or search'), { target: { value: 'xtream' } });
    await waitFor(() => {
      const first = palette.querySelector('[cmdk-item]');
      expect(first?.textContent).toContain('Mock Xtream');
      expect(first?.getAttribute('data-selected')).toBe('true');
    });
  });

  it('a place presses darker, and gives a little under the finger where motion is welcome', async () => {
    renderRoutes(routes(), '/favorites');
    const link = within(await places()).getByRole('link', { name: 'Guide' });
    expect(link.className).toContain('active:bg-active');
    expect(link.className).toContain('motion-safe:active:scale-');
  });

});

describe('B7 review round 2', () => {
  it('typing in the palette scrolls the list back to the selected top result', async () => {
    renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    key('k', { ctrlKey: true });
    const palette = await screen.findByTestId('command-palette');
    const list = palette.querySelector<HTMLElement>('[cmdk-list]')!;
    // jsdom has no layout, so give the list a scroll position it keeps.
    Object.defineProperty(list, 'scrollTop', { value: 284, writable: true, configurable: true });
    fireEvent.change(within(palette).getByPlaceholderText('Type a command or search'), { target: { value: 'mo' } });
    await waitFor(() => expect(list.scrollTop).toBe(0));
  });
});

describe('Run 3 onboarding wiring', () => {
  const onboarding = () => import('@/features/onboarding/store');

  afterEach(async () => (await onboarding()).resetOnboardingStore());

  it('the palette starts the tour and opens What\'s new', async () => {
    const { useOnboardingStore } = await onboarding();
    renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    for (const [query, kind] of [
      ['take the tour', 'tour'],
      ["what's new", 'whatsNew'],
    ] as const) {
      (await onboarding()).resetOnboardingStore();
      act(() => useShellStore.getState().setPaletteOpen(true));
      const palette = await screen.findByTestId('command-palette');
      const input = within(palette).getByPlaceholderText('Type a command or search');
      fireEvent.change(input, { target: { value: query } });
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(() => expect(useOnboardingStore.getState().overlay?.kind).toBe(kind));
      expect(useOnboardingStore.getState().overlay?.auto).toBe(false);
      await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull());
    }
  });
});

describe('L1 shell polish', () => {
  it('Esc blurs a text field but leaves focus on a link', async () => {
    renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    const { isTextEntry } = await import('../ShellLayout');
    const link = within(screen.getByRole('navigation', { name: 'Main navigation' })).getAllByRole('link')[0]!;
    link.focus();
    key('Escape');
    expect(document.activeElement).toBe(link);
    const input = document.createElement('input');
    expect(isTextEntry(input)).toBe(true);
    input.type = 'checkbox';
    expect(isTextEntry(input)).toBe(false);
    expect(isTextEntry(document.createElement('button'))).toBe(false);
  });

  it('palette opens with an empty query after Ctrl+K closed it', async () => {
    renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    key('k', { ctrlKey: true });
    const input = (await screen.findByPlaceholderText('Type a command or search')) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'night' } });
    key('k', { ctrlKey: true });
    await waitFor(() => expect(screen.queryByPlaceholderText('Type a command or search')).toBeNull());
    key('k', { ctrlKey: true });
    expect(((await screen.findByPlaceholderText('Type a command or search')) as HTMLInputElement).value).toBe('');
  });

  it('palette lists Radio for a playlist source that has radio channels', async () => {
    rpcMock.handlers['sources.list'] = () => [
      makeSource('m1', { kind: 'm3u', name: 'Radio Box', radioCount: 3 }),
      makeSource('m2', { kind: 'm3u', name: 'Plain List', position: 1, radioCount: 0 }),
    ];
    renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    key('k', { ctrlKey: true });
    const input = await screen.findByPlaceholderText('Type a command or search');
    // Source links wait for a query; the empty palette leads with recent channels and suggestions.
    fireEvent.change(input, { target: { value: 'radio' } });
    expect(await screen.findByText('Radio Box: Radio')).toBeTruthy();
    expect(screen.queryByText('Plain List: Radio')).toBeNull();
  });

  it('navigation closes the palette and the shortcut help', async () => {
    const { router } = renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    key('k', { ctrlKey: true });
    await screen.findByPlaceholderText('Type a command or search');
    act(() => useShellStore.setState({ helpOpen: true }));
    await act(() => router.navigate('/recent'));
    await screen.findByText('recent page');
    expect(useShellStore.getState().paletteOpen).toBe(false);
    expect(useShellStore.getState().helpOpen).toBe(false);
  });

  it('Back restores the outlet scroll offset; a new page opens at the top', async () => {
    const { forgetShellScrollForTests, focusSelector } = await import('../scrollMemory');
    forgetShellScrollForTests();
    const { router } = renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    const main = document.getElementById('main')!;
    Object.defineProperty(main, 'scrollHeight', { value: 5000, configurable: true });
    Object.defineProperty(main, 'clientHeight', { value: 500, configurable: true });
    main.scrollTop = 800;
    fireEvent.scroll(main);
    await act(() => router.navigate('/recent'));
    await screen.findByText('recent page');
    expect(main.scrollTop).toBe(0);
    await act(() => router.navigate(-1));
    await screen.findByText('favorites page');
    await waitFor(() => expect(main.scrollTop).toBe(800));
    const a = document.createElement('a');
    a.setAttribute('href', '/s/x y/live');
    expect(focusSelector(a)).toMatch(/^a\[href="/);
  });
});

describe("the page's own search field", () => {
  it("passes keys to the page's onKeyDown, and a claimed key skips its own Escape (XB2-23)", async () => {
    const keys: string[] = [];
    const onChange = vi.fn();
    function KeysPage() {
      const shell = useShell();
      useEffect(() => {
        shell.setHeader({
          title: 'Keys',
          search: {
            value: 'abc',
            onChange,
            onKeyDown: (e) => {
              keys.push(e.key);
              if (e.key === 'Escape') e.preventDefault();
            },
          },
        });
      }, [shell]);
      return <Page>keys</Page>;
    }
    const shellRoute = routes()[0]!;
    renderRoutes([{ ...shellRoute, children: [...shellRoutes, { path: 'keys', element: <KeysPage /> }] }], '/keys');
    await screen.findByText('keys');
    const field = document.querySelector<HTMLInputElement>('input[data-shell-search]')!;
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(keys).toEqual(['ArrowDown', 'Escape']);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('under the full window of the player', () => {
  /** The page and the bar out of reach, as PlayerDock leaves them, with a page that has keys and a search field. */
  async function covered(onKey: () => void) {
    function KeysPage() {
      useShortcut('digit', onKey, { description: 'number', area: 'Test', priority: 1 });
      useShortcut('t', onKey, { description: 'jump', area: 'Test' });
      return <input data-page-search="" aria-label="page search" />;
    }
    const shellRoute = routes()[0]!;
    const view = renderRoutes([{ ...shellRoute, children: [...shellRoutes, { path: 'keys', element: <KeysPage /> }] }], '/keys');
    const field = await screen.findByLabelText('page search');
    const row = document.getElementById('main')!.parentElement!;
    row.setAttribute('inert', '');
    return { ...view, field, row };
  }

  it("the page's keys rest and the app's work; both are there again once it closes", async () => {
    const onKey = vi.fn();
    const { row } = await covered(onKey);
    key('3', { code: 'Digit3' });
    key('t', { code: 'KeyT' });
    expect(onKey).not.toHaveBeenCalled();
    key('?', { code: 'Slash', shiftKey: true });
    expect(useShellStore.getState().helpOpen).toBe(true);
    act(() => useShellStore.setState({ helpOpen: false }));
    await waitFor(() => expect(document.querySelector('[aria-modal="true"]')).toBeNull());
    row.removeAttribute('inert');
    key('3', { code: 'Digit3' });
    key('t', { code: 'KeyT' });
    expect(onKey).toHaveBeenCalledTimes(2);
  });

  it("Ctrl+F brings the page back before it goes to the page's field, which nobody could type in", async () => {
    const { row, field, router } = await covered(() => {});
    let close = (): void => {};
    playerState.leaveFullWindow = vi.fn(
      () =>
        new Promise<void>((done) => {
          close = () => {
            row.removeAttribute('inert');
            done();
          };
        }),
    );
    try {
      key('f', { code: 'KeyF', ctrlKey: true });
      await waitFor(() => expect(playerState.leaveFullWindow).toHaveBeenCalledOnce());
      expect(document.activeElement).not.toBe(field);
      close();
      await waitFor(() => expect(document.activeElement).toBe(field));
      expect(router.state.location.pathname).toBe('/keys');
    } finally {
      playerState.leaveFullWindow = async () => {};
    }
  });
});

describe('F11 (L2-desktop-8)', () => {
  afterEach(() => {
    playerState.source = null;
    playerState.mode = 'web';
  });

  it('fills the screen with the app when nothing plays, and with the player while something does', async () => {
    const request = vi.fn(async () => {});
    document.documentElement.requestFullscreen = request as never;
    const toggle = vi.fn();
    playerState.toggleFullscreen = toggle;
    renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    // The player chunk loads on the first idle moment; F11 reads its store once it is in.
    await act(() => new Promise((r) => setTimeout(r, 20)));
    const e = new KeyboardEvent('keydown', { key: 'F11', bubbles: true, cancelable: true });
    window.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
    expect(toggle).not.toHaveBeenCalled();
    playerState.source = { url: 'http://x' };
    key('F11');
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(1);
    // External playback has no in-app fullscreen: the app takes it.
    playerState.mode = 'external';
    key('F11');
    expect(request).toHaveBeenCalledTimes(2);
  });
});
