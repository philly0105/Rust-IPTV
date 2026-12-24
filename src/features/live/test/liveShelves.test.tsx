/**
 * All channels of a source, a row for each group: how much of a big one is drawn and asked for, what
 * shape a group takes, and the keyboard along a row.
 */
import { act, cleanup, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { SHELF_CHANNELS } from '@/api/bootPrefetch';
import type { ItemRef, PageQuery } from '@/api/types';

import { PAGE_SETTLE_MS } from '../hooks/usePagedChannels';
import { HOUR, MINUTE } from '../lib/epgTime';
import { cardHeight, headHeights } from '../page/layout';
import { answers, asked, calls, group, handlers } from './core';
import { usePlayerStore } from './fakes';
import { installDomStubs, makeChannel, program, settings } from './harness';
import { address, forgetLive, openLive, said, scrollPage } from './page';

vi.mock('@/api/transport', async () => (await import('./core')).transport);
vi.mock('@/api/events', async () => (await import('./core')).events);
vi.mock('@/shell', async () => await import('./fakes'));
vi.mock('@/features/player', async () => await import('./fakes'));

const NOW = Date.now();
/** `sizes[g]` channels in each group g0, g1, … */
function catalog(sizes: readonly number[]) {
  let n = 0;
  return {
    channels: sizes.flatMap((size, g) => Array.from({ length: size }, () => ({ ...makeChannel(n++), categoryId: `g${g}`, categoryName: `Group ${g}` }))),
    groups: sizes.map((size, g) => group(`g${g}`, `Group ${g}`, size, { position: g })),
  };
}
/** A programme on every channel, with a picture or without. */
const onAir = (icon: string | undefined) => ({ refs }: { refs: ItemRef[] }) =>
  Object.fromEntries(refs.map((r) => [`${r.sourceId}|${r.contentType}|${r.itemId}`, { now: { ...program(`Show ${r.itemId}`, NOW - 10 * MINUTE, NOW + HOUR), ...(icon ? { icon } : {}) } }]));

const shelves = () => screen.getAllByTestId('live-shelf');
const nameOf = (shelf: HTMLElement) => said(within(shelf).getByRole('heading', { level: 2 }));
const shelfOf = (name: string) => waitFor(() => shelves().find((s) => nameOf(s) === name)!);
const rest = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)));
/** The groups whose channels were asked for by the rows; the top of the page asks for the first one's too. */
const read = () => [...new Set(asked<{ categoryId?: string }>('catalog.channels').map((a) => a.categoryId!))];
/** The height of a group's row of cards with its heading, in px. */
const SIZE = { rem: 15, space: 15 };
const SHELF = headHeights(SIZE).all + cardHeight(Math.round(14.25 * 15), SIZE);

vi.setConfig({ testTimeout: 20_000 });
beforeAll(() => {
  installDomStubs();
  configure({ asyncUtilTimeout: 5000 });
});
beforeEach(() => {
  forgetLive();
  usePlayerStore.setState({ source: undefined, zapContext: undefined });
});
afterEach(cleanup);

describe('30,000 channels in 400 groups', () => {
  const big = catalog(Array.from({ length: 400 }, () => 75));
  beforeEach(() => {
    answers(big.channels, big.groups, settings());
    handlers['epg.nowNext'] = onAir('https://pictures.example/show.jpg');
  });

  it('draws the groups on screen, a few cards of each, and asks for those only', async () => {
    openLive();
    await screen.findByText('Show c0', { selector: '[data-testid="channel-list"] *' });
    await screen.findByTestId('live-hero');
    expect(shelves().length).toBeLessThanOrEqual(6);
    expect(document.querySelectorAll('[data-row-index]').length).toBeLessThanOrEqual(60);
    // As long as all of them from the start: the scrollbar never jumps.
    expect(parseFloat(screen.getByTestId('live-blocks').style.height)).toBe(400 * SHELF);
    expect(read().length).toBeLessThanOrEqual(6);
    for (const { query } of asked<{ query: PageQuery }>('catalog.channels')) expect(query).toMatchObject({ offset: 0, limit: SHELF_CHANNELS });
    expect(asked<{ refs: ItemRef[] }>('epg.nowNext').flatMap((a) => a.refs).length).toBeLessThanOrEqual(7 * SHELF_CHANNELS);
  });

  it('a scroll past hundreds of groups asks for the ones it stops at', async () => {
    openLive();
    await screen.findByText('Show c0', { selector: '[data-testid="channel-list"] *' });
    await screen.findByTestId('live-hero');
    calls.length = 0;
    for (let at = 20; at <= 300; at += 20) await scrollPage(at * SHELF);
    expect(read()).toEqual([]);
    // The places of the groups are there meanwhile, under their names.
    const there = await shelfOf('Group 300');
    expect(within(there).queryAllByRole('listitem')).toEqual([]);
    await rest(PAGE_SETTLE_MS + 30);
    await waitFor(() => expect(within(there).getByText(`Show c${300 * 75}`)).toBeTruthy());
    expect(read().length).toBeLessThanOrEqual(6);
    expect(read()).toContain('g300');
    expect(shelves().length).toBeLessThanOrEqual(7);
  });

  it('coming back to a group that was read shows it at once and asks nothing', async () => {
    openLive();
    await screen.findByText('Show c0', { selector: '[data-testid="channel-list"] *' });
    await scrollPage(12 * SHELF);
    await waitFor(() => expect(screen.getByText(`Show c${12 * 75}`)).toBeTruthy());
    calls.length = 0;
    await scrollPage(0);
    expect(await screen.findByText('Show c0', { selector: '[data-testid="channel-list"] *' })).toBeTruthy();
    await rest(PAGE_SETTLE_MS + 30);
    expect(asked('catalog.channels')).toEqual([]);
  });
});

describe('the shape of a group', () => {
  const open = (sizes: number[], icon?: string) => {
    const { channels, groups } = catalog(sizes);
    answers(channels, groups, settings());
    handlers['epg.nowNext'] = onAir(icon);
    openLive();
  };
  const cards = (shelf: HTMLElement) => [...shelf.querySelectorAll('[data-open-cell]')].length;

  it('is cards where the guide has pictures, and up to a dozen channels without; more of them are lines', async () => {
    open([12, 13, 40]);
    const [few, many] = [await shelfOf('Group 0'), await shelfOf('Group 1')];
    await waitFor(() => expect(within(few).getByText('Show c0')).toBeTruthy());
    expect(cards(few)).toBe(12);
    await waitFor(() => expect(within(many).getByText('Show c12')).toBeTruthy());
    expect(cards(many)).toBe(0);
    // Three lines of names, as high together as the cards.
    expect(within(many).getAllByRole('listitem')).toHaveLength(3);
    cleanup();
    forgetLive();
    open([12, 13, 40], 'https://pictures.example/show.jpg');
    const pictures = await shelfOf('Group 1');
    await waitFor(() => expect(cards(pictures)).toBe(13));
  });

  it('leads to all of its channels from six on, by its heading and after its last card', async () => {
    open([5, 6, 40], 'https://pictures.example/show.jpg');
    const [five, six, forty] = [await shelfOf('Group 0'), await shelfOf('Group 1'), await shelfOf('Group 2')];
    await waitFor(() => expect(cards(forty)).toBe(SHELF_CHANNELS));
    expect(within(five).queryByRole('link')).toBeNull();
    expect(within(six).getByRole('link', { name: 'See all 6' }).getAttribute('href')).toBe('/s/src1/live/g1');
    expect(six.querySelector('[data-shelf-end]')).toBeNull();
    expect(forty.querySelector('[data-shelf-end]')!.getAttribute('href')).toBe('/s/src1/live/g2');
    fireEvent.click(within(forty).getAllByRole('link', { name: 'See all 40' })[0]!);
    expect(address()).toBe('/s/src1/live/g2');
    expect(await screen.findByRole('list', { name: 'Group 2' })).toBeTruthy();
  });

  it('a group whose channels cannot be read says so in its own place, and tries again', async () => {
    const { channels, groups } = catalog([12, 12]);
    answers(channels, groups, settings());
    const answer = handlers['catalog.channels']!;
    let broken = true;
    handlers['catalog.channels'] = (a: { categoryId?: string }) => {
      if (broken && a.categoryId === 'g1') throw new Error('The database is busy.');
      return answer(a as never);
    };
    openLive();
    const second = await shelfOf('Group 1');
    expect(await within(second).findByText('The database is busy.')).toBeTruthy();
    expect(within(await shelfOf('Group 0')).getAllByRole('listitem')).toHaveLength(12);
    broken = false;
    fireEvent.click(within(second).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(cards(second)).toBe(12));
  });
});

describe('the keyboard along a row', () => {
  it('is one Tab stop: the arrows go from card to card, End to what is after the last one, and up and down leave it', async () => {
    const { channels, groups } = catalog([40, 40]);
    answers(channels, groups, settings());
    handlers['epg.nowNext'] = onAir('https://pictures.example/show.jpg');
    openLive();
    const shelf = await shelfOf('Group 0');
    const row = await waitFor(() => {
      const el = within(shelf).getByTestId('channel-list');
      expect(el.querySelector('button[data-row-index="0"]')).toBeTruthy();
      return el;
    });
    const stops = () => [...row.querySelectorAll<HTMLElement>('[tabindex="0"]')].map((el) => el.dataset['rowIndex']);
    const at = () => (document.activeElement as HTMLElement).dataset['rowIndex'];
    expect(stops()).toEqual(['0']);
    row.querySelector<HTMLElement>('button[data-row-index="0"]')!.focus();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(at()).toBe('2');
    expect(stops()).toEqual(['2']);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(at()).toBe('1');
    // Not taken: the page's own arrow keys go to the row above or below (shell/arrowFlow.ts).
    for (const key of ['ArrowDown', 'ArrowUp']) expect(fireEvent.keyDown(document.activeElement!, { key })).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect((document.activeElement as HTMLElement).hasAttribute('data-shelf-end')).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(at()).toBe(String(SHELF_CHANNELS - 1));
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(at()).toBe('0');
  });
});
