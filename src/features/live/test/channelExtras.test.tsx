/**
 * What is on, and the hearts, while a list changes under the page: a channel hidden, a favorite taken
 * out. The channels that stay keep what is known of them until the guide has answered again.
 */
import { act, cleanup, configure, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { invalidate } from '@/api/query';
import type { Channel, ItemRef } from '@/api/types';

import { HOUR, MINUTE } from '../lib/epgTime';
import { answers, asked, group, handlers, hold, serve } from './core';
import { installDomStubs, makeChannel, program, settings } from './harness';
import { channelAt, forgetLive, goTo, openLive } from './page';

vi.mock('@/api/transport', async () => (await import('./core')).transport);
vi.mock('@/api/events', async () => (await import('./core')).events);
vi.mock('@/shell', async () => await import('./fakes'));
vi.mock('@/features/player', async () => await import('./fakes'));

const NOW = Date.now();
const NEWS = Array.from({ length: 15 }, (_, i) => makeChannel(i));
const SPORT = Array.from({ length: 5 }, (_, i) => ({ ...makeChannel(20 + i), categoryId: 'g2', categoryName: 'Sports' }));
const keyOf = (r: ItemRef) => `${r.sourceId}|${r.contentType}|${r.itemId}`;
let news: Channel[] = NEWS;

const list = () => screen.getAllByTestId('channel-list')[0]!;
const onNow = () => [...list().querySelectorAll('[data-testid="row-now-title"]')].map((el) => el.textContent);
const waiting = () => within(list()).queryAllByTestId('row-guide-pending').length;
const rest = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)));

vi.setConfig({ testTimeout: 15_000 });
beforeAll(() => {
  installDomStubs();
  configure({ asyncUtilTimeout: 5000 });
});
beforeEach(() => {
  forgetLive();
  news = NEWS;
  answers([], [group('g1', 'News', NEWS.length), group('g2', 'Sports', SPORT.length)], settings());
  handlers['catalog.channels'] = (args: never) => serve([...news, ...SPORT])(args);
  handlers['epg.nowNext'] = ({ refs }: { refs: ItemRef[] }) =>
    Object.fromEntries(refs.map((r) => [keyOf(r), { now: { ...program(`Show ${r.itemId}`, NOW - 10 * MINUTE, NOW + HOUR), icon: 'https://pictures.example/show.jpg' } }]));
});
afterEach(cleanup);

describe('a list that changes', () => {
  it('leaves the programmes of the channels that stay, and waits only for one that is new', async () => {
    openLive('/s/src1/live/g1');
    await waitFor(() => expect(onNow().slice(0, 4)).toEqual(['Show c0', 'Show c1', 'Show c2', 'Show c3']));
    const answer = hold('epg.nowNext');
    news = NEWS.filter((c) => c.ref.itemId !== 'c1');
    act(() => void invalidate('catalog.channels'));
    await waitFor(() => expect(onNow().slice(0, 3)).toEqual(['Show c0', 'Show c2', 'Show c3']));
    expect(waiting()).toBe(0);

    news = [{ ...makeChannel(30), categoryId: 'g1' }, ...news];
    act(() => void invalidate('catalog.channels'));
    await waitFor(() => expect(channelAt(0, list())?.textContent).toContain('Channel 30'));
    expect(waiting()).toBe(1);
    expect(onNow().slice(0, 2)).toEqual(['Show c0', 'Show c2']);
    answer();
    await waitFor(() => expect(onNow().slice(0, 2)).toEqual(['Show c30', 'Show c0']));
  });

  it('keeps the hearts of the channels that stay', async () => {
    handlers['favorites.contains'] = ({ refs }: { refs: ItemRef[] }) => refs.filter((r) => r.itemId === 'c3');
    openLive('/s/src1/live/g1');
    await waitFor(() => expect(channelAt(3, list())?.getAttribute('aria-label')).toContain('Favorite'));
    const answer = hold('favorites.contains');
    news = NEWS.slice(1);
    act(() => void invalidate('catalog.channels'));
    await waitFor(() => expect(channelAt(0, list())?.textContent).toContain('Channel 1'));
    expect(channelAt(2, list())?.getAttribute('aria-label')).toContain('Favorite');
    answer();
  });

  it("asks a provider for its own guide only once the app's has nothing for the channel", async () => {
    answers([...NEWS, ...SPORT], [group('g1', 'News', NEWS.length), group('g2', 'Sports', SPORT.length)], settings({ epgShortFallback: true }));
    handlers['epg.nowNext'] = ({ refs }: { refs: ItemRef[] }) => Object.fromEntries(refs.map((r) => [keyOf(r), r.itemId === 'c21' ? {} : { now: program(`Show ${r.itemId}`, NOW - 10 * MINUTE, NOW + HOUR) }]));
    handlers['epg.shortEpg'] = ({ ref }: { ref: ItemRef }) => [program(`Provider ${ref.itemId}`, NOW - 10 * MINUTE, NOW + HOUR)];
    openLive('/s/src1/live/g1');
    await screen.findAllByText('Show c0');
    const answer = hold('epg.nowNext');
    goTo('/s/src1/live/g2');
    await waitFor(() => expect(channelAt(0, list())?.textContent).toContain('Channel 20'));
    await rest(400);
    expect(asked('epg.shortEpg')).toEqual([]);
    answer();
    await waitFor(() => expect(asked<{ ref: ItemRef }>('epg.shortEpg').map((a) => a.ref.itemId)).toEqual(['c21']));
  });
});
