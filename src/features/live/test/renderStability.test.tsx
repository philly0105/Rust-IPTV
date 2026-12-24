/**
 * What is not drawn again: the page's channels, while the one that plays goes on playing. And a page's
 * now/next and favourite keys are hashed once.
 */
import { hashKey } from '@tanstack/react-query';
import { act, cleanup, configure, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { queryClient } from '@/api/query';
import type { ItemRef } from '@/api/types';

import { refsKeyHash } from '../hooks/usePagedChannels';
import { HOUR, MINUTE } from '../lib/epgTime';
import { answers, group, handlers } from './core';
import { usePlayerStore } from './fakes';
import { installDomStubs, makeChannel, program, settings } from './harness';
import { channelAt, forgetLive, openLive } from './page';

vi.mock('@/api/transport', async () => (await import('./core')).transport);
vi.mock('@/api/events', async () => (await import('./core')).events);
vi.mock('@/shell', async () => await import('./fakes'));
vi.mock('@/features/player', async () => await import('./fakes'));
// Every card, every line and the channel at the top works out what is on once each time it is drawn.
const drawn = vi.hoisted(() => ({ count: 0 }));
vi.mock('../page/channelView', async (orig) => {
  const real = await orig<typeof import('../page/channelView')>();
  return {
    ...real,
    onAir: (...args: Parameters<typeof real.onAir>) => {
      drawn.count++;
      return real.onAir(...args);
    },
  };
});

const NOW = Date.now();
const CHANNELS = Array.from({ length: 24 }, (_, i) => makeChannel(i));

vi.setConfig({ testTimeout: 15_000 });
beforeAll(() => {
  installDomStubs();
  configure({ asyncUtilTimeout: 5000 });
});
beforeEach(() => {
  forgetLive();
  answers(CHANNELS, [group('g1', 'News', CHANNELS.length)], settings());
  handlers['epg.nowNext'] = ({ refs }: { refs: ItemRef[] }) =>
    Object.fromEntries(refs.map((r) => [`${r.sourceId}|${r.contentType}|${r.itemId}`, { now: { ...program(`Show ${r.itemId}`, NOW - 10 * MINUTE, NOW + HOUR), icon: 'https://pictures.example/show.jpg' } }]));
});
afterEach(() => {
  cleanup();
  usePlayerStore.setState({ source: undefined, status: 'idle', positionSeconds: 0 });
});

const stream = (i: number, extra: object = {}) => ({ url: `http://h/c${i}.ts`, kind: 'direct' as const, title: `Channel ${i}`, isLive: true, isRadio: false, ref: makeChannel(i).ref, ...extra });

describe('the page while a channel plays', () => {
  it('draws its channels again for another channel on air, not for what the player does', async () => {
    usePlayerStore.setState({ source: stream(2), status: 'playing', positionSeconds: 5 });
    openLive();
    await screen.findByTestId('live-hero');
    await waitFor(() => expect(channelAt(2)?.getAttribute('aria-current')).toBe('true'));
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    drawn.count = 0;
    // Seconds that go by, buffering, and the next programme's title on the same stream.
    act(() => usePlayerStore.setState({ positionSeconds: 25 }));
    act(() => usePlayerStore.setState({ status: 'loading' }));
    act(() => usePlayerStore.setState({ status: 'playing' }));
    expect(drawn.count).toBe(0);
    act(() => usePlayerStore.setState({ source: stream(2, { subtitle: 'Show c2' }) }));
    // The channel at the top at most: none of the cards.
    expect(drawn.count).toBeLessThanOrEqual(1);
    act(() => usePlayerStore.setState({ source: stream(3) }));
    await waitFor(() => expect(channelAt(3)?.getAttribute('aria-current')).toBe('true'));
    expect(drawn.count).toBeGreaterThan(1);
  });
});

describe('the keys of a page of refs', () => {
  it('hash as TanStack hashes them, once per refs array and arguments', () => {
    const refs = Array.from({ length: 120 }, (_, i) => makeChannel(i).ref);
    const nowNext = ['epg.nowNext', { refs, withDescription: false }] as const;
    const shifted = ['epg.nowNext', { refs, offsetMinutes: 60, withDescription: false }] as const;
    const favs = ['favorites.contains', { refs }] as const;
    // The same entry as the boot prefetch and setQueryData, which hash with TanStack's own function.
    expect(refsKeyHash(nowNext)).toBe(hashKey(nowNext));
    expect(refsKeyHash(shifted)).toBe(hashKey(shifted));
    expect(refsKeyHash(favs)).toBe(hashKey(favs));
    expect(new Set([refsKeyHash(nowNext), refsKeyHash(shifted), refsKeyHash(favs)]).size).toBe(3);
    // A render with the same page asks again: the answer is the one worked out before, not a new
    // walk over the refs (refs arrays are never changed in place; this one is, to show it).
    const before = refsKeyHash(nowNext);
    (refs as { itemId: string }[])[0]!.itemId = 'changed';
    expect(refsKeyHash(nowNext)).toBe(before);
    expect(refsKeyHash(['epg.nowNext', { refs: [...refs], withDescription: false }])).not.toBe(before);
  });
});
