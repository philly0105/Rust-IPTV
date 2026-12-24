/**
 * Crunchyroll's entrance: a slanted orange band cuts across the screen from the start edge, the
 * wordmark is struck out of it in black, and the band carries on off the far edge to uncover the
 * tab. Just under a second, so the band's own end lands well before the host's 1200 ms limit
 * even on a slow first frame. An original composition in the look's own colour and wordmark; it borrows
 * nothing from the service's animated logo.
 *
 * The host renders it only when motion is allowed and ends it after 1200 ms at the latest; the
 * animation itself reports done when the band's exit finishes.
 */

import type { IdentProps } from '../../kit';

export function CrunchyrollIdent({ brand, onDone }: IdentProps) {
  const { Wordmark } = brand;
  return (
    <div data-cr-ident="">
      <div data-cr-ident-band="" onAnimationEnd={(e) => e.animationName === 'cr-ident-band' && onDone()}>
        <span data-cr-ident-mark="">
          <Wordmark />
        </span>
      </div>
      <span data-cr-ident-sliver="" />
    </div>
  );
}
