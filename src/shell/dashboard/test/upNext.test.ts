import { describe, expect, it } from 'vitest';

import { itemKey, type EpgProgram, type FavoriteEntry, type ItemRef, type PlaybackPosition } from '@/api/types';

import { favoriteItems, halfItems, takingTurns, UP_NEXT_HALF, UP_NEXT_LIVE } from '../upNext';

const movie = (id: string): ItemRef => ({ sourceId: 's1', contentType: 'movie', itemId: id });
const live = (id: string): ItemRef => ({ sourceId: 's1', contentType: 'live', itemId: id });
const half = (ref: ItemRef, over: Partial<PlaybackPosition> = {}): PlaybackPosition => ({ ref, positionSeconds: 600, durationSeconds: 6000, updatedAt: '2026-10-12T00:00:00Z', watched: false, ...over });
const favorite = (id: string): FavoriteEntry => ({ ref: live(id), addedAt: '2026-10-01T00:00:00Z', position: 0, snapshot: { title: id, contentType: 'live' } });
const programme: EpgProgram = { channelId: 'n', title: 'Noon Bulletin', start: '2026-10-12T11:30:00Z', end: '2026-10-12T12:30:00Z' };

describe('what is up next', () => {
  it('takes turns, a title first, then the rest of the longer list', () => {
    expect(takingTurns(['a', 'b'], [1, 2, 3, 4])).toEqual(['a', 1, 'b', 2, 3, 4]);
    expect(takingTurns(['a', 'b', 'c'], [1])).toEqual(['a', 1, 'b', 'c']);
    expect(takingTurns([], [1, 2])).toEqual([1, 2]);
    expect(takingTurns(['a'], [])).toEqual(['a']);
    expect(takingTurns([], [])).toEqual([]);
  });

  it('leaves out what fills the window, a title and a channel alike, and moves the rest up', () => {
    const titles = [half(movie('m1')), half(movie('m2'))];
    expect(halfItems(titles, itemKey(movie('m1'))).map((h) => h.position.ref.itemId)).toEqual(['m2']);
    expect(halfItems(titles, null).map((h) => h.position.ref.itemId)).toEqual(['m1', 'm2']);
    const channels = [favorite('c1'), favorite('c2')];
    expect(favoriteItems(channels, itemKey(live('c1')), undefined).map((f) => f.entry.ref.itemId)).toEqual(['c2']);
    // Two episodes of the series on top are both that series.
    const show: ItemRef = { sourceId: 's1', contentType: 'series', itemId: 'v1' };
    expect(halfItems([half(show, { episodeId: 'e1' }), half(show, { episodeId: 'e2' })], itemKey(show))).toEqual([]);
  });

  it('shows a few of each, so neither is far along the row, counted after the one on top went', () => {
    const titles = Array.from({ length: 20 }, (_, i) => half(movie(`m${i}`)));
    const channels = Array.from({ length: 20 }, (_, i) => favorite(`c${i}`));
    expect(halfItems(titles, itemKey(movie('m0')))).toHaveLength(UP_NEXT_HALF);
    expect(favoriteItems(channels, itemKey(live('c0')), undefined)).toHaveLength(UP_NEXT_LIVE);
  });

  it('gives every card a key of its own: a series by its episode', () => {
    const show: ItemRef = { sourceId: 's1', contentType: 'series', itemId: 'v1' };
    const keys = halfItems([half(show, { episodeId: 'e1' }), half(show, { episodeId: 'e2' }), half(show)], null).map((h) => h.key);
    expect(new Set(keys).size).toBe(3);
  });

  it('brings along what a favorite airs, and says nothing before the guide has answered', () => {
    const airing = new Map([[itemKey(live('c1')), programme]]);
    expect(favoriteItems([favorite('c1'), favorite('c2')], null, airing).map((f) => f.programme)).toEqual([programme, undefined]);
    expect(favoriteItems([favorite('c1')], null, undefined)[0]!.programme).toBeUndefined();
  });
});
