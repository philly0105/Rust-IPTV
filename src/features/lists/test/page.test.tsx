// The list page (/lists/:listId) and /lists: channels from several sources as tiles or lines, played
// through Live's playChannel with zapping kept in the list, put in order and taken off by hand, the
// dropped channels under them, and the designed empty states.
import { act, cleanup, createEvent, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_SETTINGS, itemKey, type Channel, type EpgProgram, type ParentalLock, type Settings, type SourceKind } from '@/api/types';

const rpcMock = vi.hoisted(() => ({ current: null as null | { call: (cmd: string, args?: unknown) => Promise<unknown> } }));
const played = vi.hoisted(() => [] as { channel: Channel; kind: SourceKind | undefined; now: string | undefined; name: string }[]);
const replayed = vi.hoisted(() => [] as { channel: Channel; program: EpgProgram; from: number | undefined }[]);
vi.mock('@/api/transport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/transport')>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  isDesktop: false,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
// The player itself is out of scope: recorders for what is played.
vi.mock('../deps', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../deps')>()),
  playChannel: async (channel: Channel, kind: SourceKind | undefined, now: string | undefined, name: string) => {
    played.push({ channel, kind, now, name });
  },
  playCatchup: async (channel: Channel, _kind: SourceKind, program: EpgProgram, _at: number, _name: string, from?: number) => {
    replayed.push({ channel, program, from });
  },
  sourceKindOf: async (sourceId: string) => (sourceId === 'src2' ? 'm3u' : 'xtream'),
}));

const h = await import('./harness');
const rpc = h.createRpcMock();
rpcMock.current = rpc;
const { ListPage } = await import('../pages/ListPage');
const { ListsIndexPage } = await import('../pages/ListsIndexPage');
const { ListsDialogHost } = await import('../host');
// Load the lazy dialogs up front so a busy run doesn't outlast findBy's timeout.
await Promise.all([import('../dialogs/CreateListDialog'), import('../dialogs/EditItemsDialog'), import('../dialogs/RenameListDialog')]);
const { CustomListRails } = await import('../rails');
const { ChannelMenuHost } = await import('@/shell/dashboard/ChannelCardMenu');
const { usePlayerStore } = await import('../deps');
const { useShellStore } = await import('@/shell/store');
const { usePlaying } = await import('@/shell/playing');
const { useListsDialogs } = await import('../store');
const { resetPendingRemovalsForTests, usePendingRemovals } = await import('@/features/sources/lib/pendingRemoval');

const BBC = h.channel('1', 'BBC One');
const CNN = h.channel('2', 'CNN', { sourceId: 'src2' });
const ARTE = h.channel('3', 'Arte');
const GONE = h.channel('9', 'Old Sports');
const GONE2 = h.channel('10', 'Old Movies');

const routes = [
  { path: '/lists', element: <ListsIndexPage /> },
  { path: '/lists/:listId', element: <ListPage /> },
];
/** The channels on show, whichever view they are in. */
const rows = () => [...document.querySelectorAll<HTMLElement>('[data-testid="list-channels"] [data-row-index]')];
const names = () => rows().map((r) => heard(open(r).getAttribute('aria-label')!));
const open = (row: HTMLElement) => row.querySelector<HTMLElement>('[data-action="open"]')!;
/** A name as it is heard: without the marks round each part of it. */
const heard = (name: string) => name.replace(/[\u2066-\u2069]/g, '');
const chip = (name: RegExp) => within(screen.getByTestId('list-tabs')).getByRole('tab', { name });
const asLines = () => localStorage.setItem('lists.view', 'list');
const stored = (core: ReturnType<typeof h.installCore>) => core.lists[0]!.items.map((i) => i.title);
const liveSource = (ref: Channel['ref']) => ({ url: 'http://x/1.ts', kind: 'direct' as const, title: 'BBC One', ref, isLive: true, isRadio: false });

function stubLiveExtras() {
  rpc.handlers['epg.programs'] = () => [];
  rpc.handlers['epg.mapping'] = () => null;
  rpc.handlers['recent.list'] = () => [];
  rpc.handlers['channels.edits'] = () => [];
  rpc.handlers['settings.update'] = (a) => a;
}
/** What the guide has on: every channel its own programme, ten minutes in, twenty to go. */
const onAir = (...channels: Channel[]) => {
  const start = new Date(Date.now() - 10 * 60_000).toISOString();
  const end = new Date(Date.now() + 20 * 60_000).toISOString();
  rpc.handlers['epg.nowNext'] = () =>
    Object.fromEntries(channels.map((c) => [itemKey(c.ref), { now: { channelId: c.ref.itemId, start, end, title: `${c.name} Tonight` } }]));
};

beforeAll(h.installDomStubs);
beforeEach(() => {
  rpc.reset();
  h.resetShared();
  played.length = 0;
  replayed.length = 0;
  localStorage.clear();
  usePlayerStore.setState({ zapContext: undefined, source: undefined });
  usePlaying.setState({ item: null });
  resetPendingRemovalsForTests();
});
afterEach(cleanup);

describe('list page', () => {
  it('shows the channels in list order, the sources they come from, and the lists with the open one chosen', async () => {
    h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC, CNN, ARTE]), h.coreList('L2', 'Kids', [CNN])]);
    stubLiveExtras();
    onAir(BBC);
    h.renderAt('/lists/L1', routes);
    await waitFor(() => expect(rows()).toHaveLength(3));
    await waitFor(() => expect(names()).toEqual([expect.stringMatching(/^Play BBC One, BBC One Tonight, \d+\S* left$/), 'Play CNN', 'Play Arte']));
    const sources = screen.getByTestId('list-sources');
    expect(within(sources).getByText('Home portal').parentElement!.textContent).toContain('2');
    expect(within(sources).getByText('Backup list').parentElement!.textContent).toContain('1');
    expect(chip(/Sports/).getAttribute('aria-selected')).toBe('true');
    expect(chip(/Kids/).getAttribute('aria-selected')).toBe('false');
    expect(screen.getByRole('heading', { name: 'Sports' })).toBeTruthy();
    // The window is called after the list, the page after the place it is in.
    expect(useShellStore.getState().header).toMatchObject({ title: 'Channel lists', documentTitle: 'Sports' });
    // Nothing plays in the page: a channel opens in the full window.
    expect(document.querySelector('video')).toBeNull();
  });

  it('one on a line, each channel has its place, its number and its source', async () => {
    asLines();
    h.installCore(rpc, [h.coreList('L1', 'Sports', [{ ...BBC, number: 101 }, CNN])]);
    stubLiveExtras();
    onAir(BBC, CNN);
    h.renderAt('/lists/L1', routes);
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(screen.getAllByTestId('line-place').map((p) => p.textContent)).toEqual(['1', '2']);
    await waitFor(() => expect(heard(rows()[0]!.textContent!)).toContain('BBC One Tonight · Channel 101 · Home portal'));
    expect(heard(rows()[1]!.textContent!)).toContain('CNN Tonight · Backup list');
  });

  it('plays a channel through Live and keeps zapping inside the list', async () => {
    h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC, CNN])]);
    stubLiveExtras();
    onAir(CNN);
    h.renderAt('/lists/L1', routes);
    await waitFor(() => expect(names()[1]).toContain('CNN Tonight'));
    fireEvent.click(open(rows()[1]!));
    await waitFor(() => expect(played.map((p) => [p.channel.name, p.kind, p.now, p.name])).toEqual([['CNN', 'm3u', 'CNN Tonight', 'CNN']]));
    expect(usePlayerStore.getState().zapContext).toEqual({ sourceId: 'src2', listId: 'L1' });
    // The keyboard stops at the channel itself, and Enter plays it.
    fireEvent.keyDown(rows()[0]!, { key: 'Enter' });
    await waitFor(() => expect(played.at(-1)!.channel.name).toBe('BBC One'));
  });

  it('with the double click setting one click plays nothing, two do, and Enter still does', async () => {
    h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC])]);
    stubLiveExtras();
    rpc.handlers['settings.get'] = () => ({ ...DEFAULT_SETTINGS, openStreamOnDoubleClick: true });
    h.renderAt('/lists/L1', routes);
    await waitFor(() => expect(rows()).toHaveLength(1));
    await waitFor(() => expect(rpc.callsOf('settings.get').length).toBeGreaterThan(0));
    fireEvent.click(open(rows()[0]!), { detail: 1 });
    await new Promise((r) => setTimeout(r, 30));
    expect(played).toEqual([]);
    fireEvent.doubleClick(open(rows()[0]!));
    await waitFor(() => expect(played).toHaveLength(1));
    fireEvent.keyDown(rows()[0]!, { key: 'Enter' });
    await waitFor(() => expect(played).toHaveLength(2));
  });

  describe('Watch this list', () => {
    const watched = (...channels: Channel[]) =>
      (rpc.handlers['recent.list'] = () => channels.map((c) => ({ ref: c.ref, snapshot: { title: c.name, contentType: 'live' }, viewedAt: new Date().toISOString() })));

    it('goes on with the channel of the list that was watched last, else begins at its top', async () => {
      h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC, CNN, ARTE])]);
      stubLiveExtras();
      const first = h.renderAt('/lists/L1', routes);
      await waitFor(() => expect(rows()).toHaveLength(3));
      expect(screen.getByTestId('list-watch').getAttribute('title')).toBe('Play BBC One');
      first.unmount();
      h.resetShared();
      // What was watched since and is not on the list does not count.
      watched(GONE, ARTE, CNN);
      h.renderAt('/lists/L1', routes);
      await waitFor(() => expect(screen.getByTestId('list-watch').getAttribute('title')).toBe('Play Arte'));
      fireEvent.click(screen.getByRole('button', { name: 'Watch this list' }));
      await waitFor(() => expect(played.map((p) => p.channel.name)).toEqual(['Arte']));
      expect(usePlayerStore.getState().zapContext).toEqual({ sourceId: 'src1', listId: 'L1' });
    });

    it('offers to go back to a catch-up programme where it stopped', async () => {
      const caught = { ...BBC, archive: { enabled: true, durationHours: 7 * 24 } };
      h.installCore(rpc, [h.coreList('L1', 'Sports', [caught, CNN])]);
      stubLiveExtras();
      const start = new Date(Date.now() - 26 * 3600_000);
      const program = { channelId: '1', title: 'Late film', start: start.toISOString(), end: new Date(+start + 2 * 3600_000).toISOString() };
      localStorage.setItem('player.catchupResume', JSON.stringify({ ref: BBC.ref, program, positionSeconds: 1500 }));
      h.renderAt('/lists/L1', routes);
      const resume = await screen.findByTestId('list-resume');
      expect(heard(resume.textContent!)).toContain('Late film');
      expect(resume.textContent).toContain('25');
      fireEvent.click(resume);
      await waitFor(() => expect(replayed).toEqual([{ channel: caught, program, from: 1500 }]));
      expect(played).toEqual([]);
    });
  });

  describe('switching lists while a channel plays', () => {
    /** Holds `lists.items` of `id` until `release()`, so the page sits on the previous list's rows. */
    function holdItems(id: string) {
      const real = rpc.handlers['lists.items']!;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      rpc.handlers['lists.items'] = async (args) => {
        if ((args as { id: string }).id === id) await gate;
        return real(args);
      };
      return () => act(() => release());
    }
    const playing = (ref: Channel['ref']) =>
      act(() => {
        usePlayerStore.setState({ source: liveSource(ref), zapContext: { sourceId: ref.sourceId, listId: 'L2' } });
        usePlaying.setState({ item: { ref, isLive: true, title: 'BBC One' } });
      });

    it('keeps zapping in the old list when the new one does not hold the channel', async () => {
      h.installCore(rpc, [h.coreList('L1', 'Zap one', [CNN]), h.coreList('L2', 'Zap two', [BBC, ARTE])]);
      stubLiveExtras();
      h.renderAt('/lists/L2', routes);
      await waitFor(() => expect(rows()).toHaveLength(2));
      playing(BBC.ref);
      const release = holdItems('L1');
      fireEvent.click(chip(/Zap one/));
      await waitFor(() => expect(h.location.current).toBe('/lists/L1'));
      // The previous list's rows are still up (they hold BBC One): no switch, and nothing is done to them.
      await waitFor(() => expect(rpc.callsOf('lists.items')).toContainEqual({ id: 'L1' }));
      expect(names()).toEqual(['Play BBC One', 'Play Arte']);
      expect(usePlayerStore.getState().zapContext).toEqual({ sourceId: 'src1', listId: 'L2' });
      expect(screen.queryByTestId('list-watch')).toBeNull();
      fireEvent.click(open(rows()[1]!));
      expect(played).toEqual([]);
      release();
      await waitFor(() => expect(names()).toEqual(['Play CNN']));
      expect(usePlayerStore.getState().zapContext).toEqual({ sourceId: 'src1', listId: 'L2' });
    });

    it('moves zapping to the new list once its own rows show the channel', async () => {
      h.installCore(rpc, [h.coreList('L1', 'Zap one', [CNN, BBC]), h.coreList('L2', 'Zap two', [BBC, ARTE])]);
      stubLiveExtras();
      h.renderAt('/lists/L2', routes);
      await waitFor(() => expect(rows()).toHaveLength(2));
      playing(BBC.ref);
      const release = holdItems('L1');
      fireEvent.click(chip(/Zap one/));
      await waitFor(() => expect(rpc.callsOf('lists.items')).toContainEqual({ id: 'L1' }));
      expect(usePlayerStore.getState().zapContext?.listId).toBe('L2');
      release();
      await waitFor(() => expect(usePlayerStore.getState().zapContext).toEqual({ sourceId: 'src1', listId: 'L1' }));
      // It is marked as what plays.
      expect(open(rows()[1]!).getAttribute('aria-current')).toBe('true');
      expect(open(rows()[0]!).hasAttribute('aria-current')).toBe(false);
    });
  });

  describe('putting the channels in order', () => {
    it('Alt with Up or Down moves the one the keyboard is at, in both views, and says where it went', async () => {
      const core = h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC, CNN, ARTE], { dropped: [GONE] })]);
      stubLiveExtras();
      h.renderAt('/lists/L1', routes);
      await waitFor(() => expect(rows()).toHaveLength(3));
      act(() => rows()[0]!.focus());
      fireEvent.keyDown(rows()[0]!, { key: 'ArrowDown', code: 'ArrowDown', altKey: true });
      await waitFor(() => expect(names()).toEqual(['Play CNN', 'Play BBC One', 'Play Arte']));
      await waitFor(() => expect(stored(core)).toEqual(['CNN', 'BBC One', 'Arte', 'Old Sports']));
      expect(screen.getByText('BBC One moved to position 2 of 3')).toBeTruthy();
      // Focus went along with it, so the next press moves it on.
      expect(document.activeElement).toBe(rows()[1]);
      fireEvent.keyDown(rows()[1]!, { key: 'ArrowDown', code: 'ArrowDown', altKey: true });
      await waitFor(() => expect(stored(core)).toEqual(['CNN', 'Arte', 'BBC One', 'Old Sports']));
      // At the end of the list there is nowhere further.
      const sent = rpc.callsOf('lists.reorderItems').length;
      fireEvent.keyDown(rows()[2]!, { key: 'ArrowDown', code: 'ArrowDown', altKey: true });
      expect(rpc.callsOf('lists.reorderItems')).toHaveLength(sent);
    });

    it('a line can be dragged by its handle', async () => {
      asLines();
      const core = h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC, CNN, ARTE])]);
      stubLiveExtras();
      h.renderAt('/lists/L1', routes);
      await waitFor(() => expect(rows()).toHaveLength(3));
      const line = (i: number) => within(rows()[i]!).getByTestId('entry-row');
      const dataTransfer = { setData: () => undefined, setDragImage: () => undefined, effectAllowed: '', dropEffect: '' };
      line(2).getBoundingClientRect = () => ({ top: 100, height: 80, bottom: 180, left: 0, right: 0, width: 0, x: 0, y: 100, toJSON: () => ({}) });
      fireEvent.dragStart(within(line(0)).getByTestId('line-grip'), { dataTransfer });
      const over = createEvent.dragOver(line(2), { dataTransfer });
      Object.defineProperty(over, 'clientY', { value: 170 });
      fireEvent(line(2), over);
      expect(within(line(2)).getByTestId('drop-mark')).toBeTruthy();
      const drop = createEvent.drop(line(2), { dataTransfer });
      Object.defineProperty(drop, 'clientY', { value: 170 });
      fireEvent(line(2), drop);
      await waitFor(() => expect(stored(core)).toEqual(['CNN', 'Arte', 'BBC One']));
    });

    it('what a search leaves is not put in order: a place among some is no place in the list', async () => {
      asLines();
      const core = h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC, CNN, ARTE])]);
      stubLiveExtras();
      h.renderAt('/lists/L1?q=n', routes);
      await waitFor(() => expect(names()).toEqual(['Play BBC One', 'Play CNN']));
      expect(screen.queryByTestId('line-grip')).toBeNull();
      act(() => rows()[0]!.focus());
      fireEvent.keyDown(rows()[0]!, { key: 'ArrowDown', code: 'ArrowDown', altKey: true });
      fireEvent.contextMenu(open(rows()[0]!), { clientX: 40, clientY: 40 });
      const menu = await screen.findByRole('menu');
      expect(within(menu).queryByRole('menuitem', { name: 'Move down' })).toBeNull();
      expect(within(menu).getByRole('menuitem', { name: 'Remove from this list' })).toBeTruthy();
      expect(rpc.callsOf('lists.reorderItems')).toEqual([]);
      expect(stored(core)).toEqual(['BBC One', 'CNN', 'Arte']);
      // The lines keep the places they have in the whole list.
      expect(screen.getAllByTestId('line-place').map((p) => p.textContent)).toEqual(['1', '2']);
    });
  });

  it('Delete takes the channel the keyboard is at off the list, with Undo, and leaves the keyboard on the next one', async () => {
    const core = h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC, CNN, ARTE])]);
    stubLiveExtras();
    h.renderAt('/lists/L1', routes);
    await waitFor(() => expect(rows()).toHaveLength(3));
    act(() => rows()[1]!.focus());
    fireEvent.keyDown(rows()[1]!, { key: 'Delete', code: 'Delete' });
    await waitFor(() => expect(stored(core)).toEqual(['BBC One', 'Arte']));
    await waitFor(() => expect(names()).toEqual(['Play BBC One', 'Play Arte']));
    await waitFor(() => expect(document.activeElement).toBe(rows()[1]));
    expect(h.lastToast()?.title).toBe('Removed CNN from Sports');
    act(() => h.lastToast()!.action!.onClick());
    await waitFor(() => expect(stored(core)).toEqual(['BBC One', 'CNN', 'Arte']));
  });

  it("S makes it a favorite, and the channel's menu has what Live's has, with its place in this list", async () => {
    const core = h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC, CNN])]);
    stubLiveExtras();
    rpc.handlers['favorites.toggle'] = (a) => {
      core.favorites.push((a as { ref: Channel['ref'] }).ref);
      return { isFavorite: true };
    };
    h.renderAt('/lists/L1', routes);
    await waitFor(() => expect(rows()).toHaveLength(2));
    act(() => rows()[1]!.focus());
    fireEvent.keyDown(rows()[1]!, { key: 's', code: 'KeyS' });
    await waitFor(() => expect(rpc.callsOf('favorites.toggle')).toEqual([expect.objectContaining({ ref: CNN.ref })]));
    await waitFor(() => expect(within(rows()[1]!).getByTestId('row-favorite')).toBeTruthy());
    fireEvent.contextMenu(open(rows()[1]!), { clientX: 40, clientY: 40 });
    const menu = await screen.findByRole('menu', { name: 'CNN' });
    const items = within(menu).getAllByRole('menuitem').map((i) => i.textContent);
    expect(items).toEqual(expect.arrayContaining(['Play', 'Programmes on this channel', 'Open in TV guide', 'Move up', 'Move down', 'Remove from this list']));
    expect(within(menu).getByRole<HTMLButtonElement>('menuitem', { name: 'Move down' }).disabled).toBe(true);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Open in TV guide' }));
    // The guide opens on this list, at the channel.
    await waitFor(() => expect(h.location.current).toBe('/epg?source=src2&view=list%3AL1&focus=2'));
  });

  it('the search field narrows the list by name or number, and says when nothing matches', async () => {
    h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC, { ...CNN, number: 7 }, ARTE]), h.coreList('L2', 'Kids', [ARTE])]);
    stubLiveExtras();
    h.renderAt('/lists/L1', routes);
    await waitFor(() => expect(rows()).toHaveLength(3));
    const field = screen.getByRole('searchbox', { name: 'Search this list' });
    fireEvent.change(field, { target: { value: 'ART' } });
    await waitFor(() => expect(names()).toEqual(['Play Arte']));
    fireEvent.change(field, { target: { value: '7' } });
    await waitFor(() => expect(names()).toEqual(['Play CNN']));
    fireEvent.change(field, { target: { value: 'zebra' } });
    expect(await screen.findByText('No matches')).toBeTruthy();
    fireEvent.click(screen.getByTestId('library-clear-search'));
    await waitFor(() => expect(rows()).toHaveLength(3));
    // Another list starts without the words typed for this one.
    fireEvent.change(field, { target: { value: 'ART' } });
    await waitFor(() => expect(rows()).toHaveLength(1));
    fireEvent.click(chip(/Kids/));
    await waitFor(() => expect(h.location.current).toBe('/lists/L2'));
  });

  describe('the menu of a list', () => {
    const openMore = async () => {
      fireEvent.click(await screen.findByTestId('list-more'));
      return screen.findByRole('menu');
    };
    const pick = (menu: HTMLElement, name: string) => fireEvent.click(within(menu).getByRole('menuitem', { name }));

    it('renames it, puts it on Home and moves it among the others', async () => {
      const core = h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC]), h.coreList('L2', 'Kids', [CNN])]);
      stubLiveExtras();
      h.renderAt('/lists/L1', routes, <ListsDialogHost />);
      await waitFor(() => expect(rows()).toHaveLength(1));
      pick(await openMore(), 'Rename');
      const dialog = await screen.findByTestId('list-rename');
      const field = within(dialog).getByRole('textbox');
      expect((field as HTMLInputElement).value).toBe('Sports');
      // A name another list has is refused, in the dialog.
      fireEvent.change(field, { target: { value: 'kids' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
      expect(await within(dialog).findByText('A list with this name already exists.')).toBeTruthy();
      fireEvent.change(field, { target: { value: 'Matches' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(screen.queryByTestId('list-rename')).toBeNull());
      expect(core.lists[0]!.name).toBe('Matches');
      expect(chip(/Matches/)).toBeTruthy();

      pick(await openMore(), 'Show on Home');
      await waitFor(() => expect(core.lists[0]!.onDashboard).toBe(true));
      const menu = await openMore();
      expect(within(menu).getByRole('menuitem', { name: 'Take off Home' })).toBeTruthy();
      expect(within(menu).getByRole<HTMLButtonElement>('menuitem', { name: 'Move earlier' }).disabled).toBe(true);
      pick(menu, 'Move later');
      await waitFor(() => expect(core.lists.map((l) => l.id)).toEqual(['L2', 'L1']));
      await waitFor(() => expect(screen.getAllByRole('tab').map((c) => c.textContent)).toEqual(['Kids1', 'Matches1']));
      pick(await openMore(), 'Manage lists');
      expect(useListsDialogs.getState().dialog).toEqual({ kind: 'manage', focusId: 'L1' });
    });

    it('a right click on a chip opens that list, not the one on show; Delete list has Undo', async () => {
      const core = h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC]), h.coreList('L2', 'Kids', [CNN])]);
      stubLiveExtras();
      h.renderAt('/lists/L1', routes);
      await waitFor(() => expect(rows()).toHaveLength(1));
      fireEvent.contextMenu(within(chip(/Kids/)).getByText('Kids'), { clientX: 40, clientY: 40 });
      pick(await screen.findByRole('menu'), 'Delete list');
      await waitFor(() => expect(screen.getAllByRole('tab').map((c) => c.textContent)).toEqual(['Sports1']));
      // The one on show stays open.
      expect(h.location.current).toBe('/lists/L1');
      act(() => h.lastToast()!.action!.onClick());
      await waitFor(() => expect(screen.getAllByRole('tab')).toHaveLength(2));
      expect(core.lists).toHaveLength(2);

      pick(await openMore(), 'Delete list');
      // Deleting the open one goes on to the first that is left.
      await waitFor(() => expect(h.location.current).toBe('/lists/L2'));
    });

    it('New list stands behind the chips', async () => {
      h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC])]);
      stubLiveExtras();
      h.renderAt('/lists/L1', routes);
      await waitFor(() => expect(rows()).toHaveLength(1));
      fireEvent.click(within(screen.getByTestId('list-tabs')).getByRole('button', { name: 'New list' }));
      expect(useListsDialogs.getState().dialog).toEqual({ kind: 'create', channel: undefined, openAfter: true });
    });
  });

  it('dropped channels wait under the list with Remove each and Remove all', async () => {
    const core = h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC], { dropped: [GONE, GONE2] })]);
    stubLiveExtras();
    h.renderAt('/lists/L1', routes);
    const dropped = await screen.findByTestId('list-unavailable');
    expect(within(dropped).getByRole('heading', { name: /No longer offered/ })).toBeTruthy();
    expect(within(dropped).getByText('Old Sports')).toBeTruthy();
    expect(within(dropped).getByRole('button', { name: 'Remove Old Sports' })).toBeTruthy();
    fireEvent.click(within(dropped).getByRole('button', { name: 'Remove all' }));
    await waitFor(() => expect(rpc.callsOf('lists.removeItems')).toEqual([{ id: 'L1', refs: [GONE.ref, GONE2.ref] }]));
    await waitFor(() => expect(screen.queryByTestId('list-unavailable')).toBeNull());
    await waitFor(() => expect(h.lastToast()?.title).toBe('Removed 2 unavailable channels from Sports'));
    expect(stored(core)).toEqual(['BBC One']);
    expect(rows()).toHaveLength(1);
  });

  it('an empty list says how to fill it', async () => {
    h.installCore(rpc, [h.coreList('L1', 'Sports', [])]);
    stubLiveExtras();
    h.renderAt('/lists/L1', routes);
    expect(await screen.findByText('This list is empty')).toBeTruthy();
    expect(screen.getByText(/choose Add to list\. With a keyboard, press L/)).toBeTruthy();
    // Browse channels opens Live TV, not `/` (which restores the saved screen: this one).
    await waitFor(() => expect(screen.getByTestId('list-browse-channels').getAttribute('href')).toBe('/s/src1/live'));
    // The quality filter is off: nothing about it.
    expect(screen.queryByTestId('live-quality-note')).toBeNull();
    // Nothing to watch, to search or to put in order: Add channels is the one thing to do, and is there once.
    expect(screen.getAllByRole('button', { name: 'Add channels' })).toHaveLength(1);
    expect(screen.queryByTestId('list-watch')).toBeNull();
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByTestId('list-view')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add channels' }));
    expect(useListsDialogs.getState().dialog).toEqual({ kind: 'add', listId: 'L1' });
  });

  it('an empty list says the quality filter may be hiding channels, and Show all qualities brings them back', async () => {
    const core = h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC, CNN])]);
    stubLiveExtras();
    // As the core with Full HD and up and untagged channels hidden: neither name carries a tag.
    const hide = (hidden: boolean) => core.lists[0]!.items.forEach((i) => (i.hidden = hidden));
    hide(true);
    let settings: Settings = { ...DEFAULT_SETTINGS, liveMinQuality: 'fhd', liveHideUntagged: true };
    rpc.handlers['settings.get'] = () => settings;
    rpc.handlers['settings.update'] = (a) => {
      settings = { ...settings, ...(a as { patch: Partial<Settings> }).patch };
      hide(settings.liveMinQuality !== null);
      return settings;
    };
    h.renderAt('/lists/L1', routes);
    expect(await screen.findByText('This list is empty')).toBeTruthy();
    const note = await screen.findByTestId('live-quality-note');
    expect(within(note).getByText('The Live TV quality filter may be hiding channels.')).toBeTruthy();
    expect(within(note).getByRole('button', { name: 'Show untagged channels' })).toBeTruthy();
    // The list may really be empty: Add channels stays beside it.
    expect(within(note.parentElement!).getByRole('button', { name: 'Add channels' })).toBeTruthy();

    fireEvent.click(within(note).getByRole('button', { name: 'Show all qualities' }));
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(rpc.callsOf('settings.update')).toEqual([{ patch: { liveMinQuality: null } }]);
    expect(screen.queryByTestId('live-quality-note')).toBeNull();
  });

  it('a list whose channels were all dropped says so, above them', async () => {
    h.installCore(rpc, [h.coreList('L1', 'Sports', [], { dropped: [GONE] })]);
    stubLiveExtras();
    h.renderAt('/lists/L1', routes);
    expect(await screen.findByText('None of these channels are offered now')).toBeTruthy();
    expect(within(screen.getByTestId('list-unavailable')).getByText('Old Sports')).toBeTruthy();
    expect(screen.queryByTestId('list-watch')).toBeNull();
  });

  it('taking the last channel off leaves the keyboard on the way to add one', async () => {
    h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC])]);
    stubLiveExtras();
    h.renderAt('/lists/L1', routes);
    await waitFor(() => expect(rows()).toHaveLength(1));
    act(() => rows()[0]!.focus());
    fireEvent.keyDown(rows()[0]!, { key: 'Delete', code: 'Delete' });
    expect(await screen.findByText('This list is empty')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add channels' })));
  });

  it("the page's count adds up to the chip's, naming the dropped channels", async () => {
    h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC], { dropped: [GONE, GONE2] }), h.coreList('L2', 'Kids', [BBC, CNN])]);
    stubLiveExtras();
    h.renderAt('/lists/L1', routes);
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(chip(/Sports/).textContent).toBe('Sports3');
    expect(within(screen.getByTestId('list-head')).getByText('1 channel, 2 unavailable channels')).toBeTruthy();
    // With nothing dropped the chip says it all.
    fireEvent.click(chip(/Kids/));
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(chip(/Kids/).textContent).toBe('Kids2');
    expect(screen.getByTestId('list-head').textContent).not.toMatch(/channels?,/);
  });

  it('while the channels load it holds their place, and a list with none shows no tools for them', async () => {
    h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC]), h.coreList('L2', 'Kids', [])]);
    stubLiveExtras();
    rpc.handlers['lists.items'] = () => new Promise(() => undefined);
    h.renderAt('/lists/L1', routes);
    expect((await screen.findByText('Loading channels')).closest('[role="status"]')!.getAttribute('aria-busy')).toBe('true');
    await waitFor(() => expect(screen.getByRole('searchbox', { name: 'Search this list' })).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Edit channels' })).toBeTruthy();
    expect(screen.queryByTestId('list-watch')).toBeNull();
    fireEvent.click(chip(/Kids/));
    await waitFor(() => expect(screen.queryByRole('searchbox')).toBeNull());
    expect(screen.queryByRole('button', { name: 'Edit channels' })).toBeNull();
  });

  it('channels that do not load say so, with a way to try again', async () => {
    const core = h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC])]);
    core.fail['lists.items'] = 'db';
    stubLiveExtras();
    h.renderAt('/lists/L1', routes);
    expect(await screen.findByText("Couldn't load this list")).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(rows()).toHaveLength(1));
  });

  describe('parental controls', () => {
    const status = (mode: 'ask' | 'hide', autoAdult = false) => {
      rpc.handlers['parental.status'] = () => ({ enabled: true, mode, autoAdult, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
    };
    const lock = (sourceId: string, targetId: string): ParentalLock => ({
      sourceId,
      contentType: 'live',
      kind: 'item',
      targetId,
      name: targetId,
      createdAt: '2026-10-15T00:00:00Z',
    });
    const locked = (row: HTMLElement) => within(row).queryByTestId('row-locked') !== null;
    const says = (i: number) => heard(rows()[i]!.textContent!);

    it.each(['grid', 'list'])('Ask mode marks locked channels by their own source and keeps their programme titles back (%s)', async (view) => {
      localStorage.setItem('lists.view', view);
      h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC, CNN, ARTE])]);
      stubLiveExtras();
      onAir(BBC, CNN, ARTE);
      status('ask');
      // CNN is item 2 of src2. The src2 lock on item 1 must not catch src1's BBC One (also item 1).
      rpc.handlers['parental.locks'] = () => [lock('src2', '2'), lock('src2', '1')];
      h.renderAt('/lists/L1', routes);
      await waitFor(() => expect(rows()).toHaveLength(3));
      await waitFor(() => expect(locked(rows()[1]!)).toBe(true));
      expect(names()[1]).toContain('Locked');
      expect(says(1)).toContain('Locked');
      expect(rows().map(locked)).toEqual([false, true, false]);
      expect(says(0)).toContain('BBC One Tonight');
      expect(document.body.innerHTML).not.toContain('CNN Tonight');
      // One lock list covers every source in the list.
      expect(rpc.callsOf('parental.locks')).toContainEqual({});
      // Played from here, its programme stays back too.
      fireEvent.click(open(rows()[1]!));
      await waitFor(() => expect(played.map((p) => [p.channel.name, p.now])).toEqual([['CNN', undefined]]));
    });

    /** Holds `parental.locks` back until released. */
    function holdLocks() {
      const answer = rpc.handlers['parental.locks']!;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      rpc.handlers['parental.locks'] = async (args) => {
        await gate;
        return answer(args);
      };
      return () => act(async () => release());
    }

    it('Ask mode shows no programme title while the lock list loads', async () => {
      h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC, CNN, ARTE])]);
      stubLiveExtras();
      onAir(BBC, CNN, ARTE);
      status('ask');
      rpc.handlers['parental.locks'] = () => [lock('src2', '2')];
      const release = holdLocks();
      h.renderAt('/lists/L1', routes);
      await waitFor(() => expect(rows()).toHaveLength(3));
      await waitFor(() => expect(rpc.callsOf('epg.nowNext').length).toBeGreaterThan(0));
      await waitFor(() => expect(rpc.callsOf('parental.locks').length).toBeGreaterThan(0));
      await new Promise((r) => setTimeout(r, 100));

      // Covers the tiles with their `title` and aria-label attributes.
      expect(document.body.innerHTML).not.toContain('Tonight');
      expect(rows().map(locked)).toEqual([false, false, false]);
      const cnnRow = rows()[1]!;
      fireEvent.contextMenu(open(cnnRow), { clientX: 40, clientY: 40 });
      const menu = await screen.findByRole('menu');
      expect(within(menu).getByTestId('context-menu-header').textContent).not.toContain('CNN Tonight');
      fireEvent.keyDown(menu, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

      await release();
      await waitFor(() => expect(says(0)).toContain('BBC One Tonight'));
      // The same row, now marked: nothing unmounted while the lock list loaded.
      expect(rows()[1]).toBe(cnnRow);
      expect(locked(rows()[1]!)).toBe(true);
      expect(document.body.innerHTML).not.toContain('CNN Tonight');
    });

    it('a session unlock running out marks the locked channel at once and the open ones keep their titles', async () => {
      const { queryClient } = await import('@/api/query');
      const { STATUS_KEY } = await import('@/features/parental/status');
      h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC, CNN, ARTE])]);
      stubLiveExtras();
      onAir(BBC, CNN, ARTE);
      const unlocked = { enabled: true, mode: 'ask', autoAdult: false, unlockMinutes: 15, unlocked: true, failedAttempts: 0 };
      rpc.handlers['parental.status'] = () => unlocked;
      rpc.handlers['parental.locks'] = () => [lock('src2', '2')];
      h.renderAt('/lists/L1', routes);
      await waitFor(() => expect(rows()).toHaveLength(3));
      await waitFor(() => expect(says(1)).toContain('CNN Tonight'));

      // From here a new read of the lock list never answers: the marks must come from the one made during the unlock.
      rpc.handlers['parental.locks'] = () => new Promise(() => {});
      act(() => queryClient.setQueryData(STATUS_KEY, { ...unlocked, unlocked: false }));
      await waitFor(() => expect(locked(rows()[1]!)).toBe(true));
      expect(says(1)).not.toContain('CNN Tonight');
      expect(says(0)).toContain('BBC One Tonight');
      expect(says(2)).toContain('Arte Tonight');
    });

    it('Ask mode reads the adult groups of each source in the list, and shows no programme title until it has', async () => {
      h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC, CNN])]);
      stubLiveExtras();
      onAir(BBC, CNN);
      status('ask', true);
      rpc.handlers['parental.locks'] = () => [];
      // CNN is locked only through src2's adult group, whose read is held back.
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      rpc.handlers['parental.adultCategories'] = async (a) => {
        await gate;
        return (a as { sourceId: string }).sourceId === 'src2' ? ['cat1'] : [];
      };
      h.renderAt('/lists/L1', routes);
      await waitFor(() => expect(rows()).toHaveLength(2));
      await waitFor(() => expect(rpc.callsOf('epg.nowNext').length).toBeGreaterThan(0));
      await waitFor(() =>
        expect(rpc.callsOf('parental.adultCategories')).toEqual(
          expect.arrayContaining([
            { sourceId: 'src1', contentType: 'live' },
            { sourceId: 'src2', contentType: 'live' },
          ]),
        ),
      );
      await new Promise((r) => setTimeout(r, 100));
      expect(document.body.innerHTML).not.toContain('Tonight');
      expect(rows().map(locked)).toEqual([false, false]);

      await act(async () => release());
      await waitFor(() => expect(rows().map(locked)).toEqual([false, true]));
      expect(says(0)).toContain('BBC One Tonight');
      expect(document.body.innerHTML).not.toContain('CNN Tonight');
    });

    it('Hide mode marks nothing (the core leaves locked channels out)', async () => {
      h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC, CNN])]);
      stubLiveExtras();
      onAir(BBC, CNN);
      status('hide');
      rpc.handlers['parental.locks'] = () => [lock('src2', '2')];
      h.renderAt('/lists/L1', routes);
      await waitFor(() => expect(rows()).toHaveLength(2));
      await waitFor(() => expect(rpc.callsOf('parental.status').length).toBeGreaterThan(0));
      await waitFor(() => expect(says(1)).toContain('CNN Tonight'));
      expect(rows().map(locked)).toEqual([false, false]);
      expect(rpc.callsOf('parental.locks')).toEqual([]);
    });
  });

  it('an unknown list id is not found, with a way back', async () => {
    h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC])]);
    stubLiveExtras();
    h.renderAt('/lists/nope', routes);
    expect(await screen.findByText('List not found')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open lists' }).getAttribute('href')).toBe('/lists');
    // The others are there to open.
    expect(chip(/Sports/).getAttribute('aria-selected')).toBe('false');
  });

  it('Add channels and Edit channels open their dialogs', async () => {
    h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC, CNN])]);
    stubLiveExtras();
    h.renderAt('/lists/L1', routes, <ListsDialogHost />);
    await waitFor(() => expect(rows()).toHaveLength(2));
    fireEvent.click(screen.getByRole('button', { name: 'Edit channels' }));
    expect(await screen.findByTestId('edit-list-dialog')).toBeTruthy();
    act(() => useListsDialogs.setState({ dialog: null }));
    fireEvent.click(screen.getByRole('button', { name: 'Add channels' }));
    expect(useListsDialogs.getState().dialog).toEqual({ kind: 'add', listId: 'L1' });
  });

  it('PageUp/PageDown on a channel are left to channel up/down while a live channel plays', async () => {
    h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC, CNN])]);
    stubLiveExtras();
    h.renderAt('/lists/L1', routes);
    await waitFor(() => expect(rows()).toHaveLength(2));
    // Nothing plays: the list pages.
    expect(fireEvent.keyDown(rows()[0]!, { key: 'PageDown' })).toBe(false);
    act(() => usePlayerStore.setState({ source: liveSource(BBC.ref) }));
    // A live channel plays: the key goes through to the playback shortcuts; Shift still pages.
    expect(fireEvent.keyDown(rows()[0]!, { key: 'PageDown' })).toBe(true);
    expect(fireEvent.keyDown(rows()[0]!, { key: 'PageUp' })).toBe(true);
    expect(fireEvent.keyDown(rows()[0]!, { key: 'PageDown', shiftKey: true })).toBe(false);
    // Played outside the app (MPV, VLC), there is nothing to zap here.
    act(() => usePlayerStore.setState({ mode: 'external' }));
    expect(fireEvent.keyDown(rows()[0]!, { key: 'PageDown' })).toBe(false);
    usePlayerStore.setState({ mode: 'inline' });
  });

  it('F2 renames the channel that has focus, read when the key is pressed, not tracked per focus move', async () => {
    const { registerRenameHost, useRenameStore } = await import('@/features/channeledit/store');
    const unregister = registerRenameHost();
    h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC, CNN])]);
    stubLiveExtras();
    h.renderAt('/lists/L1', routes);
    await waitFor(() => expect(rows()).toHaveLength(2));
    act(() => rows()[1]!.focus());
    fireEvent.keyDown(rows()[1]!, { key: 'F2', code: 'F2' });
    expect(useRenameStore.getState().request?.channel.ref).toEqual(CNN.ref);
    unregister();
  });
});

describe('/lists', () => {
  it('opens the first list', async () => {
    h.installCore(rpc, [h.coreList('L7', 'Sports', [BBC]), h.coreList('L8', 'Kids', [])]);
    stubLiveExtras();
    h.renderAt('/lists', routes);
    await waitFor(() => expect(h.location.current).toBe('/lists/L7'));
  });

  it('with no lists, invites the first one', async () => {
    h.installCore(rpc, []);
    stubLiveExtras();
    h.renderAt('/lists', routes, <ListsDialogHost />);
    expect(await screen.findByText('No lists yet')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Create list' })[0]!);
    const create = await screen.findByTestId('list-create');
    fireEvent.change(within(create).getByLabelText('New list name'), { target: { value: 'Sports' } });
    fireEvent.click(within(create).getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(h.location.current).toBe('/lists/new1'));
  });

  it('with no source, asks for one first instead of offering an empty list (v-vod-13)', async () => {
    h.installCore(rpc, []);
    rpc.handlers['sources.list'] = () => [];
    stubLiveExtras();
    h.renderAt('/lists', routes, <ListsDialogHost />);
    expect(await screen.findByTestId('lists-no-sources')).toBeTruthy();
    expect(screen.getByText(/Add a source first/)).toBeTruthy();
    expect(screen.getByTestId('no-sources-add')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Create list' })).toBeNull();
  });
});

describe('Home rails', () => {
  const named = (what: RegExp) => (name: string) => what.test(heard(name));

  it('one rail per list shown on Home, in list order; a card plays and zaps within its list', async () => {
    h.installCore(rpc, [
      h.coreList('L1', 'Sports', [BBC, CNN], { onDashboard: true }),
      h.coreList('L2', 'Hidden', [ARTE]),
      h.coreList('L3', 'Docs', [ARTE], { onDashboard: true }),
    ]);
    h.renderAt('/dashboard', [{ path: '/dashboard', element: <CustomListRails /> }]);
    const sports = await screen.findByTestId('dashboard-rail-list-L1');
    expect(screen.getByTestId('dashboard-rail-list-L3')).toBeTruthy();
    expect(screen.queryByTestId('dashboard-rail-list-L2')).toBeNull();
    expect(sports.compareDocumentPosition(screen.getByTestId('dashboard-rail-list-L3')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(sports).getByText('2 channels')).toBeTruthy();
    expect(within(sports).getByRole('link', { name: 'See all' }).getAttribute('href')).toBe('/lists/L1');
    fireEvent.click(await within(sports).findByRole('button', { name: /CNN/ }));
    await waitFor(() => expect(played.map((p) => p.channel.name)).toEqual(['CNN']));
    expect(usePlayerStore.getState().zapContext).toEqual({ sourceId: 'src2', listId: 'L1' });
  });

  it("a card's right click opens Home's channel menu, whose Play still zaps within the list", async () => {
    h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC, CNN], { onDashboard: true })]);
    rpc.handlers['parental.status'] = () => ({ enabled: false, mode: 'hide', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
    rpc.handlers['channels.edits'] = () => [];
    h.renderAt('/dashboard', [
      {
        path: '/dashboard',
        element: (
          <ChannelMenuHost>
            <CustomListRails />
          </ChannelMenuHost>
        ),
      },
    ]);
    const sports = await screen.findByTestId('dashboard-rail-list-L1');
    // The card itself, not its visible "More actions for CNN" button beside it.
    fireEvent.contextMenu(await within(sports).findByRole('button', { name: named(/^Play CNN/) }), { clientX: 40, clientY: 40 });
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: /Add to list/ })).toBeTruthy();
    // The list's rail offers to take the channel out of the list.
    expect(within(menu).getByRole('menuitem', { name: 'Remove from this list' })).toBeTruthy();
    fireEvent.click(within(menu).getByRole('menuitem', { name: /^Play/ }));
    await waitFor(() => expect(played.map((p) => p.channel.name)).toEqual(['CNN']));
    expect(usePlayerStore.getState().zapContext).toEqual({ sourceId: 'src2', listId: 'L1' });
  });

  it('a channel that asks for the PIN says so in place of what is on it', async () => {
    h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC, ARTE], { onDashboard: true })]);
    rpc.handlers['parental.status'] = () => ({ enabled: true, mode: 'ask', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
    rpc.handlers['parental.check'] = () => [BBC.ref];
    onAir(BBC, ARTE);
    h.renderAt('/dashboard', [{ path: '/dashboard', element: <CustomListRails /> }]);
    const sports = await screen.findByTestId('dashboard-rail-list-L1');
    const card = await within(sports).findByRole('button', { name: named(/^Play BBC One.*Locked/) });
    expect(card.textContent).toMatch(/Locked$/);
    expect(sports.textContent).not.toMatch(/BBC One (now|on air)/i);
    expect((await within(sports).findByRole('button', { name: named(/^Play Arte/) })).textContent).not.toContain('Locked');
  });

  // Below the window a row is its heading and its room; no key may notice (it skipped rows in a first version).
  describe('far below the window', () => {
    /** Tells no row that it is near, until a test does. */
    const seen = { report: (_: Element) => undefined as void };
    beforeEach(() => {
      vi.stubGlobal(
        'IntersectionObserver',
        class {
          constructor(cb: (records: { target: Element; isIntersecting: boolean }[]) => void) {
            const watched = new Set<Element>();
            const before = seen.report;
            Object.assign(this, { observe: (el: Element) => watched.add(el), unobserve: (el: Element) => watched.delete(el), disconnect: () => watched.clear() });
            seen.report = (el) => {
              before(el);
              if (watched.has(el)) cb([{ target: el, isIntersecting: true }]);
            };
          }
        },
      );
    });
    afterEach(() => {
      seen.report = () => undefined;
      vi.unstubAllGlobals();
    });
    const IDS = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6'];
    const rail = (id: string) => screen.getByTestId(`dashboard-rail-list-${id}`);
    const cardsOf = (id: string) => rail(id).querySelectorAll<HTMLElement>('[data-rail-card]');
    /** The row that holds the focus, on a card. */
    const at = () => document.activeElement!.closest('[data-rail-card]') && document.activeElement!.closest('[data-dash-rail]')!.getAttribute('data-dash-rail');
    /** Six rows; the fourth has nothing that can be watched, so it draws nothing. */
    const openHome = async () => {
      h.installCore(
        rpc,
        IDS.map((id) => h.coreList(id, `List ${id}`, id === 'L4' ? [] : [BBC, CNN], { onDashboard: true })),
      );
      h.renderAt('/dashboard', [{ path: '/dashboard', element: <CustomListRails /> }]);
      await waitFor(() => expect(document.querySelectorAll('[data-rail-room]')).toHaveLength(5));
      act(() => seen.report(rail('L1')));
      cardsOf('L1')[1]!.focus();
      expect(at()).toBe('list-L1');
    };
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });

    it('a row has its heading, its count and its link from the start, and its cards once it is near', async () => {
      await openHome();
      expect(screen.getByRole('region', { name: 'List L6' })).toBe(rail('L6'));
      expect(within(rail('L6')).getByText('2 channels')).toBeTruthy();
      expect(within(rail('L6')).getByRole('link', { name: 'See all' })).toBeTruthy();
      expect(cardsOf('L6')).toHaveLength(0);
      act(() => seen.report(rail('L6')));
      expect(cardsOf('L6')).toHaveLength(2);
      expect(cardsOf('L5')).toHaveLength(0);
    });

    it('Down and Up go through every row, card by card in the same place', async () => {
      await openHome();
      const down = IDS.slice(1).map(() => (press('ArrowDown'), at()));
      expect(down).toEqual(['list-L2', 'list-L3', 'list-L5', 'list-L6', 'list-L6']);
      expect(document.activeElement).toBe(cardsOf('L6')[1]);
      expect(['', '', ''].map(() => (press('ArrowUp'), at()))).toEqual(['list-L5', 'list-L3', 'list-L2']);
    });

    it('Tab finds the cards of the rows beside the focus in place, forward and back', async () => {
      await openHome();
      press('Tab');
      expect(cardsOf('L2')).toHaveLength(2);
      // On the link of a row further on: its own cards come next, and those of the row before it on the way back.
      within(rail('L5')).getByRole('link', { name: 'See all' }).focus();
      press('Tab');
      expect(IDS.filter((id) => id !== 'L4').map((id) => cardsOf(id).length)).toEqual([2, 2, 2, 2, 2]);
    });

    it("the browser's search (F3) finds every row drawn; typing draws none", async () => {
      await openHome();
      press('a');
      expect(cardsOf('L3')).toHaveLength(0);
      press('F3');
      for (const id of ['L2', 'L3', 'L5', 'L6']) expect(cardsOf(id)).toHaveLength(2);
    });
  });

  // v-shell-home-08: with one source, its name under a card with nothing on air read like a programme.
  it('names the source under a card with nothing on only when there are two or more sources', async () => {
    h.installCore(rpc, [h.coreList('L1', 'Sports', [CNN], { onDashboard: true })]);
    h.renderAt('/dashboard', [{ path: '/dashboard', element: <CustomListRails /> }]);
    const sports = await screen.findByTestId('dashboard-rail-list-L1');
    expect(await within(sports).findByText('Backup list')).toBeTruthy();
  });

  it('with one source, a card with nothing on says so instead, as the other Home rails do', async () => {
    h.installCore(rpc, [h.coreList('L1', 'Sports', [CNN], { onDashboard: true })]);
    rpc.handlers['sources.list'] = () => [h.SOURCES[1]!];
    h.renderAt('/dashboard', [{ path: '/dashboard', element: <CustomListRails /> }]);
    const sports = await screen.findByTestId('dashboard-rail-list-L1');
    expect(await within(sports).findByText('No guide information')).toBeTruthy();
    expect(within(sports).queryByText('Backup list')).toBeNull();
  });

  it('names a provider-prefixed channel the cleaned way to screen readers and in its removal toast', async () => {
    const TWO = h.channel('4', 'UK| BBC Two');
    h.installCore(rpc, [h.coreList('L1', 'Sports', [TWO], { onDashboard: true })]);
    rpc.handlers['parental.status'] = () => ({ enabled: false, mode: 'hide', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
    rpc.handlers['channels.edits'] = () => [];
    h.renderAt('/dashboard', [
      {
        path: '/dashboard',
        element: (
          <ChannelMenuHost>
            <CustomListRails />
          </ChannelMenuHost>
        ),
      },
    ]);
    const sports = await screen.findByTestId('dashboard-rail-list-L1');
    const card = await within(sports).findByRole('button', { name: named(/^Play BBC Two \(UK\)/) });
    fireEvent.contextMenu(card, { clientX: 40, clientY: 40 });
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Remove from this list' }));
    await waitFor(() => expect(h.lastToast()?.title).toBe('Removed BBC Two (UK) from Sports'));
  });

  it('leaves out the channels of a source in its delete-undo window, and brings them back on Undo', async () => {
    h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC, CNN, ARTE], { onDashboard: true })]);
    usePendingRemovals.setState({ ids: new Set(['src2']) });
    h.renderAt('/dashboard', [{ path: '/dashboard', element: <CustomListRails /> }]);
    const sports = await screen.findByTestId('dashboard-rail-list-L1');
    expect(await within(sports).findByRole('button', { name: /BBC One/ })).toBeTruthy();
    expect(within(sports).getByRole('button', { name: /Arte/ })).toBeTruthy();
    expect(within(sports).queryByRole('button', { name: /CNN/ })).toBeNull();
    expect(within(sports).getByText('2 channels')).toBeTruthy();
    // The rail asks the guide only for the channels it shows, without descriptions (L3-serve-ui-7).
    await waitFor(() => expect(rpc.callsOf('epg.nowNext').at(-1)).toEqual({ refs: [BBC.ref, ARTE.ref], withDescription: false }));
    act(() => usePendingRemovals.setState({ ids: new Set() }));
    expect(await within(sports).findByRole('button', { name: /CNN/ })).toBeTruthy();
    expect(within(sports).getByText('3 channels')).toBeTruthy();
  });

  // L3-vod-x4: an empty list's rail showed a skeleton row while its channels loaded, then
  // collapsed, shifting the rest of Home.
  it('while channels load, a list with channels shows its skeleton and an empty list shows nothing', async () => {
    h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC], { onDashboard: true }), h.coreList('L2', 'Empty', [], { onDashboard: true })]);
    // The channels never arrive, so both rails stay loading.
    rpc.handlers['lists.items'] = () => new Promise(() => {});
    h.renderAt('/dashboard', [{ path: '/dashboard', element: <CustomListRails /> }]);
    const sports = await screen.findByTestId('dashboard-rail-list-L1');
    expect(within(sports).getByLabelText('Loading Sports').getAttribute('aria-busy')).toBe('true');
    await waitFor(() => expect(rpc.callsOf('lists.items')).toHaveLength(2));
    expect(screen.queryByTestId('dashboard-rail-list-L2')).toBeNull();
    expect(screen.queryByLabelText('Loading Empty')).toBeNull();
  });

  it('renders nothing when no list is on Home', async () => {
    h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC])]);
    const { container } = h.renderAt('/dashboard', [{ path: '/dashboard', element: <CustomListRails /> }]);
    await waitFor(() => expect(rpc.callsOf('lists.list')).toHaveLength(1));
    expect(container.querySelector('[data-testid^="dashboard-rail"]')).toBeNull();
  });
});
