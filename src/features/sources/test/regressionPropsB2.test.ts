import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { checkHttpUrl } from '../lib/validate';

const host = fc
  .tuple(fc.stringMatching(/^[a-z][a-z0-9]{1,9}$/), fc.constantFrom('com', 'tv', 'net'))
  .map(([name, tld]) => `${name}.${tld}`);
const port = fc.option(fc.integer({ min: 1024, max: 65535 }), { nil: undefined });
const path = fc.constantFrom('', '/get.php?username=u&password=p', '/a.m3u', '/live/list.m3u8');

describe('24bfb904: one-slash schemes', () => {
  // L4-settings-1: a scheme typed with one slash (`http:/host`) was prefixed with `http://`, so
  // the scheme became the host name and the source pointed at a host called "http".
  it('repairs http:/host to http://host in any case', () => {
    fc.assert(
      fc.property(fc.constantFrom('http', 'https', 'HTTP', 'Https'), host, port, path, (scheme, h, p, rest) => {
        const authority = p === undefined ? h : `${h}:${p}`;
        const out = checkHttpUrl(`${scheme}:/${authority}${rest}`);
        expect(out).toEqual({ ok: true, url: `${scheme.toLowerCase()}://${authority}${rest || '/'}` });
      }),
    );
  });

  it('refuses a mistyped one-slash scheme instead of using it as the host', () => {
    fc.assert(
      fc.property(fc.constantFrom('htp', 'htps', 'hhtp', 'ftp'), host, path, (scheme, h, rest) => {
        expect(checkHttpUrl(`${scheme}:/${h}${rest}`)).toEqual({ ok: false, error: 'errorUrlScheme' });
      }),
    );
  });

  it('keeps the concrete case from the fix', () => {
    expect(checkHttpUrl('http:/example.com/a.m3u')).toEqual({ ok: true, url: 'http://example.com/a.m3u' });
  });
});
