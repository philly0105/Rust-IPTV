/**
 * An archive download must end by itself. An M3U `shift` archive (`?utc=<start>&lutc=<now>`, the
 * default for a playlist that names no catch-up type) and Flussonic's MPEG-TS `timeshift_abs-<start>.ts`
 * play on from the programme's start into the live stream, so a download of either never finished;
 * they are refused before the parental gate or any address is asked for. Xtream-style paths carry the
 * programme's length and are queued.
 */
import fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Channel, EpgProgram } from '@/api/types';

const mocks = vi.hoisted(() => ({ gateCalls: 0, rpcCalls: [] as string[] }));
vi.mock('@/features/parental/gate', () => ({
  ensureUnlocked: async () => {
    mocks.gateCalls++;
    return true;
  },
}));
vi.mock('@/api/transport', () => ({
  rpc: async (cmd: string) => {
    mocks.rpcCalls.push(cmd);
    if (cmd === 'sources.get') return { id: 'src1', kind: 'm3u' };
    throw new Error(`unmocked rpc ${cmd}`);
  },
}));
vi.mock('@/features/player', () => ({ playItem: vi.fn(), playOnceResolved: vi.fn() }));

const { catchupDownloadArgs } = await import('./playback');

const NOT_FILE = 'This archive is not a file';
const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 10, 1, 12, 0);

beforeEach(() => {
  mocks.gateCalls = 0;
  mocks.rpcCalls.length = 0;
});

const host = fc.stringMatching(/^[a-z]{3,10}\.(com|tv|net)$/);
const stream = fc.stringMatching(/^[a-z0-9]{1,8}$/);
/** A programme that ended within the last two days. */
const programme = fc
  .record({ endedAgo: fc.integer({ min: 1, max: 48 * 60 }), minutes: fc.integer({ min: 5, max: 240 }) })
  .map(({ endedAgo, minutes }): EpgProgram => {
    const end = NOW - endedAgo * 60_000;
    return { channelId: 'c', title: 'Earlier', start: new Date(end - minutes * 60_000).toISOString(), end: new Date(end).toISOString() };
  });

const channel = (url: string, type: string | undefined): Channel =>
  ({
    ref: { sourceId: 'src1', contentType: 'live', itemId: '1' },
    name: 'News',
    categoryId: 'news',
    url,
    archive: { enabled: true, durationHours: 72 },
    ...(type === undefined ? {} : { catchup: { type } }),
  }) as Channel;

/** Archives that run on into live: shift-style (any of its spellings, or no type) and Flussonic MPEG-TS. */
const unbounded = fc.oneof(
  fc.tuple(host, stream, fc.constantFrom(undefined, '', 'shift', 'timeshift', 'default')).map(([h, s, type]) => channel(`http://${h}/live/${s}.ts`, type)),
  fc.tuple(host, stream, fc.constantFrom('flussonic', 'flussonic-ts', 'fs')).map(([h, s, type]) => channel(`http://${h}/${s}/mpegts`, type)),
);

const download = (ch: Channel, p: EpgProgram) => catchupDownloadArgs(ch, 'm3u', p, { now: NOW, subtitle: 'Earlier', notFileMessage: NOT_FILE });

describe('archive downloads (property)', () => {
  it('refuses an archive that streams on into live, before the gate or any address is asked for', async () => {
    await fc.assert(
      fc.asyncProperty(unbounded, programme, async (ch, p) => {
        mocks.gateCalls = 0;
        mocks.rpcCalls.length = 0;
        await expect(download(ch, p), ch.url).rejects.toThrow(NOT_FILE);
        expect(mocks.gateCalls).toBe(0);
        expect(mocks.rpcCalls).toEqual([]);
      }),
      { examples: [[channel('http://provider.tv/live/espn.ts', undefined), { channelId: 'c', title: 'Earlier', start: new Date(NOW - 2 * HOUR).toISOString(), end: new Date(NOW - HOUR).toISOString() }]] },
    );
  });

  it('queues an Xtream-style archive, which carries the programme length', async () => {
    await fc.assert(
      fc.asyncProperty(host, stream, stream, programme, async (h, user, id, p) => {
        const args = await download(channel(`http://${h}/live/${user}/pass/${id}.ts`, 'xc'), p);
        expect(args?.durationSeconds).toBe((Date.parse(p.end) - Date.parse(p.start)) / 1000);
      }),
    );
  });
});
