/**
 * Downloading a programme from the archive (catchupDownloadArgs).
 *
 * A download saves the programme to disk, so a locked channel must pass the parental gate before
 * its archive link is even asked for: a cancelled PIN prompt, or a lock check that failed, asks
 * for nothing and queues nothing. An HLS or DASH archive is a playlist of segments, not one file
 * the downloader can save, so it is refused with the not-a-file message instead of being queued.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Channel, EpgProgram, PlayerKind } from '@/api/types';

const mocks = vi.hoisted(() => ({
  gate: (async () => true) as (items: unknown[]) => Promise<boolean>,
  gateCalls: [] as unknown[][],
  rpcCalls: [] as { cmd: string; args: unknown }[],
  archive: { url: 'http://provider.test/timeshift/news.ts', kind: 'direct' as PlayerKind },
}));

vi.mock('@/features/parental/gate', () => ({
  ensureUnlocked: (items: unknown[]) => {
    mocks.gateCalls.push(items);
    return mocks.gate(items);
  },
}));
vi.mock('@/api/transport', () => ({
  rpc: async (cmd: string, args?: unknown) => {
    mocks.rpcCalls.push({ cmd, args });
    if (cmd === 'xtream.catchupUrl' || cmd === 'stalker.catchupUrl') return { ...mocks.archive, title: 'News', isLive: false, isRadio: false };
    throw new Error(`unmocked rpc ${cmd}`);
  },
}));
vi.mock('@/features/player', () => ({ playItem: vi.fn(), playSource: vi.fn() }));

const { catchupDownloadArgs } = await import('../lib/playback');

const channel: Channel = {
  ref: { sourceId: 'src1', contentType: 'live', itemId: '7' },
  name: 'UK | News',
  categoryId: 'news',
} as Channel;
// An hour-long programme that ended an hour ago.
const NOW = Date.parse('2026-11-20T12:00:00Z');
const past: EpgProgram = { channelId: 'news', title: 'Morning news', start: '2026-11-20T10:00:00Z', end: '2026-11-20T11:00:00Z' };
const NOT_FILE = 'This programme is not a single file and cannot be downloaded.';
const opts = { now: NOW, displayName: 'News', subtitle: 'Morning news', notFileMessage: NOT_FILE };

const asked = (cmd: string) => mocks.rpcCalls.filter((c) => c.cmd === cmd);

beforeEach(() => {
  mocks.gate = async () => true;
  mocks.gateCalls.length = 0;
  mocks.rpcCalls.length = 0;
  mocks.archive = { url: 'http://provider.test/timeshift/news.ts', kind: 'direct' };
});

describe('a catch-up download passes the parental gate before anything is asked or queued', () => {
  it('a cancelled PIN prompt resolves nothing: no archive link is asked for and nothing is queued', async () => {
    mocks.gate = async () => false;
    await expect(catchupDownloadArgs(channel, 'xtream', past, opts)).resolves.toBeNull();
    expect(mocks.gateCalls).toEqual([[{ ref: channel.ref, title: 'News', categoryId: 'news' }]]);
    expect(mocks.rpcCalls).toEqual([]);
  });

  it('a lock check that failed asks for nothing either', async () => {
    mocks.gate = () => Promise.reject(new Error('parental.check failed'));
    await expect(catchupDownloadArgs(channel, 'stalker', past, opts)).rejects.toThrow('parental.check failed');
    expect(mocks.rpcCalls).toEqual([]);
  });

  it('once the gate lets the channel through, the archive link becomes the download', async () => {
    const args = await catchupDownloadArgs(channel, 'xtream', past, opts);
    expect(mocks.gateCalls).toHaveLength(1);
    expect(asked('xtream.catchupUrl')).toHaveLength(1);
    expect(args).toMatchObject({ ref: channel.ref, episodeId: `catchup:${past.start}`, url: 'http://provider.test/timeshift/news.ts' });
  });
});

describe('an HLS or DASH archive is refused with the not-a-file message', () => {
  // The kind the core reports decides, not the link's extension: a timeshift script answers with a
  // playlist behind a URL that names none (so the URL here carries no .m3u8 or .mpd).
  it.each(['hls', 'dash'] as const)('%s archive: refused, never queued', async (kind) => {
    mocks.archive = { url: 'http://provider.test/timeshift.php?stream=7&start=2026-11-20:10-00', kind };
    await expect(catchupDownloadArgs(channel, 'xtream', past, opts)).rejects.toThrow(NOT_FILE);
    expect(asked('xtream.catchupUrl')).toHaveLength(1);
    expect(asked('downloads.start')).toEqual([]);
  });
});
