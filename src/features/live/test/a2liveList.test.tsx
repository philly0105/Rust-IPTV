/** Where the keyboard comes into a list of Live: on the channel that plays, unless it was moved on from there. */
import { act, cleanup, configure, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { queryClient } from '@/api/query';

import { writeLayout } from '../page/layout';
import { answers, group, handlers, refOf, serve } from './core';
import { usePlayerStore } from './fakes';
import { installDomStubs, makeChannel, settings } from './harness';
import { channelAt, forgetLive, goTo, openLive } from './page';

vi.mock('@/api/transport', async () => (await import('./core')).transport);
vi.mock('@/api/events', async () => (await import('./core')).events);
vi.mock('@/shell', async () => await import('./fakes'));
vi.mock('@/features/player', async () => await import('./fakes'));

const CHANNELS = Array.from({ length: 12 }, (_, i) => makeChannel(i));
const LIST = '/s/src1/live/g1';
const play = (i: number) =>
  act(() => usePlayerStore.setState({ source: { url: '', kind: 'hls', title: `Channel ${i}`, ref: refOf(`c${i}`), isLive: true, isRadio: false } }));
const cursor = () => screen.getByTestId('channel-list').querySelector('[data-row-index][tabindex="0"]')?.getAttribute('data-row-index');
const listed = () => waitFor(() => expect(channelAt(0)).toBeTruthy());
/** `by` channels down, as the keyboard goes. */
function down(by: number) {
  for (let i = 0; i < by; i++) {
    const line = screen.getByTestId('channel-list').querySelector<HTMLElement>('[data-row-index][tabindex="0"]')!;
    act(() => line.focus());
    fireEvent.keyDown(line, { key: 'ArrowDown' });
  }
}
async function awayAndBack(meanwhile?: () => void) {
  goTo('/elsewhere');
  await screen.findByText('Another page');
  meanwhile?.();
  goTo(LIST);
  await listed();
}

vi.setConfig({ testTimeout: 15_000 });
beforeAll(() => {
  installDomStubs();
  configure({ asyncUtilTimeout: 5000 });
});
beforeEach(() => {
  forgetLive();
  writeLayout('list');
  usePlayerStore.setState({ source: undefined, zapContext: undefined });
  answers(CHANNELS, [group('g1', 'News', CHANNELS.length)], settings());
});
afterEach(cleanup);

describe('a list opened while a channel plays', () => {
  it('has its cursor on that channel when it was started elsewhere, not where it was left before', async () => {
    openLive(LIST);
    await listed();
    down(2);
    expect(cursor()).toBe('2');
    await awayAndBack(() => play(7));
    await waitFor(() => expect(cursor()).toBe('7'));
  });

  it('keeps the place it was left at while the same channel plays on', async () => {
    play(7);
    openLive(LIST);
    await listed();
    await waitFor(() => expect(cursor()).toBe('7'));
    down(2);
    expect(cursor()).toBe('9');
    await awayAndBack();
    expect(cursor()).toBe('9');
  });
});

describe('a line that has the focus and goes away', () => {
  /** The last channel is gone from the source, and the list hears of it. */
  const drop = async () => {
    handlers['catalog.channels'] = serve(CHANNELS.slice(0, -1));
    await act(() => queryClient.invalidateQueries());
    await waitFor(() => expect(channelAt(11)).toBeNull());
  };

  it('hands it to the channel that is last now', async () => {
    openLive(LIST);
    await listed();
    act(() => channelAt(11)!.focus());
    await drop();
    await waitFor(() => expect(document.activeElement).toBe(channelAt(10)));
  });

  it('does not pull it back when it had gone to the page before that', async () => {
    openLive(LIST);
    await listed();
    act(() => channelAt(11)!.focus());
    act(() => channelAt(11)!.blur());
    await drop();
    expect(document.activeElement).toBe(document.body);
  });
});
