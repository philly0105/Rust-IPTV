import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { PlayerSource } from '@/api/types';

import { adoptsLoad, handoverOf, takeAdoption } from './handover';
import { useMediaStore } from './media';
import { usePlayerStore } from './store';

const film: PlayerSource = { url: 'http://h/1.mkv', kind: 'direct', title: 'Film', isLive: false, isRadio: false, ref: { sourceId: 's', contentType: 'movie', itemId: '1' } } as PlayerSource;
const player = usePlayerStore.getState();
const media = useMediaStore.getState();

beforeEach(() => {
  sessionStorage.clear();
  usePlayerStore.setState({ source: film, mode: 'embedded-mpv', status: 'playing', positionSeconds: 30, durationSeconds: 900, isWindowFilled: true, isFullscreen: false, queue: [film] });
});
afterEach(() => {
  usePlayerStore.setState(player, true);
  useMediaStore.setState(media, true);
});

describe('handing the video to the shell', () => {
  it('gives a film its position, its watch log entry and a wake before the end', () => {
    const h = handoverOf('k')!;
    expect(h.play).toMatchObject({ filled: true, wakeAt: 780, position: { ref: film.ref, durationSeconds: 900 }, stats: { title: 'Film' } });
    expect(h.adopt).toMatchObject({ key: 'k', filled: true, fullscreen: false, queue: [film] });
  });

  it('keeps no position for live', () => {
    usePlayerStore.setState({ source: { ...film, isLive: true, ref: { ...film.ref!, contentType: 'live' } }, durationSeconds: undefined });
    const { play } = handoverOf('k')!;
    expect(play.position).toBeUndefined();
    expect(play.wakeAt).toBeUndefined();
  });

  it.each([
    ['nothing loaded', () => undefined, null],
    ['paused', () => usePlayerStore.setState({ status: 'paused' }), 'k'],
    ['the built-in player', () => usePlayerStore.setState({ mode: 'inline' }), 'k'],
    ['close to the end', () => usePlayerStore.setState({ positionSeconds: 800 }), 'k'],
    ['a panel open', () => useMediaStore.setState({ panel: 'more' }), 'k'],
    ['another speed', () => useMediaStore.setState({ rate: 1.5 }), 'k'],
  ])('stays with %s', (_what, set, key) => {
    set();
    expect(handoverOf(key)).toBeNull();
  });
});

describe('taking the video over', () => {
  it('skips the load once, for the item mpv still plays', () => {
    sessionStorage.setItem('player.adopt', JSON.stringify({ key: 'k', filled: true, fullscreen: false, queue: [] }));
    expect(takeAdoption()?.filled).toBe(true);
    expect(adoptsLoad('k', true)).toBe(true);
    expect(adoptsLoad('k', true)).toBe(false);
    expect(takeAdoption()).toBeNull();
  });

  it('loads when mpv has gone meanwhile', () => {
    sessionStorage.setItem('player.adopt', JSON.stringify({ key: 'k', filled: true, fullscreen: false, queue: [] }));
    takeAdoption();
    expect(adoptsLoad('k', false)).toBe(false);
  });
});
