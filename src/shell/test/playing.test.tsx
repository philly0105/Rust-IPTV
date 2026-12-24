/**
 * What plays, for the pages (src/shell/playing.ts), and how the player keeps it in step
 * (src/features/player/playing.ts): pages hear which item it is and whether its picture can go into
 * their hero, not every tick of its position, and reading it does not load the player.
 */

import { act, cleanup, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ItemRef } from '@/api/types';

vi.mock('@/api/transport', async (orig) => ({ ...(await orig<typeof import('@/api/transport')>()), rpc: async () => null, rpcRaw: async () => null, isDesktop: false }));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined, onConnectionState: () => () => undefined }));

const { bindPlaying, pictureMoves } = await import('@/features/player/playing');
const { usePlayerStore } = await import('@/features/player/store');
const { playingId, playsHere, useIsPlaying, usePlaying, usePlayingChannel } = await import('../playing');

const NEWS: ItemRef = { sourceId: 's1', contentType: 'live', itemId: '7' };
const FILM: ItemRef = { sourceId: 's1', contentType: 'movie', itemId: '9' };
type Source = NonNullable<ReturnType<typeof usePlayerStore.getState>['source']>;
const source = (ref: ItemRef | undefined, over: Partial<Source> = {}): Source =>
  ({ url: 'http://x.test/1', kind: 'hls', title: 'Harbor News', isLive: ref?.contentType === 'live', isRadio: false, ...(ref ? { ref } : {}), ...over }) as Source;

let unbind: () => void = () => undefined;
beforeEach(() => {
  usePlayerStore.setState({ source: undefined, status: 'idle', mode: 'inline' });
  usePlaying.setState({ item: null, movable: false, inHero: false });
});
afterEach(() => {
  unbind();
  unbind = () => undefined;
  cleanup();
});

describe('the player says what plays', () => {
  it('the channel, the film or the episode, from its first moment until it stops', () => {
    unbind = bindPlaying();
    expect(usePlaying.getState().item).toBeNull();
    usePlayerStore.setState({ source: source(NEWS), status: 'loading' });
    expect(usePlaying.getState()).toMatchObject({ item: { ref: NEWS, isLive: true, title: 'Harbor News' }, movable: true });
    usePlayerStore.setState({ source: source({ ...FILM, contentType: 'series' }, { episodeId: 'e3', isLive: false }), status: 'playing' });
    expect(usePlaying.getState().item).toMatchObject({ episodeId: 'e3', isLive: false });
    usePlayerStore.setState({ status: 'idle' });
    expect(usePlaying.getState()).toMatchObject({ item: null, movable: false });
  });

  it('which past programme of a channel, and how long that is where the archive ends with it', () => {
    unbind = bindPlaying();
    const past = { isLive: false, catchupProgramStart: '2026-10-11T18:00:00.000Z', subtitle: 'Last Night at Eight' };
    usePlayerStore.setState({ source: source(NEWS, { ...past, durationSeconds: 5400 }), status: 'playing' });
    const first = usePlaying.getState().item;
    expect(first).toEqual({ ref: NEWS, isLive: false, title: 'Harbor News', archive: { title: 'Last Night at Eight', start: '2026-10-11T18:00:00.000Z', end: '2026-10-11T19:30:00.000Z' } });
    // One that runs on into what followed says how long the programme was.
    usePlayerStore.setState({ source: source(NEWS, { ...past, catchupProgramSeconds: 5400 }) });
    expect(usePlaying.getState().item).toBe(first);
    usePlayerStore.setState({ source: source(NEWS, past) });
    expect(usePlaying.getState().item?.archive).toEqual({ title: 'Last Night at Eight', start: '2026-10-11T18:00:00.000Z' });
    // Another programme of the same channel is something else that plays.
    const ids = [playingId(first)];
    usePlayerStore.setState({ source: source(NEWS, { ...past, catchupProgramStart: '2026-10-11T19:30:00.000Z' }) });
    ids.push(playingId(usePlaying.getState().item));
    usePlayerStore.setState({ source: source(NEWS) });
    ids.push(playingId(usePlaying.getState().item));
    expect(new Set(ids).size).toBe(3);
    expect(playingId(null)).toBeNull();
  });

  it('a file of the computer\'s, which is no item of the app, is nothing the pages know', () => {
    unbind = bindPlaying();
    usePlayerStore.setState({ source: source(undefined), status: 'playing' });
    expect(usePlaying.getState().item).toBeNull();
  });

  it('only a picture in the built-in player can go into a hero', () => {
    const s = source(NEWS);
    expect(pictureMoves({ source: s, mode: 'inline', status: 'playing' })).toBe(true);
    expect(pictureMoves({ source: s, mode: 'inline', status: 'paused' })).toBe(true);
    expect(pictureMoves({ source: { ...s, isRadio: true }, mode: 'inline', status: 'playing' })).toBe(false);
    expect(pictureMoves({ source: s, mode: 'embedded-mpv', status: 'playing' })).toBe(false);
    expect(pictureMoves({ source: s, mode: 'external', status: 'playing' })).toBe(false);
    expect(pictureMoves({ source: s, mode: 'inline', status: 'error' })).toBe(false);
    expect(pictureMoves({ source: undefined, mode: 'inline', status: 'playing' })).toBe(false);
  });

  it('says when it plays in another app or could not be played: then its picture cannot have the window', () => {
    unbind = bindPlaying();
    usePlayerStore.setState({ source: source(NEWS), status: 'playing' });
    expect(playsHere(usePlaying.getState().item)).toBe(true);
    usePlayerStore.setState({ status: 'paused' });
    expect(playsHere(usePlaying.getState().item)).toBe(true);
    usePlayerStore.setState({ status: 'error' });
    expect(usePlaying.getState().item).toMatchObject({ ref: NEWS, failed: true });
    expect(playsHere(usePlaying.getState().item)).toBe(false);
    usePlayerStore.setState({ status: 'playing', mode: 'external' });
    expect(usePlaying.getState().item).toMatchObject({ ref: NEWS, elsewhere: true });
    expect(playsHere(usePlaying.getState().item)).toBe(false);
    expect(playsHere(null)).toBe(false);
  });

  it('says of a station, which has no picture for the window, whether it is on pause', () => {
    unbind = bindPlaying();
    const JAZZ: ItemRef = { sourceId: 's1', contentType: 'radio', itemId: '3' };
    usePlayerStore.setState({ source: source(JAZZ, { isLive: true, isRadio: true }), mode: 'radio', status: 'loading' });
    expect(usePlaying.getState().item).toMatchObject({ ref: JAZZ, station: 'on' });
    usePlayerStore.setState({ status: 'paused' });
    expect(usePlaying.getState().item).toMatchObject({ station: 'paused' });
    usePlayerStore.setState({ status: 'playing' });
    expect(usePlaying.getState().item).toMatchObject({ station: 'on' });
    usePlayerStore.setState({ source: source(NEWS), mode: 'inline' });
    expect(usePlaying.getState().item).not.toHaveProperty('station');
  });

  it('is quiet while it only plays on, and through a pause', () => {
    unbind = bindPlaying();
    usePlayerStore.setState({ source: source(NEWS), status: 'playing' });
    const heard = vi.fn();
    const stop = usePlaying.subscribe(heard);
    for (let i = 0; i < 20; i++) usePlayerStore.setState({ positionSeconds: i });
    usePlayerStore.setState({ status: 'paused' });
    usePlayerStore.setState({ status: 'playing' });
    // The same item again, as a new object: a stream that was asked for once more.
    usePlayerStore.setState({ source: source(NEWS) });
    expect(heard).not.toHaveBeenCalled();
    stop();
  });

  it('gone with the player, so no page waits for a picture nobody holds', () => {
    const stop = bindPlaying();
    usePlayerStore.setState({ source: source(NEWS), status: 'playing' });
    usePlaying.setState({ inHero: true });
    stop();
    expect(usePlaying.getState()).toEqual({ item: null, movable: false, inHero: false });
  });
});

describe('a page asks', () => {
  function Probe() {
    const channel = usePlayingChannel();
    return (
      <p>
        {String(channel)} {String(useIsPlaying(NEWS, true))} {String(useIsPlaying(NEWS))} {String(useIsPlaying(null))}
      </p>
    );
  }

  it('whether it is this one that plays, and which channel is on air', () => {
    render(<Probe />);
    expect(screen.getByText('null false false false')).toBeTruthy();
    act(() => usePlaying.setState({ item: { ref: NEWS, isLive: true, title: 'Harbor News' } }));
    const key = `${NEWS.sourceId}`;
    expect(screen.getByText(/ true true false$/).textContent).toContain(key);
    // An archive of the channel is not the channel on air.
    act(() => usePlaying.setState({ item: { ref: NEWS, isLive: false, title: 'Harbor News' } }));
    expect(screen.getByText('null false true false')).toBeTruthy();
    act(() => usePlaying.setState({ item: { ref: FILM, isLive: false, title: 'Fathom' } }));
    expect(screen.getByText('null false false false')).toBeTruthy();
    // In another app it is still the channel on air, but not one this window could show.
    act(() => usePlaying.setState({ item: { ref: NEWS, isLive: true, title: 'Harbor News', elsewhere: true } }));
    expect(screen.getByText(/7 false false false$/)).toBeTruthy();
  });

  it('without loading the player', () => {
    const imports = readFileSync(resolve('src/shell/playing.ts'), 'utf8').match(/from '[^']+'/g);
    expect(imports).toEqual(["from 'zustand'", "from '@/api/types'"]);
  });
});
