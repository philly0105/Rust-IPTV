/**
 * What holds the focus on Home can go: taken off by its own menu, at the end of its programme, dismissed.
 * The focus used to fall to <body>, so the next Tab started at the top of the page. It goes to what took its
 * place, to the one before when it was the last, and to the page itself when the row went with it.
 */

import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { installDomStubs, makeSource, playerMock, renderRoutes, rpcMock } from '../../test/harness';
import { channel, film, half, homeRoutes, live, mockHome, movie, onAir, restOn, row, says } from './fixtures';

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
}));

const { ShellLayout } = await import('../../ShellLayout');
const { shellRoutes } = await import('../../routes');
// The card menus load in a chunk of their own on the first open: here before a test waits for one.
await import('../ChannelMenuBody');
const { queryClient } = await import('@/api/query');
const { useConnectionStore } = await import('../../connection');
const { DashboardRail } = await import('../DashboardRail');
const { forgetHomePicks } = await import('../useHomePicks');
const { useToastStore } = await import('@/ui');

function open() {
  forgetHomePicks();
  return renderRoutes(homeRoutes(<ShellLayout />, shellRoutes), '/dashboard');
}
const focused = () => document.activeElement;
const main = () => document.getElementById('main');

beforeAll(installDomStubs);
beforeEach(() => {
  queryClient.clear();
  localStorage.clear();
  useToastStore.setState({ toasts: [] });
  useConnectionStore.setState({ offline: false, backOnline: false });
});
afterEach(cleanup);

describe('on Home', () => {
  it('a title taken off Up next by its own menu', async () => {
    const data = mockHome({ off: ['hero'], half: [half(movie('a'), 'Alpha Signal'), half(movie('b'), 'Bravo Harbor'), half(movie('c'), 'Charlie Coast')] });
    const drop = (a: unknown) => {
      data.half = data.half!.filter((p) => p.ref.itemId !== (a as { ref: { itemId: string } }).ref.itemId);
      return null;
    };
    rpcMock.handlers['positions.remove'] = drop;
    rpcMock.handlers['userstate.setWatched'] = drop;
    rpcMock.handlers['userstate.watchedFor'] = () => [];
    open();
    const next = await row('up-next');
    const card = (name: string) => within(next).getByRole('button', { name: says(new RegExp(`^Resume ${name}`)) });
    /** Opens the card's menu from the keyboard and picks `action`. */
    const choose = async (name: string, action: string) => {
      const at = card(name);
      act(() => at.focus());
      fireEvent.keyDown(at, { key: 'F10', shiftKey: true });
      fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: action }));
      // The menu gave the focus back to the card before the title went.
      expect(focused()).toBe(at);
      await waitFor(() => expect(at.isConnected).toBe(false));
    };

    await choose('Bravo Harbor', 'Remove from continue watching');
    expect(focused()).toBe(card('Charlie Coast'));
    await choose('Charlie Coast', 'Mark as watched');
    expect(focused()).toBe(card('Alpha Signal'));
    await choose('Alpha Signal', 'Remove from continue watching');
    expect(screen.queryByTestId('dashboard-rail-up-next')).toBeNull();
    expect(focused()).toBe(main());
  });

  it('a channel whose programme ended on On now', async () => {
    const data = mockHome({
      off: ['hero'],
      channels: ['News 24', 'Sport 1', 'Weather Now'].map((name, i) => channel(live(`c${i}`), name)),
      nowNext: { 's1|live|c0': onAir('Morning Bulletin'), 's1|live|c1': onAir('Match Day'), 's1|live|c2': onAir('Forecast') },
    });
    open();
    const now = await row('on-now');
    const tile = (name: string) => within(now).getByRole('button', { name: says(new RegExp(`^Play ${name}`)) });
    /** The guide has nothing for the channel from now on. */
    const ends = async (key: string, name: string) => {
      const at = tile(name);
      data.nowNext = Object.fromEntries(Object.entries(data.nowNext!).filter(([k]) => k !== key));
      await act(() => queryClient.invalidateQueries({ queryKey: ['epg.nowNext'] }));
      await waitFor(() => expect(at.isConnected).toBe(false));
    };
    act(() => tile('Sport 1').focus());
    await ends('s1|live|c1', 'Sport 1');
    expect(focused()).toBe(tile('Weather Now'));
    // From its menu's button too.
    act(() => within(now).getByRole('button', { name: 'More actions for Weather Now' }).focus());
    await ends('s1|live|c2', 'Weather Now');
    expect(focused()).toBe(tile('News 24'));
    await ends('s1|live|c0', 'News 24');
    expect(screen.queryByTestId('dashboard-rail-on-now')).toBeNull();
    expect(focused()).toBe(main());
  });

  it('a notice about a subscription, dismissed', async () => {
    mockHome({ off: ['hero'], sources: ['One', 'Two', 'Three'].map((name, i) => makeSource(`s${i + 1}`, { name })) });
    rpcMock.handlers['account.statusAll'] = () => ['s1', 's2', 's3'].map((sourceId, i) => ({ sourceId, status: 'Expired', expDate: `2026-0${i + 1}-01T00:00:00Z`, checkedAt: '2026-10-01T00:00:00Z' }));
    open();
    await screen.findAllByTestId('account-alert');
    const dismiss = (source: string) => within(document.querySelector<HTMLElement>(`[data-source-id="${source}"]`)!).getByTestId('account-alert-dismiss');
    const press = (source: string) => {
      const button = dismiss(source);
      act(() => button.focus());
      fireEvent.click(button);
      expect(button.isConnected).toBe(false);
    };
    press('s2');
    expect(focused()).toBe(dismiss('s3'));
    press('s3');
    expect(focused()).toBe(dismiss('s1'));
    press('s1');
    expect(screen.queryByTestId('account-alerts')).toBeNull();
    expect(focused()).toBe(main());
  });

  it('a card opened from its poster, when the row changes under it', async () => {
    const data = mockHome({ off: ['hero'], movies: [film(movie('a'), 'Alpha Signal'), film(movie('b'), 'Bravo Harbor'), film(movie('c'), 'Charlie Coast')] });
    open();
    const movies = await row('new-movies');
    const poster = (name: string) => within(movies).getByRole('link', { name: says(new RegExp(`^${name}`)) });
    const card = await restOn(poster('Bravo Harbor'));
    act(() => within(card).getByTestId('open-title-play').focus());
    // A refresh of the source: the card shuts at once, because its place may hold another title.
    data.movies = [film(movie('n'), 'New Arrival'), ...data.movies!];
    await act(() => queryClient.invalidateQueries({ queryKey: ['catalog.recentlyAdded'] }));
    await waitFor(() => expect(card.isConnected).toBe(false));
    expect(movies.contains(focused())).toBe(true);
    expect((focused() as HTMLElement).dataset['railCard']).toBe('');
  });
});

describe('in any row', () => {
  type Item = { id: string };
  function Harness({ initial }: { initial: string[] }) {
    const [items, setItems] = useState<Item[]>(initial.map((id) => ({ id })));
    return (
      <main id="main" tabIndex={-1}>
        <button type="button" data-testid="elsewhere">
          Elsewhere
        </button>
        <input aria-label="drop" data-testid="drop" onChange={(e) => setItems((xs) => xs.filter((x) => x.id !== e.target.value))} />
        <DashboardRail<Item>
          id="t"
          title="Test"
          items={items}
          getKey={(x) => x.id}
          cardWidth={200}
          skeletonAspect={1}
          renderCard={(x, rail) => (
            <div>
              <button type="button" {...rail}>
                {`Card ${x.id}`}
              </button>
              <button type="button" tabIndex={rail.tabIndex}>{`Menu ${x.id}`}</button>
            </div>
          )}
        />
      </main>
    );
  }
  const drop = (id: string) => fireEvent.change(screen.getByTestId('drop'), { target: { value: id } });

  it('from its menu button, focus goes to the card in its place', () => {
    render(<Harness initial={['1', '2', '3']} />);
    act(() => screen.getByRole('button', { name: 'Menu 2' }).focus());
    // The removal arrives while focus is still in the card (a refetch, a toast's Undo elsewhere).
    act(() => drop('2'));
    expect(focused()).toBe(screen.getByRole('button', { name: 'Card 3' }));
  });

  it('leaves focus alone when it is not in the card that went', () => {
    render(<Harness initial={['1', '2', '3']} />);
    act(() => screen.getByRole('button', { name: 'Card 2' }).focus());
    act(() => screen.getByTestId('elsewhere').focus());
    act(() => drop('2'));
    expect(focused()).toBe(screen.getByTestId('elsewhere'));
    // Another card going does not pull focus either.
    act(() => screen.getByRole('button', { name: 'Card 3' }).focus());
    act(() => drop('1'));
    expect(focused()).toBe(screen.getByRole('button', { name: 'Card 3' }));
  });
});
