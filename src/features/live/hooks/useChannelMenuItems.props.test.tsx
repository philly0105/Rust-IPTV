/**
 * The guide's menu on a past programme that the archive holds offers Play in MPV and Play in VLC.
 * They opened the channel's live stream instead of the programme's archive.
 */
import { cleanup, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Channel, EpgProgram, Page, PageQuery } from '@/api/types';

import { EpgGridPage } from '../components/EpgGridPage';
import { defaultStart } from '../guide/layout';
import { __resetGuideSourceForTests } from '../guide/lastSource';
import { createRpcMock, installDomStubs, makeChannel, program, renderGuide, settings } from '../guide/test/harness';
import { MINUTE } from '../lib/epgTime';

const rpcMock = vi.hoisted(() => ({ current: null as null | ReturnType<typeof import('../guide/test/harness')['createRpcMock']> }));
vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<object>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  isDesktop: true,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/shell', async () => await import('../test/fakes'));
vi.mock('@/features/player', async () => await import('../test/fakes'));
vi.mock('@/features/player/remote', async () => await import('../test/fakes'));

const fakes = await import('../test/fakes');
rpcMock.current = createRpcMock();
const rpc = rpcMock.current;

const CHANNELS = Array.from({ length: 6 }, (_, i) => makeChannel(i));
const key = (r: Channel['ref']) => `${r.sourceId}|${r.contentType}|${r.itemId}`;
const GRID = [{ path: '/epg', element: <EpgGridPage /> }];

vi.setConfig({ testTimeout: 120_000 });
beforeAll(() => {
  installDomStubs();
  configure({ asyncUtilTimeout: 4000 });
});
beforeEach(() => {
  rpc.reset();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function serve(past: EpgProgram) {
  rpc.reset();
  __resetGuideSourceForTests();
  localStorage.clear();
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
  h['catalog.items'] = (a) => (a as { refs: Channel['ref'][] }).refs.map((r) => ({ item: makeChannel(Number(r.itemId.slice(1))) }));
  h['epg.grid'] = (a) => Object.fromEntries((a as { refs: Channel['ref'][] }).refs.map((r) => [key(r), r.itemId === 'c0' ? [past] : []]));
  for (const cmd of ['epg.programs', 'epg.search', 'reminders.list', 'recordings.list', 'recordings.rules', 'channels.edits', 'lists.list']) h[cmd] = () => [];
  h['epg.sources'] = () => [{ url: 'http://x/epg.xml', status: 'ok', programCount: 100, channelCount: 10, enabled: true, origin: 'settings' }];
  h['recordings.capabilities'] = () => ({ supported: true });
  h['xtream.catchupUrl'] = () => ({ url: 'http://provider.test/timeshift/news.ts', kind: 'direct' });
  h['xtream.streamUrl'] = () => ({ url: 'http://provider.test/live/news.ts', kind: 'direct' });
  h['player.openExternal'] = () => ({ pid: 42 });
  fakes.usePlayerStore.setState({ source: undefined } as never);
}

describe('external players on a past programme (property)', () => {
  it('open the programme from the archive, not the live stream', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('mpv', 'VLC'),
        fc.integer({ min: 1, max: 12 }).map((q) => q * 15),
        fc.integer({ min: 5, max: 40 * 60 }),
        async (player, minutes, endedAgo) => {
          cleanup();
          const end = Date.now() - endedAgo * MINUTE;
          const past = program('Earlier news', end - minutes * MINUTE, end);
          serve(past);
          renderGuide({ path: `/epg?source=src1&at=${defaultStart(Date.parse(past.start))}`, routes: GRID });
          const cell = await screen.findByRole('button', { name: /^Earlier news,/ });
          fireEvent.contextMenu(cell, { clientX: 500, clientY: 200 });
          fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: `Play in ${player}` }));
          await waitFor(() => expect(rpc.of('player.openExternal')).toHaveLength(1));
          expect(rpc.of('xtream.streamUrl'), 'asked for the live stream').toEqual([]);
          expect(rpc.of('xtream.catchupUrl')).toEqual([{ ref: CHANNELS[0]!.ref, start: past.start, durationMinutes: minutes }]);
          expect(rpc.of('player.openExternal')[0]).toMatchObject({
            player: player.toLowerCase(),
            source: { url: 'http://provider.test/timeshift/news.ts', subtitle: past.title, isLive: false, catchupProgramStart: past.start },
          });
        },
      ),
      { numRuns: 6, examples: [['mpv', 60, 60]] },
    );
  });
});
