/** Home's On now by itself: one Tab stop, the channel that plays, how many tiles a window has, and what holds their place. */

import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, renderHook, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import '@/i18n';

import { installDomStubs, rpcMock, settings } from '../../test/harness';
import type { OnNowItem } from '../onAir';
import { cardNames, channel, live, onAir } from './fixtures';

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

const { queryClient } = await import('@/api/query');
const { usePlaying } = await import('../../playing');
const { ChannelMenuContext } = await import('../cards');
const { OnNow, useOnNowSize } = await import('../OnNow');
const { readRailEmpty, writeRailEmpty } = await import('../railEmpty');

const on = (n: number): OnNowItem => {
  const of = channel(live(`c${n}`), `Channel ${n}`);
  return { ref: of.ref, name: of.name, channel: of, programme: onAir(`Programme ${n}`).now!, progress: 0.5, left: 30 };
};
const items = (count: number) => Array.from({ length: count }, (_, i) => on(i + 1));

/** On now with a menu for its channels, as Home has it. */
const page = (props: { items: readonly OnNowItem[] | undefined; loaded?: boolean; limit?: number }) => (
  <QueryClientProvider client={queryClient}>
    <MemoryRouter>
      <ChannelMenuContext.Provider value={() => undefined}>
        <OnNow loaded columns={2} limit={6} sourceName={() => undefined} play={() => undefined} {...props} />
      </ChannelMenuContext.Provider>
    </MemoryRouter>
  </QueryClientProvider>
);
const section = () => screen.queryByTestId('dashboard-rail-on-now');
const tiles = () => within(section()!).getAllByRole('button', { name: /Play/ });
const menus = () => within(section()!).getAllByRole('button', { name: /^More actions/ });
/** Which of `buttons` Tab stops at. */
const stops = (buttons: HTMLElement[]) => buttons.flatMap((b, i) => (b.tabIndex === 0 ? [i] : []));

beforeAll(installDomStubs);
beforeEach(() => {
  localStorage.clear();
  queryClient.clear();
  rpcMock.reset();
  rpcMock.handlers['settings.get'] = () => settings();
  usePlaying.setState({ item: null, movable: false, inHero: false });
});
afterEach(cleanup);

describe('the tiles', () => {
  it('are one stop for Tab, with the menu of that channel, and it follows the focus', () => {
    const { rerender } = render(page({ items: items(4) }));
    expect(stops(tiles())).toEqual([0]);
    expect(stops(menus())).toEqual([0]);
    act(() => tiles()[2]!.focus());
    expect(stops(tiles())).toEqual([2]);
    expect(stops(menus())).toEqual([2]);
    act(() => menus()[1]!.focus());
    expect(stops(tiles())).toEqual([1]);
    // There is always one, also when the tiles become fewer.
    act(() => tiles()[3]!.focus());
    act(() => (document.activeElement as HTMLElement).blur());
    rerender(page({ items: items(2) }));
    expect(stops(tiles())).toEqual([1]);
  });

  it('mark the channel that plays, live; not one whose archive plays', () => {
    render(page({ items: items(3) }));
    const marked = () => tiles().flatMap((b, i) => (b.getAttribute('aria-current') ? [i] : []));
    expect(marked()).toEqual([]);
    act(() => usePlaying.setState({ item: { ref: live('c2'), isLive: true, title: 'Channel 2' } }));
    expect(marked()).toEqual([1]);
    act(() => usePlaying.setState({ item: { ref: live('c2'), isLive: false, title: 'Channel 2' } }));
    expect(marked()).toEqual([]);
  });

  it('are three lines in any window, and six under each other on a phone', () => {
    const width = window.innerWidth;
    const resize = (to: number) =>
      act(() => {
        window.innerWidth = to;
        window.dispatchEvent(new Event('resize'));
      });
    try {
      resize(1100);
      const { result } = renderHook(() => useOnNowSize(false));
      const narrow = result.current.columns;
      expect(result.current.limit).toBe(narrow * 3);
      resize(2560);
      expect(result.current.columns).toBeGreaterThan(narrow);
      expect(result.current.limit).toBe(Math.min(24, result.current.columns * 3));
      expect(renderHook(() => useOnNowSize(true)).result.current).toEqual({ columns: 1, limit: 6 });
    } finally {
      resize(width);
    }
  });
});

describe('its place on the page', () => {
  it('is held by as many tiles without words until the answer is in', () => {
    const { rerender } = render(page({ items: undefined }));
    const busy = section()!.querySelector('[aria-busy="true"]')!;
    expect(busy.getAttribute('aria-label')).toBe('Loading On now');
    expect(busy.children).toHaveLength(6);
    expect(within(section()!).queryAllByRole('button')).toEqual([]);
    rerender(page({ items: items(2) }));
    expect(cardNames(section()!)).toHaveLength(2);
    expect(section()!.querySelector('[aria-busy]')).toBeNull();
  });

  it('is as tall as last time when fewer than fit were on, and full again once they are many', () => {
    const held = (limit = 6) => {
      const { unmount } = render(page({ items: undefined, limit }));
      const tiles = section()!.querySelector('[aria-busy="true"]')!.children.length;
      unmount();
      return tiles;
    };
    const shown = (count: number, loaded = true) => render(page({ items: items(count), loaded })).unmount();
    shown(3);
    expect(held()).toBe(3);
    // A narrower window has room for fewer.
    expect(held(2)).toBe(2);
    // A list failed: how many there are is not known, and what was known stays.
    shown(1, false);
    expect(held()).toBe(3);
    // As many as fit there: a larger window may have more.
    shown(6);
    expect(held()).toBe(6);
    expect(held(12)).toBe(12);
  });

  it('is not held when nothing was on last time, until something is', () => {
    writeRailEmpty('on-now', true);
    const { rerender } = render(page({ items: undefined }));
    expect(section()).toBeNull();
    rerender(page({ items: items(1) }));
    expect(section()).toBeTruthy();
    expect(readRailEmpty('on-now')).toBe(false);
  });

  it('counts as empty only when all it asks for was answered', () => {
    const { rerender } = render(page({ items: [], loaded: false }));
    expect(section()).toBeNull();
    expect(readRailEmpty('on-now')).toBe(false);
    rerender(page({ items: [], loaded: true }));
    expect(readRailEmpty('on-now')).toBe(true);
  });
});
