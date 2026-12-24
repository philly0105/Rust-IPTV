/**
 * Run 2 C2/C3 (wiring-r1 F8): Home's channel cards and tiles open the channel menu on right click, the
 * context-menu key, Shift+F10 and their own button, with Live TV's entries; and what a press on one does.
 */

import { act, configure, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CustomList, CustomListEntry } from '@/api/types';

import { installDomStubs, makeSource, playerMock, renderRoutes, rpcMock } from '../../test/harness';
import { asked, channel, favorite, homeRoutes, live, mockHome, onAir, radio, row, says, seen, type HomeData } from './fixtures';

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
  getConnectionState: () => 'closed',
}));
vi.mock('@/features/player', () => ({
  playItem: (...a: unknown[]) => (playerMock.playItem as (...x: unknown[]) => Promise<void>)(...a),
  restorePlayback: async () => false,
  PlayerDock: () => null,
  ExternalPlaybackFooter: () => null,
  // A list rail's play sets the list's zapping on the store once the channel plays.
  usePlayerStore: { setState: () => undefined },
}));

const { ShellLayout } = await import('../../ShellLayout');
const { shellRoutes } = await import('../../routes');
// The card menus load in a chunk of their own on the first open: here before a test waits for one.
await import('../ChannelMenuBody');
const { queryClient } = await import('@/api/query');
const { forgetHomePicks } = await import('../useHomePicks');
const { useToastStore } = await import('@/ui');

const sport = channel(live('c2'), 'Sport 1', { categoryId: 'g-sport', categoryName: 'Sport' });

/** A favorite channel in Up next, one on air in On now, and a station heard lately. */
function open(data: HomeData = {}, more?: () => void) {
  mockHome({
    off: ['hero'],
    favorites: [favorite(live('c1'), 'News 24', { snapshot: { title: 'News 24', subtitle: 'News', contentType: 'live' } })],
    recent: [seen(radio('r1'), 'Jazz FM')],
    channels: [sport],
    nowNext: { 's1|live|c2': onAir('Match Day'), 's1|live|c3': onAir('Late Match') },
    ...data,
  });
  rpcMock.handlers['channels.setHidden'] = () => null;
  more?.();
  return renderRoutes(homeRoutes(<ShellLayout />, shellRoutes), '/dashboard');
}

const card = async (name: string, inRow: string) => within(await row(inRow)).getByRole('button', { name: says(new RegExp(`^Play ${name}`)) });
const newsCard = () => card('News 24', 'up-next');
const tile = () => card('Sport 1', 'on-now');
const jazz = () => card('Jazz FM', 'recent-live');

async function openMenu(el: HTMLElement, name: string) {
  fireEvent.contextMenu(el, { clientX: 40, clientY: 60 });
  return screen.findByRole('menu', { name });
}

/** Item labels without the key hints (aria-hidden, out of the accessible name). */
const itemNames = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole('menuitem')
    .map((b) => {
      const copy = b.cloneNode(true) as HTMLElement;
      for (const n of copy.querySelectorAll('[aria-hidden]')) n.remove();
      return copy.textContent;
    });

beforeAll(installDomStubs);
beforeEach(() => {
  queryClient.clear();
  localStorage.clear();
  forgetHomePicks();
  playerMock.playItem.mockClear();
  useToastStore.setState({ toasts: [] });
});
afterEach(cleanup);

describe('the menu of a channel on Home', () => {
  it("a favorite's Remove from favorites, also from the card's visible menu button, removes it", async () => {
    open();
    const more = (await newsCard()).parentElement!.querySelector<HTMLElement>('[data-card-menu]')!;
    expect(more.getAttribute('aria-label')).toBe('More actions for News 24');
    fireEvent.click(more);
    fireEvent.click(await within(await screen.findByRole('menu', { name: 'News 24' })).findByRole('menuitem', { name: 'Remove from favorites' }));
    await waitFor(() => expect(asked('favorites.remove')).toEqual([{ ref: live('c1') }]));
  });

  it('right click opens it with the entries of Live TV, and Hide hides the channel', async () => {
    open();
    const menu = await openMenu(await newsCard(), 'News 24');
    await waitFor(() => expect(itemNames(menu)).toContain('Hide channel'));
    // Live TV's menu, in its order (v-shell-home-05); for a favorite its heart is the row's Remove.
    expect(itemNames(menu)).toEqual(['Play', 'Open in TV guide', 'Remove from favorites', 'Add to multi-view', 'Add to list…', 'Rename…', 'Hide channel']);
    expect(document.activeElement).toBe(within(menu).getByRole('menuitem', { name: 'Play' }));

    fireEvent.click(within(menu).getByRole('menuitem', { name: /Hide channel/ }));
    await waitFor(() => expect(asked('channels.setHidden')).toEqual([{ refs: [live('c1')], hidden: true }]));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('Shift+F10 and the context-menu key open it from the keyboard; Escape gives the focus back and Play plays', async () => {
    const { router } = open();
    const news = await newsCard();
    act(() => news.focus());
    fireEvent.keyDown(news, { key: 'F10', shiftKey: true });
    await screen.findByRole('menu', { name: 'News 24' });
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(news);

    fireEvent.keyDown(news, { key: 'ContextMenu' });
    fireEvent.click(within(await screen.findByRole('menu', { name: 'News 24' })).getByRole('menuitem', { name: 'Play' }));
    await waitFor(() => expect(playerMock.playItem).toHaveBeenCalledWith(expect.objectContaining({ ref: live('c1'), title: 'News 24', isLive: true, fill: true })));
    expect(playerMock.playItem).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(news);
    expect(router.state.location.pathname).toBe('/dashboard');
  });

  // v-shell-home-05: the menu names its channel (a phone's sheet covers the card), offers the
  // favorite heart and opens the guide at the channel.
  it("a tile's is headed by the channel and what is on, adds a favorite, opens the guide at it and plays as the tile does", async () => {
    const { router } = open({}, () => {
      rpcMock.handlers['favorites.contains'] = () => [];
      rpcMock.handlers['favorites.toggle'] = () => ({ isFavorite: true });
    });
    let menu = await openMenu(await tile(), 'Sport 1');
    const header = screen.getByTestId('context-menu-header');
    expect(header.textContent).toContain('Sport 1');
    expect(header.textContent).toContain('Match Day');
    fireEvent.click(await within(menu).findByRole('menuitem', { name: 'Add to favorites' }));
    await waitFor(() => expect(asked('favorites.toggle')).toEqual([expect.objectContaining({ ref: live('c2') })]));

    menu = await openMenu(await tile(), 'Sport 1');
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Play' }));
    await waitFor(() => expect(playerMock.playItem).toHaveBeenCalledWith(expect.objectContaining({ ref: live('c2'), isLive: true, fill: true })));

    menu = await openMenu(await tile(), 'Sport 1');
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Open in TV guide' }));
    // Its group and its row, as Live TV's guide link opens it.
    await waitFor(() => expect(router.state.location.pathname + router.state.location.search).toBe('/epg?source=s1&category=g-sport&focus=c2'));
  });

  it('a station has its own entries: no multi-view, no guide', async () => {
    open();
    const menu = await openMenu(await jazz(), 'Jazz FM');
    await waitFor(() => expect(itemNames(menu)).toContain('Hide station'));
    expect(itemNames(menu)).not.toContain('Add to multi-view');
    expect(itemNames(menu)).not.toContain('Open in TV guide');
    expect(itemNames(menu)).toEqual(expect.arrayContaining(['Add to list…', 'Remove from history']));
  });
});

describe('a press on a channel', () => {
  it('watches it in the full window, with Home still under it', async () => {
    const { router } = open();
    fireEvent.click(await tile());
    await waitFor(() => expect(playerMock.playItem).toHaveBeenCalledWith(expect.objectContaining({ ref: live('c2'), title: 'Sport 1', isLive: true, isRadio: false, sourceKind: 'xtream', fill: true })));
    expect(router.state.location.pathname).toBe('/dashboard');
  });

  it('a double click opens the stream once', async () => {
    open();
    const at = await tile();
    fireEvent.click(at, { detail: 1 });
    fireEvent.click(at, { detail: 2 });
    fireEvent.dblClick(at, { detail: 2 });
    await waitFor(() => expect(playerMock.playItem).toHaveBeenCalled());
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(playerMock.playItem).toHaveBeenCalledTimes(1);
  });

  it('a station plays, and Home stays', async () => {
    const { router } = open();
    fireEvent.click(await jazz());
    await waitFor(() => expect(playerMock.playItem).toHaveBeenCalledWith(expect.objectContaining({ ref: radio('r1'), isRadio: true })));
    expect(router.state.location.pathname).toBe('/dashboard');
  });

  it('one of a source Home no longer lists: a word that it is gone, and nothing plays', async () => {
    open({ channels: [channel(live('c3', 'gone'), 'Sport 2')], nowNext: { 'gone|live|c3': onAir('Late Match') } });
    fireEvent.click(await card('Sport 2', 'on-now'));
    expect(await screen.findByText('That source is gone')).toBeTruthy();
    expect(playerMock.playItem).not.toHaveBeenCalled();
    expect(await row('on-now')).toBeTruthy();
  });

  it("in a list's row: it plays from the list, once for a double click, and Home stays", async () => {
    const list: CustomList = { id: 'L1', name: 'Game day', position: 0, onDashboard: true, itemCount: 1, createdAt: '2026-10-13T09:00:00Z', updatedAt: '2026-10-13T09:00:00Z' };
    const entry: CustomListEntry = { ref: live('c9'), snapshot: { title: 'Sport 9', contentType: 'live' }, channel: channel(live('c9'), 'Sport 9'), available: true, position: 0, addedAt: '2026-10-13T09:00:00Z' };
    const { router } = open({}, () => {
      rpcMock.handlers['lists.list'] = () => [list];
      rpcMock.handlers['lists.items'] = () => [entry];
      rpcMock.handlers['sources.get'] = () => makeSource('s1', { name: 'Night Portal' });
    });
    const at = await card('Sport 9', 'list-L1');
    fireEvent.click(at, { detail: 1 });
    fireEvent.click(at, { detail: 2 });
    fireEvent.dblClick(at, { detail: 2 });
    await waitFor(() => expect(playerMock.playItem).toHaveBeenCalledWith(expect.objectContaining({ ref: live('c9'), isLive: true, fill: true })));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(playerMock.playItem).toHaveBeenCalledTimes(1);
    expect(router.state.location.pathname).toBe('/dashboard');
  });
});

describe('the menu and parental locks (XB2-31)', () => {
  it("looks up a favorite's group, so a channel in a locked group says 'Locked with its group'", async () => {
    open({ parental: { enabled: true, mode: 'ask', autoAdult: false }, items: { c1: channel(live('c1'), 'News 24', { categoryId: 'g-news' }) } }, () => {
      rpcMock.handlers['parental.locks'] = () => [{ sourceId: 's1', contentType: 'live', kind: 'category', targetId: 'g-news', name: 'News', createdAt: '2026-10-15T00:00:00Z' }];
    });
    const menu = await openMenu(await newsCard(), 'News 24');
    const entry = await within(menu).findByRole<HTMLButtonElement>('menuitem', { name: 'Locked with its group' });
    expect(entry.disabled).toBe(true);
    expect(within(menu).queryByRole('menuitem', { name: 'Lock channel' })).toBeNull();
    expect(asked('catalog.item')).toEqual([{ ref: live('c1') }]);
  });

  it('does not look the channel up while parental controls are off', async () => {
    open();
    const menu = await openMenu(await newsCard(), 'News 24');
    await waitFor(() => expect(itemNames(menu)).toContain('Hide channel'));
    expect(asked('catalog.item')).toEqual([]);
  });
});
