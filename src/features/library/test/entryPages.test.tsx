/**
 * Favorites and Recently watched as pages: their two views, the chips that narrow them, whose they
 * are, and the keys on the entry the keyboard is at.
 */

import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useLocation } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FavoriteEntry, ItemRef } from '@/api/types';
import { useListsDialogs } from '@/features/lists/store';
import { useToastStore } from '@/ui';

import { FavoritesPage } from '../pages/FavoritesPage';
import { RecentPage } from '../pages/RecentPage';
import { makeFavorite, makeRecent } from './fixtures';
import { fakePlayer, favoritesAsLines, installDomStubs, renderAt } from './harness';

const rpcMock = vi.hoisted(() => ({ current: null as null | ReturnType<typeof import('./harness')['createRpcMock']> }));

vi.mock('@/api/transport', () => {
  class RpcError extends Error {
    code = 'internal';
    static from(err: unknown) {
      return err instanceof RpcError ? err : new RpcError(err instanceof Error ? err.message : String(err));
    }
  }
  return {
    rpc: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
    rpcRaw: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
    isDesktop: false,
    RpcError,
    proxiedUrl: (s: { url: string }) => s.url,
  };
});
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/features/player', async () => (await import('./harness')).playerModule);

const harness = await import('./harness');
rpcMock.current = harness.createRpcMock();
const rpc = rpcMock.current;

const sources = [
  { id: 'src1', name: 'Northwind', kind: 'xtream' },
  { id: 'src2', name: 'Harbor Lights', kind: 'm3u' },
];

/** Four channels, two movies and a show, in the user's order. */
const mixed = () => [
  makeFavorite('live', 'c1', 0),
  makeFavorite('live', 'c2', 1),
  makeFavorite('live', 'c3', 2),
  makeFavorite('live', 'c4', 3),
  makeFavorite('movie', 'm1', 4),
  makeFavorite('movie', 'm2', 5),
  makeFavorite('series', 's1', 6),
];

function Where() {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{pathname + search}</output>;
}
const where = () => screen.getByTestId('where').textContent;
const page = (path: string) =>
  renderAt(path, [
    { path: '/favorites', element: <><FavoritesPage /><Where /></> },
    { path: '/s/:sourceId/favorites', element: <><FavoritesPage /><Where /></> },
    { path: '/recent', element: <><RecentPage /><Where /></> },
    { path: '/s/:sourceId/recent', element: <><RecentPage /><Where /></> },
  ]);

/** jsdom lays nothing out: lists this wide. */
let undoWidth = (): void => undefined;
function listsAreWide(px: number) {
  const before = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => px });
  undoWidth = () => {
    if (before) Object.defineProperty(HTMLElement.prototype, 'clientWidth', before);
    else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
  };
}

/** The entry the keyboard is at. */
const at = () => {
  const el = document.activeElement;
  return (el?.closest('[data-entry-key]') ?? el?.querySelector('[data-entry-key]'))?.getAttribute('data-entry-key')?.split('|')[2];
};
const press = (key: string, over: Partial<KeyboardEventInit> = {}) => fireEvent.keyDown(document.activeElement!, { key, ...over });
const boxOf = (el: HTMLElement) => el.closest<HTMLElement>('[role="listitem"]')!;

beforeAll(installDomStubs);
beforeEach(() => {
  rpc.reset();
  localStorage.clear();
  useToastStore.setState({ toasts: [] });
  useListsDialogs.setState({ dialog: null });
  fakePlayer.items.length = 0;
  fakePlayer.usePlayerStore.setState({ source: undefined, positionSeconds: 0 });
  rpc.handlers['sources.list'] = () => sources;
  rpc.handlers['settings.get'] = () => ({ epgOffsetMinutes: 0, coverSize: 'medium' });
  rpc.handlers['positions.continueWatching'] = () => [];
  rpc.handlers['epg.nowNext'] = () => ({});
  rpc.handlers['favorites.list'] = mixed;
  rpc.handlers['favorites.reorder'] = () => undefined;
  rpc.handlers['recent.list'] = () => [
    makeRecent('c1', new Date().toISOString(), 'live'),
    makeRecent('m1', new Date().toISOString()),
    makeRecent('m2', new Date().toISOString()),
  ];
});
afterEach(() => {
  cleanup();
  undoWidth();
  undoWidth = () => undefined;
});

describe('chips say what kinds there are, and narrow the page to one', () => {
  const chips = () => screen.getAllByRole('tab').map((c) => c.textContent);

  it('Favorites: a chip for each with its count, the choice in the URL', async () => {
    page('/favorites');
    await screen.findAllByTestId('channel-tile');
    expect(chips()).toEqual(['All7', 'Channels4', 'Movies2', 'Shows1']);
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Channels', 'Movies', 'Shows']);
    fireEvent.click(screen.getByRole('tab', { name: /Movies/ }));
    await waitFor(() => expect(screen.queryByTestId('channel-tile')).toBeNull());
    expect(where()).toBe('/favorites?type=movies');
    expect(screen.getByTestId('favorites-movies')).toBeTruthy();
    // The chip says it; a heading over the one kind would say it again.
    expect(screen.queryAllByRole('heading', { level: 2 })).toHaveLength(0);
  });

  it('Recently watched: the same, over its days', async () => {
    page('/recent?type=live');
    await waitFor(() => expect(screen.getAllByTestId('entry-row')).toHaveLength(1));
    expect(chips()).toEqual(['All3', 'Channels1', 'Movies2']);
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Today');
    fireEvent.click(screen.getByRole('tab', { name: /All/ }));
    await waitFor(() => expect(screen.getAllByTestId('entry-row')).toHaveLength(3));
  });

  it('one kind alone has one chip, which says how many there are; a kind the page has nothing of shows everything', async () => {
    rpc.handlers['favorites.list'] = () => mixed().slice(0, 4);
    page('/favorites?type=series');
    expect(await screen.findAllByTestId('channel-tile')).toHaveLength(4);
    expect(chips()).toEqual(['Channels4']);
  });
});

describe("Favorites' two views", () => {
  it('channels as tiles, movies and shows as posters; or everything on lines, which it remembers', async () => {
    const view = page('/favorites');
    expect(await screen.findAllByTestId('channel-tile')).toHaveLength(4);
    expect(within(screen.getByRole('listbox', { name: 'Movies' })).getAllByRole('option')).toHaveLength(2);
    expect(within(screen.getByRole('listbox', { name: 'Shows' })).getAllByRole('option')).toHaveLength(1);
    fireEvent.click(within(screen.getByTestId('favorites-view')).getByRole('radio', { name: 'List' }));
    expect(await screen.findAllByTestId('entry-row')).toHaveLength(7);
    expect(screen.queryByTestId('channel-tile')).toBeNull();
    view.unmount();
    page('/favorites');
    expect(await screen.findAllByTestId('entry-row')).toHaveLength(7);
  });

  it('a line can be dragged by its handle; while a search shows a part of the order nothing moves', async () => {
    favoritesAsLines();
    page('/favorites');
    await screen.findAllByTestId('entry-row');
    expect(screen.getAllByTestId('line-grip')).toHaveLength(7);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'live' } });
    await waitFor(() => expect(screen.getAllByTestId('entry-row')).toHaveLength(4));
    expect(screen.queryByTestId('line-grip')).toBeNull();
    act(() => boxOf(screen.getAllByTestId('entry-row')[0]!).focus());
    press('ArrowDown', { altKey: true });
    expect(rpc.callsOf('favorites.reorder')).toEqual([]);
  });

  it('dropping a line on another puts it there, within its own kind only', async () => {
    favoritesAsLines();
    page('/favorites');
    const rows = await screen.findAllByTestId('entry-row');
    const data = { types: [] as string[], setData: vi.fn(), getData: () => '', setDragImage: vi.fn(), effectAllowed: '', dropEffect: '' };
    const drag = (from: number, to: number) => {
      fireEvent.dragStart(within(rows[from]!).getByTestId('line-grip'), { dataTransfer: data });
      // The lower half of the line it is over: after it.
      fireEvent.dragOver(rows[to]!, { dataTransfer: data, clientY: 10_000 });
      fireEvent.drop(rows[to]!, { dataTransfer: data, clientY: 10_000 });
      fireEvent.dragEnd(within(rows[from]!).getByTestId('line-grip'), { dataTransfer: data });
    };
    drag(0, 5);
    expect(rpc.callsOf('favorites.reorder')).toEqual([]);
    drag(0, 2);
    await waitFor(() => expect(rpc.callsOf('favorites.reorder')).toHaveLength(1));
    const { refs } = rpc.callsOf('favorites.reorder')[0] as { refs: { itemId: string }[] };
    expect(refs.map((r) => r.itemId)).toEqual(['c2', 'c3', 'c1', 'c4', 'm1', 'm2', 's1']);
  });
});

describe('what asks for the PIN (Ask mode)', () => {
  const airing = (title: string) => ({ now: { channelId: title, title, start: new Date(Date.now() - 600_000).toISOString(), end: new Date(Date.now() + 1_200_000).toISOString() } });
  beforeEach(() => {
    rpc.handlers['parental.status'] = () => ({ enabled: true, mode: 'ask', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
    rpc.handlers['parental.check'] = (a) => (a as { items: { ref: ItemRef }[] }).items.map((i) => i.ref).filter((ref) => ['c1', 'm1'].includes(ref.itemId));
    rpc.handlers['epg.nowNext'] = () => ({ 'src1|live|c1': airing('Behind the PIN'), 'src1|live|c2': airing('Morning Bulletin') });
  });
  const marked = (els: readonly HTMLElement[]) => els.map((el) => within(el).queryByTestId('row-locked') !== null);

  it('a channel says so in place of what is on, and a poster has the lock on it and does not open in place', async () => {
    page('/favorites');
    await waitFor(() => expect(marked(screen.getAllByTestId('channel-tile'))).toEqual([true, false, false, false]));
    const [first, second] = screen.getAllByTestId('channel-tile');
    expect(first!.textContent).toMatch(/Locked$/);
    expect(first!.querySelector('[data-action="open"]')!.getAttribute('aria-label')).toMatch(/Locked/);
    expect(second!.textContent).toContain('Morning Bulletin');
    const posters = within(screen.getByTestId('favorites-movies')).getAllByRole('group');
    expect(posters.map((p) => p.getAttribute('aria-label')!.includes('Locked'))).toEqual([true, false]);
    expect(posters.map((p) => p.querySelector('[data-open-art]') !== null)).toEqual([false, true]);
    expect(document.body.textContent).not.toContain('Behind the PIN');
  });

  it('so do lines, and those of Recently watched', async () => {
    favoritesAsLines();
    page('/favorites');
    await waitFor(() => expect(marked(screen.getAllByTestId('entry-row'))).toEqual([true, false, false, false, true, false, false]));
    expect(screen.getAllByTestId('entry-row')[4]!.textContent).toMatch(/Locked.*Movie/);
    expect(document.body.textContent).not.toContain('Behind the PIN');
    cleanup();
    page('/recent');
    await waitFor(() => expect(marked(screen.getAllByTestId('entry-row'))).toEqual([true, true, false]));
    expect(document.body.textContent).not.toContain('Behind the PIN');
  });

  it('while that is being asked nothing is said, and no poster opens', async () => {
    let answer: () => void = () => undefined;
    rpc.handlers['parental.check'] = () => new Promise((r) => (answer = () => r([])));
    page('/favorites');
    const tiles = await screen.findAllByTestId('channel-tile');
    await waitFor(() => expect(rpc.callsOf('epg.nowNext')).toHaveLength(1));
    await act(() => new Promise((r) => setTimeout(r, 30)));
    expect(document.body.textContent).not.toMatch(/Behind the PIN|Morning Bulletin|Locked/);
    const movies = screen.getByTestId('favorites-movies');
    expect(movies.querySelectorAll('[data-open-art]')).toHaveLength(0);
    await act(async () => answer());
    await waitFor(() => expect(tiles[0]!.textContent).toContain('Behind the PIN'));
    expect(movies.querySelectorAll('[data-open-art]')).toHaveLength(2);
  });
});

describe('whose favorites and history: every source or one', () => {
  it('a choice in the row leads to the page of one source and back, and keeps the kind', async () => {
    page('/favorites?type=movies');
    const select = (await screen.findByRole('combobox', { name: 'Source' })) as HTMLSelectElement;
    await waitFor(() => expect([...select.options].map((o) => o.textContent)).toEqual(['All sources', 'Northwind', 'Harbor Lights']));
    fireEvent.change(select, { target: { value: 'src1' } });
    await waitFor(() => expect(where()).toBe('/s/src1/favorites?type=movies'));
    await waitFor(() => expect(rpc.callsOf('favorites.list').at(-1)).toEqual({ sourceId: 'src1' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Source' }), { target: { value: '' } });
    await waitFor(() => expect(where()).toBe('/favorites?type=movies'));
  });

  it('is on Recently watched too, and nowhere with one source', async () => {
    page('/s/src2/recent');
    const select = (await screen.findByRole('combobox', { name: 'Source' })) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe('src2'));
    cleanup();
    rpc.handlers['sources.list'] = () => [sources[0]];
    page('/recent');
    await screen.findAllByTestId('entry-row');
    expect(screen.queryByRole('combobox', { name: 'Source' })).toBeNull();
  });
});

describe('the keys, on the entry the keyboard is at', () => {
  it('tiles side by side: arrows go through them as they stand, Enter plays, Delete removes and stays in the place', async () => {
    // Room for two of 330 px.
    listsAreWide(760);
    let stored: FavoriteEntry[] = mixed();
    rpc.handlers['favorites.list'] = () => stored;
    rpc.handlers['favorites.remove'] = (a) => {
      stored = stored.filter((f) => f.ref.itemId !== (a as { ref: { itemId: string } }).ref.itemId);
    };
    page('/favorites');
    const tiles = await screen.findAllByTestId('channel-tile');
    expect(screen.getByTestId('favorites-channels').dataset['columns']).toBe('2');
    act(() => boxOf(tiles[0]!).focus());
    press('ArrowRight');
    await waitFor(() => expect(at()).toBe('c2'));
    press('ArrowDown');
    await waitFor(() => expect(at()).toBe('c4'));
    press('ArrowLeft');
    await waitFor(() => expect(at()).toBe('c3'));
    press('Enter');
    await waitFor(() => expect(fakePlayer.items).toHaveLength(1));
    expect(fakePlayer.items[0]).toMatchObject({ ref: { itemId: 'c3' }, isLive: true });
    press('Delete');
    await waitFor(() => expect(screen.getAllByTestId('channel-tile')).toHaveLength(3));
    await waitFor(() => expect(at()).toBe('c4'));
    expect(useToastStore.getState().toasts.at(-1)?.title).toBe('Removed live c3 from favorites');
  });

  it('Alt with Up and Down moves a tile and a line in the order, and the keyboard goes along', async () => {
    let stored = mixed();
    rpc.handlers['favorites.list'] = () => stored;
    rpc.handlers['favorites.reorder'] = (a) => {
      const order = (a as { refs: { itemId: string }[] }).refs.map((r) => r.itemId);
      stored = [...stored].sort((x, y) => order.indexOf(x.ref.itemId) - order.indexOf(y.ref.itemId)).map((f, position) => ({ ...f, position }));
    };
    const shown = (id: string) => screen.getAllByTestId(id).map((el) => el.dataset['entryKey']!.split('|')[2]);
    page('/favorites');
    await screen.findAllByTestId('channel-tile');
    act(() => boxOf(screen.getAllByTestId('channel-tile')[0]!).focus());
    press('ArrowDown', { altKey: true });
    await waitFor(() => expect(shown('channel-tile')).toEqual(['c2', 'c1', 'c3', 'c4']));
    expect(at()).toBe('c1');
    cleanup();

    favoritesAsLines();
    page('/favorites');
    const rows = await screen.findAllByTestId('entry-row');
    act(() => boxOf(rows[5]!).focus());
    press('ArrowUp', { altKey: true });
    await waitFor(() => expect(shown('entry-row').slice(4, 6)).toEqual(['m2', 'm1']));
    expect(at()).toBe('m2');
    // At the end of its kind it goes no further.
    const moves = rpc.callsOf('favorites.reorder').length;
    press('ArrowUp', { altKey: true });
    expect(rpc.callsOf('favorites.reorder')).toHaveLength(moves);
  });

  it('Shift+F10 opens the menu of a tile, a poster and a line; none without an entry under the keyboard', async () => {
    await import('../components/EntryChannelMenu');
    page('/favorites');
    const tile = (await screen.findAllByTestId('channel-tile'))[1]!;
    press('F10', { shiftKey: true });
    expect(screen.queryByRole('menu')).toBeNull();
    act(() => boxOf(tile).focus());
    press('F10', { shiftKey: true });
    expect(await screen.findByRole('menu', { name: 'live c2' })).toBeTruthy();
    press('Escape');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    act(() => screen.getByRole('listbox', { name: 'Movies' }).focus());
    press('Home');
    press('ContextMenu');
    expect(await screen.findByRole('menu', { name: 'Actions for movie m1' })).toBeTruthy();
  });

  it('L puts a channel on a list, and does nothing on a movie', async () => {
    favoritesAsLines();
    page('/favorites');
    const rows = await screen.findAllByTestId('entry-row');
    act(() => boxOf(rows[4]!).focus());
    press('l');
    expect(useListsDialogs.getState().dialog).toBeNull();
    act(() => boxOf(rows[0]!).focus());
    press('l');
    expect(useListsDialogs.getState().dialog).toMatchObject({ kind: 'picker', channel: { ref: { itemId: 'c1' } } });
  });
});
