import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Channel, EpgProgram, PlayerSource } from '@/api/types';

const rpcMock = vi.fn(async (name: string, args: { start: string; durationMinutes: number }) => {
  if (name !== 'xtream.catchupUrl') throw new Error(`unmocked rpc ${name}`);
  return { url: `http://p/timeshift/${args.durationMinutes}/${args.start}/7.ts`, kind: 'direct', title: 'News', isLive: false, isRadio: false } as PlayerSource;
});
vi.mock('@/api/transport', () => ({
  rpc: (name: string, args: { start: string; durationMinutes: number }) => rpcMock(name, args),
  isDesktop: false,
  proxiedUrl: (s: PlayerSource) => `/api/proxy?url=${encodeURIComponent(s.url)}`,
}));
vi.mock('@/features/player', () => ({ playItem: async () => undefined, playOnceResolved: async () => undefined }));

const { catchupSource } = await import('./playback');
const { tsSeekerFor } = await import('@/features/player/tsSeek');

const MINUTE = 60_000;
const NOW = Date.parse('2026-10-22T12:00:00Z');
const channel = { ref: { sourceId: 's1', contentType: 'live', itemId: '7' }, name: 'News 7', categoryId: 'c' } as Channel;

afterEach(() => {
  vi.useRealTimers();
  rpcMock.mockClear();
});

describe('catchupSource props (308ce5db: a seek in an Xtream catch-up programme loaded everything before the target, with no length on the bar)', () => {
  it('the source has the programme length, and a seek restarts the archive at the target minute, never later than aired', async () => {
    const run = async (lengthMin: number, agoMin: number, fraction: number) => {
      vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
      rpcMock.mockClear();
      const start = NOW - agoMin * MINUTE;
      const program: EpgProgram = { channelId: 'c7', title: 'News', start: new Date(start).toISOString(), end: new Date(start + lengthMin * MINUTE).toISOString() };
      const src = await catchupSource(channel, 'xtream', program, NOW);
      expect(src.durationSeconds).toBe(lengthMin * 60);
      const seeker = tsSeekerFor({ ...src, ref: channel.ref }, '/api/proxy?url=first');
      expect(seeker).toBeDefined();
      expect(seeker!.duration()).toBe(lengthMin * 60);
      rpcMock.mockClear();
      const seconds = Math.floor(fraction * lengthMin * 60);
      const at = await seeker!.startAt(seconds, new AbortController().signal);
      const minute = Math.max(0, Math.min(Math.floor(seconds / 60), agoMin - 1, lengthMin - 1));
      expect(at).not.toBeNull();
      expect(at!.at).toBe(minute * 60);
      expect(at!.at).toBeLessThanOrEqual(seconds);
      if (minute === 0) {
        expect(at!.url).toBe('/api/proxy?url=first');
        expect(rpcMock).not.toHaveBeenCalled();
      } else {
        expect(rpcMock).toHaveBeenCalledTimes(1);
        expect(rpcMock.mock.calls[0]![1]).toMatchObject({ start: new Date(start + minute * MINUTE).toISOString(), durationMinutes: lengthMin - minute });
        expect(at!.url).toContain(encodeURIComponent(`/${lengthMin - minute}/`));
      }
    };
    // The concrete case: 20 minutes into an hour-long programme that aired this morning.
    await run(60, 180, 20 / 60);
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 5, max: 240 }), fc.integer({ min: 2, max: 600 }), fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }), run),
      { numRuns: 100 },
    );
  });
});
