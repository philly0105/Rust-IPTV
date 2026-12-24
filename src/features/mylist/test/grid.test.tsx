// My List's posters, the view it opens in (a preference kept in this browser; the list of lines is one
// switch away), and the row of what was left half-watched above them.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ItemRef, PlaybackPosition } from '@/api/types';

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
const { shortcutRegistry } = await import('@/shell/shortcuts');

const m = (id: string, sourceId = 'src1'): ItemRef => ({ sourceId, contentType: 'movie', itemId: id });
const s = (id: string): ItemRef => ({ sourceId: 'src1', contentType: 'series', itemId: id });
const ARRIVAL = h.entry(m('m1'), 'Arrival', { addedAt: '2026-10-01T10:00:00Z' });
const DARK = h.entry(s('s1'), 'Dark', { addedAt: '2026-10-05T10:00:00Z' });
const HEAT = h.entry(m('m2'), 'Heat', { addedAt: '2026-10-03T10:00:00Z', watched: true });
const HALF: PlaybackPosition = {
  ref: m('m1'),
  positionSeconds: 1800,
  durationSeconds: 7200,
  updatedAt: '2026-10-12T00:00:00Z',
  watched: false,
  snapshot: { title: 'Arrival', contentType: 'movie' },
};

const grid = () => screen.getByRole('listbox', { name: 'My List' });
const cells = () => within(grid()).getAllByRole('option');
/** What a poster is called, without the marks that keep each part in its own writing direction. */
const nameOf = (cell: HTMLElement) => within(cell).getByRole('group').getAttribute('aria-label')!.replace(/[\u2066-\u2069]/g, '');
const names = () => cells().map(nameOf);
const cellOf = (title: string) => cells().find((c) => nameOf(c).startsWith(title))!;
/** The poster the keyboard is on. */
const cursor = () => {
  expect(document.activeElement).toBe(grid());
  return nameOf(document.getElementById(grid().getAttribute('aria-activedescendant')!)!);
};
/** Into the grid as Tab does, with the cursor on the first poster. */
const enter = () => {
  grid().focus();
  press('Home');
};
const press = (key: string, opts: Partial<KeyboardEventInit> = {}) => fireEvent.keyDown(document.activeElement!, { key, code: key.length === 1 ? `Key${key.toUpperCase()}` : key, ...opts });

async function open(entries = [ARRIVAL, DARK, HEAT], path = '/my-list') {
  const core = h.installCore(rpc, entries);
  h.renderAt(path, [
    { path: '/my-list', element: <MyListPage /> },
    { path: '/s/:sourceId/movie/:id', element: <p>movie page</p> },
  ]);
  await screen.findByTestId('mylist-list');
  return core;
}

beforeAll(h.installDomStubs);
beforeEach(() => {
  rpc.reset();
  h.resetShared();
  localStorage.removeItem('mylist.view');
  rpc.handlers['positions.get'] = () => null;
  rpc.handlers['positions.forSeries'] = () => [];
  rpc.handlers['catalog.item'] = () => null;
});
afterEach(() => {
  cleanup();
  shortcutRegistry.reset();
});

describe('My List as posters', () => {
  it('stand in the user order, with how far each was watched and what is finished on the picture', async () => {
    rpc.handlers['positions.continueWatching'] = () => [HALF];
    await open();
    expect(screen.getByTestId('mylist-page').dataset['view']).toBe('grid');
    expect(names()).toEqual(['Arrival, Movie, 25% watched', 'Dark, Show', 'Heat, Movie, Watched']);
    expect(within(cellOf('Arrival')).getByRole('progressbar', { hidden: true })).toBeTruthy();
    expect(within(cellOf('Heat')).queryByRole('progressbar', { hidden: true })).toBeNull();
  });

  it('two copies of a title say which source each is from; the others stay plain', async () => {
    await open([ARRIVAL, h.entry(m('x9', 'src2'), 'Arrival'), DARK]);
    expect(names()).toEqual(['Arrival, Movie, Home portal', 'Arrival, Movie, Backup list', 'Dark, Show']);
  });

  it('Enter and a press open the title', async () => {
    await open();
    enter();
    press('Enter');
    expect(await screen.findByText('movie page')).toBeTruthy();
    cleanup();
    h.resetShared();
    await open();
    fireEvent.click(cellOf('Heat'));
    expect(await screen.findByText('movie page')).toBeTruthy();
  });

  it('Delete removes the title under the cursor, and the cursor is on the one in its place, so the key can go on', async () => {
    const core = await open();
    enter();
    press('ArrowRight');
    expect(cursor()).toBe('Dark, Show');
    press('Delete');
    await waitFor(() => expect(h.lastToast()?.title).toBe('Removed Dark from My List'));
    await waitFor(() => expect(names()).toHaveLength(2));
    expect(cursor()).toBe('Heat, Movie, Watched');
    press('Delete');
    await waitFor(() => expect(h.titles(core.entries)).toEqual(['Arrival']));
    // The last one went: the one before it.
    await waitFor(() => expect(cursor()).toBe('Arrival, Movie'));
    press('Delete');
    // With nothing left, on to what is offered then.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('mylist-empty-browse')));
  });

  it('Alt with Up or Down moves the title, and the cursor goes along', async () => {
    const core = await open();
    enter();
    press('ArrowDown', { altKey: true });
    await waitFor(() => expect(h.titles(core.entries)).toEqual(['Dark', 'Arrival', 'Heat']));
    await waitFor(() => expect(names()[1]).toBe('Arrival, Movie'));
    expect(cursor()).toBe('Arrival, Movie');
    press('ArrowUp', { altKey: true });
    await waitFor(() => expect(h.titles(core.entries)).toEqual(['Arrival', 'Dark', 'Heat']));
    // A plain arrow still only moves the cursor.
    press('ArrowRight');
    expect(rpc.callsOf('watchlist.reorder')).toHaveLength(2);
  });

  it('a right click and Shift+F10 open the title menu, W marks a movie watched', async () => {
    const core = await open();
    rpc.handlers['userstate.setWatched'] = (raw) => {
      const a = raw as { ref: ItemRef; watched: boolean };
      core.entries = core.entries.map((e) => (e.ref.itemId === a.ref.itemId ? { ...e, watched: a.watched } : e));
    };
    fireEvent.contextMenu(cellOf('Heat'), { clientX: 40, clientY: 40 });
    const items = () => within(screen.getByRole('menu')).getAllByRole('menuitem').map((i) => i.textContent);
    await screen.findByRole('menu');
    expect(items()).toEqual(['Play', 'Open details', 'Mark as unwatched', 'Move up', 'Move down', 'Remove from My List']);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    enter();
    press('F10', { shiftKey: true });
    await screen.findByRole('menu');
    expect(items()).toContain('Mark as watched');
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    grid().focus();
    press('w');
    await waitFor(() => expect(h.lastToast()?.title).toBe('Marked Arrival as watched'));
    await waitFor(() => expect(names()[0]).toBe('Arrival, Movie, Watched'));
  });

  it('switches to the list and remembers the choice', async () => {
    await open([ARRIVAL, DARK]);
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'View' })).getByRole('radio', { name: 'List' }));
    expect(await screen.findAllByTestId('mylist-row')).toHaveLength(2);
    expect(localStorage.getItem('mylist.view')).toBe('list');
    cleanup();

    await open([ARRIVAL, DARK]);
    expect(await screen.findAllByTestId('mylist-row')).toHaveLength(2);
    expect(screen.queryByRole('listbox')).toBeNull();
    act(() => fireEvent.click(within(screen.getByRole('radiogroup', { name: 'View' })).getByRole('radio', { name: 'Grid' })));
    expect(names()).toHaveLength(2);
    expect(localStorage.getItem('mylist.view')).toBeNull();
  });
});

describe('what asks for the PIN (Ask mode)', () => {
  beforeEach(() => {
    rpc.handlers['parental.status'] = () => ({ enabled: true, mode: 'ask', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
    rpc.handlers['parental.check'] = (a) => (a as { items: { ref: ItemRef }[] }).items.map((i) => i.ref).filter((ref) => ref.itemId === 'm1');
    rpc.handlers['positions.continueWatching'] = () => [HALF];
  });

  it('has the lock on its poster, which does not open in place, and on its card above the list', async () => {
    await open();
    await waitFor(() => expect(names()).toEqual(['Arrival, Movie, 25% watched, Locked', 'Dark, Show', 'Heat, Movie, Watched']));
    expect(cells().map((c) => c.querySelector('[data-open-art]') !== null)).toEqual([false, true, true]);
    expect(within(screen.getByTestId('dashboard-rail-continue-watching')).getByTestId('card-locked')).toBeTruthy();
  });

  it('and on its line', async () => {
    localStorage.setItem('mylist.view', 'list');
    await open();
    await waitFor(() => expect(screen.getAllByTestId('mylist-row').map((r) => within(r).queryByTestId('row-locked') !== null)).toEqual([true, false, false]));
    expect(screen.getAllByTestId('mylist-row')[0]!.textContent).toMatch(/Locked.*Movie/);
  });
});

describe('what was left half-watched, above My List', () => {
  const shelf = () => screen.queryByTestId('dashboard-rail-continue-watching');

  it('is there when there is something to go on with, saved or not, and says how long it still runs', async () => {
    rpc.handlers['positions.continueWatching'] = () => [HALF, { ...HALF, ref: m('m7'), positionSeconds: 6180, snapshot: { title: 'Ronin', contentType: 'movie' } }];
    await open([DARK]);
    const cards = [...shelf()!.querySelectorAll('[data-rail-card]')].map((c) => c.getAttribute('aria-label')!.replace(/[\u2066-\u2069]/g, ''));
    expect(cards).toEqual(['Resume Arrival, 1h 30m left', 'Resume Ronin, 17m left']);
    // With the row on top, the list under it has a heading of its own.
    expect(screen.getByRole('heading', { level: 2, name: 'My List' })).toBeTruthy();
  });

  it('gives way to a filter, a search and Hide watched, and stays for another order', async () => {
    rpc.handlers['positions.continueWatching'] = () => [HALF];
    await open();
    expect(shelf()).not.toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: /Movies/ }));
    await waitFor(() => expect(shelf()).toBeNull());
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: /All/ }));
    await waitFor(() => expect(shelf()).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Hide watched' }));
    await waitFor(() => expect(shelf()).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Hide watched' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'da' } });
    await waitFor(() => expect(shelf()).toBeNull());
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
    fireEvent.change(screen.getByTestId('mylist-sort'), { target: { value: 'title' } });
    await waitFor(() => expect(shelf()).not.toBeNull());
  });

  it('is above an empty list too, and absent when nothing was started', async () => {
    rpc.handlers['positions.continueWatching'] = () => [HALF];
    h.installCore(rpc, []);
    h.renderAt('/my-list', [{ path: '/my-list', element: <MyListPage /> }]);
    await screen.findByTestId('mylist-empty');
    expect(shelf()).not.toBeNull();
    cleanup();
    h.resetShared();
    rpc.handlers['positions.continueWatching'] = () => [];
    await open();
    expect(shelf()).toBeNull();
  });
});
