import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { routeSourceId } from './railLinks';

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
