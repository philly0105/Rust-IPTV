/**
 * The Netflix entrance: on black, a red thread drops through the centre, widens into a band the
 * size of the wordmark, then pulls away toward the inline end and leaves the red wordmark behind,
 * which settles and fades into the page. About 1100 ms, drawn from this look's own wordmark and
 * the brand red; not the service's animated logo, and silent.
 *
 * The choreography is CSS in theme.css (under the reduced-motion guard); this component only
 * lays out the parts and says when it is done. The host never mounts it under reduced motion,
 * and the timer checks again so a change mid-play ends it at once.
 */

import { useEffect, useRef } from 'react';

import { useReducedMotion } from '@/shell/theme';

import type { IdentProps } from '../../kit/theme';

/** Length of the whole piece; the fade-out ends here. */
export const NETFLIX_IDENT_MS = 1100;

export function NetflixIdent({ brand, onDone }: IdentProps) {
  const reduced = useReducedMotion();
  // The host passes a fresh callback on each render; the timer must not restart because of it.
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });

  useEffect(() => {
    if (reduced) {
      done.current();
      return;
    }
    const timer = window.setTimeout(() => done.current(), NETFLIX_IDENT_MS);
    return () => window.clearTimeout(timer);
  }, [reduced]);

  if (reduced) return null;
  const Wordmark = brand.Wordmark;
  return (
    <div data-nf-ident="">
      <div data-nf-ident="stage">
        <Wordmark className="nf-ident-mark" />
        <span data-nf-ident="band" />
      </div>
      <span data-nf-ident="glow" />
    </div>
  );
}
