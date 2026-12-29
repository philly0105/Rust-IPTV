import { fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const playItem = vi.hoisted(() => vi.fn(async (_args: unknown) => undefined));
const queueSeriesFrom = vi.hoisted(() => vi.fn(async (_args: unknown) => undefined));
vi.mock('@/features/player', () => ({ playItem }));
vi.mock('@/features/vod/lib/episodeQueue', () => ({ queueSeriesFrom }));

const { playFromShell } = await import('../playFromShell');

const film = { ref: { sourceId: 's1', contentType: 'movie', itemId: 'm1' }, title: 'Heat', isLive: false, sourceKind: 'xtream' } as const;

let reached: string[] = [];
let under: HTMLElement;

beforeEach(() => {
  vi.useFakeTimers();
  playItem.mockClear();
  queueSeriesFrom.mockClear();
  reached = [];
  // What the pointer is over by the second click: a card still there, or the player that has opened.
  under = document.body.appendChild(document.createElement('div'));
  under.addEventListener('click', () => reached.push('click'));
  under.addEventListener('dblclick', () => reached.push('dblclick'));
});
afterEach(async () => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  under.remove();
  // A press not waited for is still loading the player: not past the end of the tests.
  await vi.dynamicImportSettled();
});

describe('playing from Home and the palette', () => {
  it('fills the window, unless told otherwise', async () => {
    await playFromShell(film);
    await playFromShell({ ...film, fill: false });
    expect(playItem.mock.calls.map(([a]) => (a as { fill: boolean }).fill)).toEqual([true, false]);
  });

  it('gives an episode the queue of its series, and a film none', async () => {
    const episode = { ...film, ref: { ...film.ref, contentType: 'series', itemId: 'x' }, episodeId: 'e2' } as const;
    await playFromShell(film);
    expect(queueSeriesFrom).not.toHaveBeenCalled();
    await playFromShell(episode);
    expect(queueSeriesFrom).toHaveBeenCalledWith(expect.objectContaining({ ref: episode.ref, episodeId: 'e2', title: 'Heat' }));
  });
});

describe('a double click on something that plays', () => {
  const second = () => {
    fireEvent.click(under, { detail: 2 });
    fireEvent.doubleClick(under, { detail: 2 });
  };

  it('is one press: its second click reaches neither the button again nor the player', () => {
    void playFromShell(film);
    second();
    expect(reached).toEqual([]);
  });

  it('leaves everything else alone: a press of its own, the keyboard, and any click later on', () => {
    void playFromShell(film);
    fireEvent.click(under, { detail: 1 });
    fireEvent.click(under, { detail: 0 });
    expect(reached).toEqual(['click', 'click']);
    vi.advanceTimersByTime(700);
    second();
    expect(reached).toEqual(['click', 'click', 'click', 'dblclick']);
  });

  it('ends its wait after the page is gone', () => {
    void playFromShell(film);
    vi.stubGlobal('window', undefined);
    try {
      expect(() => vi.advanceTimersByTime(700)).not.toThrow();
    } finally {
      vi.unstubAllGlobals();
    }
    second();
    expect(reached).toEqual(['click', 'dblclick']);
  });

  it('a second press starts the wait anew', () => {
    void playFromShell(film);
    vi.advanceTimersByTime(500);
    void playFromShell(film);
    vi.advanceTimersByTime(500);
    second();
    expect(reached).toEqual([]);
    vi.advanceTimersByTime(200);
    second();
    expect(reached).toEqual(['click', 'dblclick']);
  });
});
