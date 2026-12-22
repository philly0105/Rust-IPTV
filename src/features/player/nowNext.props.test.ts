import { act } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { itemKey, type ItemRef } from '@/api/types';

const handlers: Record<string, (args: unknown) => unknown> = {};
vi.mock('@/api/transport', () => ({
  rpc: vi.fn(async (name: string, args: unknown) => {
    const h = handlers[name];
    if (!h) throw new Error(`unmocked rpc ${name}`);
    return h(args);
  }),
  isDesktop: false,
  proxiedUrl: (s: { url: string }) => s.url,
}));
vi.mock('./parentalHook', () => ({ ensurePlaybackAllowed: async () => true }));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined }));

const { usePlayerStore, __resetPlayerForTests } = await import('./store');
const { __resetNowNextForTests, bindLiveProgramme, LIVE_PROGRAMME_CHECK_MS } = await import('./nowNext');

// A generated day of programmes is a few hours of 30 s checks under fake timers.
vi.setConfig({ testTimeout: 60_000 });

const MINUTE = 60_000;
const T0 = Date.parse('2026-10-20T10:00:00Z');
const liveRef: ItemRef = { sourceId: 's1', contentType: 'live', itemId: '7' };

afterEach(() => {
  vi.useRealTimers();
  __resetPlayerForTests();
  __resetNowNextForTests();
});

interface Run {
  asked: number;
  /** The subtitle seen a minute into each programme. */
  seen: (string | undefined)[];
  titles: string[];
  url: string | undefined;
}

/**
 * Plays a live channel whose guide airs `minutes[i]`-long programmes back to back from `T0 - into`
 * minutes, follows it, and reads the subtitle a minute into each programme.
 */
async function follow(minutes: number[], into: number): Promise<Run> {
  vi.useFakeTimers({ now: T0, toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] });
  __resetPlayerForTests();
  __resetNowNextForTests();
  const titles = minutes.map((_, i) => `Show ${i}`);
  const starts: number[] = [];
  let t = T0 - into * MINUTE;
  for (const m of minutes) {
    starts.push(t);
    t += m * MINUTE;
  }
  const show = (i: number) => ({ title: titles[i]!, start: new Date(starts[i]!).toISOString(), end: new Date(starts[i]! + minutes[i]! * MINUTE).toISOString(), channelId: 'c7' });
  let asked = 0;
  handlers['settings.get'] = () => ({});
  handlers['epg.shortEpg'] = () => [];
  handlers['epg.nowNext'] = () => {
    asked += 1;
    const now = Date.now();
    let i = starts.findIndex((s, j) => s <= now && now < s + minutes[j]! * MINUTE);
    if (i < 0) i = minutes.length - 1;
    return { [itemKey(liveRef)]: i + 1 < minutes.length ? { now: show(i), next: show(i + 1) } : { now: show(i) } };
  };
  const source = { url: 'http://h/live/7.ts', kind: 'direct' as const, title: 'News 7', isLive: true, isRadio: false, ref: liveRef, subtitle: titles[0] };
  act(() => usePlayerStore.setState({ source, status: 'playing' }));
  const unbind = bindLiveProgramme();
  const seen: (string | undefined)[] = [];
  try {
    for (let i = 0; i < minutes.length; i++) {
      const at = Math.max(T0, starts[i]!) + 2 * LIVE_PROGRAMME_CHECK_MS;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(at - Date.now());
      });
      seen.push(usePlayerStore.getState().source?.subtitle);
    }
  } finally {
    unbind();
  }
  return { asked, seen, titles, url: usePlayerStore.getState().source?.url };
}

// Back-to-back programmes, 5 to 90 minutes each, joined 0 to 4 minutes into the first, which still
// airs at the first look a minute later (5 minutes joined at 4 ends right then, and the next is on).
const schedule = fc
  .tuple(fc.array(fc.integer({ min: 5, max: 90 }), { minLength: 2, maxLength: 5 }), fc.integer({ min: 0, max: 4 }))
  .filter(([minutes, into]) => into + 1 < minutes[0]!);

describe('bindLiveProgramme props (34692ad6: PL-STALE-PROGRAMME, the live subtitle kept the programme airing at tune time)', () => {
  it('a minute into each programme the subtitle names it, with the same media', async () => {
    const check = async ([minutes, into]: [number[], number]) => {
      const r = await follow(minutes, into);
      expect(r.seen).toEqual(r.titles);
      expect(r.url).toBe('http://h/live/7.ts');
    };
    // The concrete case: Morning News, then Weather, on a channel left playing.
    await check([[60, 30], 0]);
    await fc.assert(fc.asyncProperty(schedule, check), { numRuns: 15 });
  });
});

describe('bindLiveProgramme props (f129c2ca: the live programme follower asked the guide every minute)', () => {
  it('a channel left playing asks the guide at most once per programme', async () => {
    const check = async ([minutes, into]: [number[], number]) => {
      const r = await follow(minutes, into);
      expect(r.asked).toBeLessThanOrEqual(minutes.length);
    };
    // The concrete case: a 90-minute show, then a 30-minute one; it used to ask each time the 60 s cache ran out.
    await check([[90, 30], 0]);
    await fc.assert(fc.asyncProperty(schedule, check), { numRuns: 15 });
  });
});
