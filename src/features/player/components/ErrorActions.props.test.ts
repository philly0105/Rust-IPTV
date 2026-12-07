import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { ExternalRoute, StreamErrorClass } from '../errors';

import { errorActionIds, type ErrorActionContext } from './ErrorActions';

const CLASSES: StreamErrorClass[] = ['engineMissing', 'offline', 'auth', 'notFound', 'timeout', 'server', 'unsupported', 'network', 'media', 'crashed', 'generic', 'connectionLimit'];

const context: fc.Arbitrary<ErrorActionContext> = fc.record({
  cls: fc.constantFrom(...CLASSES),
  message: fc.constantFrom(undefined, 'HTTP 404', 'This channel is locked by parental controls'),
  live: fc.boolean(),
  hasMedia: fc.boolean(),
  external: fc.constantFrom<ExternalRoute>('app', 'link', 'none'),
  alternates: fc.boolean(),
  menu: fc.boolean(),
  zappable: fc.boolean(),
  refreshable: fc.boolean(),
  hasSource: fc.boolean(),
  rawTs: fc.boolean(),
  rawTsXtream: fc.boolean(),
  routed: fc.boolean(),
});

describe('errorActionIds props (9ae29e08: the compact mpv strip offered Other sources, which needs the options menu it does not have)', () => {
  it('without the options menu the actions are exactly those for a channel with no copies elsewhere; Other sources needs both', () => {
    const run = (c: ErrorActionContext) => {
      const ids = errorActionIds(c);
      if (!c.menu) expect(ids).toEqual(errorActionIds({ ...c, alternates: false }));
      if (ids.includes('otherSources')) expect(c.live && c.alternates && c.menu).toBe(true);
    };
    // The concrete case: a live channel with copies elsewhere fails in the mini player.
    run({ cls: 'generic', live: true, hasMedia: true, external: 'app', alternates: true, menu: false, zappable: true, refreshable: true, hasSource: true, rawTs: false, rawTsXtream: false, routed: true });
    fc.assert(fc.property(context, run), { numRuns: 500 });
  });
});
