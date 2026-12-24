/** When Home says there is nothing to show yet, and when an error stands for all of it: My List counts for both (C3). */

import { configure, act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { installDomStubs, playerMock, renderRoutes, rpcMock } from '../../test/harness';
import { asked, cardNames, half, homeRoutes, mockHome, movie, row, saved, type HomeData } from './fixtures';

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
const { queryClient } = await import('@/api/query');
const { RpcError } = await import('@/api/transport');
const { forgetHomePicks } = await import('../useHomePicks');

const film = (n: number) => saved(movie(`m${n}`), `Saved ${n}`);

/** A source with nothing watched, no favorites and no new arrivals: only My List can fill the page. */
function open(data: HomeData = {}, list?: () => unknown) {
  mockHome(data);
  if (list) rpcMock.handlers['watchlist.list'] = list;
  return renderRoutes(homeRoutes(<ShellLayout />, shellRoutes), '/dashboard');
}
/** Every other list has answered, and what it changed is on the page. */
async function othersAnswered() {
  await screen.findByTestId('dashboard');
  await waitFor(() => expect(['favorites.list', 'recent.list', 'catalog.channels'].filter((cmd) => asked(cmd).length === 0)).toEqual([]));
  await act(() => new Promise((r) => setTimeout(r, 50)));
}

beforeAll(installDomStubs);
beforeEach(() => {
  queryClient.clear();
  localStorage.clear();
  forgetHomePicks();
});
afterEach(cleanup);

describe('nothing to show yet', () => {
  it('is not said with something in My List', async () => {
    open({ off: ['hero'], saved: [film(1), film(2)] });
    expect(cardNames(await row('my-list'))).toHaveLength(2);
    await othersAnswered();
    expect(screen.queryByTestId('dashboard-quiet')).toBeNull();
  });

  it('waits for every list on the page, My List included', async () => {
    open({}, () => new Promise(() => undefined));
    await othersAnswered();
    expect(screen.queryByTestId('dashboard-quiet')).toBeNull();
    cleanup();
    queryClient.clear();
    mockHome();
    rpcMock.handlers['catalog.recentlyAdded'] = () => new Promise(() => undefined);
    renderRoutes(homeRoutes(<ShellLayout />, shellRoutes), '/dashboard');
    await othersAnswered();
    expect(screen.queryByTestId('dashboard-quiet')).toBeNull();
  });

  it('is said with nothing in any list, and with rows that are switched off, whatever is in them', async () => {
    open();
    expect(await screen.findByTestId('dashboard-quiet')).toBeTruthy();
    cleanup();
    queryClient.clear();
    open({ off: ['hero', 'continueWatching'], half: [half(movie('m9'), 'The Long Signal')] });
    expect(await screen.findByTestId('dashboard-quiet')).toBeTruthy();
    cleanup();
    queryClient.clear();
    open({ off: ['myList'], saved: [film(1)] });
    expect(await screen.findByTestId('dashboard-quiet')).toBeTruthy();
    expect(screen.queryByTestId('dashboard-rail-my-list')).toBeNull();
    // Nor does the picture at the top offer what they switched off.
    expect(screen.queryByTestId('home-hero')).toBeNull();
  });

  it('is not said over a list that failed: its row says so', async () => {
    open({}, () => {
      throw new RpcError('internal', 'watchlist table is gone');
    });
    await othersAnswered();
    expect(screen.queryByTestId('dashboard-quiet')).toBeNull();
    expect(screen.getByTestId('dashboard-rail-my-list').querySelector('[data-testid=dashboard-rail-error]')).toBeTruthy();
  });
});

it('without the server one error stands for all rows, My List with them, and its one retry asks for all of them again', async () => {
  const data = mockHome({ saved: [film(1)] });
  let down = true;
  for (const cmd of ['watchlist.list', 'positions.continueWatching', 'favorites.list', 'recent.list', 'catalog.recentlyAdded']) {
    const answer = rpcMock.handlers[cmd]!;
    rpcMock.handlers[cmd] = (a) => {
      if (down) throw { code: 'network', message: 'down' };
      return answer(a);
    };
  }
  renderRoutes(homeRoutes(<ShellLayout />, shellRoutes), '/dashboard');
  await screen.findByTestId('dashboard-error');
  expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1);
  expect(screen.queryByTestId('dashboard-quiet')).toBeNull();
  down = false;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(async () => expect(cardNames(await row('my-list'))).toHaveLength(data.saved!.length));
  expect(screen.queryByTestId('dashboard-error')).toBeNull();
});
