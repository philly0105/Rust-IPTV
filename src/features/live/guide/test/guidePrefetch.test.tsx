/**
 * The guide's first data asked ahead (NAV-1): `prefetchScreenData('/epg…')` asks for the first
 * channel page and, once the guide has laid out a window this session, the first grid chunk, under
 * exactly the keys the page reads, so the page sends none of those requests itself.
 */
import { cleanup, configure, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { prefetchScreenData } from '@/api/bootPrefetch';
import { queryClient } from '@/api/query';
import type { Channel, EpgProgram, ItemRef, Page, PageQuery } from '@/api/types';

import { EpgGridPage } from '../../components/EpgGridPage';
import { defaultStart, GRID_DATA_STEP } from '../layout';
import { floorLocal, HOUR, MINUTE } from '../../lib/epgTime';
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

const CHANNELS = Array.from({ length: 30 }, (_, i) => makeChannel(i));
const key = (r: ItemRef) => `${r.sourceId}|${r.contentType}|${r.itemId}`;
const GRID = [{ path: '/epg', element: <EpgGridPage /> }];

/**
 * The next 6-hour data block line (00:00, 06:00, 12:00 or 18:00 UTC), moved on to the first local
 * half hour at or after it: in whole- and half-hour zones that is the line itself, and in a +5:45
 * zone the guide's own slot line just past it, so the clock pins below cross a block in any zone.
 */
function blockLine(): number {
  const line = Math.ceil(Date.now() / GRID_DATA_STEP) * GRID_DATA_STEP;
  return floorLocal(line + 30 * MINUTE - 1, 30);
}

/**
 * The epg.grid calls, less the slices either side of an earlier call's window: the page warms
 * those once its window has been on screen for half a second, and a loaded machine gets there
 * inside the waits below. They are not repeats of the window.
 */
function gridCalls(): { from: string; to: string }[] {
  const calls = rpc.of('epg.grid') as { from: string; to: string }[];
  const at = (s: string) => new Date(s).getTime();
  return calls.filter((c, i) =>
    !calls.slice(0, i).some((d) => Math.abs(at(c.from) - at(d.from)) === at(d.to) - at(d.from) - GRID_DATA_STEP));
}

vi.setConfig({ testTimeout: 20_000 });
beforeAll(() => {
  installDomStubs();
  configure({ asyncUtilTimeout: 8000 });
});
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] });
  rpc.reset();
  queryClient.clear();
  const h = rpc.handlers;
  h['sources.list'] = () => [{ id: 'src1', kind: 'm3u', name: 'Demo', channelCount: CHANNELS.length, epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } }];
  h['settings.get'] = () => settings({ epgOffsetMinutes: 60 });
  h['parental.status'] = () => ({ enabled: false, mode: 'hide', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
  h['catalog.categories'] = () => [];
  h['catalog.channels'] = (a) => {
    const { query: q } = a as { query: PageQuery };
    return { items: CHANNELS.slice(q.offset, q.offset + q.limit), total: CHANNELS.length, offset: q.offset, limit: q.limit } satisfies Page<Channel>;
  };
  h['epg.grid'] = (a) => {
    // Read at call time: each test sets its own clock.
    const at = defaultStart(Date.now());
    return Object.fromEntries(
      (a as { refs: ItemRef[] }).refs.map((r) => {
        const list: EpgProgram[] = [program(`${r.itemId} now`, at, at + HOUR)];
        return [key(r), list];
      }),
    );
  };
  h['epg.programs'] = () => [];
  h['epg.sources'] = () => [];
  h['epg.search'] = () => [];
  h['lists.list'] = () => [];
  h['reminders.list'] = () => [];
  h['recordings.list'] = () => [];
  h['recordings.rules'] = () => [];
  h['recordings.capabilities'] = () => ({ supported: true });
  h['channels.edits'] = () => [];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the guide asked for ahead (NAV-1)', () => {
  // The page opens on now: its view lands on now's half hour (the one before, right after the
  // line). Twenty minutes into a block that half hour is in the new block while the default start,
  // half an hour earlier, is still in the old one; the page and the prefetch must both ask for
  // the block the view lands in.
  it.each([
    ['10 minutes before a data block', -10],
    ['5 minutes into a data block', 5],
    ['20 minutes into a data block', 20],
  ])('a return to the guide %s gets its channels and first grid chunk before the page renders, and the page asks for neither', async (_, minutes) => {
    vi.setSystemTime(blockLine() + minutes * MINUTE);
    // The first visit lays out a window: its length is what the prefetch needs.
    const first = renderGuide({ path: '/epg?source=src1', routes: GRID }, queryClient);
    await screen.findByText('c1 now');
    await new Promise((r) => setTimeout(r, 200));
    // One request for the window the view landed in, not a second one after it moved there.
    expect(gridCalls()).toHaveLength(1);
    const firstGrid = rpc.of('epg.grid')[0];
    first.unmount();
    queryClient.clear();
    rpc.calls.length = 0;

    prefetchScreenData('/epg?source=src1');
    await waitFor(() => expect(rpc.of('epg.grid')).toHaveLength(1));
    // Under the page's own arguments, the guide offset included.
    expect(rpc.of('epg.grid')[0]).toEqual(firstGrid);
    expect(rpc.of('catalog.channels')).toHaveLength(1);
    expect(rpc.of('catalog.categories')).toEqual([{ sourceId: 'src1', contentType: 'live' }]);

    renderGuide({ path: '/epg?source=src1', routes: GRID }, queryClient);
    await screen.findByText('c1 now');
    await new Promise((r) => setTimeout(r, 200));
    expect(gridCalls()).toHaveLength(1);
    expect(rpc.of('catalog.channels')).toHaveLength(1);
    expect(rpc.of('catalog.categories')).toHaveLength(1);
  });
});
