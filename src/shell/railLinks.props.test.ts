import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { railLinkIds, routeSourceId, sourceHomePath } from './railLinks';

describe('routeSourceId props (354cf684: F-ARCHIVE-RAIL, the catch-up archive belonged to no source)', () => {
  it("reads the source of its catch-up archive as it reads a source's own pages", () => {
    const run = (sourceId: string, itemId: string) => {
      const enc = encodeURIComponent(sourceId);
      expect(routeSourceId(`/live/archive/${enc}/${encodeURIComponent(itemId)}`)).toBe(sourceId);
      expect(routeSourceId(`/s/${enc}/live`)).toBe(sourceId);
    };
    run('a', 'ch1');
    fc.assert(fc.property(fc.string({ minLength: 1, maxLength: 16 }), fc.string({ minLength: 1, maxLength: 16 }), run));
  });
});

const count = fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 5000 }));
const PATH_OF = { channelCount: 'live', movieCount: 'movies', seriesCount: 'series', radioCount: 'radio' } as const;

describe('sourceHomePath props (00650d65: F-VOD-ONLY-SOURCE, a source with no live channels opened an empty Live TV page)', () => {
  it('opens live channels when there are any, else a section that holds something', () => {
    const run = (id: string, counts: { channelCount: number; movieCount: number; seriesCount: number; radioCount: number }) => {
      const path = sourceHomePath({ id, ...counts });
      const base = `/s/${encodeURIComponent(id)}/`;
      expect(path.startsWith(base)).toBe(true);
      const section = path.slice(base.length);
      if (counts.channelCount > 0) expect(section).toBe('live');
      else if (Object.values(counts).some((c) => c > 0)) {
        const opened = Object.entries(PATH_OF).find(([, s]) => s === section)?.[0] as keyof typeof counts | undefined;
        expect(opened && counts[opened]).toBeGreaterThan(0);
      }
    };
    // The concrete case: a movies-only Xtream account.
    run('a b', { channelCount: 0, movieCount: 12, seriesCount: 0, radioCount: 0 });
    fc.assert(fc.property(fc.string({ minLength: 1, maxLength: 10 }), fc.record({ channelCount: count, movieCount: count, seriesCount: count, radioCount: count }), run));
  });
});

describe('railLinkIds props (00650d65: F-RAIL-COUNTS, imported Xtream sources linked to empty Radio, Movies and Series pages)', () => {
  it('once imported, an Xtream source links Radio, Movies and Series only when they hold something; Stalker keeps Movies and Series', () => {
    const run = (kind: 'xtream' | 'stalker', counts: { movieCount: number; seriesCount: number; radioCount: number }) => {
      const ids = railLinkIds({ kind, lastRefreshAt: '2026-10-19T10:00:00Z', ...counts });
      expect(ids.includes('radio')).toBe(counts.radioCount > 0);
      expect(ids.includes('movies')).toBe(kind === 'stalker' || counts.movieCount > 0);
      expect(ids.includes('series')).toBe(kind === 'stalker' || counts.seriesCount > 0);
      expect(ids).toEqual(expect.arrayContaining(['live', 'favorites', 'recent']));
      // Not imported yet: the zeros are no answer, every link shows.
      expect(railLinkIds({ kind, ...counts })).toEqual(['live', 'radio', 'movies', 'series', 'favorites', 'recent']);
    };
    run('xtream', { movieCount: 0, seriesCount: 0, radioCount: 0 });
    fc.assert(fc.property(fc.constantFrom('xtream' as const, 'stalker' as const), fc.record({ movieCount: count, seriesCount: count, radioCount: count }), run));
  });
});
