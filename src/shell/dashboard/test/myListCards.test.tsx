/** My List on Home's posters: heard in the name, a press away in the menu and in the card a poster opens into, nowhere on a channel. */

import { act, cleanup, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { installDomStubs, playerMock, renderRoutes, rpcMock } from '../../test/harness';
import { asked, cardNames, favorite, homeRoutes, live, mockHome, movie, restOn, row, saved, says, type HomeData } from './fixtures';

// The whole shell renders here, with Home and its lazy overlays (palette, shortcut help): a cold
// first render under a loaded full-suite run can pass the 1 s default.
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

const { ShellLayout } = await import('../../ShellLayout');
const { shellRoutes } = await import('../../routes');
await import('../ChannelMenuBody');
const { queryClient } = await import('@/api/query');
const { LIST_KEY } = await import('@/features/mylist/lib/cache');
const { forgetHomePicks } = await import('../useHomePicks');

/** Two favorite films, one of them saved, and a favorite channel. */
function open(data: HomeData = {}) {
  mockHome({
    off: ['hero'],
    favorites: [favorite(movie('m1'), 'Saved Film'), favorite(movie('m2'), 'Other Film'), favorite(live('c1'), 'News 24')],
    saved: [saved(movie('m1'), 'Saved Film')],
    ...data,
  });
  rpcMock.handlers['watchlist.toggle'] = () => ({ inList: true });
  return renderRoutes(homeRoutes(<ShellLayout />, shellRoutes), '/dashboard');
}
const film = async (title: string) => within(await row('favorite-vod')).getByRole('link', { name: says(new RegExp(`^${title}`)) });

beforeAll(installDomStubs);
beforeEach(() => {
  queryClient.clear();
  localStorage.clear();
  forgetHomePicks();
});
afterEach(cleanup);

describe('My List on the posters of Home', () => {
  it('a saved title says so in its name, and nothing to press stands inside a link', async () => {
    open();
    const favorites = await row('favorite-vod');
    await waitFor(() => expect(cardNames(favorites)).toEqual(['Saved Film, Movie, In My List', 'Other Film, Movie']));
    // Not in the list's own row, where it would be said of every one.
    expect(cardNames(await row('my-list'))).toEqual(['Saved Film, Movie']);
    expect(document.querySelectorAll('a button, a [role="button"], button button')).toHaveLength(0);
  });

  it('a poster opens into a card with Play and My List, once the pointer rests on it', async () => {
    open();
    const poster = await film('Other Film');
    expect(screen.queryByTestId('mylist-button')).toBeNull();
    const card = await restOn(poster);
    expect(within(card).getByRole('button', { name: says(/^Play: Other Film$/) })).toBeTruthy();
    const save = within(card).getByRole('button', { name: 'Save Other Film to My List' });
    expect(save.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(save);
    await waitFor(() => expect(asked('watchlist.toggle')).toEqual([expect.objectContaining({ ref: movie('m2') })]));
    // Beside the poster's link in the page, not in it.
    expect(poster.contains(card)).toBe(false);
  });

  it('under a finger nothing opens: a tap goes to the page of the title', async () => {
    const { router } = open();
    const poster = await film('Other Film');
    poster.querySelector<HTMLElement>('[data-open-art]')!.getBoundingClientRect = () => new DOMRect(100, 100, 168, 252);
    fireEvent.pointerMove(poster, { clientX: 150, clientY: 150, pointerType: 'touch' });
    await act(() => new Promise((r) => setTimeout(r, 450)));
    expect(document.querySelector('[data-open-card]')).toBeNull();
    fireEvent.click(poster);
    await waitFor(() => expect(router.state.location.pathname).toBe('/s/s1/movie/m2'));
  });

  it("a right click and Shift+F10 open the menu of the Movies page, which also adds to My List (home-05)", async () => {
    const { router } = open();
    const poster = await film('Other Film');
    fireEvent.contextMenu(poster, { clientX: 30, clientY: 40 });
    let menu = await screen.findByRole('menu', { name: 'Other Film' });
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Play', 'Open details', 'Add to My List', 'Mark as watched']);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    fireEvent.keyDown(poster, { key: 'F10', shiftKey: true });
    menu = await screen.findByRole('menu', { name: 'Other Film' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Add to My List' }));
    await waitFor(() => expect(asked('watchlist.toggle')).toEqual([expect.objectContaining({ ref: movie('m2') })]));

    fireEvent.contextMenu(poster, { clientX: 30, clientY: 40 });
    fireEvent.click(within(await screen.findByRole('menu', { name: 'Other Film' })).getByRole('menuitem', { name: 'Open details' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/s/s1/movie/m2'));
  });

  it('a channel has nothing of it', async () => {
    open();
    const next = await row('up-next');
    // The list has arrived, so its absence is not just "still loading".
    await waitFor(async () => expect(cardNames(await row('favorite-vod'))[0]).toContain('In My List'));
    expect(cardNames(next)).toEqual(['Play News 24']);
    expect(within(next).queryByTestId('mylist-button')).toBeNull();
    fireEvent.contextMenu(within(next).getByRole('button', { name: says('Play News 24') }), { clientX: 30, clientY: 40 });
    const items = within(await screen.findByRole('menu')).getAllByRole('menuitem').map((m) => m.textContent);
    expect(items.filter((i) => i?.includes('My List'))).toEqual([]);
  });

  // P2-HOME-4: each poster once read the list by itself. A row's posters share the row's one read.
  it("a row's posters share one read of the list", async () => {
    open({ favorites: Array.from({ length: 12 }, (_, i) => favorite(movie(`f${i}`), `Film ${i}`)) });
    const favorites = await row('favorite-vod');
    await waitFor(() => expect(cardNames(favorites)).toHaveLength(12));
    expect(queryClient.getQueryCache().find({ queryKey: LIST_KEY, exact: true })!.getObserversCount()).toBeLessThan(12);
    expect(asked('watchlist.list')).toHaveLength(1);
  });
});
