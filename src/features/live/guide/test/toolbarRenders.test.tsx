/**
 * The guide's row of tools during a scroll: only the name of the day follows the visible time. The
 * pickers, the days and the buttons around it stay as they are, so a pan or a Shift+wheel does not
 * render the whole row on every frame. Its renders are counted through a wrapped ChipRow.
 * Also the refs signature the page compares cached grid answers by during a fast scroll.
 */
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Channel, EpgProgram, Page, PageQuery } from '@/api/types';

import { EpgGridPage, refsSignature } from '../../components/EpgGridPage';
import { defaultStart } from '../layout';
import { HOUR } from '../../lib/epgTime';
import { createRpcMock, installDomStubs, makeChannel, program, renderGuide, settings } from './harness';

const rowRenders = vi.hoisted(() => ({ n: 0 }));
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
vi.mock('@/ui', async (orig) => {
  const ui = await orig<typeof import('@/ui')>();
  const Row = ui.ChipRow;
  return {
    ...ui,
    ChipRow: (props: Parameters<typeof Row>[0]) => {
      rowRenders.n++;
      return <Row {...props} />;
    },
  };
});

rpcMock.current = createRpcMock();
const rpc = rpcMock.current;
const key = (r: Channel['ref']) => `${r.sourceId}|${r.contentType}|${r.itemId}`;
const channels = Array.from({ length: 6 }, (_, i) => makeChannel(i));

// jsdom keeps scroll offsets at 0: record what is written, so a scroll can be driven.
const lefts = new WeakMap<Element, number>();
const original = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollLeft');

beforeAll(() => {
  installDomStubs();
  Object.defineProperty(Element.prototype, 'scrollLeft', {
    configurable: true,
    get(this: Element) {
      return lefts.get(this) ?? 0;
    },
    set(this: Element, v: number) {
      lefts.set(this, v);
    },
  });
});
afterAll(() => {
  if (original) Object.defineProperty(Element.prototype, 'scrollLeft', original);
});
beforeEach(() => {
  // The start of a half minute: the page's clock ticks on each one, and renders the row again.
  vi.useFakeTimers({ toFake: ['Date'], now: Math.floor(Date.now() / 30_000) * 30_000 });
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
  h['epg.sources'] = () => [];
  h['epg.search'] = () => [];
  h['reminders.list'] = () => [];
  h['recordings.list'] = () => [];
  h['recordings.rules'] = () => [];
  h['recordings.capabilities'] = () => ({ supported: true });
  h['channels.edits'] = () => [];
  rowRenders.n = 0;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the row of tools during a scroll', () => {
  it('names the time on screen without rendering the rest again', async () => {
    const at = defaultStart(Date.now());
    rpc.handlers['epg.grid'] = (a) =>
      Object.fromEntries(
        (a as { refs: Channel['ref'][] }).refs.map((r) => {
          const list: EpgProgram[] = [];
          for (let k = -12; k < 18; k++) list.push(program(`${r.itemId} P${k}`, at + k * HOUR, at + (k + 1) * HOUR));
          return [key(r), list];
        }),
      );
    renderGuide({ path: `/epg?source=src1&at=${at}`, routes: [{ path: '/epg', element: <EpgGridPage /> }] });
    await screen.findByRole('button', { name: /^c1 P0,/ });
    const label = screen.getByTestId('guide-window');
    const before = label.textContent;
    expect(rowRenders.n).toBeGreaterThan(0);
    rowRenders.n = 0;
    const grid = screen.getByTestId('epg-grid');
    // Earlier by a few minutes per frame: now stays in view, so only the label has news.
    for (let i = 0; i < 3; i++) {
      act(() => {
        grid.scrollLeft -= 40;
        fireEvent.scroll(grid);
      });
      await act(() => new Promise((r) => requestAnimationFrame(() => r(undefined))));
    }
    await waitFor(() => expect(screen.getByTestId('guide-window').textContent).not.toBe(before));
    expect(rowRenders.n).toBe(0);
  });
});

describe('cached grid answers during a fast scroll', () => {
  it("compare a chunk's refs by a signature made once per refs array", () => {
    const refs = channels.map((c) => ({ ...c.ref }));
    const sig = refsSignature(refs);
    expect(sig).toBe(refs.map(key).join('|'));
    // Refs arrays are never changed in place; this one is, to show the signature is not rebuilt.
    refs[0]!.itemId = 'changed';
    expect(refsSignature(refs)).toBe(sig);
    expect(refsSignature([...refs])).not.toBe(sig);
  });
});
