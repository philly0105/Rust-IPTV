/**
 * The programme the guide is about: what is on until something is chosen, then what a press or the
 * keyboard chose in the grid; the top of the page that names it, with what can be done about it; the
 * details with everything else; and the one press at the end of the cell under the pointer.
 */
import { act, cleanup, configure, fireEvent, renderHook, screen, waitFor, within } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Channel, EpgProgram, Page, PageQuery } from '@/api/types';
import { usePlaying } from '@/shell/playing';
import { useToastStore } from '@/ui';

import { EpgGridPage } from '../../components/EpgGridPage';
import { floorTo, formatClock, HOUR, MINUTE } from '../../lib/epgTime';
import { __resetGuideSourceForTests } from '../lastSource';
import { GRID_ROW } from '../layout';
import { SETTLE_MS, subjectKey, useSettledSubject, type GuideSubject } from '../subject';
import { createRpcMock, installDomStubs, makeChannel, newClient, openDetails, program, renderGuide, settings } from './harness';

const rpcMock = vi.hoisted(() => ({ current: null as null | ReturnType<typeof import('./harness')['createRpcMock']> }));
const shell = vi.hoisted(() => ({ openPlayer: vi.fn(async () => undefined), leaveUp: vi.fn() }));
vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<object>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  isDesktop: true,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/shell', async () => await import('../../test/fakes'));
vi.mock('@/shell/playFromShell', async (orig) => ({ ...(await orig<object>()), openPlayer: shell.openPlayer }));
vi.mock('@/shell/arrowFlow', async (orig) => ({ ...(await orig<object>()), leaveUp: shell.leaveUp }));
vi.mock('@/features/player', async () => await import('../../test/fakes'));
vi.mock('@/features/player/remote', async () => await import('../../test/fakes'));
vi.mock('@/features/player/components/HeroStage', () => ({ default: () => <div data-testid="moving-picture" /> }));

const fakes = await import('../../test/fakes');
const { queryClient } = await import('@/api/query');
const { RpcError } = await import('@/api/transport');
const { applyStatus } = await import('@/features/parental/status');
rpcMock.current = createRpcMock();
const rpc = rpcMock.current;

const CHANNELS = Array.from({ length: 30 }, (_, i) => makeChannel(i));
const key = (r: Channel['ref']) => `${r.sourceId}|${r.contentType}|${r.itemId}`;
const GRID = [{ path: '/epg', element: <EpgGridPage /> }];

/** Hour-long programmes on every channel: "c2 P0" is what is on, "c2 P-1" was before it, "c2 P1" is next. */
let first = 0;
const grid = (from = -6, to = 12) => (a: unknown) =>
  Object.fromEntries(
    (a as { refs: Channel['ref'][] }).refs.map((r) => {
      const list: EpgProgram[] = [];
      for (let k = from; k < to; k++) list.push(program(`${r.itemId} P${k}`, first + k * HOUR, first + (k + 1) * HOUR));
      return [key(r), list];
    }),
  );
/** Two weeks of them, each answer with the hours it was asked for alone, as the core gives them. */
const days = (a: unknown) => {
  const { from, to } = a as { from: string; to: string };
  return Object.fromEntries(Object.entries(grid(-168, 168)(a)).map(([k, list]) => [k, list.filter((p) => p.end > from && p.start < to)]));
};

const top = () => within(screen.getByTestId('guide-top'));
const title = () => screen.queryByTestId('guide-top-title')?.textContent;
/** By its attributes: a role query over the whole guide on every change starves the frames its cells come with. */
const cell = (name: string) =>
  waitFor(() => {
    const el = document.querySelector<HTMLElement>(`button[data-cell-row][aria-label^="${name},"]`);
    if (!el) throw new Error(`no cell ${name}`);
    return el;
  });
const chosen = () => [...document.querySelectorAll<HTMLElement>('[data-cell-row][data-chosen]')].map((el) => el.title);
const MOUSE = { button: 0, isPrimary: true, pointerId: 1, pointerType: 'mouse' };
/** A press with the pointer, its focus included, which a click alone leaves out. */
function press(el: HTMLElement): void {
  fireEvent.pointerDown(el, MOUSE);
  act(() => el.focus());
  fireEvent.pointerUp(el, MOUSE);
  fireEvent.click(el, { detail: 1 });
}
/** The window's media queries answered by `matches`, where that says anything. */
function media(matches: (query: string) => boolean | undefined): void {
  const original = window.matchMedia;
  vi.spyOn(window, 'matchMedia').mockImplementation((q) => ({ ...original(q), matches: matches(q) ?? original(q).matches }));
}
const plays = (channel: Channel, over: object = {}) => {
  const source = { url: 'x', kind: 'hls', title: channel.name, ref: channel.ref, isLive: true, isRadio: false, ...over };
  fakes.usePlayerStore.setState({ source, status: 'playing' } as never);
  usePlaying.setState({ item: { ref: channel.ref, isLive: source.isLive, title: channel.name }, movable: true });
};

// The first guide a file renders pays for the module graph: slower than the default 5 s here.
vi.setConfig({ testTimeout: 20_000 });
beforeAll(() => {
  installDomStubs();
  configure({ asyncUtilTimeout: 4000 });
});
beforeEach(() => {
  rpc.reset();
  __resetGuideSourceForTests();
  localStorage.clear();
  first = floorTo(Date.now(), 1) - 20 * MINUTE;
  const h = rpc.handlers;
  h['sources.list'] = () => [{ id: 'src1', kind: 'xtream', name: 'Demo', channelCount: CHANNELS.length, epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } }];
  h['settings.get'] = () => settings();
  h['parental.status'] = () => ({ enabled: false, mode: 'hide', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
  h['catalog.categories'] = () => [];
  h['catalog.channels'] = (a) => {
    const { query: q } = a as { query: PageQuery };
    return { items: CHANNELS.slice(q.offset, q.offset + q.limit), total: CHANNELS.length, offset: q.offset, limit: q.limit } satisfies Page<Channel>;
  };
  h['catalog.item'] = (a) => makeChannel(Number((a as { ref: { itemId: string } }).ref.itemId.slice(1)));
  h['epg.grid'] = grid();
  h['epg.programs'] = () => [];
  h['epg.nowNext'] = () => ({});
  h['epg.sources'] = () => [{ url: 'http://x/epg.xml', status: 'ok', programCount: 100, channelCount: 10, enabled: true, origin: 'settings' }];
  h['favorites.contains'] = () => [];
  h['reminders.list'] = () => [];
  h['recordings.list'] = () => [];
  h['recordings.rules'] = () => [];
  h['recordings.capabilities'] = () => ({ supported: true });
  h['channels.edits'] = () => [];
  h['lists.list'] = () => [];
  h['xtream.catchupUrl'] = () => ({ url: 'http://provider.test/timeshift.ts', kind: 'direct' });
  useToastStore.setState({ toasts: [] });
  fakes.usePlayerStore.setState({ source: undefined, status: 'idle' } as never);
  usePlaying.setState({ item: null, movable: false });
  for (const list of [fakes.recorded.playItem, fakes.recorded.playSource, fakes.recorded.wentOn]) list.length = 0;
  shell.openPlayer.mockClear();
  shell.leaveUp.mockClear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('the programme the page is about', () => {
  it('is what is on in the first row until something is chosen', async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    await cell('c0 P0');
    await waitFor(() => expect(title()).toBe('c0 P0'));
    const facts = screen.getByTestId('guide-top-facts');
    expect(facts.textContent).toContain('Channel 0');
    expect(facts.textContent).toContain(formatClock(first + HOUR, 'en'));
    // Marked in the grid, where Tab goes.
    expect(chosen()).toEqual(['c0 P0']);
    expect((await cell('c0 P0')).tabIndex).toBe(0);
  });

  it('passes over a row without a guide, and takes the first channel when no row has one', async () => {
    const guide = grid();
    rpc.handlers['epg.grid'] = (a) => ({ ...guide(a), [key(CHANNELS[0]!.ref)]: [], [key(CHANNELS[1]!.ref)]: [] });
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    await waitFor(() => expect(title()).toBe('c2 P0'));
    cleanup();
    rpc.handlers['epg.grid'] = (a) => Object.fromEntries((a as { refs: Channel['ref'][] }).refs.map((r) => [key(r), []]));
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    await waitFor(() => expect(title()).toBe('Channel 0'));
    expect(top().getByRole('button', { name: 'Watch live' })).toBeTruthy();
  });

  it('a guide that failed keeps nobody from watching: the first channel is there to play', async () => {
    rpc.handlers['epg.grid'] = () => {
      throw new Error('disk on fire');
    };
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    await waitFor(() => expect(title()).toBe('Channel 0'), { timeout: 8000 });
    fireEvent.click(top().getByRole('button', { name: 'Watch live' }));
    await waitFor(() => expect(fakes.recorded.playItem.map((p) => p.ref.itemId)).toEqual(['c0']));
  });

  it('is what plays, when that is one of the channels', async () => {
    plays(CHANNELS[4]!);
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    await waitFor(() => expect(title()).toBe('c4 P0'));
    // Its moving picture is the page's own, so it has none in the corner.
    expect(await top().findByTestId('moving-picture')).toBeTruthy();
    expect(screen.queryByTestId('guide-corner')).toBeNull();
  });

  it('at the end of a programme the picture stays where it is while the words change', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    plays(CHANNELS[2]!);
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    await waitFor(() => expect(title()).toBe('c2 P0'));
    await top().findByTestId('moving-picture');
    // Every state of the page counts: the picture was in the corner for a tenth of a second.
    const state = () => [title(), screen.queryByTestId('guide-corner') ? 'corner' : 'top', top().queryByTestId('guide-watch')?.textContent].join(', ');
    const before = state();
    const seen = new Set([before]);
    const watch = new MutationObserver(() => void seen.add(state()));
    watch.observe(screen.getByTestId('guide-top'), { childList: true, subtree: true, attributes: true, characterData: true });
    vi.setSystemTime(Date.now() + HOUR);
    await act(() => vi.advanceTimersByTimeAsync(31_000));
    await waitFor(() => expect(title()).toBe('c2 P1'));
    await act(() => vi.advanceTimersByTimeAsync(SETTLE_MS));
    watch.disconnect();
    expect([...seen]).toEqual([before, before.replace('c2 P0', 'c2 P1')]);
  });

  it('a press chooses: the top names it, and nothing plays or opens', async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    press(await cell('c3 P1'));
    await waitFor(() => expect(title()).toBe('c3 P1'));
    expect(chosen()).toEqual(['c3 P1']);
    expect(fakes.recorded.playItem).toEqual([]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(shell.openPlayer).not.toHaveBeenCalled();
  });

  it('a second press watches what is on, plays from the archive what is over, and shows the details of what is to come', async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    press(await cell('c3 P0'));
    press(await cell('c3 P0'));
    await waitFor(() => expect(fakes.recorded.playItem.map((p) => p.ref.itemId)).toEqual(['c3']));
    // Channel 1 has an archive.
    const past = await cell('c1 P-1');
    press(past);
    press(past);
    await waitFor(() => expect(fakes.recorded.playSource).toHaveLength(1));
    expect(fakes.recorded.playSource[0]).toMatchObject({ subtitle: 'c1 P-1', isLive: false, catchupProgramStart: past.dataset.start });
    const next = await cell('c1 P1');
    press(next);
    expect(screen.queryByRole('dialog')).toBeNull();
    press(next);
    expect(within(await screen.findByRole('dialog')).getByRole('heading', { name: 'c1 P1' })).toBeTruthy();
    expect(fakes.recorded.playItem).toHaveLength(1);
  });

  it('pressed again, what plays from the archive goes on and gets the window: its link is not asked for twice', async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    const past = await cell('c1 P-1');
    act(() => plays(CHANNELS[1]!, { isLive: false, catchupProgramStart: past.dataset.start }));
    press(past);
    await waitFor(() => expect(title()).toBe('c1 P-1'));
    press(past);
    await waitFor(() => expect(fakes.recorded.wentOn).toEqual([expect.objectContaining({ subtitle: 'c1 P-1', catchupProgramStart: past.dataset.start })]));
    // The white button of what plays already offers the whole window instead of starting it again.
    const main = top().getByTestId('guide-catchup');
    expect(main.textContent).not.toBe('Play from catch-up');
    fireEvent.click(main);
    expect(shell.openPlayer).toHaveBeenCalledTimes(1);
    expect(rpc.of('xtream.catchupUrl')).toEqual([]);
  });

  it('the archive of what is on now: its cell goes on with it, Start over begins it again', async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    const on = await cell('c1 P0');
    act(() => plays(CHANNELS[1]!, { isLive: false, catchupProgramStart: on.dataset.start }));
    press(on);
    await waitFor(() => expect(title()).toBe('c1 P0'));
    press(on);
    await waitFor(() => expect(fakes.recorded.wentOn).toHaveLength(1));
    // Not back to the channel, which its cell means otherwise.
    expect(fakes.recorded.playItem).toEqual([]);
    expect(rpc.of('xtream.catchupUrl')).toEqual([]);
    fireEvent.click(top().getByRole('button', { name: 'Start over' }));
    await waitFor(() => expect(fakes.recorded.playSource).toEqual([expect.objectContaining({ subtitle: 'c1 P0', catchupProgramStart: on.dataset.start })]));
  });

  it('follows the keyboard, whose press is the second one', async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    const from = await cell('c0 P0');
    act(() => from.focus());
    fireEvent.keyDown(from, { key: 'ArrowDown' });
    await waitFor(() => expect(document.activeElement?.getAttribute('title')).toBe('c1 P0'));
    await waitFor(() => expect(title()).toBe('c1 P0'));
    expect(chosen()).toEqual(['c1 P0']);
    // Enter on a button is a click without a pointer.
    fireEvent.click(document.activeElement!, { detail: 0 });
    await waitFor(() => expect(fakes.recorded.playItem.map((p) => p.ref.itemId)).toEqual(['c1']));
  });

  it('a drag across the grid chooses nothing, and the keyboard still does after it', async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    await waitFor(() => expect(title()).toBe('c0 P0'));
    const from = await cell('c3 P0');
    fireEvent.pointerDown(from, MOUSE);
    act(() => from.focus());
    // Its click never comes: the drag swallows it.
    fireEvent.pointerUp(document.body, MOUSE);
    await new Promise((r) => setTimeout(r, SETTLE_MS * 2));
    expect(title()).toBe('c0 P0');
    fireEvent.keyDown(from, { key: 'ArrowDown' });
    await waitFor(() => expect(title()).toBe('c4 P0'));
  });

  it('stays when its cell is scrolled away, and what was on gives way to what is on next', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    press(await cell('c2 P0'));
    await waitFor(() => expect(title()).toBe('c2 P0'));
    const box = screen.getByTestId('epg-grid');
    Object.defineProperty(box, 'scrollTop', { configurable: true, writable: true, value: 25 * GRID_ROW });
    act(() => void fireEvent.scroll(box));
    await waitFor(() => expect(document.querySelector('[data-channel-row="2"]')).toBeNull());
    expect(title()).toBe('c2 P0');
    // The clock runs into the next programme.
    vi.setSystemTime(Date.now() + HOUR);
    await act(() => vi.advanceTimersByTimeAsync(31_000));
    await waitFor(() => expect(title()).toBe('c2 P1'));
  });

  it('stays with what is on now while another day is on screen, and asks the app’s own guide what follows', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    rpc.handlers['epg.grid'] = days;
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    await waitFor(() => expect(title()).toBe('c0 P0'));
    fireEvent.click(screen.getByRole('button', { name: 'Tomorrow' }));
    await waitFor(() => expect(document.querySelector('[data-cell-row]')).toBeTruthy());
    expect(document.querySelector('[data-cell-row][title="c0 P0"]')).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(3 * SETTLE_MS));
    expect(title()).toBe('c0 P0');
    expect(top().getByRole('button', { name: 'Watch live' })).toBeTruthy();
    expect(rpc.of('epg.nowNext')).toEqual([]);
    // It ends while that day is still on screen.
    rpc.handlers['epg.nowNext'] = (a) =>
      Object.fromEntries((a as { refs: Channel['ref'][] }).refs.map((r) => [key(r), { now: program(`${r.itemId} P1`, first + HOUR, first + 2 * HOUR), next: null }]));
    vi.setSystemTime(Date.now() + HOUR);
    await act(() => vi.advanceTimersByTimeAsync(31_000));
    await waitFor(() => expect(title()).toBe('c0 P1'));
  });

  it('a guide opened on another day is about what is on now as well', async () => {
    rpc.handlers['epg.grid'] = days;
    rpc.handlers['epg.nowNext'] = (a) =>
      Object.fromEntries((a as { refs: Channel['ref'][] }).refs.map((r) => [key(r), { now: program(`${r.itemId} P0`, first, first + HOUR), next: null }]));
    renderGuide({ path: `/epg?source=src1&at=${floorTo(Date.now(), 1) + 30 * HOUR}`, routes: GRID });
    await waitFor(() => expect(title()).toBe('c0 P0'));
    expect(document.querySelector('[data-cell-row][title="c0 P0"]')).toBeNull();
    expect(screen.getByTestId('guide-top-facts').textContent).toContain('Channel 0');
  });

  it('goes once Hide mode closes over its channel, and its details with it', async () => {
    const hide = { enabled: true, mode: 'hide' as const, autoAdult: true, unlockMinutes: 15, failedAttempts: 0 };
    const { handlers } = rpc;
    const [row, list] = [handlers['catalog.item']!, handlers['catalog.channels']!];
    handlers['parental.status'] = () => ({ ...hide, unlocked: true });
    queryClient.clear();
    renderGuide({ path: '/epg?source=src1', routes: GRID }, queryClient);
    press(await cell('c0 P1'));
    await waitFor(() => expect(title()).toBe('c0 P1'));
    await openDetails(await cell('c0 P1'));

    const left = CHANNELS.slice(1);
    let answer: () => void = () => undefined;
    const listed = new Promise<void>((r) => (answer = r));
    handlers['parental.status'] = () => ({ ...hide, unlocked: false });
    handlers['catalog.channels'] = async (a) => {
      await listed;
      const { query: q } = a as { query: PageQuery };
      return { items: left.slice(q.offset, q.offset + q.limit), total: left.length, offset: q.offset, limit: q.limit };
    };
    handlers['catalog.item'] = (a) => {
      if ((a as { ref: { itemId: string } }).ref.itemId === 'c0') throw new RpcError('not_found', 'locked', false, { parentalLocked: true });
      return row(a);
    };
    act(() => applyStatus({ ...hide, unlocked: false }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(title()).toBeUndefined());
    // The next one is found among the rows that are left, not those of before: what is on there, or what
    // the focus the details give back lands on.
    await act(async () => answer());
    await waitFor(() => expect(title()).toMatch(/^c1 P/));
    expect(document.body.textContent).not.toMatch(/c0 P|Channel 0/);

    // Unlocked, its row is back and can be chosen again.
    handlers['parental.status'] = () => ({ ...hide, unlocked: true });
    Object.assign(handlers, { 'catalog.item': row, 'catalog.channels': list });
    act(() => applyStatus({ ...hide, unlocked: true }));
    press(await cell('c0 P0'));
    await waitFor(() => expect(title()).toBe('c0 P0'));
  });

  it('on a phone a press shows the details as well: the top has no room for all of it', async () => {
    media((q) => (q.includes('min-width') ? false : undefined));
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    press(await cell('c3 P0'));
    expect(within(await screen.findByRole('dialog')).getByRole('heading', { name: 'c3 P0' })).toBeTruthy();
    await waitFor(() => expect(title()).toBe('c3 P0'));
    expect(fakes.recorded.playItem).toEqual([]);
  });
});

describe('what can be done about it, at the top', () => {
  const names = () => top().getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent);

  it('has one main button: watch what is on, play from catch-up what is over, record what is to come', async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    press(await cell('c1 P0'));
    await waitFor(() => expect(title()).toBe('c1 P0'));
    expect(names().slice(0, 3)).toEqual(['Watch live', 'Start over', 'Record']);
    press(await cell('c1 P-1'));
    await waitFor(() => expect(title()).toBe('c1 P-1'));
    expect(names().slice(0, 2)).toEqual(['Play from catch-up', 'Play Channel 1']);
    // No archive on channel 5: there is only the channel itself to watch.
    press(await cell('c5 P-1'));
    await waitFor(() => expect(title()).toBe('c5 P-1'));
    expect(names()[0]).toBe('Play Channel 5');
    press(await cell('c1 P1'));
    await waitFor(() => expect(title()).toBe('c1 P1'));
    expect(names()[0]).toBe('Record');
    expect(names()).toContain('Play Channel 1');
    expect(names()).not.toContain('Watch live');
    expect(screen.getByTestId('guide-top-facts').textContent).toMatch(/Starts in /);
  });

  it('adds the channel to the favorites, once while the answer is on its way', async () => {
    let answer: (v: unknown) => void = () => undefined;
    rpc.handlers['favorites.toggle'] = () => new Promise((r) => (answer = r));
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    await waitFor(() => expect(title()).toBe('c0 P0'));
    const heart = await top().findByTestId('guide-favorite');
    await waitFor(() => expect(heart.getAttribute('aria-disabled')).toBeNull());
    expect(heart.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(heart);
    await waitFor(() => expect(heart.getAttribute('aria-pressed')).toBe('true'));
    fireEvent.click(heart);
    expect(rpc.of('favorites.toggle')).toHaveLength(1);
    await act(async () => answer(true));
  });

  it('has the rest in a menu: the channel’s own, with the programme', async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    await waitFor(() => expect(title()).toBe('c0 P0'));
    fireEvent.click(top().getByRole('button', { name: 'More actions for Channel 0' }));
    const menu = await screen.findByRole('menu', { name: 'Channel 0' });
    expect(within(menu).getByRole('menuitem', { name: 'Match guide channel' })).toBeTruthy();
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Details' }));
    expect(within(await screen.findByRole('dialog')).getByRole('heading', { name: 'c0 P0' })).toBeTruthy();
  });

  it('gives way to the grid once that is scrolled down, and is back at its first rows', async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    await waitFor(() => expect(title()).toBe('c0 P0'));
    const box = screen.getByTestId('epg-grid');
    vi.spyOn(box, 'scrollHeight', 'get').mockReturnValue(100_000);
    const scrollTo = (y: number) => {
      Object.defineProperty(box, 'scrollTop', { configurable: true, writable: true, value: y });
      act(() => void fireEvent.scroll(box));
    };
    const tall = () => screen.getByTestId('guide-top').dataset.tall !== undefined;
    expect(tall()).toBe(false);
    scrollTo(3 * GRID_ROW);
    await waitFor(() => expect(tall()).toBe(true));
    // The programme and its buttons stay.
    expect(title()).toBe('c0 P0');
    expect(top().getByRole('button', { name: 'Watch live' })).toBeTruthy();
    scrollTo(0);
    await waitFor(() => expect(tall()).toBe(false));
  });
});

describe('while something else plays', () => {
  it('its picture is small in the corner, and a press gives it the window', async () => {
    plays(makeChannel(3, 'other'));
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    await waitFor(() => expect(title()).toBe('c0 P0'));
    const corner = within(screen.getByTestId('guide-corner'));
    expect(corner.getByTestId('moving-picture')).toBeTruthy();
    fireEvent.click(corner.getByRole('button', { name: /^Channel 3, / }));
    expect(shell.openPlayer).toHaveBeenCalledTimes(1);
    // A station has no picture to show.
    act(() => usePlaying.setState({ movable: false }));
    expect(screen.queryByTestId('guide-corner')).toBeNull();
  });
});

describe('the details of a programme', () => {
  async function open() {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    const from = await cell('c1 P1');
    press(from);
    press(from);
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    return { from, dialog };
  }
  const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  it('Escape closes them and gives the focus back to the cell', async () => {
    const { from } = await open();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await closed();
    await waitFor(() => expect(document.activeElement).toBe(from));
  });

  it('Close does the same, also when they were opened from the menu', async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    const from = await cell('c1 P0');
    act(() => from.focus());
    const dialog = await openDetails(from);
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await closed();
    await waitFor(() => expect(document.activeElement).toBe(from));
  });

  it('Tab stays inside, and the main action has the focus: Enter, then Enter again watches', async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    const dialog = await openDetails(await cell('c1 P0'));
    const watch = within(dialog).getByRole('button', { name: 'Watch live' });
    await waitFor(() => expect(document.activeElement).toBe(watch));
    const buttons = [...dialog.querySelectorAll<HTMLElement>('button')];
    const last = buttons.at(-1)!;
    act(() => last.focus());
    expect(fireEvent.keyDown(last, { key: 'Tab' })).toBe(false);
    expect(document.activeElement).toBe(buttons[0]);
    expect(fireEvent.keyDown(buttons[0]!, { key: 'Tab', shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(last);
    fireEvent.click(watch);
    await waitFor(() => expect(fakes.recorded.playItem.map((p) => p.ref.itemId)).toEqual(['c1']));
    await closed();
  });
});

describe('the press at the end of the cell under the pointer', () => {
  beforeEach(() => {
    media((q) => (q.includes('hover: hover') ? true : undefined));
    // jsdom has no layout: a page this wide, or no cell has room for it.
    const original = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.dataset.testid === 'epg-grid-page' ? new DOMRect(0, 0, 1200, 844) : original.call(this);
    });
  });
  const quick = () => screen.queryByTestId('guide-quick-action');

  it('watches what is on, plays what is over, records what is to come, and is for the pointer alone', async () => {
    rpc.handlers['recordings.schedule'] = () => ({});
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    const on = await cell('c3 P0');
    fireEvent.mouseEnter(on);
    expect(quick()!.textContent).toBe('Watch');
    expect(quick()!.tabIndex).toBe(-1);
    expect(quick()!.getAttribute('aria-hidden')).toBe('true');
    fireEvent.click(quick()!);
    await waitFor(() => expect(fakes.recorded.playItem.map((p) => p.ref.itemId)).toEqual(['c3']));
    expect(quick()).toBeNull();
    // Nothing was chosen by it: the top goes on with whatever plays.
    await waitFor(() => expect(title()).toBe('c3 P0'));
    act(() => plays(CHANNELS[5]!));
    await waitFor(() => expect(title()).toBe('c5 P0'));
    fireEvent.mouseEnter(await cell('c3 P1'));
    await waitFor(() => expect(quick()!.textContent).toBe('Record'));
  });

  it('goes when the pointer leaves the grid, and stays while the pointer is on it', async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    const on = await cell('c3 P0');
    fireEvent.mouseEnter(on);
    fireEvent.mouseLeave(on.closest('[data-testid="cell-layer"]')!);
    fireEvent.mouseEnter(quick()!);
    await new Promise((r) => setTimeout(r, 150));
    expect(quick()).toBeTruthy();
    // Its cell stays lit meanwhile.
    expect(on.hasAttribute('data-over')).toBe(true);
    fireEvent.mouseLeave(quick()!);
    await waitFor(() => expect(quick()).toBeNull());
    expect(on.hasAttribute('data-over')).toBe(false);
  });

  it('does not take the release of a press that began on the cell', async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    const on = await cell('c3 P0');
    const takesPointer = () => quick()!.classList.contains('pointer-events-auto');
    // A quick press: the button comes up under a pointer that is already down.
    fireEvent.pointerDown(on);
    fireEvent.mouseEnter(on);
    expect(takesPointer()).toBe(false);
    fireEvent.pointerUp(on);
    expect(takesPointer()).toBe(false);
    fireEvent.click(on);
    await waitFor(() => expect(takesPointer()).toBe(true));
  });

  it('comes to the cell the pointer rests on once a sideways scroll is over', async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    const on = await cell('c3 P0');
    const box = screen.getByTestId('epg-grid');
    fireEvent.wheel(box, { deltaX: 40 });
    await waitFor(() => expect(box.hasAttribute('data-guide-scrolling')).toBe(true));
    const hovered = vi.spyOn(on, 'matches').mockReturnValue(true);
    fireEvent.mouseEnter(on);
    expect(quick()).toBeNull();
    await waitFor(() => expect(box.hasAttribute('data-guide-scrolling')).toBe(false));
    await waitFor(() => expect(quick()).toBeTruthy());
    // Not to one the pointer has left meanwhile.
    fireEvent.wheel(box, { deltaX: 40 });
    await waitFor(() => expect(quick()).toBeNull());
    hovered.mockReturnValue(false);
    await waitFor(() => expect(box.hasAttribute('data-guide-scrolling')).toBe(false));
    expect(quick()).toBeNull();
  });

  it('is not there on a touch screen', async () => {
    vi.mocked(window.matchMedia).mockRestore();
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    fireEvent.mouseEnter(await cell('c3 P0'));
    expect(quick()).toBeNull();
  });
});

describe('the way in and out with the arrow keys', () => {
  it('up from the first row leaves the grid, and only from there', async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    const from = await cell('c0 P0');
    act(() => from.focus());
    fireEvent.keyDown(from, { key: 'ArrowDown' });
    await waitFor(() => expect(document.activeElement?.getAttribute('title')).toBe('c1 P0'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    await waitFor(() => expect(document.activeElement?.getAttribute('title')).toBe('c0 P0'));
    expect(shell.leaveUp).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(shell.leaveUp).toHaveBeenCalledTimes(1);
  });

  it('a grid scrolled away from its cursor takes Tab itself, and hands it to a cell on screen', async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    await cell('c0 P0');
    const box = screen.getByTestId('epg-grid');
    await waitFor(() => expect(box.tabIndex).toBe(-1));
    Object.defineProperty(box, 'scrollTop', { configurable: true, writable: true, value: 20 * GRID_ROW });
    act(() => void fireEvent.scroll(box));
    await waitFor(() => expect(box.tabIndex).toBe(0));
    act(() => screen.getByRole('combobox', { name: 'Channels' }).focus());
    act(() => box.focus());
    await waitFor(() => expect(document.activeElement?.getAttribute('title')).toMatch(/^c2\d P0$/));
  });
});

describe('useSettledSubject: the words at the top change once', () => {
  const now = Date.now();
  const about = (i: number): GuideSubject => ({ channel: CHANNELS[i]!, program: program(`Show ${i}`, now, now + HOUR) });
  function settled(at: GuideSubject | null) {
    const client = newClient();
    return renderHook(({ subject }: { subject: GuideSubject | null }) => useSettledSubject(subject, 0), {
      initialProps: { subject: at },
      wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });
  }

  it('shows the first at once, and the next with its description', async () => {
    let answer: () => void = () => undefined;
    rpc.handlers['epg.programs'] = () => new Promise((r) => (answer = () => r([])));
    const { result, rerender } = settled(about(0));
    expect(subjectKey(result.current!)).toBe(subjectKey(about(0)));
    rerender({ subject: about(1) });
    expect(subjectKey(result.current!)).toBe(subjectKey(about(0)));
    await act(async () => answer());
    await waitFor(() => expect(subjectKey(result.current!)).toBe(subjectKey(about(1))));
  });

  it('does not wait long for a description that is slow to come', async () => {
    rpc.handlers['epg.programs'] = () => new Promise(() => undefined);
    const { result, rerender } = settled(about(0));
    rerender({ subject: about(1) });
    await waitFor(() => expect(subjectKey(result.current!)).toBe(subjectKey(about(1))), { timeout: 1000 });
  });

  it('asks only for the one an arrow key held down rests on', async () => {
    rpc.handlers['epg.programs'] = () => [];
    const { result, rerender } = settled(about(0));
    for (const i of [1, 2, 3, 4]) rerender({ subject: about(i) });
    await waitFor(() => expect(subjectKey(result.current!)).toBe(subjectKey(about(4))));
    const asked = rpc.of('epg.programs').map((a) => (a as { ref: { itemId: string } }).ref.itemId);
    expect(asked.filter((id) => id !== 'c1')).toEqual(['c4']);
  });

  it('goes at once when there is nothing to show', () => {
    const { result, rerender } = settled(about(0));
    rerender({ subject: null });
    expect(result.current).toBeNull();
  });
});
