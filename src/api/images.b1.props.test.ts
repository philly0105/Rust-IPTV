/**
 * Property test for the image fallback chain (hardening run, bugs-rust-1).
 *
 * dbdb1929: a sized cache request answers 504 after 4 s while its fetch goes on, and the chain
 * then tried only the original, which can't load in some setups (mixed content, a host that wants
 * the source's headers). The picture fell back to initials for 5 minutes although the cache had
 * it a second later. Every cacheable source must be followed by a second try of its cache URL.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { imageAttempts, imageUrl, isImageCacheUrl } from '@/api/images';

const host = fc.stringMatching(/^[a-z]{1,8}\.example$/);
const remote = fc
  .tuple(fc.constantFrom('http', 'https'), host, fc.stringMatching(/^[a-z0-9]{1,8}\.(png|jpg)$/))
  .map(([scheme, h, file]) => `${scheme}://${h}/${file}`);
const source = fc.oneof(remote, fc.constantFrom(undefined, null, '', '  ', 'poster.jpg', 'data:image/png;base64,AA=='));

describe('imageAttempts', () => {
  it('tries every remote source as cache, original, then cache again with retry=1', () => {
    fc.assert(
      fc.property(fc.array(source, { maxLength: 4 }), fc.option(fc.stringMatching(/^[a-z0-9]{1,6}$/), { nil: undefined }), (sources, sourceId) => {
        const urls = imageAttempts(sources, sourceId).map((a) => a.url);
        expect(new Set(urls).size).toBe(urls.length);
        for (const s of sources) {
          const original = s?.trim();
          if (!original) continue;
          const cached = imageUrl(original, sourceId)!;
          if (!isImageCacheUrl(cached)) {
            expect(urls).toContain(original);
            continue;
          }
          const first = urls.indexOf(cached);
          const plain = urls.indexOf(original);
          const again = urls.indexOf(`${cached}&retry=1`);
          expect(first, `${original} cache`).toBeGreaterThanOrEqual(0);
          expect(again, `${original} retry`).toBeGreaterThan(plain);
          expect(plain).toBeGreaterThan(first);
        }
      }),
      { numRuns: 200 },
    );
  });

  it('gives the case from the fix its retry', () => {
    const logo = 'http://slow.example/logo.png';
    const cached = imageUrl(logo, 's1');
    expect(imageAttempts([logo], 's1').map((a) => a.url)).toEqual([cached, logo, `${cached}&retry=1`]);
  });
});
