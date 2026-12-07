import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { deepLinkToPath } from './effects';

const host = fc.stringMatching(/^[a-z][a-z0-9-]{0,10}\.[a-z]{2,4}$/);
const pathPart = fc.stringMatching(/^[A-Za-z0-9._-]{0,12}$/);

describe('deepLinkToPath props (354cf684: F-DEEPLINKS, add links lost their kind and let any scheme through)', () => {
  it('an add link to an http(s) address keeps the address and the kind', () => {
    const run = (scheme: string, h: string, p: string, kind: 'm3u' | 'xtream' | 'stalker') => {
      const url = `${scheme}://${h}/${p}`;
      const path = deepLinkToPath(`iptv://add?url=${encodeURIComponent(url)}&kind=${kind}`);
      expect(path).not.toBeNull();
      const [pathname, query] = path!.split('?');
      const params = new URLSearchParams(query);
      expect(pathname).toBe('/sources');
      expect(params.get('add')).toBe(url);
      expect(params.get('kind')).toBe(kind);
    };
    run('http', 'example.com', 'get.php', 'xtream');
    fc.assert(fc.property(fc.constantFrom('http', 'https'), host, pathPart, fc.constantFrom('m3u' as const, 'xtream' as const, 'stalker' as const), run));
  });

  it('an add link to anything but http(s) opens nothing with that address', () => {
    const run = (target: string) => {
      const path = deepLinkToPath(`iptv://add?url=${encodeURIComponent(target)}`);
      if (path === null) return;
      expect(new URLSearchParams(path.split('?')[1]).get('add') ?? '').not.toBe(target);
    };
    run('javascript:alert(1)');
    fc.assert(
      fc.property(
        fc.constantFrom('javascript:', 'file:///', 'ftp://', 'data:text/html,', 'vbscript:', 'chrome://'),
        fc.stringMatching(/^[A-Za-z0-9/._()-]{1,20}$/),
        (scheme, rest) => run(`${scheme}${rest}`),
      ),
    );
  });
});
