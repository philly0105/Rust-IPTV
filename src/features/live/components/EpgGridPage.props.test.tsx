/**
 * A guide opened on now starts half an hour back and then scrolls to now. In the half hour after a
 * 6-hour data block line (00:00, 06:00, 12:00, 18:00 UTC) those two times fall in different blocks,
 * and the page asked for one block and then the other. It asks once, for the block it lands in.
 *
 * The header's subtitle repeated the only source's name; it names the source only when there are
 * several to tell apart, as Movies, Series and Live TV do.
 */
import { cleanup, configure, screen } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Channel, EpgProgram, Page, PageQuery } from '@/api/types';

import * as fakes from '../test/fakes';
import { createRpcMock, installDomStubs, makeChannel, program, renderGuide, settings } from '../guide/test/harness';
import { floorLocal, HOUR, MINUTE } from '../lib/epgTime';
import { defaultStart, EpgGridPage, GRID_DATA_STEP, guideDataLength, guideDataStart } from './EpgGridPage';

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

rpcMock.current = createRpcMock();
const rpc = rpcMock.current;

const channels = Array.from({ length: 6 }, (_, i) => makeChannel(i));
const key = (r: Channel['ref']) => `${r.sourceId}|${r.contentType}|${r.itemId}`;

/** Hour-long programmes from 12 h before `at` to 18 h after it, cut to the window asked for. */
function hourlyWindow(at: number) {
  return (a: unknown) => {
    const { from, to, refs } = a as { from: string; to: string; refs: Channel['ref'][] };
    const [f, t] = [Date.parse(from), Date.parse(to)];
    return Object.fromEntries(
      refs.map((r) => {
        const list: EpgProgram[] = [];
        for (let k = -12; k < 18; k++) list.push(program(`${r.itemId} P${k}`, at + k * HOUR, at + (k + 1) * HOUR));
        return [key(r), list.filter((p) => Date.parse(p.end) > f && Date.parse(p.start) < t)];
      }),
    );
  };
}

vi.setConfig({ testTimeout: 60_000 });
beforeAll(() => {
  installDomStubs();
  configure({ asyncUtilTimeout: 4000 });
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
    return { items: channels.slice(q.offset, q.offset + q.limit), total: channels.length, offset: q.offset, limit: q.limit } satisfies Page<Channel>;
  };
  for (const cmd of ['epg.sources', 'epg.search', 'reminders.list', 'recordings.list', 'recordings.rules', 'channels.edits']) h[cmd] = () => [];
  h['recordings.capabilities'] = () => ({ supported: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const GRID = [{ path: '/epg', element: <EpgGridPage /> }];

describe('guide data around a block line (property)', () => {
  it('a guide opened on now asks for its window once, around where it lands', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: -30, max: 30 }), fc.integer({ min: 0, max: 59 }), async (minutes, seconds) => {
        cleanup();
        vi.useRealTimers();
        rpc.calls.length = 0;
        vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] });
        // The next block line, moved on to the first local half hour at or after it (the line itself
        // unless the zone is a quarter hour off).
        const line = floorLocal(Math.ceil(Date.now() / GRID_DATA_STEP) * GRID_DATA_STEP + 30 * MINUTE - 1, 30);
        vi.setSystemTime(line + minutes * MINUTE + seconds * 1000);
        rpc.handlers['epg.grid'] = hourlyWindow(defaultStart(Date.now()));
        renderGuide({ path: '/epg?source=src1', routes: GRID });
        await screen.findByRole('button', { name: /^c1 P0,/ });
        await new Promise((r) => setTimeout(r, 200));
        const from = guideDataStart(Number(screen.getByTestId('epg-grid').dataset.viewAt));
        // The slices either side, warmed once the window has been on screen a while, are not repeats.
        const outer = guideDataLength(0) - GRID_DATA_STEP;
        const sides = [from - outer, from + outer].map((t) => new Date(t).toISOString());
        const asked = (rpc.of('epg.grid') as { from: string }[]).map((a) => a.from).filter((f) => !sides.includes(f));
        const label = `${minutes} min ${seconds} s from the line`;
        expect(asked, label).toEqual([new Date(from).toISOString()]);
      }),
      { numRuns: 8, examples: [[10, 0], [25, 30]] },
    );
  });

  it('the header names the source only when there are several', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(fc.stringMatching(/^[A-Z][a-z]{2,8} (IPTV|TV|portal)$/), { minLength: 1, maxLength: 4 }),
        fc.nat(),
        async (names, pick) => {
          cleanup();
          rpc.calls.length = 0;
          const sources = names.map((name, i) => ({ id: `src${i + 1}`, kind: 'm3u', name, epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } }));
          const shown = sources[pick % sources.length]!;
          rpc.handlers['sources.list'] = () => sources;
          rpc.handlers['epg.grid'] = hourlyWindow(defaultStart(Date.now()));
          renderGuide({ path: `/epg?source=${shown.id}`, routes: GRID });
          await screen.findByRole('button', { name: /^c1 P0,/ });
          await new Promise((r) => setTimeout(r, 100));
          expect(fakes.lastHeader()?.title).toBe('TV guide');
          expect(fakes.lastHeader()?.subtitle, `${names.length} sources`).toBe(names.length > 1 ? shown.name : undefined);
        },
      ),
      { numRuns: 8, examples: [[['Demo portal'], 0]] },
    );
  });
});
