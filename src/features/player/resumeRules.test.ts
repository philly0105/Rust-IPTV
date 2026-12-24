import { describe, expect, it } from 'vitest';

import { isPastEnd, isWatchedReplay } from './resumeRules';

describe('when something counts as finished', () => {
  it('from 95 % of its length on; never while the length is not known', () => {
    expect(isPastEnd(5_699, 6_000)).toBe(false);
    expect(isPastEnd(5_700, 6_000)).toBe(true);
    expect(isPastEnd(99_999, undefined)).toBe(false);
    expect(isPastEnd(99_999, 0)).toBe(false);
  });
});

describe('a watched film played again', () => {
  const at = (positionSeconds: number, over: object = {}) => isWatchedReplay({ positionSeconds, durationSeconds: 6_000, watched: true, ...over });

  it('has a place to go on from between 5 % and 95 % of it', () => {
    expect([0, 299, 300, 3_000, 5_699, 5_700, 6_000].map((s) => at(s))).toEqual([false, false, true, true, true, false, false]);
  });

  it('only a film that was watched, of a known length', () => {
    expect(at(3_000, { watched: false })).toBe(false);
    expect(at(3_000, { watched: undefined })).toBe(false);
    expect(at(3_000, { durationSeconds: undefined })).toBe(false);
    expect(at(3_000, { durationSeconds: 0 })).toBe(false);
  });

  it('never an episode: a watched one is finished', () => {
    expect(at(3_000, { episodeId: 'e1' })).toBe(false);
    expect(at(3_000, { ref: { sourceId: 's1', contentType: 'series', itemId: 'x' } })).toBe(false);
    expect(at(3_000, { ref: { sourceId: 's1', contentType: 'movie', itemId: 'x' } })).toBe(true);
  });
});
