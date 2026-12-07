/**
 * A title or channel without artwork is drawn in one tint from its name, the same on every page. Live's
 * monograms (still drawn from `monogramFill` by the player's zap banner, its channel panel and
 * multi-view) once had their own recipe of eight hues, so ESPN was purple there and teal on Home and in
 * Favorites, which draw the kit's poster tile.
 */
import { cleanup, render } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';

import { Poster, SourceMonogram } from '@/ui';

import { ChannelLogo } from '../components/ChannelLogo';
import { monogramFill } from './monogram';

afterEach(cleanup);

/** The deep fill a tile is drawn in (`--tint-dark`, set by tintVars). */
const darkFill = (el: Element | null) => (el as HTMLElement | null)?.style.getPropertyValue('--tint-dark');

const name = fc.oneof(
  fc.string({ minLength: 1, maxLength: 24 }).filter((s) => s.trim() !== ''),
  fc.constantFrom('ESPN', 'US| ESPN HD', 'BBC One', 'Das Erste', 'Al Jazeera'),
);

describe('one tint per name (property)', () => {
  it('Live monograms, the player and multi-view, posters and source monograms draw a name in the same fill', () => {
    fc.assert(
      fc.property(name, (n) => {
        const poster = render(<Poster alt={n} kind="live" />).container.querySelector('[data-poster-fallback]');
        const logo = render(<ChannelLogo name={n} />).container.querySelector('[style*="--tint-dark"]');
        const source = render(<SourceMonogram name={n} />).container.querySelector('[style*="--tint-dark"]');
        const fill = darkFill(poster);
        expect(fill, n).toMatch(/^linear-gradient/);
        expect(darkFill(logo), n).toBe(fill);
        expect(darkFill(source), n).toBe(fill);
        // The player's and multi-view's monograms set it as their background.
        const plain = document.createElement('div');
        plain.style.setProperty('--tint-dark', monogramFill(n));
        expect(darkFill(plain), n).toBe(fill);
        cleanup();
      }),
      { examples: [['ESPN']] },
    );
  });
});
