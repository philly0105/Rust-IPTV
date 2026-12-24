/**
 * Guide performance fixes: clipped cell text with a local transform and width cap (no
 * padding, no inherited scroll variable), memoised rows that a cursor move, a scroll frame or a
 * window move leaves alone, window moves that show at once and reach the URL once they pause,
 * wheel distance kept across window moves, chunk fetches that wait for a fast scroll to settle, no
 * wasted guide request before the page is measured, and the now line under the sticky channel
 * column and behind the cells' words.
 */
import { QueryClient } from '@tanstack/react-query';
import { act, cleanup, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildScheduleIndex } from '@/features/recording/lib/schedule';

import type { Channel, EpgProgram, Page, PageQuery } from '@/api/types';
import { useToastStore } from '@/ui';

import { EpgGridPage, GRID_CHUNK, GRID_HORIZONTAL_IDLE_MS } from '../../components/EpgGridPage';
import { defaultStart, GRID_DATA_LENGTH, GRID_DATA_STEP, GRID_ROW, guideColumn, guideDataLength, guideDataStart } from '../layout';
import { floorLocal, HOUR, MINUTE, layoutBlocks } from '../../lib/epgTime';
import * as guideClock from '../../hooks/useNow';
import { cellTextPadPx, createStickyTitleManager, GRID_NOW_VAR, GuideRow, type GuideRowProps } from '../GuideRow';
import { createRpcMock, installDomStubs, makeChannel, moveBy, program, PX_PER_MIN, renderGuide, router, settings, STEP } from './harness';

const rpcMock = vi.hoisted(() => ({ current: null as null | ReturnType<typeof import('./harness')['createRpcMock']> }));
vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<object>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  isDesktop: true,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/shell', async () => await import('../../test/fakes'));
vi.mock('@/features/player', async () => await import('../../test/fakes'));
vi.mock('@/features/player/remote', async () => await import('../../test/fakes'));
// Rows lay their cells out with layoutBlocks: its calls count row renders.
vi.mock('../../lib/epgTime', async (orig) => {
  const mod = await orig<typeof import('../../lib/epgTime')>();
  return { ...mod, layoutBlocks: vi.fn(mod.layoutBlocks) };
});

rpcMock.current = createRpcMock();
const rpc = rpcMock.current;

let channels = Array.from({ length: 6 }, (_, i) => makeChannel(i));
const key = (r: Channel['ref']) => `${r.sourceId}|${r.contentType}|${r.itemId}`;

/** Like {@link hourly}, cut to the window asked for, as the core answers. */
function hourlyWindow(at: number) {
  const all = hourly(at);
  return (a: unknown) => {
    const { from, to } = a as { from: string; to: string };
    const [f, t] = [Date.parse(from), Date.parse(to)];
    return Object.fromEntries(Object.entries(all(a)).map(([k, list]) => [k, list.filter((p) => Date.parse(p.end) > f && Date.parse(p.start) < t)]));
  };
}

/** Hour-long programmes `<item> P<k>` from 12 h before `at` to 18 h after it. */
function hourly(at: number) {
  return (a: unknown) =>
    Object.fromEntries(
      (a as { refs: Channel['ref'][] }).refs.map((r) => {
        const list: EpgProgram[] = [];
        for (let k = -12; k < 18; k++) list.push(program(`${r.itemId} P${k}`, at + k * HOUR, at + (k + 1) * HOUR));
        return [key(r), list];
      }),
    );
}

// jsdom keeps scroll offsets at 0: record what is written, so scrolls can be driven and read.
const scrolls = { left: new WeakMap<Element, number>(), top: new WeakMap<Element, number>() };
const originals = {
  scrollLeft: Object.getOwnPropertyDescriptor(Element.prototype, 'scrollLeft'),
  scrollTop: Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop'),
};

vi.setConfig({ testTimeout: 20_000 });
beforeAll(() => {
  installDomStubs();
  configure({ asyncUtilTimeout: 4000 });
  for (const [prop, map] of [
    ['scrollLeft', scrolls.left],
    ['scrollTop', scrolls.top],
  ] as const) {
    Object.defineProperty(Element.prototype, prop, {
      configurable: true,
      get(this: Element) {
        return map.get(this) ?? 0;
      },
      set(this: Element, v: number) {
        map.set(this, v);
      },
    });
  }
});
afterAll(() => {
  if (originals.scrollLeft) Object.defineProperty(Element.prototype, 'scrollLeft', originals.scrollLeft);
  if (originals.scrollTop) Object.defineProperty(Element.prototype, 'scrollTop', originals.scrollTop);
});
beforeEach(() => {
  channels = Array.from({ length: 6 }, (_, i) => makeChannel(i));
  rpc.reset();
  const h = rpc.handlers;
  h['sources.list'] = () => [{ id: 'src1', kind: 'm3u', name: 'Demo', epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } }];
  h['settings.get'] = () => settings();
  h['parental.status'] = () => ({ enabled: false, mode: 'hide', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
  h['catalog.categories'] = () => [];
  h['catalog.channels'] = (a) => {
    const { query: q } = a as { query: PageQuery };
    return { items: channels.slice(q.offset, q.offset + q.limit), total: channels.length, offset: q.offset, limit: q.limit } satisfies Page<Channel>;
  };
  h['epg.grid'] = (a) => Object.fromEntries((a as { refs: Channel['ref'][] }).refs.map((r) => [key(r), []]));
  h['epg.sources'] = () => [];
  h['epg.search'] = () => [];
  h['reminders.list'] = () => [];
  h['recordings.list'] = () => [];
  h['recordings.rules'] = () => [];
  h['recordings.capabilities'] = () => ({ supported: true });
  h['channels.edits'] = () => [];
  useToastStore.setState({ toasts: [] });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.mocked(layoutBlocks).mockClear();
});

const GRID = [{ path: '/epg', element: <EpgGridPage /> }];
const focusedLabel = () => (document.activeElement as HTMLElement | null)?.getAttribute('aria-label') ?? '';
const atParam = () => Number(new URLSearchParams(router.location?.search).get('at'));
const textOf = (name: RegExp) => screen.getByRole('button', { name }).querySelector<HTMLElement>('[data-testid="cell-text"]')!;

/** Sum the native positioned boxes, including the chunk's containment padding. */
function cellTrackLeft(cell: HTMLElement): number {
  let left = 0;
  for (let node: HTMLElement | null = cell; node; node = node.parentElement) {
    left += Number.parseFloat(node.style.left || node.style.insetInlineStart || node.style.inset || '0');
    if (node.dataset.testid === 'cell-layer') return left;
  }
  throw new Error('Programme cell has no native track layer');
}

describe('cell text of a clipped cell (L2-guide-library-2, L3-perf-ui-4)', () => {
  it('cellTextPadPx pushes the text of a clipped cell past the edge, keeping room for it', () => {
    expect(cellTextPadPx(0, 0, 300)).toBe(0);
    expect(cellTextPadPx(100, 0, 300)).toBe(98);
    expect(cellTextPadPx(400, 0, 300)).toBe(300 - 20 - 48); // the cell's end pushes it out
    expect(cellTextPadPx(100, 300, 300)).toBe(0); // not clipped
  });

  it('primes only the titles at and beside the viewport edge while scrolling in either direction', () => {
    const row = document.createElement('div');
    row.innerHTML = '<span data-pad-left="0" data-pad-width="600"></span><span data-pad-left="600" data-pad-width="300"></span><span data-pad-left="900" data-pad-width="300"></span><span data-pad-left="1200" data-pad-width="300"></span>';
    const [a, b, c, d] = row.querySelectorAll<HTMLElement>('span');
    const query = vi.spyOn(row, 'querySelectorAll');
    const fitter = createStickyTitleManager();
    fitter.setMoving(true, 0);
    const unregister = fitter.register(row, 0);
    expect(query).toHaveBeenCalledTimes(1);
    expect([a!.classList.contains('sticky'), b!.classList.contains('sticky'), c!.classList.contains('sticky'), d!.classList.contains('sticky')]).toEqual([true, true, false, false]);
    fitter.update(750);
    expect([a!.classList.contains('sticky'), b!.classList.contains('sticky'), c!.classList.contains('sticky'), d!.classList.contains('sticky')]).toEqual([true, true, true, false]);
    fitter.update(1050);
    expect([a!.classList.contains('sticky'), b!.classList.contains('sticky'), c!.classList.contains('sticky'), d!.classList.contains('sticky')]).toEqual([false, true, true, true]);
    fitter.update(0);
    expect([a!.classList.contains('sticky'), b!.classList.contains('sticky'), c!.classList.contains('sticky'), d!.classList.contains('sticky')]).toEqual([true, true, false, false]);
    expect(query).toHaveBeenCalledTimes(1);
    unregister();
  });

  it('skips sticky positioning on cells too narrow to show a clipped title', () => {
    const row = document.createElement('div');
    row.innerHTML = '<span data-pad-left="0" data-pad-width="25"></span><span data-pad-left="25" data-pad-width="50"></span><span data-pad-left="75" data-pad-width="300"></span>';
    const [short, medium, long] = row.querySelectorAll<HTMLElement>('span');
    const fitter = createStickyTitleManager();
    fitter.setMoving(true, 20);
    fitter.register(row, 20);
    expect(short!.classList.contains('sticky')).toBe(false);
    expect(medium!.classList.contains('sticky')).toBe(false);
    expect(long!.classList.contains('sticky')).toBe(true);
  });

  it('at rest sticks only the title the edge cuts; motion primes its neighbours at once and rest drops them', () => {
    const row = document.createElement('div');
    row.innerHTML = '<span data-pad-left="0" data-pad-width="600"></span><span data-pad-left="600" data-pad-width="300"></span><span data-pad-left="900" data-pad-width="300"></span>';
    const spans = [...row.querySelectorAll<HTMLElement>('span')];
    const sticky = () => spans.map((el) => el.classList.contains('sticky'));
    const fitter = createStickyTitleManager();
    const unregister = fitter.register(row, 500);
    expect(sticky()).toEqual([true, false, false]);
    // Each sticky title is a composited layer: a vertical scroll at rest keeps one per row.
    fitter.update(700);
    expect(sticky()).toEqual([false, true, false]);
    fitter.setMoving(true, 700);
    expect(sticky()).toEqual([true, true, true]);
    fitter.setMoving(false, 700);
    expect(sticky()).toEqual([false, true, false]);
    // A title an edge left between two registrations does not stay sticky.
    unregister();
    expect(sticky()).toEqual([false, false, false]);
  });

  it('at rest narrows the cut title to what shows of its cell, and hides it on a sliver (guide-01)', () => {
    const row = document.createElement('div');
    row.innerHTML = '<span data-pad-left="0" data-pad-width="300"></span><span data-pad-left="300" data-pad-width="300"></span>';
    const [a, b] = row.querySelectorAll<HTMLElement>('span');
    const fitter = createStickyTitleManager();
    const unregister = fitter.register(row, 100);
    // 300 - 100 px of the cut cell show, less the gap to the next one, which is untouched.
    expect([a!.style.maxWidth, a!.style.visibility, b!.style.maxWidth]).toEqual(['196px', '', '']);
    fitter.update(270);
    expect([a!.style.maxWidth, a!.style.visibility]).toEqual(['26px', 'hidden']);
    // Motion leaves the titles to native sticky; rest narrows the one the edge cuts again.
    fitter.setMoving(true, 270);
    expect([a!.style.maxWidth, a!.style.visibility]).toEqual(['', '']);
    fitter.setMoving(false, 350);
    expect([a!.style.maxWidth, b!.style.maxWidth]).toEqual(['', '246px']);
    unregister();
    expect(b!.style.maxWidth).toBe('');
  });

  it('places the pinned channel cells at the scroll position at rest and leaves them to native sticky while moving', () => {
    const pins = createStickyTitleManager();
    const a = document.createElement('div');
    const b = document.createElement('div');
    const unpinA = pins.pin(a);
    expect(a.style.insetInlineStart).toBe('0px');
    pins.update(320);
    expect(a.style.insetInlineStart).toBe('320px');
    pins.setMoving(true, 320);
    expect(pins.moving).toBe(true);
    expect(a.style.insetInlineStart).toBe('');
    // A pin mounted mid-gesture is sticky from its first frame, and scrolling writes nothing.
    pins.pin(b);
    pins.update(900);
    expect([a.style.insetInlineStart, b.style.insetInlineStart]).toEqual(['', '']);
    pins.setMoving(false, 905);
    expect([a.style.insetInlineStart, b.style.insetInlineStart]).toEqual(['905px', '905px']);
    unpinA();
    pins.update(10);
    expect([a.style.insetInlineStart, b.style.insetInlineStart]).toEqual(['905px', '10px']);
  });

  it('keeps the current title sticky through a gesture and primes newly mounted rows', () => {
    const row = document.createElement('div');
    row.innerHTML = '<span data-pad-left="0" data-pad-width="600"></span>';
    const text = row.firstElementChild as HTMLElement;
    const fitter = createStickyTitleManager();
    fitter.register(row, 200);
    expect(text.classList.contains('sticky')).toBe(true);
    fitter.update(250);
    fitter.update(350);
    expect(text.classList.contains('sticky')).toBe(true);
    expect(text.style.transform).toBe('');
    fitter.update(300);
    const newRow = document.createElement('div');
    newRow.innerHTML = '<span data-pad-left="0" data-pad-width="600"></span>';
    fitter.register(newRow, 300);
    expect(text.classList.contains('sticky')).toBe(true);
    expect((newRow.firstElementChild as HTMLElement).classList.contains('sticky')).toBe(true);
  });

  it('a horizontal scroll keeps the boundary title sticky without moving it in JavaScript', async () => {
    const at = defaultStart(Date.now());
    rpc.handlers['epg.grid'] = hourly(at);
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    await screen.findByRole('button', { name: /^c1 P0,/ });
    const grid = screen.getByTestId('epg-grid');
    // At rest only the title the edge cuts sticks; its neighbour is primed once motion starts.
    expect((await screen.findByRole('button', { name: /^c1 P1,/ })).querySelector<HTMLElement>('[data-testid="cell-text"]')!.classList.contains('sticky')).toBe(false);
    const p0 = grid.querySelector<HTMLElement>(`[data-cell-row="1"][data-start="${new Date(at).toISOString()}"] [data-testid="cell-text"]`)!;
    expect(p0.classList.contains('sticky')).toBe(true);
    act(() => { grid.scrollLeft += 400; fireEvent.scroll(grid); });
    expect(grid.hasAttribute('data-guide-moving')).toBe(true);
    expect(textOf(/^c1 P1,/).classList.contains('sticky')).toBe(true);
    expect(textOf(/^c1 P1,/).style.transform).toBe('');
    expect(grid.style.getPropertyValue('--grid-scroll')).toBe('');
    act(() => { grid.scrollLeft -= 400; fireEvent.scroll(grid); });
    await waitFor(() => expect(textOf(/^c1 P0,/).classList.contains('sticky')).toBe(true));
  });

  it('pins the channel column at rest, and makes it sticky before sideways input moves the grid', async () => {
    const at = defaultStart(Date.now());
    rpc.handlers['epg.grid'] = hourly(at);
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    await screen.findByRole('button', { name: /^c1 P0,/ });
    const grid = screen.getByTestId('epg-grid');
    const pins = () => [...grid.querySelectorAll<HTMLElement>('[role=rowheader], [role=columnheader]:not([data-slot])')];
    const x = grid.scrollLeft;
    expect(x).toBeGreaterThan(0);
    expect(pins().length).toBeGreaterThan(2);
    // At rest: offset boxes, not sticky ones (each sticky box is a composited layer).
    expect(grid.hasAttribute('data-guide-moving')).toBe(false);
    for (const el of pins()) {
      expect(el.className).toContain('in-data-[guide-moving]:sticky');
      expect(el.style.insetInlineStart).toBe(`${x}px`);
    }
    // A vertical wheel step changes nothing.
    fireEvent.wheel(grid, { deltaY: 120 });
    expect(grid.hasAttribute('data-guide-moving')).toBe(false);
    // Sideways input turns them sticky in the same task, before the browser scrolls.
    fireEvent.wheel(grid, { deltaX: 40 });
    expect(grid.hasAttribute('data-guide-moving')).toBe(true);
    for (const el of pins()) expect(el.style.insetInlineStart).toBe('');
    // Once it settles they are offset boxes at the new position again.
    act(() => { grid.scrollLeft = x + 40; fireEvent.scroll(grid); });
    await waitFor(() => expect(grid.hasAttribute('data-guide-moving')).toBe(false), { timeout: 10 * GRID_HORIZONTAL_IDLE_MS });
    for (const el of pins()) expect(el.style.insetInlineStart).toBe(`${x + 40}px`);
    // A touch may pan sideways on the compositor: sticky from the press until it settles.
    fireEvent.pointerDown(grid, { pointerId: 7, pointerType: 'touch' });
    expect(grid.hasAttribute('data-guide-moving')).toBe(true);
    await new Promise((r) => setTimeout(r, 2 * GRID_HORIZONTAL_IDLE_MS));
    expect(grid.hasAttribute('data-guide-moving')).toBe(true);
    fireEvent.pointerUp(window, { pointerId: 7, pointerType: 'touch' });
    await waitFor(() => expect(grid.hasAttribute('data-guide-moving')).toBe(false), { timeout: 10 * GRID_HORIZONTAL_IDLE_MS });
    // A mouse press on a cell (a click, or a drag pan the page scrolls itself) leaves them alone.
    fireEvent.pointerDown(grid.querySelector<HTMLElement>('button[data-start]')!, { pointerId: 1, pointerType: 'mouse' });
    expect(grid.hasAttribute('data-guide-moving')).toBe(false);
  });

  it('a cell keeps its full title as a tooltip (L3-visual-12)', async () => {
    const at = defaultStart(Date.now());
    rpc.handlers['epg.grid'] = hourly(at);
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    expect((await screen.findByRole('button', { name: /^c1 P0,/ })).title).toBe('c1 P0');
  });
});

describe('memoised rows (L2-perf-ui-1)', () => {
  // These tests count row renders. The page's real clock ticks on every 30 s boundary, and a tick that
  // lands mid-test re-renders rows for its own reasons (covered by LV-8 below), so the clock holds still.
  beforeEach(() => {
    const now = Date.now();
    vi.spyOn(guideClock, 'useNow').mockReturnValue(now);
  });

  it('reads each native horizontal offset once before writes and reuses the latest delivered position in the frame', async () => {
    const at = Date.UTC(2026, 9, 23, 12, 30);
    rpc.handlers['epg.grid'] = hourly(at);
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    await screen.findByRole('button', { name: /^c1 P0,/ });
    const grid = screen.getByTestId('epg-grid');
    const title = textOf(/^c1 P0,/);
    let left = grid.scrollLeft;
    const readsDuringGesture: boolean[] = [];
    Object.defineProperty(grid, 'scrollLeft', {
      configurable: true,
      get() {
        readsDuringGesture.push(grid.hasAttribute('data-guide-scrolling'));
        return left;
      },
      set(value: number) { left = value; },
    });
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback);
      return 100_000 + frames.length;
    });

    act(() => {
      left += 120;
      fireEvent.scroll(grid);
      left += 120;
      fireEvent.scroll(grid);
    });
    // The first native read must precede the gesture attribute and clipped-title writes.
    // Reading again afterwards can synchronously lay out newly mounted offscreen chunks.
    expect(readsDuringGesture).toEqual([false, true]);
    expect(frames).not.toHaveLength(0);
    act(() => {
      for (const callback of frames.splice(0)) callback(performance.now());
    });
    expect(readsDuringGesture).toEqual([false, true]);
    expect(Number(grid.dataset.viewAt)).toBe(at + (240 / PX_PER_MIN) * MINUTE);
    expect(grid.hasAttribute('data-guide-scrolling')).toBe(true);
    expect(title.classList.contains('sticky')).toBe(true);
    expect(title.style.transform).toBe('');
  });

  it('moves a time-navigation click synchronously before replenishing the surrounding programme buffer', async () => {
    const at = Date.UTC(2026, 9, 23, 12, 30);
    rpc.handlers['epg.grid'] = hourlyWindow(at - 30 * MINUTE);
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    const cell = await screen.findByRole('button', { name: /^c1 P0,/ });
    const grid = screen.getByTestId('epg-grid');
    const earlier = screen.getByRole('button', { name: 'Earlier' });
    const initial = grid.scrollLeft;
    vi.mocked(layoutBlocks).mockClear();
    rpc.calls.length = 0;
    // Assertions inside the event's task: React has not committed its batched updates yet.
    act(() => {
      earlier.click();
      expect(grid.scrollLeft).toBe(initial - (STEP / MINUTE) * PX_PER_MIN);
      expect(Number(grid.dataset.viewAt)).toBe(at - STEP);
      expect(grid.hasAttribute('data-guide-scrolling')).toBe(false);
      expect(cell.isConnected).toBe(true);
      expect(layoutBlocks).not.toHaveBeenCalled();
      expect(rpc.of('epg.grid')).toHaveLength(0);
    });
    expect(screen.getByRole('button', { name: /^c1 P0,/ })).toBe(cell);
    // A wheel gesture immediately after the jump still enables the continuous-scroll treatment.
    fireEvent.wheel(grid, { deltaX: 8 });
    expect(grid.hasAttribute('data-guide-scrolling')).toBe(true);
    expect(cell.isConnected).toBe(true);
    // Prepare the next six hours while retaining the programme that was already visible.
    const nextFrom = new Date(guideDataStart(at - STEP)).toISOString();
    await waitFor(() => expect((rpc.of('epg.grid') as { from: string }[]).some((a) => a.from === nextFrom)).toBe(true));
  });

  it('keeps a covering previous answer instead of swapping through a distant cached slice', async () => {
    const at = Date.UTC(2026, 9, 23, 12, 30);
    const answer = hourlyWindow(at);
    rpc.handlers['epg.grid'] = answer;
    const { client } = renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    const cell = await screen.findByRole('button', { name: /^c1 P0,/ });
    const originalArgs = rpc.of('epg.grid')[0] as { refs: Channel['ref'][]; from: string; to: string; withDescription: false };
    const args = {
      ...originalArgs,
      from: new Date(guideDataStart(at) - 12 * HOUR).toISOString(),
      to: new Date(guideDataStart(at) + 12 * HOUR).toISOString(),
    };
    act(() => { client.setQueryData(['epg.grid', args], answer(args)); });
    rpc.handlers['epg.grid'] = () => new Promise(() => undefined);
    rpc.calls.length = 0;
    vi.mocked(layoutBlocks).mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Earlier' }));
    await act(async () => new Promise((resolve) => setTimeout(resolve, GRID_HORIZONTAL_IDLE_MS + 80)));
    expect(screen.getByRole('button', { name: /^c1 P0,/ })).toBe(cell);
    // Only the keyboard cursor's row may change readiness while the new query is pending.
    expect(vi.mocked(layoutBlocks)).not.toHaveBeenCalled();
    // The already-covered viewport needs no additional quick request.
    expect((rpc.of('epg.grid') as { from: string; to: string }[]).every((a) => Date.parse(a.to) - Date.parse(a.from) >= GRID_DATA_LENGTH)).toBe(true);
  });

  it('prepares the next six hours during a gesture while retaining visible tiles and the native position', async () => {
    const at = Date.UTC(2026, 9, 23, 12, 30);
    rpc.handlers['epg.grid'] = hourlyWindow(at);
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    const cell = await screen.findByRole('button', { name: /^c1 P0,/ });
    const grid = screen.getByTestId('epg-grid');
    const initialLeft = grid.scrollLeft;
    const initialCellLeft = cellTrackLeft(cell);
    const track = grid.firstElementChild as HTMLElement;
    const width = track.style.width;
    const retained = [...grid.querySelectorAll<HTMLElement>('button[data-start]')].filter((tile) => {
      const start = Date.parse(tile.dataset.start!);
      return start >= at && start < at + 3 * HOUR;
    });
    const nextFrom = new Date(guideDataStart(at - (480 / PX_PER_MIN) * MINUTE)).toISOString();
    let requestedDuringGesture = false;
    const answer = hourlyWindow(at);
    rpc.handlers['epg.grid'] = (args) => {
      if ((args as { from: string }).from === nextFrom) requestedDuringGesture ||= grid.hasAttribute('data-guide-scrolling');
      return answer(args);
    };
    rpc.calls.length = 0;
    for (let i = 0; i < 8; i++) {
      await act(async () => {
        grid.scrollLeft = initialLeft - (i + 1) * 60;
        fireEvent.scroll(grid);
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
      expect(grid.scrollLeft).toBe(initialLeft - (i + 1) * 60);
      expect(retained.every((tile) => tile.isConnected)).toBe(true);
      expect(cellTrackLeft(cell)).toBe(initialCellLeft);
    }
    const requested = () => (rpc.of('epg.grid') as { from: string }[]).some((a) => a.from === nextFrom);
    expect(requested()).toBe(true);
    expect(requestedDuringGesture).toBe(true);
    expect(track.style.width).toBe(width);
    expect(screen.getByRole('button', { name: /^c1 P0,/ })).toBe(cell);
    await act(async () => new Promise((resolve) => setTimeout(resolve, GRID_HORIZONTAL_IDLE_MS + 30)));
    expect(grid.scrollLeft).toBe(initialLeft - 480);
    expect(retained.every((tile) => tile.isConnected)).toBe(true);
    expect(screen.getByRole('button', { name: /^c1 P0,/ })).toBe(cell);
  });

  it('keeps loaded visible tiles while a small request changes time buckets', async () => {
    const at = Date.UTC(2026, 9, 23, 17, 55);
    const answer = hourlyWindow(at);
    let quickAnswered = false;
    rpc.handlers['epg.grid'] = (args) => {
      const { from, to } = args as { from: string; to: string };
      if (Date.parse(to) - Date.parse(from) >= GRID_DATA_LENGTH || quickAnswered) return new Promise(() => undefined);
      quickAnswered = true;
      return answer(args);
    };
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    const cell = await screen.findByRole('button', { name: /^c1 P0,/ });
    const grid = screen.getByTestId('epg-grid');
    const initial = Number(grid.dataset.viewAt);
    act(() => { grid.scrollLeft += 30 * PX_PER_MIN; fireEvent.scroll(grid); });
    await waitFor(() => expect(Number(grid.dataset.viewAt)).toBe(initial + 30 * MINUTE));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 180)));
    expect(screen.getByRole('button', { name: /^c1 P0,/ })).toBe(cell);
  });

  it('keeps loaded rows while a vertical move requests another visible row set', async () => {
    channels = Array.from({ length: 120 }, (_, i) => makeChannel(i));
    const at = defaultStart(Date.now());
    const answer = hourlyWindow(at);
    let quickAnswered = false;
    rpc.handlers['epg.grid'] = (args) => {
      const { from, to } = args as { from: string; to: string };
      if (Date.parse(to) - Date.parse(from) >= GRID_DATA_LENGTH || quickAnswered) return new Promise(() => undefined);
      quickAnswered = true;
      return answer(args);
    };
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    const cell = await screen.findByRole('button', { name: /^c2 P0,/ });
    const grid = screen.getByTestId('epg-grid');
    act(() => { grid.scrollTop = GRID_ROW; fireEvent.scroll(grid); });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 180)));
    expect(screen.getByRole('button', { name: /^c2 P0,/ })).toBe(cell);
  });

  it('draws visible programmes from a small request while the full guide slice is pending', async () => {
    const at = defaultStart(Date.now());
    const answer = hourlyWindow(at);
    rpc.handlers['epg.grid'] = (args) => {
      const { from, to } = args as { from: string; to: string };
      if (Date.parse(to) - Date.parse(from) >= GRID_DATA_LENGTH) return new Promise(() => undefined);
      return answer(args);
    };
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    const cell = await screen.findByRole('button', { name: /^c1 P0,/ });
    expect((rpc.of('epg.grid') as { from: string; to: string }[]).some(({ from, to }) => Date.parse(to) - Date.parse(from) >= GRID_DATA_LENGTH)).toBe(true);
    expect((rpc.of('epg.grid') as { from: string; to: string }[]).some(({ from, to }) => Date.parse(to) - Date.parse(from) < GRID_DATA_LENGTH)).toBe(true);
    expect(within(cell.closest<HTMLElement>('[role="row"]')!).queryByTestId('row-guide-pending')).toBeNull();
  });

  it('loads the visible channel rows after a vertical jump without waiting for the full chunk', async () => {
    channels = Array.from({ length: 120 }, (_, i) => makeChannel(i));
    const at = defaultStart(Date.now());
    const answer = hourlyWindow(at);
    rpc.handlers['epg.grid'] = (args) => {
      const { from, to } = args as { from: string; to: string };
      if (Date.parse(to) - Date.parse(from) >= GRID_DATA_LENGTH) return new Promise(() => undefined);
      return answer(args);
    };
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    await screen.findByRole('button', { name: /^c1 P0,/ });
    const grid = screen.getByTestId('epg-grid');
    act(() => { grid.scrollTop = 36 * GRID_ROW; fireEvent.scroll(grid); });
    await screen.findByRole('button', { name: /^c36 P0,/ });
    expect((rpc.of('epg.grid') as { refs: Channel['ref'][]; from: string; to: string }[]).some(({ refs, from, to }) =>
      refs.some((ref) => ref.itemId === 'c36') && Date.parse(to) - Date.parse(from) < GRID_DATA_LENGTH)).toBe(true);
  });

  it('loads an earlier visible time while its new full slice is pending', async () => {
    const at = defaultStart(Date.now());
    const answer = (args: unknown) => {
      const { refs, from, to } = args as { refs: Channel['ref'][]; from: string; to: string };
      const f = Date.parse(from);
      const t = Date.parse(to);
      return Object.fromEntries(refs.map((ref) => [key(ref), Array.from({ length: 60 }, (_, i) => {
        const start = at + (i - 30) * HOUR;
        return program(`${ref.itemId} P${i - 30}`, start, start + HOUR);
      }).filter((p) => Date.parse(p.end) > f && Date.parse(p.start) < t)]));
    };
    rpc.handlers['epg.grid'] = answer;
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    await screen.findByRole('button', { name: /^c1 P0,/ });
    rpc.handlers['epg.grid'] = (args) => {
      const { from, to } = args as { from: string; to: string };
      if (Date.parse(to) - Date.parse(from) >= GRID_DATA_LENGTH) return new Promise(() => undefined);
      return answer(args);
    };
    const grid = screen.getByTestId('epg-grid');
    act(() => { grid.scrollLeft -= 15 * HOUR / MINUTE * PX_PER_MIN; fireEvent.scroll(grid); });
    await screen.findByRole('button', { name: /^c1 P-15,/ });
    expect((rpc.of('epg.grid') as { from: string; to: string }[]).some(({ from, to }) =>
      Date.parse(to) - Date.parse(from) < GRID_DATA_LENGTH && Date.parse(from) <= at - 15 * HOUR)).toBe(true);
  });

  it('caches wide outer programme slices before a native scroll reaches them', async () => {
    const at = defaultStart(Date.now());
    rpc.handlers['epg.grid'] = hourlyWindow(at);
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    await screen.findByRole('button', { name: /^c1 P1,/ });
    const grid = screen.getByTestId('epg-grid');
    const currentStart = guideDataStart(at);
    const outerShift = GRID_DATA_LENGTH - GRID_DATA_STEP;
    const earlier = new Date(currentStart - outerShift).toISOString();
    const later = new Date(currentStart + outerShift).toISOString();
    const callsFor = (from: string) => (rpc.of('epg.grid') as { from: string }[]).filter((a) => a.from === from).length;
    await waitFor(() => {
      expect(callsFor(earlier)).toBe(1);
      expect(callsFor(later)).toBe(1);
    });

    act(() => { grid.scrollLeft += 6 * HOUR / MINUTE * PX_PER_MIN; fireEvent.scroll(grid); });
    await waitFor(() => expect(Number(grid.dataset.viewAt)).toBe(at + 6 * HOUR));
    await screen.findByRole('button', { name: /^c1 P6,/ });
    expect(callsFor(later)).toBe(1);
    expect(screen.queryByTestId('row-guide-pending')).toBeNull();
  }, 20_000);

  it('shows an outer cached answer immediately when a fast move outruns the exact slice', async () => {
    const at = defaultStart(Date.now());
    const answer = (a: unknown) => {
      const { refs, from, to } = a as { refs: Channel['ref'][]; from: string; to: string };
      const f = Date.parse(from);
      const t = Date.parse(to);
      return Object.fromEntries(refs.map((ref) => [key(ref), Array.from({ length: 60 }, (_, i) => {
        const start = at + (i - 30) * HOUR;
        return program(`${ref.itemId} P${i - 30}`, start, start + HOUR);
      }).filter((p) => Date.parse(p.end) > f && Date.parse(p.start) < t)]));
    };
    rpc.handlers['epg.grid'] = answer;
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    await screen.findByRole('button', { name: /^c1 P0,/ });
    const outerFrom = new Date(guideDataStart(at) - (GRID_DATA_LENGTH - GRID_DATA_STEP)).toISOString();
    await waitFor(() => expect((rpc.of('epg.grid') as { from: string }[]).some((a) => a.from === outerFrom)).toBe(true));
    // Let the outer answer land in the query cache, then hold all new exact-window requests.
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    rpc.handlers['epg.grid'] = () => new Promise(() => undefined);
    const grid = screen.getByTestId('epg-grid');
    act(() => { grid.scrollLeft -= 15 * HOUR / MINUTE * PX_PER_MIN; fireEvent.scroll(grid); });
    await waitFor(() => expect(Number(grid.dataset.viewAt)).toBe(at - 15 * HOUR));
    await screen.findByRole('button', { name: /^c1 P-15,/ });
    expect(screen.queryByTestId('row-guide-pending')).toBeNull();
  });

  it('keeps cached Xtream programmes in place across a rolling data request', async () => {
    const at = defaultStart(Date.now());
    rpc.handlers['sources.list'] = () => [{ id: 'src1', kind: 'xtream', name: 'Demo', epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } }];
    rpc.handlers['settings.get'] = () => settings({ epgShortFallback: false });
    rpc.handlers['catchup.table'] = (a) => {
      const ref = (a as { ref: Channel['ref'] }).ref;
      return Array.from({ length: 30 }, (_, k) => program(`${ref.itemId} P${k - 12}`, at + (k - 12) * HOUR, at + (k - 11) * HOUR));
    };
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    const cell = await screen.findByRole('button', { name: /^c2 P0,/ });
    await waitFor(() => expect(rpc.of('catchup.table').length).toBeGreaterThanOrEqual(6));
    const grid = screen.getByTestId('epg-grid');
    Object.defineProperty(grid, 'clientWidth', { configurable: true, value: 800 });
    const position = () => cellTrackLeft(cell) - grid.scrollLeft;
    const before = position();
    act(() => { grid.scrollLeft -= 300; fireEvent.scroll(grid); });
    expect(screen.getByRole('button', { name: /^c2 P0,/ })).toBe(cell);
    expect(position()).toBe(before + 300);
  });

  it('a cursor move re-renders the two rows it leaves and enters; a scroll frame re-renders none', async () => {
    const at = defaultStart(Date.now());
    rpc.handlers['epg.grid'] = hourly(at);
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    const cell = await screen.findByRole('button', { name: /^c1 P0,/ });
    act(() => cell.focus());
    await waitFor(() => expect(focusedLabel()).toMatch(/^c1 P0,/));

    vi.mocked(layoutBlocks).mockClear();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    await waitFor(() => expect(focusedLabel()).toMatch(/^c2 P0,/));
    expect(vi.mocked(layoutBlocks).mock.calls.length).toBeLessThanOrEqual(2);

    vi.mocked(layoutBlocks).mockClear();
    const grid = screen.getByTestId('epg-grid');
    fireEvent.wheel(grid, { deltaX: 120 });
    fireEvent.wheel(grid, { deltaX: 120 });
    expect(vi.mocked(layoutBlocks)).not.toHaveBeenCalled();
  });

  it('keyboard navigation reveals a programme beyond the mounted time window', async () => {
    const at = defaultStart(Date.now());
    rpc.handlers['epg.grid'] = hourly(at);
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    const first = await screen.findByRole('button', { name: /^c1 P0,/ });
    act(() => first.focus());
    for (let i = 1; i <= 6; i++) {
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
      await waitFor(() => expect(focusedLabel()).toMatch(new RegExp(`^c1 P${i},`)));
    }
    expect(Number(screen.getByTestId('epg-grid').dataset.viewAt)).toBeGreaterThan(at);
  }, 20_000);

  it('loading the next data slice keeps the track width still and mounts the new visible cells', async () => {
    const at = defaultStart(Date.now());
    rpc.handlers['epg.grid'] = hourly(at);
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    await screen.findByRole('button', { name: /^c2 P1,/ });
    const grid = screen.getByTestId('epg-grid');
    const content = grid.firstElementChild as HTMLElement;
    const width = content.style.width;
    Object.defineProperty(grid, 'clientWidth', { configurable: true, value: 800 });
    // The next window's guide is held back: the move itself renders without it.
    rpc.handlers['epg.grid'] = () => new Promise(() => undefined);

    const initial = grid.scrollLeft;
    const moved = 3 * HOUR / MINUTE * PX_PER_MIN;
    act(() => { grid.scrollLeft += moved; fireEvent.scroll(grid); });
    expect(grid.scrollLeft).toBe(initial + moved);
    expect(content.style.width).toBe(width);
    const visible = await screen.findByRole('button', { name: /^c2 P4,/ });
    expect(cellTrackLeft(visible)).toBeGreaterThan(0);
  });

  it('does not return to a focused live programme when an earlier data slice replaces it', async () => {
    const at = defaultStart(Date.now());
    rpc.handlers['epg.grid'] = hourlyWindow(at);
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    const live = await screen.findByRole('button', { name: /^c1 P0,/ });
    act(() => live.focus());
    const grid = screen.getByTestId('epg-grid');
    const target = grid.scrollLeft - 21 * HOUR / MINUTE * PX_PER_MIN;
    act(() => { grid.scrollLeft = target; fireEvent.scroll(grid); });
    await waitFor(() => expect(screen.queryByRole('button', { name: /^c1 P0,/ })).toBeNull());
    await waitFor(() => expect(Number(grid.dataset.viewAt)).toBe(at - 21 * HOUR));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(grid.scrollLeft).toBe(target);
    expect(Number(grid.dataset.viewAt)).toBe(at - 21 * HOUR);
    expect(document.activeElement).toBe(grid);
  }, 20_000);
});

describe('clock ticks (LV-8)', () => {
  it('updates only airing markers on a clock tick while retaining the programme DOM and row layout', async () => {
    const at = Date.UTC(2026, 9, 25, 12);
    let setNow: (value: number) => void = () => undefined;
    vi.spyOn(guideClock, 'useNow').mockImplementation(() => {
      const [now, set] = useState(at + 10 * MINUTE);
      setNow = set;
      return now;
    });
    rpc.handlers['epg.grid'] = hourly(at);
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    await screen.findByRole('button', { name: /^c1 P0,/ });
    const grid = screen.getByTestId('epg-grid');
    // Work the first render started (the measured render window, the data the guide prefetches
    // around it) keeps adding cells for a while, and an update still pending when the tick renders
    // lands with it. Let what is under way land, then read the grid and tick with nothing between.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    const cells = [...grid.querySelectorAll<HTMLElement>('button[data-start]')];
    const markers = [...grid.querySelectorAll<HTMLElement>('[data-guide-clock]')];
    expect(markers.length).toBeGreaterThan(0);
    const previous = markers[0]!.style.getPropertyValue(GRID_NOW_VAR);
    expect(Number.parseFloat(previous)).toBeGreaterThan(0);
    vi.mocked(layoutBlocks).mockClear();

    act(() => setNow(at + 10 * MINUTE + 30_000));

    expect(layoutBlocks).not.toHaveBeenCalled();
    expect([...grid.querySelectorAll('button[data-start]')]).toEqual(cells);
    expect(cells.every((cell) => cell.isConnected)).toBe(true);
    const current = markers[0]!.style.getPropertyValue(GRID_NOW_VAR);
    expect(Number.parseFloat(current)).toBeGreaterThan(Number.parseFloat(previous));
    expect(markers.every((marker) => marker.isConnected && marker.style.getPropertyValue(GRID_NOW_VAR) === current)).toBe(true);
    // The clock value belongs to parts of the airing cells (the shade of what has aired, the box of
    // the words), never to an ancestor of tiles.
    const clockOwners = [...grid.querySelectorAll<HTMLElement>('*')].filter((el) => el.style.getPropertyValue(GRID_NOW_VAR));
    expect(clockOwners).toEqual(markers);
    expect(grid.style.getPropertyValue(GRID_NOW_VAR)).toBe('');
  });

  it('a tick re-renders a row only when it moves a programme between past, now and future', () => {
    const at = defaultStart(Date.now());
    const props: GuideRowProps = {
      index: 0,
      top: 0,
      height: GRID_ROW,
      channel: makeChannel(5),
      programs: [program('c5 P0', at, at + HOUR), program('c5 P1', at + HOUR, at + 2 * HOUR)],
      origin: at,
      now: at + 10 * MINUTE,
      pxPerMin: 4,
      channelCol: 200,
      logoSize: 40,
      compact: false,
      rtl: false,
      kind: 'm3u',
      highlighted: false,
      playing: false,
      genreFilter: null,
      genreNames: { movie: 'Movies', sports: 'Sports', news: 'News', kids: 'Kids', series: 'Series & shows' },
      labels: { onNow: 'On now', archive: 'Archive', playingNow: 'Playing now', playing: 'Playing', noGuideShort: 'No guide', playChannel: (name) => `Play ${name}` },
      cursorStart: null,
      chosenStart: null,
      lang: 'en',
      stripCountryPrefix: false,
      schedule: buildScheduleIndex(),
      handlers: { play: vi.fn(), press: vi.fn(), focusCell: vi.fn(), menu: vi.fn(), trackTitles: vi.fn(), aim: vi.fn(), hover: vi.fn() },
    };
    let setNow: (n: number) => void = () => undefined;
    function Host() {
      const [now, set] = useState(props.now);
      setNow = set;
      return <GuideRow {...props} now={now} />;
    }
    renderGuide(<Host />);
    vi.mocked(layoutBlocks).mockClear();
    act(() => setNow(at + 10 * MINUTE + 30_000));
    act(() => setNow(at + 40 * MINUTE));
    expect(layoutBlocks).not.toHaveBeenCalled();
    // P0 ends: the row lays its cells out again.
    act(() => setNow(at + HOUR + 30_000));
    expect(layoutBlocks).toHaveBeenCalledTimes(1);
  });
});

describe('window moves (L2-perf-ui-4, L2-guide-library-5)', () => {
  it('a key past the visible range moves to the next programme without changing the URL', async () => {
    const at = defaultStart(Date.now());
    rpc.handlers['epg.grid'] = hourly(at);
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    const cell = await screen.findByRole('button', { name: /^c1 P0,/ });
    act(() => cell.focus());
    fireEvent.keyDown(cell, { key: 'End' });
    await waitFor(() => expect(focusedLabel()).toMatch(/^c1 P5,/));

    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    await waitFor(() => expect(focusedLabel()).toMatch(/^c1 P6,/));
    expect(atParam()).toBe(at);
  });

  it('an arrow into the overlap of a loading data slice skips no programme (L3-guide-library-1)', async () => {
    const at = defaultStart(Date.now());
    const answer = hourlyWindow(at);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    let firstTo: string | undefined;
    // Only the window the page opened on answers at once; the extended one waits.
    rpc.handlers['epg.grid'] = async (a) => {
      const to = (a as { to: string }).to;
      if (firstTo && to !== firstTo) await gate;
      firstTo ??= to;
      return answer(a);
    };
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    const cell = await screen.findByRole('button', { name: /^c1 P0,/ });
    act(() => cell.focus());
    fireEvent.keyDown(cell, { key: 'End' });
    await waitFor(() => expect(focusedLabel()).toMatch(/^c1 P5,/));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    await waitFor(() => expect(focusedLabel()).toMatch(/^c1 P6,/));
    release();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    await waitFor(() => expect(focusedLabel()).toMatch(/^c1 P7,/));
  });

  it('keeps fetching data as keyboard focus moves beyond the loaded slice', async () => {
    const at = defaultStart(Date.now());
    rpc.handlers['epg.grid'] = hourlyWindow(at);
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    const cell = await screen.findByRole('button', { name: /^c1 P0,/ });
    const grid = screen.getByTestId('epg-grid');
    Object.defineProperty(grid, 'clientWidth', { configurable: true, value: 800 });
    act(() => cell.focus());
    for (let i = 1; i <= 12; i++) {
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
      await waitFor(() => expect(focusedLabel()).toMatch(new RegExp(`^c1 P${i},`)));
    }
    const froms = new Set((rpc.of('epg.grid') as { from: string }[]).map((a) => a.from));
    expect(froms.size).toBeGreaterThan(1);
  });

  it('two wheel steps compose before the URL settles', async () => {
    const at = defaultStart(Date.now());
    rpc.handlers['epg.grid'] = hourly(at);
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    await screen.findByRole('button', { name: /^c1 P0,/ });
    const grid = screen.getByTestId('epg-grid');
    Object.defineProperty(grid, 'clientWidth', { configurable: true, value: 800 });
    const step = 3 * HOUR / MINUTE * PX_PER_MIN;
    act(() => { grid.scrollLeft += step; fireEvent.scroll(grid); });
    act(() => { grid.scrollLeft += step; fireEvent.scroll(grid); });
    expect(Number(grid.dataset.viewAt)).toBe(at + 6 * HOUR);
    expect(grid.scrollLeft).toBeGreaterThan(2 * step);
    await waitFor(() => expect(atParam()).toBe(at + 6 * HOUR));
  });
});

describe('guide requests', () => {
  it('a fast vertical scroll asks for the chunk it stops on, not every chunk it passes (L2-perf-desktop-6)', async () => {
    channels = Array.from({ length: 9 * GRID_CHUNK }, (_, i) => makeChannel(i));
    const at = defaultStart(Date.now());
    rpc.handlers['epg.grid'] = hourly(at);
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    await screen.findByRole('button', { name: /^c1 P0,/ });
    const grid = screen.getByTestId('epg-grid');
    // Load every channel page first, slowly.
    for (const row of [100, 200, 300, 9 * GRID_CHUNK - 10]) {
      grid.scrollTop = row * GRID_ROW;
      fireEvent.scroll(grid);
      await screen.findByRole('button', { name: new RegExp(`^c${row} P0,`) });
    }
    grid.scrollTop = 0;
    fireEvent.scroll(grid);
    await screen.findByRole('button', { name: /^c1 P0,/ });
    // A window nothing is cached for.
    moveBy(6 * HOUR);
    await screen.findByRole('button', { name: /^c1 P6,/ });
    await new Promise((r) => setTimeout(r, 300));
    rpc.calls.length = 0;

    for (let c = 1; c < 9; c++) {
      grid.scrollTop = c * GRID_CHUNK * GRID_ROW;
      fireEvent.scroll(grid);
    }
    await screen.findByRole('button', { name: new RegExp(`^c${8 * GRID_CHUNK} P6,`) });
    await new Promise((r) => setTimeout(r, 300));
    const asked = rpc.of('epg.grid') as { refs: Channel['ref'][]; from: string }[];
    const firstRow = (a: { refs: Channel['ref'][] }) => Number(a.refs[0]!.itemId.slice(1));
    const shown = asked.filter((a) => a.from === asked[0]!.from);
    const firstRows = shown.map(firstRow);
    // Eight chunks passed. Asked for: the first one scrolled into (shown at once), the one it stopped
    // on and the one before it, fetched ahead; a slow test run may add one in passing.
    expect(firstRows.length, JSON.stringify(firstRows)).toBeLessThan(6);
    expect(firstRows).toContain(8 * GRID_CHUNK);
    // The six-hour buffers either side of the window only go to the chunks it stopped by.
    const stopped = [7 * GRID_CHUNK, 8 * GRID_CHUNK];
    expect(asked.filter((a) => !shown.includes(a)).every((a) => stopped.includes(firstRow(a)))).toBe(true);
  }, 30_000);

  it('a later visit asks for no window the page is not going to show (L2-perf-desktop-12)', async () => {
    const original = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.dataset.testid === 'epg-grid-page') return new DOMRect(0, 0, 1600, 900);
      return original.call(this);
    });
    const at = defaultStart(Date.now());
    rpc.handlers['epg.grid'] = hourly(at);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 60_000 } } });
    const first = renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID }, client);
    await screen.findByRole('button', { name: /^c1 P0,/ });
    first.unmount();
    rpc.calls.length = 0;

    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID }, client);
    await screen.findByRole('button', { name: /^c1 P0,/ });
    await new Promise((r) => setTimeout(r, 100));
    const span = guideDataLength((1600 - guideColumn(1600, 15, false)) / PX_PER_MIN * MINUTE);
    for (const a of rpc.of('epg.grid') as { from: string; to: string }[]) {
      expect(Date.parse(a.to) - Date.parse(a.from)).toBe(span);
    }
    client.clear();
  });

  // The view of a guide opened on now lands a little before now, later than its default start. Just
  // after a 6-hour data block line those two are in different blocks: the page must ask for the
  // block the view lands in, once, not for the default start's and then again.
  it.each([
    // Past the lead the view keeps before now, so it lands behind the line and the default start before it.
    ['15 minutes after', 15],
    ['10 minutes before', -10],
  ])('a guide opened on now %s a data block line asks for its window once, around where it lands', async (_, minutes) => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] });
    try {
      // The first local half hour at or after the line: the line itself unless the zone is
      // offset by a quarter hour.
      const line = floorLocal(Math.ceil(Date.now() / GRID_DATA_STEP) * GRID_DATA_STEP + 30 * MINUTE - 1, 30);
      vi.setSystemTime(line + minutes * MINUTE);
      rpc.handlers['epg.grid'] = hourlyWindow(defaultStart(Date.now()));
      renderGuide({ path: '/epg?source=src1', routes: GRID });
      await screen.findByRole('button', { name: /^c1 P0,/ });
      await new Promise((r) => setTimeout(r, 200));
      const viewAt = Number(screen.getByTestId('epg-grid').dataset.viewAt);
      const from = guideDataStart(viewAt);
      // The slices either side, warmed once the window has been on screen for half a second (a
      // loaded machine gets there inside this wait), are not repeats of the window.
      const outer = guideDataLength(0) - GRID_DATA_STEP;
      const sides = [from - outer, from + outer].map((t) => new Date(t).toISOString());
      const asked = (rpc.of('epg.grid') as { from: string; to: string }[]).filter((a) => !sides.includes(a.from));
      expect(asked).toHaveLength(1);
      expect(asked[0]!.from).toBe(new Date(from).toISOString());
      expect(asked[0]!.to).toBe(new Date(from + guideDataLength(0)).toISOString());
    } finally {
      vi.useRealTimers();
    }
  });

  it('reminders, recordings, rules and recording support load with the page (L2-guide-library-15, L2-perf-ui-6)', async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    await waitFor(() => {
      for (const cmd of ['reminders.list', 'recordings.list', 'recordings.rules', 'recordings.capabilities']) expect(rpc.of(cmd).length).toBeGreaterThan(0);
    });
  });
});

describe('the now line (L2-guide-library-6, L3-visual-3)', () => {
  const classes = (el: Element) => el.className.split(/\s+/);

  // Struck through by the line, or with it showing in every gap between the letters, the title and
  // times of what is on could not be read. The words start after the line where they fit there whole;
  // where they do not they have the whole cell, and lie over the line with an edge that hides it
  // behind them.
  it('never strikes through the words of a cell, and passes under the channel column', async () => {
    rpc.handlers['epg.grid'] = hourly(defaultStart(Date.now()));
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    const line = await screen.findByTestId('epg-now-line');
    const cell = await screen.findByRole('button', { name: /^c1 P0,/ });
    const words = within(cell).getByTestId('cell-words');
    expect(words.contains(within(cell).getByTestId('cell-text'))).toBe(true);
    // The clock alone moves them: a spacer as wide as the aired part (`--grid-now` past the cell's
    // start) stands before them, and they wrap under it when both do not fit in the cell.
    expect(classes(words)).toEqual(expect.arrayContaining(['inset-0', 'flex-wrap']));
    const aired = words.firstElementChild as HTMLElement;
    expect(aired.nextElementSibling).toBe(within(cell).getByTestId('cell-text'));
    expect(aired.style.width).toBe(`calc(var(${GRID_NOW_VAR}, 0px) - ${words.querySelector<HTMLElement>('[data-pad-left]')!.dataset.padLeft}px)`);
    expect(classes(aired)).toEqual(expect.arrayContaining(['h-0', 'shrink-0']));
    expect(words.style.getPropertyValue(GRID_NOW_VAR)).toMatch(/px$/);
    expect(classes(line)).toContain('z-[2]');
    expect(classes(words)).toContain('z-[3]');
    expect(words.className).toContain('text-shadow:');
    // Neither the cell nor anything around it up to the grid makes a layer of its own that would put
    // its words under the line again.
    for (let el: HTMLElement | null = cell; el && el.getAttribute('role') !== 'grid'; el = el.parentElement) expect(el.className).not.toMatch(/(^|\s)(z-|isolate)/);
    expect(document.querySelector('[role="rowheader"]')!.className).toContain('z-10');
    // A programme that is not on has no line to clear.
    expect(within(await screen.findByRole('button', { name: /^c1 P1,/ })).queryByTestId('cell-words')).toBeNull();
  });

  // The eye finds what is on by its light: ended, later and airing cells are three steps of white,
  // and only the airing title is semibold among the ended ones.
  it('sets the airing cells apart from later and ended ones', async () => {
    rpc.handlers['epg.grid'] = hourly(defaultStart(Date.now()));
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    // c0 is the first channel, so the page's top is about it and its cell is the pale one.
    const cell = await screen.findByRole('button', { name: /^c1 P0,/ });
    const later = await screen.findByRole('button', { name: /^c1 P1,/ });
    const ended = await screen.findByRole('button', { name: /^c1 P-1,/ });
    const veil = (el: Element) => Number(classes(el).find((c) => /^bg-fg\/\d+$/.test(c))!.split('/')[1]);
    expect(veil(ended)).toBeLessThan(veil(later));
    expect(veil(later)).toBeLessThan(veil(cell));
    expect([ended, later, cell].map((el) => el.getAttribute('data-when'))).toEqual(['past', 'future', 'now']);
    // What has aired of it is a shade lighter again, up to now.
    expect(within(cell).getByTestId('cell-elapsed').style.width).toContain(GRID_NOW_VAR);
    expect(within(later).queryByTestId('cell-elapsed')).toBeNull();
    const title = (el: HTMLElement) => within(el).getByText(/^c1 P/).parentElement!;
    expect(classes(title(cell))).toContain('font-semibold');
    expect(classes(title(ended))).toContain('font-medium');
    // The one the page's top is about is the pale one, whatever its time.
    const chosen = await screen.findByRole('button', { name: /^c0 P0,/ });
    expect(classes(chosen)).toContain('on-pale');
    expect(classes(cell)).not.toContain('on-pale');
  });
});
