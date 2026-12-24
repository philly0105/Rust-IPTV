// The /my-list page: filter, sort, search and Hide watched in the URL; reorder by keyboard, menu and
// drag; remove with Undo; the watched mark; and every designed state.
import { act, cleanup, createEvent, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ItemRef, WatchlistEntry } from '@/api/types';
import { scalePx, scaleRowPx, setUiScaleState } from '@/ui/scale';

const rpcMock = vi.hoisted(() => ({ current: null as null | { call: (cmd: string, args?: unknown) => Promise<unknown> } }));
vi.mock('@/api/transport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/transport')>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  isDesktop: false,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));

const h = await import('./harness');
const rpc = h.createRpcMock();
rpcMock.current = rpc;
const { MyListPage } = await import('../pages/MyListPage');
const { useShellStore } = await import('@/shell/store');
const { shortcutRegistry } = await import('@/shell/shortcuts');
const { LINE_HEIGHT, LINE_SPACING } = await import('@/features/library/components/SavedLine');

const m = (id: string, sourceId = 'src1'): ItemRef => ({ sourceId, contentType: 'movie', itemId: id });
const s = (id: string): ItemRef => ({ sourceId: 'src1', contentType: 'series', itemId: id });

const ARRIVAL = h.entry(m('m1'), 'Arrival', { addedAt: '2026-10-01T10:00:00Z' });
const DARK = h.entry(s('s1'), 'Dark', { addedAt: '2026-10-05T10:00:00Z', subtitle: '2017' });
const HEAT = h.entry(m('m2'), 'Heat', { addedAt: '2026-10-03T10:00:00Z', watched: true });
const BLADE = h.entry(m('m3'), 'Blade Runner', { addedAt: '2026-10-02T10:00:00Z' });
const LIST = [ARRIVAL, DARK, HEAT, BLADE];

function open(path = '/my-list') {
  return h.renderAt(path, [{ path: '/my-list', element: <MyListPage /> }]);
}

/** A row's title: its text alone, not the facts under it. */
const titleIn = (row: HTMLElement) => row.querySelector('[data-action="open"] [title]')!.textContent;
const shownTitles = () => screen.getAllByTestId('mylist-row').map(titleIn);
const rowOf = (title: string) => screen.getAllByTestId('mylist-row').find((r) => titleIn(r) === title)!;
const itemOf = (title: string) => rowOf(title).closest<HTMLElement>('[role="listitem"]')!;
const press = (el: HTMLElement, key: string, opts: Partial<KeyboardEventInit> = {}) =>
  fireEvent.keyDown(el, { key, code: key.length === 1 ? `Key${key.toUpperCase()}` : key, ...opts });
const header = () => useShellStore.getState().header;
const field = () => screen.getByRole('searchbox', { name: 'Search My List' }) as HTMLInputElement;
/** Picks an item of a row's menu, opened from its button. */
async function choose(title: string, item: string) {
  fireEvent.click(within(rowOf(title)).getByRole('button', { name: `Actions for ${title}` }));
  fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: item }));
}

async function loaded(entries: WatchlistEntry[] = LIST, path?: string) {
  const core = h.installCore(rpc, entries);
  open(path);
  await screen.findAllByTestId('mylist-row');
  return core;
}

beforeAll(h.installDomStubs);
beforeEach(() => {
  rpc.reset();
  h.resetShared();
  // These tests drive the list view; the poster grid (the default) has its own (grid.test.tsx).
  localStorage.setItem('mylist.view', 'list');
  rpc.handlers['positions.get'] = () => null;
  rpc.handlers['positions.forSeries'] = () => [];
});
afterEach(() => {
  cleanup();
  shortcutRegistry.reset();
});

describe('MyListPage: list and header', () => {
  it('lists every title in the user order with its place, under one row of tools', async () => {
    await loaded();
    expect(shownTitles()).toEqual(['Arrival', 'Dark', 'Heat', 'Blade Runner']);
    expect(screen.getAllByTestId('line-place').map((r) => r.textContent)).toEqual(['1', '2', '3', '4']);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('My List');
    // The chips carry the counts, so the head says the name alone.
    expect(header()?.title).toBe('My List');
    expect(header()?.subtitle).toBeUndefined();
    const tools = document.querySelector<HTMLElement>('[data-page-tools]')!;
    for (const part of [field(), screen.getByTestId('mylist-sort'), screen.getByRole('tablist'), screen.getByRole('radiogroup', { name: 'View' })]) expect(tools.contains(part)).toBe(true);
    expect(within(rowOf('Heat')).getByTestId('mylist-watched').textContent).toBe('Watched');
    expect(within(rowOf('Dark')).getByText('Show')).toBeTruthy();
    expect(within(rowOf('Dark')).getByText('2017')).toBeTruthy();
    expect(screen.getByRole('list', { name: 'My List' })).toBeTruthy();
  });

  it('opens a title from anywhere on its line; Play, the place and the menu button keep their own press', async () => {
    await loaded();
    const row = rowOf('Arrival');
    const hit = row.querySelector<HTMLElement>('[data-action="open"]')!;
    // The press is stretched over the whole line, and what stands beside it is above that.
    expect(hit.className).toContain('after:inset-0');
    for (const action of ['play', 'menu']) expect(row.querySelector(`[data-action="${action}"]`)!.closest('.z-1')).not.toBeNull();
    expect(within(row).getByTestId('line-grip').closest('.z-1')).not.toBeNull();
    // Two lines before a long name is cut, and the whole of it on hover.
    const title = hit.querySelector<HTMLElement>('[title]')!;
    expect(title.className).toContain('line-clamp-2');
    expect(title.title).toBe('Arrival');
  });

  it('names the source on each line only when the list spans several', async () => {
    await loaded();
    expect(screen.queryByText('Home portal')).toBeNull();
    cleanup();
    h.resetShared();
    await loaded([ARRIVAL, h.entry(m('x1', 'src2'), 'Ronin')]);
    expect(within(rowOf('Arrival')).getByText('Home portal')).toBeTruthy();
    expect(within(rowOf('Ronin')).getByText('Backup list')).toBeTruthy();
  });

  it('opens a title with Enter or a click on its name', async () => {
    await loaded();
    itemOf('Dark').focus();
    press(itemOf('Dark'), 'Enter');
    await waitFor(() => expect(h.location.current).toBe('/s/src1/series/s1'));
  });
});

describe('MyListPage: designed states', () => {
  it('shows a skeleton while the list loads', async () => {
    h.installCore(rpc, LIST);
    rpc.handlers['watchlist.list'] = () => new Promise(() => undefined);
    open();
    const loading = await screen.findByTestId('mylist-loading');
    expect(loading.getAttribute('role')).toBe('status');
    expect(loading.textContent).toContain('Loading My List');
    // The tools keep their place, without counts nobody knows yet.
    expect(screen.getAllByRole('tab').map((x) => x.textContent)).toEqual(['All', 'Movies', 'Shows']);
  });

  it('shows the error with a hint, and Retry loads the list', async () => {
    const core = h.installCore(rpc, LIST);
    core.fail['watchlist.list'] = 'db';
    open();
    await screen.findByText(/stored by the app, not your provider/);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findAllByTestId('mylist-row');
    expect(shownTitles()).toHaveLength(4);
  });

  it('invites saving when empty, with a way to browse', async () => {
    h.installCore(rpc, []);
    open();
    const empty = await screen.findByTestId('mylist-empty');
    expect(within(empty).getByText('Nothing saved yet')).toBeTruthy();
    await waitFor(() => expect(within(empty).getByTestId('mylist-empty-browse').getAttribute('href')).toBe('/s/src1/movies'));
    expect(within(empty).getByTestId('mylist-empty-browse-series').getAttribute('href')).toBe('/s/src1/series');
    // Nothing to filter, order or search.
    expect(document.querySelector('[data-page-tools]')).toBeNull();
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('asks for a source first when there is none', async () => {
    // The dialog is a lazy chunk: loaded ahead, so a slow transform under load does not outlast findBy.
    await import('@/features/sources/components/AddSourceDialog');
    h.installCore(rpc, []);
    rpc.handlers['sources.list'] = () => [];
    open();
    // The state every page shows without a source: Add a source opens the dialog right here.
    const add = await screen.findByTestId('mylist-empty-add-source');
    expect(add.tagName).toBe('BUTTON');
    expect(screen.getByText(/Add a source first/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Import a backup' }).getAttribute('href')).toBe('/settings/backup');
    fireEvent.click(add);
    expect(await screen.findByTestId('add-source-dialog')).toBeTruthy();
  });

  it('says when a type filter empties the list, and Show all clears it', async () => {
    h.installCore(rpc, [ARRIVAL, HEAT]);
    open('/my-list?type=series');
    await screen.findByText('No shows in My List');
    fireEvent.click(screen.getByTestId('mylist-show-all'));
    await screen.findAllByTestId('mylist-row');
    expect(h.location.current).toBe('/my-list');
  });

  it('says when everything here is watched, and Show watched brings it back', async () => {
    h.installCore(rpc, [HEAT]);
    open('/my-list?watched=hide');
    await screen.findByText('All watched');
    expect(screen.getByText('The one title here is watched. Show watched titles to see it again.')).toBeTruthy();
    fireEvent.click(screen.getByTestId('mylist-show-watched'));
    await screen.findAllByTestId('mylist-row');
    expect(h.location.current).toBe('/my-list');
  });

  it('says when the search matches nothing, and Clear search resets it', async () => {
    h.installCore(rpc, LIST);
    open('/my-list?q=zzz');
    await screen.findByText('Nothing in My List matches “zzz”.');
    fireEvent.click(screen.getByTestId('mylist-clear-search'));
    await screen.findAllByTestId('mylist-row');
    expect(h.location.current).toBe('/my-list');
  });
});

describe('MyListPage: filter, sort, search, Hide watched', () => {
  it('filters by type with counts on the tabs, mirrored in the URL', async () => {
    await loaded();
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['All4', 'Movies3', 'Shows1']);
    fireEvent.click(screen.getByRole('tab', { name: /Movies/ }));
    await waitFor(() => expect(shownTitles()).toEqual(['Arrival', 'Heat', 'Blade Runner']));
    expect(h.location.current).toBe('/my-list?type=movie');
    expect(screen.getByRole('tab', { name: /Movies/ }).getAttribute('aria-selected')).toBe('true');
    // Ranks stay the place in the whole list.
    expect(screen.getAllByTestId('line-place').map((r) => r.textContent)).toEqual(['1', '3', '4']);
  });

  it('sorts by newest add or title; ranks and move controls show only in the user order', async () => {
    await loaded();
    const sort = screen.getByTestId('mylist-sort') as HTMLSelectElement;
    fireEvent.change(sort, { target: { value: 'added' } });
    await waitFor(() => expect(shownTitles()).toEqual(['Dark', 'Heat', 'Blade Runner', 'Arrival']));
    expect(h.location.current).toBe('/my-list?sort=added');
    expect(screen.queryAllByTestId('line-place')).toHaveLength(0);
    expect(screen.queryAllByTestId('line-grip')).toHaveLength(0);

    fireEvent.change(sort, { target: { value: 'title' } });
    await waitFor(() => expect(shownTitles()).toEqual(['Arrival', 'Blade Runner', 'Dark', 'Heat']));
    expect(h.location.current).toBe('/my-list?sort=title');
  });

  it('hides watched titles with the chip', async () => {
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Hide watched' }));
    await waitFor(() => expect(shownTitles()).toEqual(['Arrival', 'Dark', 'Blade Runner']));
    expect(h.location.current).toBe('/my-list?watched=hide');
  });

  it('has no such chip when nothing in view is watched', async () => {
    await loaded([ARRIVAL, DARK]);
    expect(screen.queryByRole('button', { name: 'Hide watched' })).toBeNull();
  });

  it('searches accent-blind, mirrored in the URL', async () => {
    await loaded([...LIST, h.entry(m('m9'), 'Amélie')]);
    fireEvent.change(field(), { target: { value: 'amelie' } });
    await waitFor(() => expect(shownTitles()).toEqual(['Amélie']));
    expect(h.location.current).toBe('/my-list?q=amelie');
    expect(field().value).toBe('amelie');
  });

  it('keeps the search box when it matches nothing, and ArrowDown moves on to the list', async () => {
    h.installCore(rpc, LIST);
    open('/my-list?q=zzz');
    await screen.findByText('Nothing in My List matches “zzz”.');
    expect(field().value).toBe('zzz');
    field().focus();
    fireEvent.change(field(), { target: { value: 'dar' } });
    await waitFor(() => expect(shownTitles()).toEqual(['Dark']));
    expect(fireEvent.keyDown(field(), { key: 'ArrowDown' })).toBe(false);
    expect(document.activeElement).toBe(itemOf('Dark'));
  });

  it('restores filter, sort and Hide watched from the URL', async () => {
    await loaded(LIST, '/my-list?type=movie&sort=title&watched=hide');
    expect(shownTitles()).toEqual(['Arrival', 'Blade Runner']);
    expect(screen.getByRole('button', { name: 'Hide watched' }).getAttribute('aria-pressed')).toBe('true');
  });
});

describe('MyListPage: the title menu', () => {
  it('opens on a right click with play, details, the watched mark, the moves and remove', async () => {
    await loaded();
    fireEvent.contextMenu(rowOf('Arrival'));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      'Play',
      'Open details',
      'Mark as watched',
      'Move up',
      'Move down',
      'Remove from My List',
    ]);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Remove from My List' }));
    await waitFor(() => expect(rpc.callsOf('watchlist.remove')).toHaveLength(1));
  });

  it('opens from Shift+F10 on the focused title, without the moves in another sort', async () => {
    await loaded(LIST, '/my-list?sort=title');
    itemOf('Dark').focus();
    press(itemOf('Dark'), 'F10', { shiftKey: true });
    const menu = await screen.findByRole('menu');
    // A series with nothing started has no one episode to play, and no watched mark here.
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Open details', 'Remove from My List']);
  });
});

describe('MyListPage: reorder', () => {
  it('moves the focused title with Alt+ArrowDown / Alt+ArrowUp and keeps focus on it', async () => {
    const core = await loaded();
    itemOf('Arrival').focus();
    press(itemOf('Arrival'), 'ArrowDown', { altKey: true });
    await waitFor(() => expect(h.titles(core.entries)).toEqual(['Dark', 'Arrival', 'Heat', 'Blade Runner']));
    expect(shownTitles()).toEqual(['Dark', 'Arrival', 'Heat', 'Blade Runner']);
    await waitFor(() => expect(document.activeElement).toBe(itemOf('Arrival')));

    press(itemOf('Arrival'), 'ArrowUp', { altKey: true });
    await waitFor(() => expect(h.titles(core.entries)).toEqual(['Arrival', 'Dark', 'Heat', 'Blade Runner']));
    expect(rpc.callsOf('watchlist.reorder')).toHaveLength(2);
  });

  it('does nothing past the ends', async () => {
    await loaded();
    itemOf('Arrival').focus();
    press(itemOf('Arrival'), 'ArrowUp', { altKey: true });
    itemOf('Blade Runner').focus();
    press(itemOf('Blade Runner'), 'ArrowDown', { altKey: true });
    await act(async () => undefined);
    expect(rpc.callsOf('watchlist.reorder')).toHaveLength(0);
  });

  it('in a filtered view moves among the rows on screen; the others keep their slots', async () => {
    const core = await loaded(LIST, '/my-list?type=movie');
    // Movies: Arrival, Heat, Blade Runner. Blade Runner up past Heat.
    itemOf('Blade Runner').focus();
    press(itemOf('Blade Runner'), 'ArrowUp', { altKey: true });
    await waitFor(() => expect(h.titles(core.entries)).toEqual(['Arrival', 'Dark', 'Blade Runner', 'Heat']));
  });

  it('moves from the row menu, which offers nothing past the ends', async () => {
    const core = await loaded();
    await choose('Heat', 'Move up');
    await waitFor(() => expect(h.titles(core.entries)).toEqual(['Arrival', 'Heat', 'Dark', 'Blade Runner']));
    const offers = async (title: string, item: string) => {
      fireEvent.contextMenu(rowOf(title));
      const can = !within(await screen.findByRole('menu')).getByRole<HTMLButtonElement>('menuitem', { name: item }).disabled;
      fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
      return can;
    };
    expect(await offers('Arrival', 'Move up')).toBe(false);
    expect(await offers('Arrival', 'Move down')).toBe(true);
    expect(await offers('Blade Runner', 'Move down')).toBe(false);
  });

  it('moves by drag and drop: the upper half of a row drops before it, the lower half after', async () => {
    const core = await loaded();
    const data = new Map<string, string>();
    const dataTransfer = {
      setData: (k: string, v: string) => data.set(k, v),
      getData: (k: string) => data.get(k) ?? '',
      effectAllowed: 'all',
      dropEffect: 'none',
    };
    // jsdom has no DragEvent, so clientY has to be put on the event by hand.
    const at = (kind: 'dragOver' | 'drop', el: HTMLElement, clientY: number) => {
      const ev = createEvent[kind](el, { dataTransfer });
      Object.defineProperty(ev, 'clientY', { value: clientY });
      fireEvent(el, ev);
    };
    const drag = async (from: string, onto: string, clientY: number) => {
      fireEvent.dragStart(within(rowOf(from)).getByTestId('line-grip'), { dataTransfer });
      const target = rowOf(onto);
      target.getBoundingClientRect = () => ({ top: 0, height: 88, bottom: 88, left: 0, right: 600, width: 600, x: 0, y: 0, toJSON: () => ({}) });
      at('dragOver', target, clientY);
      await waitFor(() => expect(within(rowOf(onto)).getByTestId('drop-mark')).toBeTruthy());
      at('drop', rowOf(onto), clientY);
    };

    await drag('Blade Runner', 'Arrival', 10);
    expect(data.get('text/plain')).toBe('Blade Runner');
    await waitFor(() => expect(h.titles(core.entries)).toEqual(['Blade Runner', 'Arrival', 'Dark', 'Heat']));
    await waitFor(() => expect(shownTitles()).toEqual(['Blade Runner', 'Arrival', 'Dark', 'Heat']));
    expect(screen.queryByTestId('drop-mark')).toBeNull();

    await drag('Blade Runner', 'Dark', 70);
    await waitFor(() => expect(h.titles(core.entries)).toEqual(['Arrival', 'Dark', 'Blade Runner', 'Heat']));
  });

  it('puts the old order back and says so when the core refuses', async () => {
    const core = await loaded();
    core.fail['watchlist.reorder'] = 'db';
    itemOf('Arrival').focus();
    press(itemOf('Arrival'), 'ArrowDown', { altKey: true });
    await waitFor(() => expect(h.lastToast()?.title).toBe("Couldn't save the new order"));
    await waitFor(() => expect(shownTitles()).toEqual(['Arrival', 'Dark', 'Heat', 'Blade Runner']));
  });

  it('sends a burst of moves to the core one at a time, in press order', async () => {
    const core = await loaded();
    // Hold the core so all three presses queue up behind the first.
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const reorder = rpc.handlers['watchlist.reorder']!;
    rpc.handlers['watchlist.reorder'] = async (a) => {
      await gate;
      return reorder(a);
    };
    itemOf('Arrival').focus();
    // Back to back, before React re-renders: each press still moves one further.
    for (let i = 0; i < 3; i += 1) press(document.activeElement as HTMLElement, 'ArrowDown', { altKey: true });
    // The page shows the final order while the core is still held, and focus stays on the moved row.
    await waitFor(() => expect(shownTitles()).toEqual(['Dark', 'Heat', 'Blade Runner', 'Arrival']));
    expect(document.activeElement).toBe(itemOf('Arrival'));
    expect(rpc.callsOf('watchlist.reorder')).toHaveLength(1);
    const lists = rpc.callsOf('watchlist.list').length;
    release();
    await waitFor(() => expect(rpc.callsOf('watchlist.reorder')).toHaveLength(3));
    await waitFor(() => expect(h.titles(core.entries)).toEqual(['Dark', 'Heat', 'Blade Runner', 'Arrival']));
    // One refetch after the last move, not one per move.
    await waitFor(() => expect(rpc.callsOf('watchlist.list')).toHaveLength(lists + 1));
    await act(async () => undefined);
    expect(rpc.callsOf('watchlist.list')).toHaveLength(lists + 1);
    expect(shownTitles()).toEqual(['Dark', 'Heat', 'Blade Runner', 'Arrival']);
  });
});

describe('MyListPage: remove and watched', () => {
  it('removes the focused title with Delete; Undo puts it back in its place', async () => {
    const core = await loaded();
    itemOf('Heat').focus();
    press(itemOf('Heat'), 'Delete');
    await waitFor(() => expect(h.lastToast()?.title).toBe('Removed Heat from My List'));
    expect(h.titles(core.entries)).toEqual(['Arrival', 'Dark', 'Blade Runner']);
    await waitFor(() => expect(shownTitles()).toEqual(['Arrival', 'Dark', 'Blade Runner']));
    expect(screen.getByRole('tab', { name: /All/ }).textContent).toBe('All3');

    act(() => h.lastToast()!.action!.onClick());
    await waitFor(() => expect(h.titles(core.entries)).toEqual(['Arrival', 'Dark', 'Heat', 'Blade Runner']));
    await waitFor(() => expect(shownTitles()).toEqual(['Arrival', 'Dark', 'Heat', 'Blade Runner']));
  });

  it('removes from the row menu and restores the row when the core refuses', async () => {
    const core = await loaded();
    core.fail['watchlist.remove'] = 'not_found';
    await choose('Dark', 'Remove from My List');
    await waitFor(() => expect(h.lastToast()?.variant).toBe('error'));
    expect(h.lastToast()).toMatchObject({ title: "Couldn't remove Dark from My List", description: "This title's source was removed." });
    await waitFor(() => expect(shownTitles()).toContain('Dark'));
  });

  it('marks the focused movie watched with W, with Undo; W on a series does nothing', async () => {
    const core = await loaded();
    rpc.handlers['userstate.setWatched'] = (raw) => {
      const a = raw as { ref: ItemRef; watched: boolean };
      core.entries = core.entries.map((e) => (e.ref.itemId === a.ref.itemId ? { ...e, watched: a.watched } : e));
    };
    rpc.handlers['positions.remove'] = () => undefined;
    rpc.handlers['positions.set'] = () => undefined;

    itemOf('Dark').focus();
    press(itemOf('Dark'), 'w');
    await act(async () => undefined);
    expect(rpc.callsOf('userstate.setWatched')).toHaveLength(0);

    itemOf('Arrival').focus();
    press(itemOf('Arrival'), 'w');
    await waitFor(() => expect(h.lastToast()?.title).toBe('Marked Arrival as watched'));
    expect(rpc.callsOf('userstate.setWatched')).toEqual([{ ref: m('m1'), watched: true }]);
    await waitFor(() => expect(within(rowOf('Arrival')).getByTestId('mylist-watched')).toBeTruthy());
    expect(h.lastToast()?.action?.label).toBe('Undo');
  });

  it('the menu says what a watched movie can be marked as', async () => {
    const core = await loaded();
    rpc.handlers['userstate.setWatched'] = (raw) => {
      const a = raw as { ref: ItemRef; watched: boolean };
      core.entries = core.entries.map((e) => (e.ref.itemId === a.ref.itemId ? { ...e, watched: a.watched } : e));
    };
    await choose('Heat', 'Mark as unwatched');
    await waitFor(() => expect(h.lastToast()?.title).toBe('Marked Heat as unwatched'));
    await waitFor(() => expect(within(rowOf('Heat')).queryByTestId('mylist-watched')).toBeNull());
  });

  it('a watched change and its Undo refresh the VOD grid pages Hide watched filters', async () => {
    const { queryClient } = await import('@/api/query');
    const core = await loaded();
    rpc.handlers['userstate.setWatched'] = (raw) => {
      const a = raw as { ref: ItemRef; watched: boolean };
      core.entries = core.entries.map((e) => (e.ref.itemId === a.ref.itemId ? { ...e, watched: a.watched } : e));
    };
    rpc.handlers['positions.remove'] = () => undefined;
    rpc.handlers['positions.set'] = () => undefined;
    const grid = ['catalog.movies', { sourceId: 'src1', query: { offset: 0, limit: 60 }, hideWatched: true }] as const;
    const stale = () => queryClient.getQueryState(grid)?.isInvalidated ?? false;

    queryClient.setQueryData(grid, []);
    await choose('Arrival', 'Mark as watched');
    await waitFor(() => expect(h.lastToast()?.action?.label).toBe('Undo'));
    await waitFor(() => expect(stale()).toBe(true));

    queryClient.setQueryData(grid, []);
    act(() => h.lastToast()!.action!.onClick());
    await waitFor(() => expect(stale()).toBe(true));
  });

  it('ignores page keys typed into the search field', async () => {
    await loaded();
    field().focus();
    press(field(), 'Delete');
    press(field(), 'w');
    await act(async () => undefined);
    expect(rpc.callsOf('watchlist.remove')).toHaveLength(0);
    expect(rpc.callsOf('userstate.setWatched')).toHaveLength(0);
  });

  it('registers its keys for the ? overlay under My List; the move keys only in the user order', async () => {
    await loaded();
    const mine = () =>
      shortcutRegistry
        .list()
        .filter((x) => x.area === 'My List')
        .map((x) => [x.combo, x.description]);
    expect(mine()).toEqual([
      ['alt+arrowup', 'Move the focused title up'],
      ['alt+arrowdown', 'Move the focused title down'],
      ['delete', 'Remove the focused title'],
      ['w', 'Mark the focused movie watched or unwatched'],
      ['shift+f10', 'Open the menu for the title under the cursor'],
      ['contextmenu', 'Open the menu for the title under the cursor'],
    ]);
    fireEvent.change(screen.getByTestId('mylist-sort'), { target: { value: 'title' } });
    await waitFor(() => expect(mine().map(([combo]) => combo)).toEqual(['delete', 'w', 'shift+f10', 'contextmenu']));
  });
});

describe('MyListPage: rows and gaps at the UI scale', () => {
  afterEach(() => {
    cleanup();
    setUiScaleState(1, 'comfortable');
  });

  it('reserves each list row at the UI scale and density, and follows a change while the page is open', async () => {
    setUiScaleState(1.25, 'comfortable');
    await loaded();
    const slots = () => screen.getAllByTestId('mylist-row').map((r) => r.closest<HTMLElement>('[role="listitem"]')!);
    // Each row starts where the one above it ends, so the rem-sized poster and text never overlap.
    const expectSlots = (h: number) =>
      slots().forEach((slot, i) => {
        expect(slot.style.height, `row ${i} height`).toBe(`${h}px`);
        expect(slot.style.transform, `row ${i} offset`).toBe(`translateY(${i * h}px)`);
      });
    // Compact keeps the small text under the title and tightens the rest.
    const large = scaleRowPx(LINE_HEIGHT, LINE_SPACING, 1.25, 'comfortable');
    expect(large).toBeGreaterThan(LINE_HEIGHT);
    expectSlots(large);

    act(() => setUiScaleState(1, 'compact'));
    const compact = scaleRowPx(LINE_HEIGHT, LINE_SPACING, 1, 'compact');
    expect(compact).toBeLessThan(LINE_HEIGHT);
    expectSlots(compact);
  });

  it("scales the poster grid's gap with the UI scale and density", async () => {
    localStorage.removeItem('mylist.view');
    setUiScaleState(1.25, 'compact');
    h.installCore(rpc, LIST);
    open();
    const grid = await screen.findByTestId('mylist-list');
    const row = (await within(grid).findAllByRole('option'))[0]!.parentElement!;
    // The 16 px gap at 125 % and compact's 0.875, as VirtualGrid spaces the VOD poster grids.
    expect(row.style.columnGap).toBe(`${scalePx(16, 1.25, 'compact', true)}px`);
  });
});
