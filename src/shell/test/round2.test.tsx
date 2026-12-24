/**
 * The shell's second review round: focus when a page's own control goes away, "/" and Ctrl+F, a
 * source's links and the pages beside them, the phone tab bar (the Live tab's source, More's current
 * state and the focus after a sheet link, RTL names), the palette (its fade, title posters, the
 * series queue) and the shortcut reference's merged rows and order. The bar's own tests are in
 * topBar.test.tsx, the top of a page's in pageHead.test.tsx.
 */

import { act, cleanup, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PlaybackPosition, RecentEntry } from '@/api/types';

import { installDomStubs, makeSource, Page, playerMock, renderRoutes, rpcMock, settings } from './harness';

configure({ asyncUtilTimeout: 4000 });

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
  playItem: (...a: unknown[]) => (playerMock.playItem as (...x: unknown[]) => Promise<void>)(...a),
  restorePlayback: async () => false,
  PlayerDock: () => null,
  ExternalPlaybackFooter: () => null,
}));
const queue = vi.hoisted(() => ({ calls: [] as unknown[] }));
vi.mock('@/features/vod/lib/episodeQueue', () => ({
  queueSeriesFrom: async (args: unknown) => {
    queue.calls.push(args);
  },
}));

const { ShellLayout } = await import('../ShellLayout');
const { useShellStore } = await import('../store');
const { railLinkCurrent, railLinks } = await import('../railLinks');
const { mergeShortcutRows } = await import('../ShortcutOverlay');

/** A page with its own search field in the page, as Live TV's channel search. */
function PageSearchPage() {
  const [v, setV] = useState('');
  return (
    <Page>
      own search page
      <input aria-label="Search channels" data-page-search="" value={v} onChange={(e) => setV(e.target.value)} />
    </Page>
  );
}

/** A page-level error whose Try again swaps itself for a skeleton (the round-2 focus follow-up). */
function RetryPage() {
  const [failed, setFailed] = useState(true);
  return (
    <Page>
      {failed ? (
        <button type="button" onClick={() => setFailed(false)}>
          Try again
        </button>
      ) : (
        <p>loading</p>
      )}
    </Page>
  );
}

function routes() {
  return [
    {
      path: '/',
      element: <ShellLayout />,
      children: [
        { path: 'dashboard', element: <Page>home page</Page> },
        { path: 'favorites', element: <Page>favorites page</Page> },
        { path: 'my-list', element: <Page>my list page</Page> },
        { path: 'page-search', element: <PageSearchPage /> },
        { path: 'search', element: <Page>search page</Page> },
        { path: 'retry', element: <RetryPage /> },
        { path: 's/:sourceId/*', element: <Page>source page</Page> },
        { path: 'live/archive/:sourceId/:channel', element: <Page>archive page</Page> },
      ],
    },
  ];
}

function handlers(sources = [makeSource('s1', { name: 'Night Portal' }), makeSource('s2', { name: 'Backup', position: 1 })]) {
  rpcMock.reset();
  const h = rpcMock.handlers;
  h['settings.get'] = () => settings();
  h['settings.update'] = (a) => settings((a as { patch: object }).patch);
  h['sources.list'] = () => sources;
  h['parental.status'] = () => ({ enabled: false, mode: 'hide', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
  h['recent.list'] = (): RecentEntry[] => [];
  h['positions.continueWatching'] = (): PlaybackPosition[] => [];
  h['favorites.list'] = () => [];
  h['catalog.channels'] = () => ({ items: [], total: 0 });
}

let matchMedia: typeof window.matchMedia;
function media(...queries: string[]) {
  window.matchMedia = ((query: string) => ({ ...matchMedia(query), matches: queries.includes(query) })) as typeof window.matchMedia;
}
const PHONE = ['(max-width: 639px)'];

beforeAll(() => {
  installDomStubs();
  matchMedia = window.matchMedia;
});
beforeEach(() => {
  handlers();
  localStorage.clear();
  playerMock.playItem.mockClear();
  queue.calls.length = 0;
  window.matchMedia = matchMedia;
  useShellStore.setState({ paletteOpen: false, helpOpen: false, panelOpen: false, navPeek: false });
});
afterEach(cleanup);

describe('the page under the bar', () => {
  it('when Try again goes away under focus, focus moves to the main region, not <body>', async () => {
    renderRoutes(routes(), '/retry');
    const retry = await screen.findByRole('button', { name: 'Try again' });
    retry.focus();
    fireEvent.click(retry);
    await screen.findByText('loading');
    await waitFor(() => expect(document.activeElement?.id).toBe('main'));
  });
});

describe('the search keys', () => {
  it('"/" and Ctrl+F focus the page\'s own search field, and open the Search page where there is none', async () => {
    const { router } = renderRoutes(routes(), '/page-search');
    await screen.findByText('own search page');
    const field = screen.getByRole('textbox', { name: 'Search channels' });
    fireEvent.keyDown(document.body, { key: '/', code: 'Slash' });
    expect(document.activeElement).toBe(field);
    // Typed in a field, "/" is text: nothing moves.
    fireEvent.keyDown(field, { key: '/', code: 'Slash' });
    expect(router.state.location.pathname).toBe('/page-search');
    field.blur();
    fireEvent.keyDown(document.body, { key: 'f', code: 'KeyF', ctrlKey: true });
    expect(document.activeElement).toBe(field);
    await act(() => router.navigate('/favorites'));
    await screen.findByText('favorites page');
    fireEvent.keyDown(document.body, { key: '/', code: 'Slash' });
    await waitFor(() => expect(router.state.location.pathname).toBe('/search'));
  });
});

describe("a source's links", () => {
  it('railLinkCurrent counts the paths beside a link, never another source or section', () => {
    const [live, , movies, series] = railLinks(makeSource('a b'));
    expect(movies!.to).toBe('/s/a%20b/movies');
    expect(railLinkCurrent(movies!, '/s/a%20b/movies/c/7')).toBe(true);
    expect(railLinkCurrent(movies!, '/s/a%20b/movie/9')).toBe(true);
    expect(railLinkCurrent(movies!, '/s/other/movie/9')).toBe(false);
    expect(railLinkCurrent(series!, '/s/a%20b/series/4')).toBe(true);
    expect(railLinkCurrent(series!, '/s/a%20b/movie/9')).toBe(false);
    expect(railLinkCurrent(live!, '/live/archive/a%20b/ch1')).toBe(true);
    expect(railLinkCurrent(live!, '/live/archive/other/ch1')).toBe(false);
    expect(railLinkCurrent(live!, '/s/a%20b/live/12')).toBe(true);
  });
});

describe('phone tab bar', () => {
  it('the Live tab follows the source on show at once, not one navigation later', async () => {
    media(...PHONE);
    localStorage.setItem('tsrust.lastSource', 's1');
    const { router } = renderRoutes(routes(), '/dashboard');
    const bar = await screen.findByTestId('tab-bar');
    await waitFor(() => expect(within(bar).getByRole('link', { name: 'Live' }).getAttribute('href')).toBe('/s/s1/live'));
    await act(() => router.navigate('/s/s2/live'));
    expect(within(bar).getByRole('link', { name: 'Live' }).getAttribute('href')).toBe('/s/s2/live');
  });

  it("marks Guide, not Live, on the archive the guide opened, and Live on one opened from it", async () => {
    media(...PHONE);
    const { router } = renderRoutes(routes(), '/dashboard');
    const bar = await screen.findByTestId('tab-bar');
    const marked = () => within(bar).getAllByRole('link').filter((l) => l.getAttribute('aria-current')).map((l) => l.textContent);
    await act(() => router.navigate('/live/archive/s1/ch1', { state: { from: '/epg' } }));
    await waitFor(() => expect(marked()).toEqual(['Guide']));
    await act(() => router.navigate('/live/archive/s1/ch1', { state: { from: '/s/s1/live' } }));
    await waitFor(() => expect(marked()).toEqual(['Live']));
  });

  it("More says it is current for a page in the sheet, and a sheet link leaves focus on the new page", async () => {
    media(...PHONE);
    const { router } = renderRoutes(routes(), '/dashboard');
    const bar = await screen.findByTestId('tab-bar');
    const more = within(bar).getByRole('button', { name: 'More' });
    expect(more.getAttribute('aria-current')).toBeNull();
    fireEvent.click(more);
    const sheet = await screen.findByRole('dialog', { name: 'More' });
    // A Latin name in an RTL layout stays beside its monogram.
    expect(within(sheet).getByText('Backup').className).toContain('text-match-parent');
    fireEvent.click(within(sheet).getByRole('link', { name: 'My List' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/my-list'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'More' })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(document.getElementById('main')));
    expect(more.getAttribute('aria-current')).toBe('true');
  });
});

describe('palette', () => {
  const series = { sourceId: 's1', contentType: 'series' as const, itemId: 'v1' };

  it('shows the poster of a title to resume, and resuming a series starts its queue', async () => {
    rpcMock.handlers['positions.continueWatching'] = (): PlaybackPosition[] => [
      {
        ref: series,
        episodeId: 'e4',
        positionSeconds: 10,
        durationSeconds: 100,
        updatedAt: '2026-10-11T08:00:00Z',
        watched: false,
        snapshot: { title: 'Harbor Nine', subtitle: 'S2 E4 · Calm Before', posterUrl: 'https://img.test/harbor.jpg', contentType: 'series' },
      },
    ];
    renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    act(() => useShellStore.getState().setPaletteOpen(true));
    const palette = await screen.findByTestId('command-palette');
    const option = await within(palette).findByRole('option', { name: /Harbor Nine/ });
    expect(option.querySelector('img')?.getAttribute('src') ?? option.innerHTML).toContain(encodeURIComponent('https://img.test/harbor.jpg'));
    fireEvent.click(option);
    await waitFor(() => expect(queue.calls).toHaveLength(1));
    expect(playerMock.playItem).toHaveBeenCalledWith(expect.objectContaining({ ref: series, episodeId: 'e4' }));
    expect(queue.calls[0]).toMatchObject({ ref: series, episodeId: 'e4', sourceKind: 'xtream', title: 'Harbor Nine' });
  });

  it('fades the list out at its foot while more of it is below', async () => {
    renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    act(() => useShellStore.getState().setPaletteOpen(true));
    const palette = await screen.findByTestId('command-palette');
    const list = palette.querySelector<HTMLElement>('[cmdk-list]')!;
    expect(list.className).toContain('max-h-[min(62vh,36rem)]');
    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 900 });
    Object.defineProperty(list, 'clientHeight', { configurable: true, value: 400 });
    fireEvent.scroll(list);
    expect(list.getAttribute('data-fade-bottom')).toBe('true');
    expect(list.style.maskImage).toContain('transparent');
    list.scrollTop = 500;
    fireEvent.scroll(list);
    expect(list.getAttribute('data-fade-bottom')).toBeNull();
  });
});

describe('shortcut reference', () => {
  it('one row per action, "or" between its keys, Playback right after Everywhere, sentence-case labels', async () => {
    renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    act(() => useShellStore.getState().setHelpOpen(true));
    const overlay = await screen.findByTestId('shortcut-overlay');
    const rows = within(overlay).getAllByText('In the search box: move to the list');
    expect(rows).toHaveLength(1);
    const row = rows[0]!.closest('[data-combos]')!;
    expect(row.getAttribute('data-combos')).toBe('enter arrowdown');
    expect(row.textContent).toContain('or');
    const headings = within(overlay).getAllByRole('heading', { level: 3 });
    expect(headings.slice(0, 3).map((h) => h.textContent)).toEqual(['Everywhere', 'Playback', 'Seek bar (when focused)']);
    expect(headings.at(-2)!.textContent).toBe('Parental controls');
    for (const h of headings) expect(h.className).not.toContain('uppercase');
  });

  it('mergeShortcutRows keeps the order and each key once', () => {
    expect(
      mergeShortcutRows([
        { combo: 'enter', description: 'To the list', area: 'Live' },
        { combo: 'shift+f10', description: 'Menu', area: 'Live' },
        { combo: 'arrowdown', description: 'To the list', area: 'Live' },
        { combo: 'enter', description: 'To the list', area: 'Live' },
      ]),
    ).toEqual([
      { description: 'To the list', combos: ['enter', 'arrowdown'] },
      { description: 'Menu', combos: ['shift+f10'] },
    ]);
  });
});
