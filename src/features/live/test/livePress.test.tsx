/**
 * What a press on a channel does, on a card, a line and the top of the page. One press opens one
 * stream: a second one counts against the connections the provider allows.
 */
import { act, cleanup, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Settings } from '@/api/types';

import { HOUR, MINUTE } from '../lib/epgTime';
import { playCatchup } from '../lib/playback';
import { answers, group, handlers, refOf } from './core';
import { recorded, usePlayerStore } from './fakes';
import { installDomStubs, makeChannel, program, settings } from './harness';
import { channelAt, forgetLive, openLive } from './page';

vi.mock('@/api/transport', async () => (await import('./core')).transport);
vi.mock('@/api/events', async () => (await import('./core')).events);
vi.mock('@/shell', async () => await import('./fakes'));
vi.mock('@/features/player', async () => await import('./fakes'));

const CHANNELS = Array.from({ length: 8 }, (_, i) => makeChannel(i));
/** As long as a second click is taken for a part of the first press, and a little more. */
const APART_MS = 650;

function start(layout: 'cards' | 'list', patch: Partial<Settings> = {}) {
  localStorage.setItem('live.layout', layout);
  answers(CHANNELS, [group('g1', 'News', CHANNELS.length)], settings(patch));
  openLive();
  return waitFor(() => {
    expect(channelAt(3)?.textContent).toContain('Channel 3');
    return channelAt(3)!;
  });
}

/** Two clicks as a browser reports them. */
function doubleClick(el: Element) {
  fireEvent.click(el, { detail: 1 });
  fireEvent.click(el, { detail: 2 });
  fireEvent.dblClick(el, { detail: 2 });
}
const rest = (ms = 50) => act(() => new Promise<void>((done) => setTimeout(done, ms)));
const played = () => recorded.playItem.map((p) => (p as { ref: { itemId: string } }).ref.itemId);

vi.setConfig({ testTimeout: 15_000 });
beforeAll(() => {
  installDomStubs();
  configure({ asyncUtilTimeout: 5000 });
});
beforeEach(() => {
  forgetLive();
  usePlayerStore.setState({ source: undefined, zapContext: undefined });
  recorded.playItem.length = 0;
  recorded.playSource.length = 0;
});
afterEach(async () => {
  cleanup();
  // The next test's clicks are presses of their own.
  await rest(APART_MS);
});

describe.each(['cards', 'list'] as const)('a channel in the %s', (layout) => {
  it('plays with one click, over the whole window, and once for a double click', async () => {
    const channel = await start(layout);
    doubleClick(channel);
    await rest();
    expect(recorded.playItem).toEqual([expect.objectContaining({ ref: refOf('c3'), title: 'Channel 3', isLive: true, sourceKind: 'xtream', fill: true })]);
    // A press of its own, later, plays again.
    await rest(APART_MS);
    fireEvent.click(channelAt(4)!, { detail: 1 });
    await waitFor(() => expect(played()).toEqual(['c3', 'c4']));
  });

  it('where a double click is what plays, one click only moves the cursor there', async () => {
    const channel = await start(layout, { openStreamOnDoubleClick: true });
    fireEvent.click(channel, { detail: 1 });
    await waitFor(() => expect(channel.tabIndex).toBe(0));
    await rest();
    expect(played()).toEqual([]);
    doubleClick(channel);
    await rest();
    expect(played()).toEqual(['c3']);
    // The keyboard has no double press.
    channelAt(5)!.focus();
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    await waitFor(() => expect(played()).toEqual(['c3', 'c5']));
  });

  it('plays once for an Enter that is held', async () => {
    (await start(layout)).focus();
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    fireEvent.keyDown(document.activeElement!, { key: 'Enter', repeat: true });
    fireEvent.keyDown(document.activeElement!, { key: 'Enter', repeat: true });
    await rest();
    expect(played()).toEqual(['c3']);
  });
});

describe('Watch live and Start over at the top of the page', () => {
  it('open one stream each for a double click', async () => {
    const now = Date.now();
    await start('list');
    cleanup();
    forgetLive();
    handlers['epg.nowNext'] = () => ({ 'src1|live|c0': { now: program('Midday Report', now - 10 * MINUTE, now + HOUR) } });
    handlers['xtream.catchupUrl'] = () => ({ url: 'http://x/archive', kind: 'mpegts', title: '', isLive: false, isRadio: false });
    openLive();
    const top = await screen.findByTestId('live-hero');
    doubleClick(within(top).getByTestId('live-hero-watch'));
    await rest(APART_MS);
    expect(played()).toEqual(['c0']);
    doubleClick(within(top).getByTestId('live-hero-restart'));
    await rest(APART_MS);
    expect(recorded.playSource).toHaveLength(1);
  });

  it('and so does a programme of the archive, wherever it is pressed', async () => {
    await start('list');
    handlers['xtream.catchupUrl'] = () => ({ url: 'http://x/archive', kind: 'mpegts', title: '', isLive: false, isRadio: false });
    const now = Date.now();
    const watch = document.body.appendChild(document.createElement('button'));
    watch.addEventListener('click', () => void playCatchup(CHANNELS[0]!, 'xtream', program('Yesterday', now - 3 * HOUR, now - 2 * HOUR)));
    doubleClick(watch);
    await rest();
    expect(recorded.playSource).toHaveLength(1);
    watch.remove();
  });
});
