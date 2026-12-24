/**
 * What Live's search field finds besides the names: channels by what is on them now, from the guide the
 * app has, and words that came along from another page.
 */
import { act, cleanup, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ItemRef } from '@/api/types';

import { HOUR, MINUTE } from '../lib/epgTime';
import { answers, asked, group, handlers, refOf } from './core';
import { recorded, usePlayerStore } from './fakes';
import { installDomStubs, makeChannel, program, settings } from './harness';
import { chips, field, forgetLive, goTo, openLive } from './page';

vi.mock('@/api/transport', async () => (await import('./core')).transport);
vi.mock('@/api/events', async () => (await import('./core')).events);
vi.mock('@/shell', async () => await import('./fakes'));
vi.mock('@/features/player', async () => await import('./fakes'));

const NAMES = ['Arena One', 'Arena Two', 'Harbor TV', 'Kitchen', 'Attic', 'Late Show'];
const CHANNELS = NAMES.map((name, i) => ({ ...makeChannel(i), name, categoryId: i === 4 ? 'g2' : 'g1', categoryName: i === 4 ? 'Cellar' : 'News' }));
const NOW = Date.now();
/** A hit of the guide's own search: `title` on channel `i`, from and to so many minutes from now. */
const hit = (i: number, title: string, from = -30, to = 30) => ({
  ref: refOf(`c${i}`),
  channelName: NAMES[i]!,
  categoryId: CHANNELS[i]!.categoryId,
  program: program(title, NOW + from * MINUTE, NOW + to * MINUTE),
});

async function find(words: string) {
  fireEvent.change(field(), { target: { value: words } });
  await screen.findByRole('heading', { name: `Channels for "${words}"` });
}
const names = (list: Element) => [...list.querySelectorAll('button[data-row-index]')].map((b) => NAMES.find((n) => b.getAttribute('aria-label')?.includes(n)));

vi.setConfig({ testTimeout: 15_000 });
beforeAll(() => {
  installDomStubs();
  configure({ asyncUtilTimeout: 5000 });
});
beforeEach(() => {
  forgetLive();
  usePlayerStore.setState({ source: undefined, zapContext: undefined });
  recorded.playItem.length = 0;
  answers(CHANNELS, [group('g1', 'News', 5), group('g2', 'Cellar', 1)], settings());
  handlers['catalog.items'] = ({ refs }: { refs: ItemRef[] }) => refs.map((r) => ({ item: CHANNELS.find((c) => c.ref.itemId === r.itemId) }));
});
afterEach(cleanup);

describe('what is on now', () => {
  it('is found too: each channel once, none that its name found already, nothing that is over or still to come', async () => {
    handlers['epg.search'] = () => [
      hit(3, 'Arena of cooks'),
      hit(3, 'Arena of cooks, again', -20, 20),
      hit(0, 'Arena tonight'),
      hit(2, 'Arena yesterday', -90, -30),
      hit(5, 'Arena tomorrow', 30, 90),
    ];
    openLive();
    await screen.findByTestId('live-hero');
    await find('arena');
    const now = await screen.findByTestId('live-found-on-now');
    expect(within(now).getByRole('heading', { name: 'On now' })).toBeTruthy();
    await waitFor(() => expect(names(now)).toEqual(['Kitchen']));
    expect(names(screen.getByRole('list', { name: 'Channels for "arena"' }))).toEqual(['Arena One', 'Arena Two']);
    // One question to the app's own guide, about these minutes and no other.
    const [ask, ...more] = asked<{ sourceId: string; query: string; from: string; to: string }>('epg.search');
    expect(more).toEqual([]);
    expect(ask).toMatchObject({ sourceId: 'src1', query: 'arena' });
    expect(Date.parse(ask!.to) - Date.parse(ask!.from)).toBe(5 * MINUTE);
    expect(Math.abs(Date.parse(ask!.from) - NOW)).toBeLessThan(HOUR / 6);
    // They play as the others do.
    fireEvent.click(now.querySelector('button[data-row-index="0"]')!);
    await waitFor(() => expect(recorded.playItem).toEqual([expect.objectContaining({ ref: refOf('c3') })]));
  });

  it('answers alone where no channel has the name', async () => {
    handlers['epg.search'] = () => [hit(3, 'The quiet sea')];
    openLive();
    await screen.findByTestId('live-hero');
    await find('quiet');
    await waitFor(() => expect(names(screen.getByTestId('live-found-on-now'))).toEqual(['Kitchen']));
    expect(screen.queryByTestId('search-everything-for')).toBeNull();
  });

  it('is not asked for one letter, nor told of a locked channel', async () => {
    handlers['epg.search'] = () => [hit(4, 'The secret garden'), hit(3, 'The secret kitchen')];
    handlers['parental.status'] = () => ({ enabled: true, mode: 'ask', autoAdult: false, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
    handlers['parental.locks'] = () => [{ sourceId: 'src1', contentType: 'live', kind: 'category', targetId: 'g2', name: 'Cellar' }];
    openLive();
    await screen.findByTestId('live-hero');
    await find('s');
    expect(asked('epg.search')).toEqual([]);
    await find('secret');
    await waitFor(() => expect(names(screen.getByTestId('live-found-on-now'))).toEqual(['Kitchen']));
    expect(screen.queryByText('The secret garden')).toBeNull();
  });
});

describe('words from another page', () => {
  it('are looked for at once, and are left with the next chip', async () => {
    openLive('/elsewhere');
    goTo('/s/src1/live', { state: { liveSearch: 'harbor' } });
    expect(await screen.findByRole('heading', { name: 'Channels for "harbor"' })).toBeTruthy();
    expect(field().value).toBe('harbor');
    await waitFor(() => expect(names(screen.getByRole('list', { name: 'Channels for "harbor"' }))).toEqual(['Harbor TV']));
    // Every list of channels looked through was looked through for them.
    expect(asked<{ query: { search?: string } }>('catalog.channels').filter((a) => a.query.search !== undefined).every((a) => a.query.search === 'harbor')).toBe(true);
    act(() => within(chips()).getByRole('link', { name: 'News' }).click());
    await waitFor(() => expect(field().value).toBe(''));
    expect(screen.queryByTestId('live-found')).toBeNull();
  });
});
