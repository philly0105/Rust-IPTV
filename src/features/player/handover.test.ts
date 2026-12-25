import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { PlayerSource } from '@/api/types';

import { adoptsLoad, handoverOf, takeAdoption } from './handover';
import { __resetHistoryForTests, useHistoryStore } from './history';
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

  it('gives a channel its list and the ones watched before it, for zapping without the page', () => {
    __resetHistoryForTests();
    const one = { ...film, title: 'One', isLive: true, ref: { ...film.ref!, contentType: 'live' as const } };
    const two = { ...one, title: 'Two', ref: { ...one.ref, itemId: '2' } };
    usePlayerStore.setState({ source: one, durationSeconds: undefined });
    usePlayerStore.setState({ source: two, zapContext: { sourceId: 's', listId: 'l' } });
    const { play, adopt } = handoverOf('k')!;
    expect(play.zap).toMatchObject({ ref: two.ref, context: { listId: 'l' } });
    expect(play.zap?.history.map((e) => e.title)).toEqual(['Two', 'One']);
    expect(adopt.history).toEqual(play.zap?.history);
  });

  it('leaves radio and films to the page', () => {
    expect(handoverOf('k')!.play.zap).toBeUndefined();
    usePlayerStore.setState({ source: { ...film, isLive: true, isRadio: true, ref: { ...film.ref!, contentType: 'radio' } }, durationSeconds: undefined });
    expect(handoverOf('k')!.play.zap).toBeUndefined();
  });

  it.each([
    ['nothing loaded', () => undefined, null],
    ['paused', () => usePlayerStore.setState({ status: 'paused' }), 'k'],
    ['the built-in player', () => usePlayerStore.setState({ mode: 'inline' }), 'k'],
    ['catch-up', () => usePlayerStore.setState({ source: { ...film, catchupProgramStart: '2026-01-01T09:00:00Z' } }), 'k'],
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

  it('leaves a channel the shell just tuned to open, and knows the ones before it', () => {
    const history = [{ key: 's|live|2', ref: { sourceId: 's', contentType: 'live', itemId: '2' }, title: 'Two', isRadio: false }];
    sessionStorage.setItem('player.adopt', JSON.stringify({ key: 'k', filled: true, fullscreen: false, queue: [], loading: true, history }));
    takeAdoption();
    expect(adoptsLoad('k', false)).toBe(true);
    expect(useHistoryStore.getState().entries).toEqual(history);
  });

  it('loads when mpv has gone meanwhile', () => {
    sessionStorage.setItem('player.adopt', JSON.stringify({ key: 'k', filled: true, fullscreen: false, queue: [] }));
    takeAdoption();
    expect(adoptsLoad('k', false)).toBe(false);
  });
});
