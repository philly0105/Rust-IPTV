import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';

import type { PlayerSource } from '@/api/types';

import { expandPath, noteStageShown, pushStageTarget } from './stage';

/** Pages a stage can sit on: '/x/<segment>' with a query now and then. */
const pagePath = fc
  .tuple(fc.stringMatching(/^[a-z0-9-]{1,12}$/), fc.option(fc.stringMatching(/^[a-z0-9]{1,6}$/), { nil: undefined }))
  .map(([seg, q]) => `/p/${seg}${q ? `?q=${q}` : ''}`);
const id = fc.string({ minLength: 1, maxLength: 12 });

let pops: (() => void)[] = [];
afterEach(() => {
  for (const pop of pops.reverse()) pop();
  pops = [];
  window.history.replaceState(null, '', '/');
});

/** A page with a <PlayerStage /> at `path`. */
function stageOn(path: string): void {
  window.history.replaceState(null, '', path);
  pops.push(pushStageTarget(document.createElement('div')));
}

let n = 0;
/** A URL no earlier run noted, so each run starts from a clean "first page". */
const freshUrl = (): string => `file:///rec-${++n}.ts`;

describe('expandPath props (f129c2ca: Expand opened the last stage page, not the playing title)', () => {
  it("a movie or an episode opens its own detail page whatever pages showed a stage before", () => {
    const run = (sourceId: string, itemId: string, contentType: 'movie' | 'series', pages: string[], otherUrl: string) => {
      for (const p of pages) {
        stageOn(p);
        noteStageShown(otherUrl);
      }
      const src: PlayerSource = { url: freshUrl(), kind: 'direct', title: 'T', isLive: false, isRadio: false, ref: { sourceId, contentType, itemId } };
      expect(expandPath(src, { sourceId })).toBe(`/s/${encodeURIComponent(sourceId)}/${contentType}/${encodeURIComponent(itemId)}`);
    };
    // The concrete case from the fix: Harbor Nine (31) resumed from Home after The Copper Meridian's page.
    run('A', '31', 'movie', ['/s/A/movie/20000'], 'http://h/m20000.mp4');
    fc.assert(
      fc.property(id, id, fc.constantFrom('movie' as const, 'series' as const), fc.array(pagePath, { minLength: 1, maxLength: 4 }), (s, i, t, pages) => {
        run(s, i, t, pages, freshUrl());
      }),
    );
  });

  it("catch-up (a live ref played as a recording) opens its channel's archive page", () => {
    fc.assert(
      fc.property(id, id, fc.array(pagePath, { minLength: 1, maxLength: 3 }), (sourceId, itemId, pages) => {
        const src: PlayerSource = { url: freshUrl(), kind: 'hls', title: 'T', isLive: false, isRadio: false, ref: { sourceId, contentType: 'live', itemId } };
        for (const p of pages) {
          stageOn(p);
          noteStageShown(src.url);
        }
        expect(expandPath(src, { sourceId })).toBe(`/live/archive/${encodeURIComponent(sourceId)}/${encodeURIComponent(itemId)}`);
      }),
    );
  });
});

describe('noteStageShown props (908cb3b3: a later stage took the place of the first one)', () => {
  it('a stream with no ref goes back to the first page that showed it, not a stage it moved into later', () => {
    const run = (pages: string[]) => {
      const file: PlayerSource = { url: freshUrl(), kind: 'file', title: 'Recording', isLive: false, isRadio: false };
      for (const p of pages) {
        stageOn(p);
        noteStageShown(file.url);
      }
      expect(expandPath(file, undefined)).toBe(pages[0]);
    };
    // The concrete case: a recording on its page, then in the picture at the top of the guide.
    run(['/my-videos/3', '/epg']);
    fc.assert(fc.property(fc.array(pagePath, { minLength: 1, maxLength: 5 }), run));
  });
});
