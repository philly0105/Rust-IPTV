/** A card of Live, opened under the pointer: what it says of the programme, and its buttons. */
import { act, cleanup, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ItemRef } from '@/api/types';

import { HOUR, MINUTE } from '../lib/epgTime';
import { answers, asked, group, handlers, refOf } from './core';
import { recorded, usePlayerStore } from './fakes';
import { installDomStubs, makeChannel, program, settings } from './harness';
import { channelAt, forgetLive, openLive } from './page';

vi.mock('@/api/transport', async () => (await import('./core')).transport);
vi.mock('@/api/events', async () => (await import('./core')).events);
vi.mock('@/shell', async () => await import('./fakes'));
vi.mock('@/features/player', async () => await import('./fakes'));

const NOW = Date.now();
const CHANNELS = Array.from({ length: 4 }, (_, i) => makeChannel(i));
const guide = { ...program('The long way home', NOW - 10 * MINUTE, NOW + HOUR), icon: 'https://pictures.example/show.jpg' };

vi.setConfig({ testTimeout: 15_000 });
beforeAll(() => {
  installDomStubs();
  configure({ asyncUtilTimeout: 5000 });
  // A card is 214 px wide on the page: one without a size has nothing to open from.
  const rect = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const r = rect.call(this);
    if (!this.closest('[data-open-cell]')) return r;
    return { ...r, x: 100, left: 100, right: 314, width: 214, bottom: r.top + 120, height: 120, toJSON: () => ({}) };
  };
});
beforeEach(() => {
  forgetLive();
  usePlayerStore.setState({ source: undefined, zapContext: undefined });
  recorded.playItem.length = 0;
  answers(CHANNELS, [group('g1', 'News', CHANNELS.length)], settings());
  handlers['epg.nowNext'] = ({ refs }: { refs: ItemRef[] }) => Object.fromEntries(refs.map((r) => [`${r.sourceId}|${r.contentType}|${r.itemId}`, { now: guide }]));
  handlers['epg.programs'] = () => [{ ...guide, description: 'Two sisters walk home across the country.' }];
});
afterEach(cleanup);

/** Rests the pointer on the channel at `i` until its card has opened. */
async function opened(i: number) {
  openLive('/s/src1/live/g1');
  await waitFor(() => expect(channelAt(i)?.getAttribute('aria-label')).toMatch(/now: |Locked/));
  fireEvent.pointerMove(channelAt(i)!, { clientX: 150, clientY: 60, pointerType: 'mouse' });
  const press = await screen.findByTestId('open-live-card');
  return press.closest<HTMLElement>('[data-open-card]')!;
}

describe('the opened card', () => {
  it('says what is on and what that is about, which is only asked for now', async () => {
    const card = await opened(1);
    expect(card.textContent).toContain('The long way home');
    expect((await within(card).findByTestId('open-live-about')).textContent).toBe('Two sisters walk home across the country.');
    expect(asked<{ ref: ItemRef }>('epg.programs').filter((a) => a.ref.itemId === 'c2')).toEqual([]);
  });

  it('plays the channel by its button or anywhere on it, once for a double click', async () => {
    const card = await opened(1);
    const watch = within(card).getByRole('button', { name: 'Watch live: Channel 1' });
    fireEvent.click(watch, { detail: 1 });
    fireEvent.click(watch, { detail: 2 });
    fireEvent.dblClick(watch, { detail: 2 });
    await waitFor(() => expect(recorded.playItem).toEqual([expect.objectContaining({ ref: refOf('c1') })]));
    await act(() => new Promise((done) => setTimeout(done, 50)));
    expect(recorded.playItem).toHaveLength(1);
  });

  it('has a Favorite that keeps its name and says its state by being pressed', async () => {
    const card = await opened(1);
    const heart = within(card).getByRole('button', { name: 'Favorite: Channel 1' });
    expect(heart.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(heart);
    expect(heart.getAttribute('aria-pressed')).toBe('true');
    expect(heart.getAttribute('aria-label')).toBe('Favorite: Channel 1');
    await waitFor(() => expect(asked<{ ref: ItemRef }>('favorites.toggle').map((a) => a.ref)).toEqual([refOf('c1')]));
    expect(recorded.playItem).toEqual([]);
  });

  it("has the channel's menu, by its button and by a right click", async () => {
    const card = await opened(1);
    fireEvent.click(within(card).getByRole('button', { name: 'More actions for Channel 1' }));
    const menu = await screen.findByRole('menu', { name: 'Channel 1' });
    fireEvent.keyDown(menu, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    fireEvent.contextMenu(within(card).getByTestId('open-live-card'), { clientX: 150, clientY: 60 });
    expect(await screen.findByRole('menu', { name: 'Channel 1' })).toBeTruthy();
  });

  it('of a locked channel names no programme and asks for none', async () => {
    handlers['parental.status'] = () => ({ enabled: true, mode: 'ask', autoAdult: false, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
    handlers['parental.locks'] = () => [{ sourceId: 'src1', contentType: 'live', kind: 'item', targetId: 'c1' }];
    const card = await opened(1);
    expect(card.textContent).toContain('Locked. Enter the PIN to see what is on.');
    expect(card.textContent).not.toContain('The long way home');
    expect(asked<{ ref: ItemRef }>('epg.programs').filter((a) => a.ref.itemId === 'c1')).toEqual([]);
  });
});
