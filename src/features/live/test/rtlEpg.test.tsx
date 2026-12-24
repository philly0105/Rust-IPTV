import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Channel, Page, PageQuery } from '@/api/types';

import { EpgGridPage } from '../components/EpgGridPage';
import { GRID_TRACK_BEFORE, guideColumn, NOW_LEAD_MIN } from '../guide/layout';
import { PX_PER_MIN } from '../guide/test/harness';
import { HOUR, MINUTE } from '../lib/epgTime';
import { inlineStart, scrollLeftFor, scrollStart, timeStep } from '../lib/rtl';
import { findCell, installDomStubs, makeChannel, program, renderAt, settings } from './harness';

const rpcMock = vi.hoisted(() => {
  const handlers: Record<string, (args: unknown) => unknown> = {};
  const calls: { cmd: string; args: unknown }[] = [];
  const call = async (cmd: string, args?: unknown) => {
    calls.push({ cmd, args });
    const h = handlers[cmd];
    if (!h) throw new Error(`unmocked rpc ${cmd}`);
    return h(args);
  };
  return { handlers, calls, call };
});

vi.mock('@/api/transport', () => ({
  rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  isDesktop: false,
  RpcError: class RpcError extends Error {},
  proxiedUrl: (s: { url: string }) => s.url,
}));
vi.mock('@/api/events', () => ({
  onAppEvent: () => () => undefined,
  onAnyAppEvent: () => () => undefined,
}));
vi.mock('@/ui', async (orig) => ({ ...(await orig<object>()), ...(await import('./fakes')) }));
vi.mock('@/shell', async () => await import('./fakes'));
vi.mock('@/features/player', async () => await import('./fakes'));
vi.mock('@/features/player/remote', async () => await import('./fakes'));

const CHANNELS = 5;
const CHANNEL_COL = guideColumn(window.innerWidth, 15, false); // the harness matchMedia reports every min-width query as matching

/** Programmes for every grid row: an airing show, then two more, then a gap to the window end. */
function gridHandler(now: number) {
  return (a: unknown) => {
    const refs = (a as { refs: { sourceId: string; contentType: string; itemId: string }[] }).refs;
    return Object.fromEntries(
      refs.map((r) => [
        `${r.sourceId}|${r.contentType}|${r.itemId}`,
        [
          program(`Now ${r.itemId}`, now - 10 * MINUTE, now + 20 * MINUTE),
          program(`Next ${r.itemId}`, now + 20 * MINUTE, now + 50 * MINUTE),
          program(`Late ${r.itemId}`, now + 50 * MINUTE, now + 2 * HOUR),
        ],
      ]),
    );
  };
}

function baseHandlers() {
  const h = rpcMock.handlers;
  for (const k of Object.keys(h)) delete h[k];
  rpcMock.calls.length = 0;
  h['sources.get'] = () => ({ id: 'src1', kind: 'xtream', name: 'Demo portal', epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } });
  h['sources.list'] = () => [h['sources.get']!({})];
  h['settings.get'] = () => settings();
  h['settings.update'] = () => settings();
  h['catalog.categories'] = () => [];
  h['catalog.channels'] = (a) => {
    const q = (a as { query: PageQuery }).query;
    const items: Channel[] = Array.from({ length: Math.max(0, Math.min(q.limit, CHANNELS - q.offset)) }, (_, i) => makeChannel(q.offset + i));
    return { items, total: CHANNELS, offset: q.offset, limit: q.limit } satisfies Page<Channel>;
  };
  h['epg.programs'] = () => [];
  h['epg.grid'] = () => ({});
}

// jsdom keeps scrollLeft at 0; record what the components write so the RTL sign is observable.
const scrollLefts = new WeakMap<Element, number>();
const scrollToCalls: { el: Element; left: number | undefined }[] = [];
const originalScrollLeft = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollLeft');
const originalScrollTo = Element.prototype.scrollTo;

beforeAll(() => {
  installDomStubs();
  Object.defineProperty(Element.prototype, 'scrollLeft', {
    configurable: true,
    get(this: Element) {
      return scrollLefts.get(this) ?? 0;
    },
    set(this: Element, v: number) {
      scrollLefts.set(this, v);
    },
  });
  Element.prototype.scrollTo = function scrollTo(this: Element, arg?: ScrollToOptions | number) {
    const left = typeof arg === 'object' ? arg.left : arg;
    scrollToCalls.push({ el: this, left });
    if (left !== undefined) scrollLefts.set(this, left);
  } as typeof Element.prototype.scrollTo;
});
afterAll(() => {
  if (originalScrollLeft) Object.defineProperty(Element.prototype, 'scrollLeft', originalScrollLeft);
  Element.prototype.scrollTo = originalScrollTo;
});
beforeEach(() => {
  baseHandlers();
  scrollToCalls.length = 0;
});
afterEach(() => {
  cleanup();
  document.documentElement.dir = '';
  vi.restoreAllMocks();
});

const px = (v: string) => Number.parseFloat(v);

describe('rtl helpers', () => {
  it('map inline-start offsets, scrollLeft and arrow keys to the reading direction', () => {
    expect(inlineStart(40, false)).toEqual({ left: 40 });
    expect(inlineStart(40, true)).toEqual({ right: 40 });
    expect(scrollLeftFor(300, false)).toBe(300);
    expect(scrollLeftFor(300, true)).toBe(-300);
    const el = document.createElement('div');
    el.scrollLeft = -120;
    expect(scrollStart(el, true)).toBe(120);
    expect(scrollStart(el, false)).toBe(0);
    expect(timeStep('ArrowRight', false)).toBe(1);
    expect(timeStep('ArrowLeft', false)).toBe(-1);
    expect(timeStep('ArrowRight', true)).toBe(-1);
    expect(timeStep('ArrowLeft', true)).toBe(1);
    expect(timeStep('Home', true)).toBe(0);
  });
});

describe('EpgGridPage RTL (F2)', () => {
  it('positions blocks and the now-line from the right on the native track', async () => {
    document.documentElement.dir = 'rtl';
    const now = Date.now();
    rpcMock.handlers['epg.grid'] = gridHandler(now);
    renderAt('/epg?source=src1', [{ path: '/epg', element: <EpgGridPage /> }]);

    const cell = await findCell('Now c0');
    expect(cell.style.left).toBe('');
    expect(px(cell.style.right)).toBeGreaterThanOrEqual(0);

    const line = screen.getByTestId('epg-now-line');
    expect(line.style.left).toBe('');
    const grid = screen.getByTestId('epg-grid');
    const right = px(line.style.right);
    expect(right).toBeGreaterThan(CHANNEL_COL + GRID_TRACK_BEFORE / MINUTE * PX_PER_MIN);
    expect(grid.scrollLeft).toBeLessThan(0);
    // The guide opens a little before now, counted from the column on the right.
    expect(Math.abs(right + grid.scrollLeft - (CHANNEL_COL + NOW_LEAD_MIN * PX_PER_MIN))).toBeLessThan(3);
  });

  it('keeps physical left offsets and native positive scrollLeft in LTR', async () => {
    const now = Date.now();
    rpcMock.handlers['epg.grid'] = gridHandler(now);
    renderAt('/epg?source=src1', [{ path: '/epg', element: <EpgGridPage /> }]);
    const cell = await findCell('Now c0');
    expect(cell.style.right).toBe('');
    expect(px(cell.style.left)).toBeGreaterThanOrEqual(0);
    expect(screen.getByTestId('epg-now-line').style.right).toBe('');
    expect(screen.getByTestId('epg-grid').scrollLeft).toBeGreaterThan(0);
  });

  it('moves later in time with ArrowLeft in RTL', async () => {
    document.documentElement.dir = 'rtl';
    const now = Date.now();
    rpcMock.handlers['epg.grid'] = gridHandler(now);
    renderAt('/epg?source=src1', [{ path: '/epg', element: <EpgGridPage /> }]);
    const cell = await findCell('Now c1');
    act(() => cell.focus());
    fireEvent.keyDown(cell, { key: 'ArrowLeft' });
    await waitFor(() => expect((document.activeElement as HTMLElement | null)?.getAttribute('aria-label')).toMatch(/^Next c1/));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    await waitFor(() => expect((document.activeElement as HTMLElement | null)?.getAttribute('aria-label')).toMatch(/^Now c1/));
  });
});

describe('EpgGridPage End key (F4)', () => {
  it('End focuses the last programme of the row and keeps focus in the grid', async () => {
    const now = Date.now();
    rpcMock.handlers['epg.grid'] = gridHandler(now);
    renderAt('/epg?source=src1', [{ path: '/epg', element: <EpgGridPage /> }]);
    const cell = await findCell('Now c2');
    act(() => cell.focus());
    const ev = fireEvent.keyDown(cell, { key: 'End' });
    expect(ev).toBe(false); // default prevented: the browser must not scroll the grid to the bottom
    await waitFor(() => expect((document.activeElement as HTMLElement | null)?.getAttribute('aria-label')).toMatch(/^Late c2/));

    // Home goes back to what is on now
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    await waitFor(() => expect((document.activeElement as HTMLElement | null)?.getAttribute('aria-label')).toMatch(/^Now c2/));
  });

  it('Ctrl+End goes to the last channel, Ctrl+Home to the first', async () => {
    const now = Date.now();
    rpcMock.handlers['epg.grid'] = gridHandler(now);
    renderAt('/epg?source=src1', [{ path: '/epg', element: <EpgGridPage /> }]);
    const cell = await findCell('Now c1');
    act(() => cell.focus());
    fireEvent.keyDown(cell, { key: 'End', ctrlKey: true });
    await waitFor(() => expect((document.activeElement as HTMLElement | null)?.getAttribute('aria-label')).toMatch(new RegExp(`^Late c${CHANNELS - 1}`)));
    fireEvent.keyDown(document.activeElement!, { key: 'Home', ctrlKey: true });
    await waitFor(() => expect((document.activeElement as HTMLElement | null)?.getAttribute('aria-label')).toMatch(/^Now c0/));
  });

  it('End on a row without guide data stays on the channel button', async () => {
    const now = Date.now();
    rpcMock.handlers['epg.grid'] = (a) => {
      const all = gridHandler(now)(a) as Record<string, unknown>;
      return Object.fromEntries(Object.entries(all).map(([k, v]) => [k, k.endsWith('|c0') ? [] : v]));
    };
    renderAt('/epg?source=src1', [{ path: '/epg', element: <EpgGridPage /> }]);
    await findCell('Now c1');
    const channelBtn = document.querySelector<HTMLElement>('[data-channel-row="0"]')!;
    act(() => channelBtn.focus());
    fireEvent.keyDown(channelBtn, { key: 'End' });
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector('[data-channel-row="0"]')));
  });
});
