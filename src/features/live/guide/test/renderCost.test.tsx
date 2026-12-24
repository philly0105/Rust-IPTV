/**
 * The guide page's render costs (P2-GUIDE): grid keys hashed once per chunk and window, a page
 * that measures itself before its rows are in, and rows and the grid's content that keep their
 * layout to themselves.
 */
import { QueryClient } from '@tanstack/react-query';
import { act, cleanup, configure, fireEvent, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Channel, Page, PageQuery } from '@/api/types';
import { useToastStore } from '@/ui';

import { EpgGridPage, GRID_CHUNK } from '../../components/EpgGridPage';
import { defaultStart, GRID_ROW } from '../layout';
import { HOUR } from '../../lib/epgTime';
import { createRpcMock, installDomStubs, makeChannel, program, renderGuide, settings } from './harness';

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

let channels = Array.from({ length: 6 }, (_, i) => makeChannel(i));
const key = (r: Channel['ref']) => `${r.sourceId}|${r.contentType}|${r.itemId}`;

/** Hour-long programmes from 6 h before `at` to 12 h after it. */
function hourly(at: number) {
  return (a: unknown) =>
    Object.fromEntries(
      (a as { refs: Channel['ref'][] }).refs.map((r) => [key(r), Array.from({ length: 18 }, (_, k) => program(`${r.itemId} P${k - 6}`, at + (k - 6) * HOUR, at + (k - 5) * HOUR))]),
    );
}

// jsdom keeps scroll offsets at 0: record what is written, so scrolls can be driven.
const scrolls = new WeakMap<Element, number>();
const originalScrollTop = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');

vi.setConfig({ testTimeout: 20_000 });
beforeAll(() => {
  installDomStubs();
  configure({ asyncUtilTimeout: 4000 });
  Object.defineProperty(Element.prototype, 'scrollTop', {
    configurable: true,
    get(this: Element) {
      return scrolls.get(this) ?? 0;
    },
    set(this: Element, v: number) {
      scrolls.set(this, v);
    },
  });
});
afterAll(() => {
  if (originalScrollTop) Object.defineProperty(Element.prototype, 'scrollTop', originalScrollTop);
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
  h['epg.grid'] = hourly(defaultStart(Date.now()));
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

describe('the page measurement (P2-GUIDE-2)', () => {
  it('measures the page before its rows are in, and renders them before the commit ends', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 60_000 } } });
    const first = renderGuide({ path: '/epg?source=src1', routes: GRID }, client);
    await screen.findByRole('button', { name: /^c1 P0,/ });
    first.unmount();

    // A return visit: the channels are cached, so the grid mounts with the page.
    const rowsAtMeasure: number[] = [];
    const original = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.dataset.testid === 'epg-grid-page') rowsAtMeasure.push(this.querySelectorAll('[role="row"][aria-rowindex]').length);
      return original.call(this);
    });
    renderGuide({ path: '/epg?source=src1', routes: GRID }, client);
    expect(screen.getByTestId('epg-grid')).toBeTruthy();
    expect(rowsAtMeasure).toEqual([0]);
    // In by the end of the render's act: the first paint shows them.
    expect(screen.getAllByRole('row').filter((r) => r.hasAttribute('aria-rowindex'))).toHaveLength(6);
    client.clear();
  });
});

describe('grid keys (P2-GUIDE-6)', () => {
  it('a vertical scroll frame inside the chunks on screen hashes no grid key', async () => {
    channels = Array.from({ length: 3 * GRID_CHUNK }, (_, i) => makeChannel(i));
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    await screen.findByRole('button', { name: /^c1 P0,/ });
    // Past the prefetch of the chunk below.
    await new Promise((r) => setTimeout(r, 300));
    const grid = screen.getByTestId('epg-grid');
    const stringify = vi.spyOn(JSON, 'stringify');
    for (const y of [GRID_ROW, 2 * GRID_ROW, 3 * GRID_ROW]) {
      act(() => {
        grid.scrollTop = y;
        fireEvent.scroll(grid);
      });
    }
    const gridKeys = stringify.mock.calls.filter(([v]) => Array.isArray(v) && v[0] === 'epg.grid');
    stringify.mockRestore();
    expect(screen.getByRole('button', { name: /^c4 P0,/ })).toBeTruthy();
    expect(gridKeys).toEqual([]);
  });
});

describe('layout containment (P2-GUIDE-3)', () => {
  it('rows and the grid content keep their layout to themselves', async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    const cell = await screen.findByRole('button', { name: /^c1 P0,/ });
    const content = screen.getByTestId('epg-grid').firstElementChild as HTMLElement;
    expect(content.className).toContain('[contain:size_layout]');
    // A row is a fixed-size clipped box: a relayout boundary that, unlike layout containment, is
    // no stacking context, so the rows' sticky titles share layers instead of one set per row.
    const row = cell.closest<HTMLElement>('[aria-rowindex]')!;
    expect(row.style.contain).toBe('size style');
    expect(row.style.overflow).toBe('clip');
    expect(row.style.height).toMatch(/^\d+px$/);
    expect(row.style.width).toBe('var(--grid-total-width)');
  });
});
