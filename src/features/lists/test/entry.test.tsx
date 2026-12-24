// The ways in to custom lists: the L key on a Live channel row, the
// "Add to list…" menu action, the lists' chips, and "New list".
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Channel, CustomList } from '@/api/types';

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
const { ListsDialogHost } = await import('../host');
// Load the lazy dialogs up front so a busy run doesn't outlast findBy's timeout.
await Promise.all([import('../dialogs/CreateListDialog')]);
const { useListsDialogs, openCreateList } = await import('../store');
const { useAddToListMenuItem, useAddToListShortcut } = await import('../hooks/useAddToList');
const { ListTabs } = await import('../components/ListTabs');

const BBC = h.channel('1', 'BBC One');
const CNN = h.channel('2', 'CNN');
const JAZZ = h.channel('4', 'Jazz FM', { radio: true });
const MOVIE: Channel = { ...h.channel('7', 'A film'), ref: { sourceId: 'src1', contentType: 'movie', itemId: '7' } };

function FakeLive({ channels, focused }: { channels: Channel[]; focused?: Channel }) {
  useAddToListShortcut(focused, (i) => channels[i]);
  return (
    <>
      <div data-testid="channel-list">
        {channels.map((c, i) => (
          <button key={c.ref.itemId} type="button" data-row-index={i}>
            {c.name}
          </button>
        ))}
      </div>
      <button type="button">elsewhere</button>
    </>
  );
}
const dialog = () => useListsDialogs.getState().dialog;

beforeAll(h.installDomStubs);
beforeEach(() => {
  rpc.reset();
  h.resetShared();
  localStorage.clear();
});
afterEach(cleanup);

describe('L on a channel row', () => {
  it('opens the picker for the row under focus and claims the key', () => {
    render(<FakeLive channels={[BBC, CNN, JAZZ]} focused={BBC} />);
    const row = screen.getByRole('button', { name: 'CNN' });
    row.focus();
    const event = new KeyboardEvent('keydown', { key: 'l', code: 'KeyL', bubbles: true, cancelable: true });
    const seen = vi.fn();
    window.addEventListener('keydown', seen);
    row.dispatchEvent(event);
    window.removeEventListener('keydown', seen);
    expect(dialog()).toEqual({ kind: 'picker', channel: CNN });
    expect(event.defaultPrevented).toBe(true);
    // The player's "seek forward" on window never sees it.
    expect(seen).not.toHaveBeenCalled();
  });

  it('works for radio, and with Caps Lock (L)', () => {
    render(<FakeLive channels={[BBC, CNN, JAZZ]} />);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Jazz FM' }), { key: 'L', code: 'KeyL' });
    expect(dialog()).toEqual({ kind: 'picker', channel: JAZZ });
  });

  it('leaves the key alone off a row, with modifiers, on repeat, or under a dialog', () => {
    render(<FakeLive channels={[BBC, CNN]} focused={BBC} />);
    const row = screen.getByRole('button', { name: 'BBC One' });
    fireEvent.keyDown(screen.getByRole('button', { name: 'elsewhere' }), { key: 'l' });
    fireEvent.keyDown(row, { key: 'l', ctrlKey: true });
    fireEvent.keyDown(row, { key: 'l', shiftKey: true });
    fireEvent.keyDown(row, { key: 'l', repeat: true });
    fireEvent.keyDown(row, { key: 'k' });
    const modal = document.createElement('div');
    modal.setAttribute('aria-modal', 'true');
    document.body.append(modal);
    fireEvent.keyDown(row, { key: 'l' });
    modal.remove();
    expect(dialog()).toBeNull();
  });

  it('ignores rows that are not channels', () => {
    render(<FakeLive channels={[MOVIE]} />);
    fireEvent.keyDown(screen.getByRole('button', { name: 'A film' }), { key: 'l' });
    expect(dialog()).toBeNull();
  });
});

describe('Add to list menu action', () => {
  it('opens the picker for live channels and radio, and is absent otherwise', () => {
    const wrapper = ({ children }: { children: React.ReactNode }) => <h.Providers>{children}</h.Providers>;
    const live = renderHook(() => useAddToListMenuItem(BBC), { wrapper });
    expect(live.result.current?.label).toBe('Add to list…');
    act(() => live.result.current!.onSelect?.());
    expect(dialog()).toEqual({ kind: 'picker', channel: BBC });
    expect(renderHook(() => useAddToListMenuItem(JAZZ), { wrapper }).result.current).not.toBeNull();
    expect(renderHook(() => useAddToListMenuItem(MOVIE), { wrapper }).result.current).toBeNull();
    expect(renderHook(() => useAddToListMenuItem(null), { wrapper }).result.current).toBeNull();
  });
});

describe('the chips of the lists', () => {
  const menuOf = vi.fn();
  const three = () => rpc.handlers['lists.list']!(undefined) as CustomList[];
  const show = (openId: string) =>
    h.renderAt(`/lists/${openId}`, [{ path: '/lists/:listId', element: <ListTabs lists={three()} openId={openId} onMenu={(_, list) => menuOf(list.name)} /> }]);
  beforeEach(() => menuOf.mockClear());

  it('name each list with its count, choose the open one, and move with arrow keys', async () => {
    h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC, CNN]), h.coreList('L2', 'Kids', [CNN]), h.coreList('L3', 'Radio', [JAZZ])]);
    show('L2');
    const chips = within(screen.getByRole('tablist', { name: 'Channel lists' })).getAllByRole('tab');
    expect(chips.map((c) => c.textContent)).toEqual(['Sports2', 'Kids1', 'Radio1']);
    expect(chips.map((c) => c.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false']);
    // One tab stop, on the open list.
    expect(chips.map((c) => c.tabIndex)).toEqual([-1, 0, -1]);
    chips[1]!.focus();
    fireEvent.keyDown(chips[1]!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(chips[2]);
    fireEvent.click(chips[0]!);
    await waitFor(() => expect(h.location.current).toBe('/lists/L1'));
  });

  it('a right click on one asks for its menu; New list makes another', () => {
    h.installCore(rpc, [h.coreList('L1', 'Sports', [BBC]), h.coreList('L2', 'Kids', [CNN]), h.coreList('L3', 'Radio', [JAZZ])]);
    show('L1');
    fireEvent.contextMenu(screen.getByText('Radio'));
    expect(menuOf.mock.calls).toEqual([['Radio']]);
    // Beside the chips there is no list to ask about.
    const add = screen.getByRole('button', { name: 'New list' });
    fireEvent.contextMenu(add);
    expect(menuOf).toHaveBeenCalledTimes(1);
    fireEvent.click(add);
    expect(dialog()).toEqual({ kind: 'create', channel: undefined, openAfter: true });
  });
});

describe('New list dialog', () => {
  it('creates the list and opens it when asked to', async () => {
    h.installCore(rpc, []);
    h.renderAt('/live', [{ path: '/live', element: <p /> }], <ListsDialogHost />);
    act(() => openCreateList({ openAfter: true }));
    const create = await screen.findByTestId('list-create');
    expect(within(create).getByText('Up to 60 characters.')).toBeTruthy();
    fireEvent.change(within(create).getByLabelText('New list name'), { target: { value: 'Sports' } });
    fireEvent.click(within(create).getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(h.location.current).toBe('/lists/new1'));
    await waitFor(() => expect(screen.queryByTestId('list-create')).toBeNull());
  });

  it('started from a channel, stays put and offers to open the list', async () => {
    h.installCore(rpc, []);
    h.renderAt('/live', [{ path: '/live', element: <p /> }], <ListsDialogHost />);
    act(() => openCreateList({ channel: BBC }));
    const create = await screen.findByTestId('list-create');
    expect(within(create).getByText('It starts with BBC One.')).toBeTruthy();
    fireEvent.change(within(create).getByLabelText('New list name'), { target: { value: 'Mornings' } });
    fireEvent.click(within(create).getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(h.lastToast()?.title).toBe('Created Mornings'));
    expect(h.location.current).toBe('/live');
    expect(rpc.callsOf('lists.create')).toEqual([{ name: 'Mornings', items: [{ ref: BBC.ref, snapshot: { title: 'BBC One', subtitle: 'News', contentType: 'live' } }] }]);
    act(() => h.lastToast()!.action!.onClick());
    await waitFor(() => expect(h.location.current).toBe('/lists/new1'));
  });
});
