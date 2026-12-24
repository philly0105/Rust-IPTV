/**
 * Loop 1 guide fixes: the keyboard cursor waits for the window a move asked for (Home and
 * crossing the window edge), horizontal scrolling runs on past the window, the phone layout
 * (compact channel column, programme sheet), the chosen programme that stays at the top of the page
 * once its cell scrolls away, the sticky "No guide data" label, and the no-guide notice that neither
 * blinks nor moves the grid while the next window loads.
 */
import { act, cleanup, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Channel, EpgProgram, Page, PageQuery } from '@/api/types';
import { useToastStore } from '@/ui';

import { EpgGridPage } from '../../components/EpgGridPage';
import {
  defaultStart,
  GRID_DATA_BEFORE,
  GRID_DATA_STEP,
  GRID_TRACK_BEFORE,
  guideColumn,
  guideDataLength,
  guideDataStart,
  liveViewAt,
  NOW_LEAD_MIN,
  NOW_TAG_LEAD_PX,
  nowScroll,
  rulerLabelCovered,
  visibleGuideTime,
} from '../layout';
import { floorLocal, HOUR, MINUTE } from '../../lib/epgTime';
import { __resetGuideSourceForTests, rememberGuideSource } from '../lastSource';
import { createRpcMock, findGrid, installDomStubs, makeChannel, moveBy, program, PX_PER_MIN, renderGuide, router, settings } from './harness';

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

rpcMock.current = createRpcMock();
const rpc = rpcMock.current;

const CHANNELS = Array.from({ length: 6 }, (_, i) => makeChannel(i));
const key = (r: Channel['ref']) => `${r.sourceId}|${r.contentType}|${r.itemId}`;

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

// jsdom keeps scrollLeft at 0: record what is written, so scroll moves can be driven and read.
const scrollLefts = new WeakMap<Element, number>();
const originalScrollLeft = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollLeft');

vi.setConfig({ testTimeout: 20_000 });
beforeAll(() => {
  installDomStubs();
  configure({ asyncUtilTimeout: 4000 });
  Object.defineProperty(Element.prototype, 'scrollLeft', {
    configurable: true,
    get(this: Element) {
      return scrollLefts.get(this) ?? 0;
    },
    set(this: Element, v: number) {
      scrollLefts.set(this, v);
    },
  });
});
afterAll(() => {
  if (originalScrollLeft) Object.defineProperty(Element.prototype, 'scrollLeft', originalScrollLeft);
});
beforeEach(() => {
  rpc.reset();
  const h = rpc.handlers;
  h['sources.list'] = () => [{ id: 'src1', kind: 'm3u', name: 'Demo', epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } }];
  h['settings.get'] = () => settings();
  h['parental.status'] = () => ({ enabled: false, mode: 'hide', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
  h['catalog.categories'] = () => [];
  h['catalog.channels'] = (a) => {
    const { query: q } = a as { query: PageQuery };
    return { items: CHANNELS.slice(q.offset, q.offset + q.limit), total: CHANNELS.length, offset: q.offset, limit: q.limit } satisfies Page<Channel>;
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
});

const GRID = [{ path: '/epg', element: <EpgGridPage /> }];
const focusedLabel = () => (document.activeElement as HTMLElement | null)?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? '';
const atParam = () => Number(new URLSearchParams(router.location?.search).get('at'));

/** Includes both the stable time group and its containment padding. */
function cellTrackLeft(cell: HTMLElement): number {
  let left = 0;
  for (let node: HTMLElement | null = cell; node; node = node.parentElement) {
    left += Number.parseFloat(node.style.left || node.style.insetInlineStart || node.style.inset || '0');
    if (node.dataset.testid === 'cell-layer') return left;
  }
  throw new Error('Programme cell has no native track layer');
}

describe('helpers', () => {
  it('keeps six hours of programmes around the visible range through a daylight-saving change', () => {
    const dayBeforeUkClockChange = Date.parse('2026-10-24T18:00:00Z');
    for (const viewWidth of [2.5, 3.5, 6, 9, 15]) {
      const viewportMs = viewWidth * HOUR;
      for (let hours = 0; hours < 36; hours += 0.5) {
        const viewAt = dayBeforeUkClockChange + hours * HOUR;
        const start = guideDataStart(viewAt);
        const end = start + guideDataLength(viewportMs);
        expect(viewAt - start).toBeGreaterThanOrEqual(GRID_DATA_BEFORE);
        expect(end - viewAt - viewportMs).toBeGreaterThanOrEqual(GRID_DATA_BEFORE);
      }
    }
    const boundary = dayBeforeUkClockChange + GRID_DATA_STEP;
    expect(guideDataStart(boundary - MINUTE)).toBe(guideDataStart(dayBeforeUkClockChange));
    expect(guideDataStart(boundary)).toBe(guideDataStart(dayBeforeUkClockChange) + GRID_DATA_STEP);
  });

  it('labels the viewport rather than the buffered guide window', () => {
    const start = new Date(2026, 9, 22, 8).getTime();
    const end = start + 6 * HOUR;
    expect(visibleGuideTime(start, 0, 820, 220, 5, end)).toEqual([start, start + 2 * HOUR]);
    expect(visibleGuideTime(start, 127, 820, 220, 5, end)).toEqual([start + 25 * MINUTE, start + 2 * HOUR + 30 * MINUTE]);
    expect(visibleGuideTime(start, 0, 0, 220, 5, end)).toEqual([start, end]);
  });

  it('nowScroll opens the track a little before now, so what is left of a programme gets the room', () => {
    const start = new Date(2026, 9, 20, 17, 0).getTime();
    const now = start + 46 * MINUTE;
    /** How far into the visible track now stands. */
    const lead = (px: number, view: number) => 46 * px - nowScroll(now, start, px, view);
    expect(lead(6, 812)).toBe(NOW_LEAD_MIN * 6);
    expect(lead(12, 812)).toBe(NOW_LEAD_MIN * 12);
    expect(lead(6, 0)).toBe(NOW_LEAD_MIN * 6); // not measured yet
    // Zoomed out, those minutes are too narrow for the time tag: the channel column would cut it.
    expect(lead(3, 812)).toBe(NOW_TAG_LEAD_PX);
    // At most a quarter of a narrow track.
    expect(lead(6, 160)).toBe(40);
    // Before the window: never a negative scroll.
    expect(nowScroll(start - HOUR, start, 6, 812)).toBe(0);
    expect(nowScroll(start + 5 * MINUTE, start, 6, 812)).toBe(0);
  });

  it('liveViewAt is where the first layout puts a guide opened on now', () => {
    const slot = new Date(2026, 9, 20, 18, 0).getTime();
    for (const minutes of [0, 5, 8, 10, 16, 29]) {
      const now = slot + minutes * MINUTE + 7_000;
      const from = defaultStart(now);
      for (const px of [6, 3]) {
        for (const view of [0, 300]) {
          expect(liveViewAt(now, px, view), `${minutes} min, ${px} px/min, ${view} px`).toBe(from + nowScroll(now, from, px, view) / px * MINUTE);
        }
      }
    }
    // A 6-hour data block line, moved on to the first local half hour at or after it (the line
    // itself unless the zone is a quarter hour off).
    const line = floorLocal(Date.UTC(2026, 9, 20, 18) + 30 * MINUTE - 1, 30);
    const block = Date.UTC(2026, 9, 20, 18);
    // Fifteen minutes in, the view starts past the line: the new block's data.
    expect(guideDataStart(liveViewAt(line + 15 * MINUTE, 6, 0))).toBe(block - GRID_DATA_BEFORE);
    // Five minutes in, it starts before the line: the old block.
    expect(guideDataStart(liveViewAt(line + 5 * MINUTE, 6, 0))).toBe(block - GRID_DATA_STEP - GRID_DATA_BEFORE);
    // A narrow track keeps a quarter of its width (40 px, 10 minutes at 4 px each) before now.
    expect(liveViewAt(line + 29 * MINUTE, 4, 160)).toBe(line + 19 * MINUTE);
  });

  it('rulerLabelCovered hides a label only where the time tag lands on it', () => {
    // The 5:46 tag 96 px into the 5:30 slot leaves the short "5:30" whole.
    expect(rulerLabelCovered(96, '5:46 PM', 0, '5:30')).toBe(false);
    // On the slot line, or a few px in, it covers the label.
    expect(rulerLabelCovered(4, '5:31 PM', 0, '5:30')).toBe(true);
    // A long label reaches further.
    expect(rulerLabelCovered(72, '12:42 PM', 0, '12:30 PM')).toBe(true);
    // Just before the next slot's label, the tag does not touch it.
    expect(rulerLabelCovered(138, '7:53 PM', 180, '8:00 PM')).toBe(false);
    expect(rulerLabelCovered(168, '7:58 PM', 180, '8:00 PM')).toBe(true);
  });

  it('the label the time tag covers stays hidden at rest, also where it sticks at the edge (v-guide-01)', async () => {
    // Shown as the stylesheet resolves it: the tracker's inline visibility wins, '' falls back to
    // the data-covered:invisible class.
    const shown = (label: HTMLElement) => label.style.visibility === 'visible' || (label.style.visibility === '' && label.dataset.covered === undefined);
    const labelOf = (slot: number) => screen.getAllByTestId('ruler-label').find((l) => Number(l.parentElement!.dataset.slot) === slot)!;
    // A fixed 9:00 slot today: the cover range follows the labels' widths, so "10:00 AM" (two-digit
    // hours) needs more scroll than the 13 minutes below. Taken from the wall clock, this slot was
    // a two-digit hour from about 8:30 to 11:30 (and 10:30 PM on), and the test failed then.
    const nine = new Date();
    nine.setHours(9, 0, 0, 0);
    const slot = nine.getTime();
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] });
    vi.setSystemTime(slot + 8 * MINUTE);
    try {
      rpc.handlers['epg.grid'] = hourly(slot);
      renderGuide({ path: '/epg?source=src1', routes: GRID });
      await screen.findByRole('button', { name: /^c1 P0,/ });
      expect(screen.getByTestId('epg-now-pill')).toBeTruthy();
      // The slot now is in: its label sits under the tag. The next one is clear of it.
      expect(shown(labelOf(slot))).toBe(false);
      expect(shown(labelOf(slot + 30 * MINUTE))).toBe(true);
      const grid = screen.getByTestId('epg-grid');
      const viewAt = Number(grid.dataset.viewAt);
      // Scrolled 3 minutes into the slot: the label sticks at the edge, still under the tag.
      act(() => { grid.scrollLeft += ((slot + 3 * MINUTE - viewAt) / MINUTE) * PX_PER_MIN; fireEvent.scroll(grid); });
      await waitFor(() => expect(grid.hasAttribute('data-guide-moving')).toBe(false));
      await waitFor(() => expect(labelOf(slot).className).toContain('sticky'));
      expect(shown(labelOf(slot))).toBe(false);
      // 16 minutes in, the tag is under the channel column: the stuck label shows its time again.
      act(() => { grid.scrollLeft += 13 * PX_PER_MIN; fireEvent.scroll(grid); });
      await waitFor(() => expect(shown(labelOf(slot))).toBe(true));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the keyboard cursor and window moves (L1-guide-library-1)', () => {
  it('ArrowRight past the window end lands on the next programme, then the one after; Home lands on what is on now', async () => {
    const at = defaultStart(Date.now());
    rpc.handlers['epg.grid'] = hourly(at);
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    const cell = await screen.findByRole('button', { name: /^c1 P0,/ });
    act(() => cell.focus());

    // The window is 6 h: End is its last programme, P5.
    fireEvent.keyDown(cell, { key: 'End' });
    await waitFor(() => expect(focusedLabel()).toMatch(/^c1 P5,/));
    // The cursor follows the next programme without moving the physical timeline.
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    await waitFor(() => expect(focusedLabel()).toMatch(/^c1 P6,/));
    expect(atParam()).toBe(at);
    // ...and the next press goes to P7, without skipping a programme.
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    await waitFor(() => expect(focusedLabel()).toMatch(/^c1 P7,/));

    // Home: back to now, on the programme airing now (P0), not the first of the old window.
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    await waitFor(() => expect(router.location?.search).not.toContain('at='));
    await waitFor(() => expect(focusedLabel()).toMatch(/^c1 P0,/));
  });
});

describe('native horizontal scrolling', () => {
  it('reads fast left movement from the native scroll position without shifting the canvas', async () => {
    const at = defaultStart(Date.now());
    rpc.handlers['epg.grid'] = hourly(at);
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    await screen.findByRole('button', { name: /^c1 P0,/ });
    const grid = screen.getByTestId('epg-grid');
    const initial = Number(grid.dataset.viewAt);
    const content = grid.firstElementChild as HTMLElement;
    const width = content.style.width;
    act(() => { for (let i = 0; i < 12; i++) { grid.scrollLeft -= 350; fireEvent.scroll(grid); } });
    expect(Number(grid.dataset.viewAt)).toBe(initial - 4200 / PX_PER_MIN * MINUTE);
    expect(grid.scrollLeft).toBeGreaterThan(0);
    expect(content.style.width).toBe(width);
  });

  it('converts Shift mouse-wheel lines and pages into time movement', async () => {
    const at = defaultStart(Date.now());
    rpc.handlers['epg.grid'] = hourly(at);
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    await screen.findByRole('button', { name: /^c1 P0,/ });
    const grid = screen.getByTestId('epg-grid');
    Object.defineProperty(grid, 'clientWidth', { configurable: true, value: 800 });
    // jsdom has no native scrolling; complete the requested browser animation immediately.
    grid.scrollTo = vi.fn((options?: ScrollToOptions | number) => {
      if (typeof options === 'object') grid.scrollLeft = options.left ?? grid.scrollLeft;
    });
    const initial = Number(grid.dataset.viewAt);
    act(() => {
      grid.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, shiftKey: true, deltaY: -3, deltaMode: WheelEvent.DOM_DELTA_LINE }));
      grid.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, shiftKey: true, deltaY: -1, deltaMode: WheelEvent.DOM_DELTA_PAGE }));
    });
    expect(grid.scrollLeft).toBeGreaterThan(0);
    expect(grid.scrollLeft).toBe(GRID_TRACK_BEFORE / MINUTE * PX_PER_MIN - 920);
    expect(grid.scrollTo).toHaveBeenLastCalledWith({ left: grid.scrollLeft, behavior: 'smooth' });
    act(() => fireEvent.scroll(grid));
    expect(Number(grid.dataset.viewAt)).toBeCloseTo(initial - 920 / PX_PER_MIN * MINUTE, 0);
  });

  it('leaves horizontal wheel input uncancelled for browser scrolling', async () => {
    const at = defaultStart(Date.now());
    rpc.handlers['epg.grid'] = hourly(at);
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    await screen.findByRole('button', { name: /^c1 P0,/ });
    const grid = screen.getByTestId('epg-grid');
    const initial = grid.scrollLeft;
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: 300 });
    act(() => grid.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(false);
    expect(grid.scrollLeft).toBe(initial); // jsdom has no native wheel default action
  });

  it('keeps the ruler and programmes aligned while a new data slice loads', async () => {
    const at = defaultStart(Date.now());
    rpc.handlers['epg.grid'] = hourly(at);
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    const cell = await screen.findByRole('button', { name: /^c1 P0,/ });
    const grid = screen.getByTestId('epg-grid');
    const content = grid.firstElementChild as HTMLElement;
    const left = cellTrackLeft(cell);
    rpc.handlers['epg.grid'] = () => new Promise(() => undefined);
    const width = content.style.width;
    act(() => { for (let i = 0; i < 4; i++) { grid.scrollLeft -= 300; fireEvent.scroll(grid); } });
    expect(Number(grid.dataset.viewAt)).toBe(at - 1200 / PX_PER_MIN * MINUTE);
    expect(content.style.width).toBe(width);
    const visible = await screen.findByRole('button', { name: /^c1 P-4,/ });
    expect(cellTrackLeft(visible)).toBe(left - 4 * HOUR / MINUTE * PX_PER_MIN);
    expect(grid.querySelector('[data-slot]')).toBeTruthy();
  });
});

describe('phone layout (L1-guide-library-5, L1-guide-library-10)', () => {
  function phone() {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }) as unknown as MediaQueryList,
    );
  }

  it('the channel column shows the logo (else the name) and number, with the name for screen readers and as a tooltip', async () => {
    phone();
    const at = defaultStart(Date.now());
    rpc.handlers['epg.grid'] = hourly(at);
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    await screen.findByRole('button', { name: /^c0 P0,/ });
    const channel = document.querySelector<HTMLElement>('[data-channel-row="0"]')!;
    expect(channel.dataset.compact).toBe('');
    expect(channel.title).toBe('Play Channel 0');
    expect(within(channel).getAllByText('Channel 0').some((el) => el.className.includes('sr-only'))).toBe(true);
    // No logo: the name is drawn where the logo goes (three "ES" monograms told nothing apart).
    expect(within(channel).getByTestId('guide-compact-name').textContent).toBe('Channel 0');
    expect(channel.querySelector('[data-monogram]')).toBeNull();
    expect((channel.closest('[role="rowheader"]') as HTMLElement).style.width).toBe(`${guideColumn(390, 15, true)}px`);
  });

  it('a press opens the programme in a sheet over a scrim; pressing the scrim closes it', async () => {
    phone();
    const at = defaultStart(Date.now());
    rpc.handlers['epg.grid'] = hourly(at);
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    const cell = await screen.findByRole('button', { name: /^c0 P0,/ });
    fireEvent.click(cell);
    const sheet = await screen.findByTestId('program-details');
    // The kit's sheet: from the bottom edge of a phone's window, over the kit's scrim.
    expect(sheet.className).toContain('max-sm:');
    const layer = sheet.closest<HTMLElement>('[data-dialog-layer]')!;
    const scrim = layer.querySelector<HTMLElement>('[data-scrim]')!;
    // In the overlay layer, not the page: in the page the mini player (later in the DOM, at the
    // same z-index) covered the sheet and stayed bright over its scrim (review round 2).
    expect(screen.getByTestId('epg-grid-page').contains(sheet)).toBe(false);
    expect(layer.className).toContain('z-50');
    fireEvent.mouseDown(scrim);
    fireEvent.click(scrim);
    await waitFor(() => expect(screen.queryByTestId('program-details')).toBeNull());
  });
});

describe('the chosen programme while the grid scrolls (L1-guide-library-10)', () => {
  // What can be done about it stands at the top of the page, not at its cell: nothing follows the
  // cell across the screen, and nothing is lost when the cell goes.
  it('stays at the top of the page once its cell has left the visible track', async () => {
    const at = defaultStart(Date.now());
    rpc.handlers['epg.grid'] = hourly(at);
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    const cell = await screen.findByRole('button', { name: /^c2 P1,/ });
    fireEvent.click(cell);
    await waitFor(() => expect(screen.getByTestId('guide-top-title').textContent).toBe('c2 P1'));
    expect(screen.queryByRole('dialog')).toBeNull();

    const grid = screen.getByTestId('epg-grid');
    act(() => { grid.scrollLeft += 10 * HOUR / MINUTE * PX_PER_MIN; fireEvent.scroll(grid); });
    await (await findGrid()).findByRole('button', { name: /^c2 P11,/ });
    expect(cell.isConnected).toBe(false);
    expect(screen.getByTestId('guide-top-title').textContent).toBe('c2 P1');
  });
});

describe('rows and windows without guide data (L1-guide-library-14, L1-perf-1)', () => {
  it('the row label sticks just past the channel column', async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    const label = (await screen.findAllByTestId('no-guide-label'))[0]!;
    expect(label.textContent).toBe('No guide data');
    expect(label.className).toContain('sticky');
    expect(label.style.insetInlineStart).toBe(`${guideColumn(window.innerWidth, 15, false)}px`);
    // The now line runs over the band, which nothing makes a layer of its own: the label lies over
    // the line, with an edge that hides it behind the letters.
    const band = screen.getAllByTestId('no-guide-band')[0]!;
    expect(band.contains(label)).toBe(true);
    expect(band.className).not.toMatch(/(^|\s)(z-|isolate)/);
    expect(screen.getByTestId('epg-now-line').className).toContain('z-[2]');
    expect(label.className).toContain('z-[3]');
    // The first row's band is the chosen one, pale; the others are quiet.
    expect(band.className).toContain('on-pale');
    expect(screen.getAllByTestId('no-guide-label')[1]!.className).toContain('text-shadow:');
  });

  it('the no-guide notice floats over the grid and hides while a new window is unknown', async () => {
    const at = defaultStart(Date.now());
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    const notice = await screen.findByTestId('guide-no-data');
    // Over the grid, not above it: it never pushes the grid down.
    expect(notice.parentElement?.className).toContain('absolute');
    expect(notice.parentElement?.parentElement?.contains(screen.getByTestId('epg-grid'))).toBe(true);

    // An empty previous window cannot prove the new one is empty while its answer is pending.
    rpc.handlers['epg.grid'] = () => new Promise(() => undefined);
    moveBy(6 * HOUR);
    const laterFrom = new Date(guideDataStart(at + 6 * HOUR)).toISOString();
    await waitFor(() => expect((rpc.of('epg.grid') as { from: string }[]).some((a) => a.from === laterFrom)).toBe(true));
    await waitFor(() => expect(atParam()).toBe(at + 6 * HOUR));
    expect(screen.queryByTestId('guide-no-data')).toBeNull();
  });

  it('an empty window away from now says the guide has nothing then, and offers Back to now (L4-live-1)', async () => {
    const at = defaultStart(Date.now()) + 48 * HOUR;
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    const notice = await screen.findByTestId('guide-no-data');
    expect(notice.textContent).toContain('Nothing in the guide for this time.');
    expect(notice.textContent).not.toContain('Add a guide');
    fireEvent.click(within(notice).getByRole('button', { name: 'Back to now' }));
    // Back at now with no guide at all: the empty state over the rows, with the way to add one (LG-10).
    await waitFor(() => expect(screen.getByTestId('guide-no-data').textContent).toContain('No guide data for these channels yet.'));
    expect(within(screen.getByTestId('guide-no-data')).getByRole('heading', { name: "Add a TV guide to see what's on" })).toBeTruthy();
    expect(within(screen.getByTestId('guide-no-data')).getByRole('link', { name: 'Add guide' }).getAttribute('href')).toBe('/settings/epg');
  });
});

describe('rows waiting for guide data (L4-live-3)', () => {
  it('show a cell-shaped skeleton past the channel column, not a blank band', async () => {
    rpc.handlers['epg.grid'] = () => new Promise(() => undefined);
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    const pending = await screen.findAllByTestId('row-guide-pending');
    expect(pending.length).toBe(CHANNELS.length);
    const lines = pending[0]!.firstElementChild as HTMLElement;
    expect(lines.className).toContain('sticky');
    expect(lines.style.insetInlineStart).toBe(`${guideColumn(window.innerWidth, 15, false)}px`);
    expect(lines.querySelectorAll('.skeleton-surface').length).toBe(2);
    expect(screen.queryByTestId('no-guide-label')).toBeNull();
  });

  it('a window whose guide failed shows the error state over quiet rows, not skeletons that never end (v-guide-06)', async () => {
    rpc.handlers['epg.grid'] = () => Promise.reject(new Error('boom'));
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    const failed = await screen.findByTestId('guide-window-failed');
    expect(within(failed).getByRole('heading', { name: 'The guide for this time did not load' })).toBeTruthy();
    expect(screen.queryAllByTestId('row-guide-pending')).toHaveLength(0);
    expect(screen.getAllByTestId('no-guide-band')).toHaveLength(CHANNELS.length);
    // The slim "Part of the guide" line is for a partial failure only.
    expect(screen.queryByTestId('guide-part-failed')).toBeNull();
    // Try again asks again and, answered, draws the programmes.
    const asked = rpc.of('epg.grid').length;
    rpc.handlers['epg.grid'] = hourly(defaultStart(Date.now()));
    fireEvent.click(within(failed).getByRole('button', { name: 'Try again' }));
    await screen.findByRole('button', { name: /^c1 P0,/ });
    expect(rpc.of('epg.grid').length).toBeGreaterThan(asked);
    expect(screen.queryByTestId('guide-window-failed')).toBeNull();
  });
});

describe('provider heading rows (w-realdata-01)', () => {
  it('draw as a quiet caption with no programmes, play or menu, and the cursor passes over them', async () => {
    const list = [{ ...makeChannel(0), name: '######## ALL CHANNELS ########' }, ...CHANNELS.slice(1)];
    rpc.handlers['catalog.channels'] = (a) => {
      const { query: q } = a as { query: PageQuery };
      return { items: list.slice(q.offset, q.offset + q.limit), total: list.length, offset: q.offset, limit: q.limit } satisfies Page<Channel>;
    };
    const at = defaultStart(Date.now());
    rpc.handlers['epg.grid'] = hourly(at);
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    await screen.findByRole('button', { name: /^c1 P0,/ });
    const caption = screen.getByTestId('guide-separator');
    expect(caption.textContent).toBe('ALL CHANNELS');
    const row = caption.closest<HTMLElement>('[role="row"]')!;
    expect(within(row).queryAllByRole('button')).toHaveLength(0);
    expect(within(row).queryByTestId('no-guide-band')).toBeNull();
    fireEvent.contextMenu(caption);
    expect(screen.queryByRole('menu')).toBeNull();
    // The grid's tab stop is on the first channel, not on the heading, and Up from there stays.
    const stop = await waitFor(() => {
      const el = screen.getByTestId('epg-grid').querySelector<HTMLElement>('[tabindex="0"]');
      expect(el?.getAttribute('aria-label')).toMatch(/^c1 /);
      return el!;
    });
    act(() => stop.focus());
    fireEvent.keyDown(stop, { key: 'ArrowUp' });
    await waitFor(() => expect(focusedLabel()).toMatch(/^c1 /));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    await waitFor(() => expect(focusedLabel()).toMatch(/^c2 /));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    await waitFor(() => expect(focusedLabel()).toMatch(/^c1 /));
  });
});

describe('time ruler (L4-live-4)', () => {
  it('keeps a bounded set of labels on the fixed track while the browser scrolls', async () => {
    const at = defaultStart(Date.now());
    rpc.handlers['epg.grid'] = hourly(at);
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
    await screen.findByRole('button', { name: /^c1 P0,/ });
    const grid = screen.getByTestId('epg-grid');
    const trackWidth = (grid.firstElementChild as HTMLElement).style.width;
    const count = grid.querySelectorAll('[data-slot]').length;
    act(() => { grid.scrollLeft -= 900; fireEvent.scroll(grid); });
    expect((grid.firstElementChild as HTMLElement).style.width).toBe(trackWidth);
    expect(grid.querySelectorAll('[data-slot]').length).toBeLessThan(60);
    expect(count).toBeGreaterThan(20);
    expect(count).toBeLessThan(60);
  });
});

describe('the source the guide opens on (L4-live-2)', () => {
  afterEach(() => __resetGuideSourceForTests());
  const two = () => [
    { id: 'src1', kind: 'm3u', name: 'Demo', epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } },
    { id: 'src2', kind: 'm3u', name: 'Big', epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } },
  ];
  const askedSources = () => (rpc.of('catalog.channels') as { sourceId: string }[]).map((a) => a.sourceId);

  it('without ?source, opens on the source last browsed on the Live page', async () => {
    rpc.handlers['sources.list'] = two;
    rememberGuideSource('src2');
    renderGuide({ path: '/epg', routes: GRID });
    await waitFor(() => expect(askedSources()).toContain('src2'));
    expect(askedSources()).not.toContain('src1');
  });

  it('falls back to the first source once the remembered one is gone', async () => {
    rpc.handlers['sources.list'] = two;
    rememberGuideSource('gone');
    renderGuide({ path: '/epg', routes: GRID });
    await waitFor(() => expect(askedSources()).toContain('src1'));
  });
});
