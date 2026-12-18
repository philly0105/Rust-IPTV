/**
 * Hulu's entrance: the screen comes up in the brand's black-to-slate gradient, a green bar sweeps
 * across and leaves the wordmark behind it, a white rule draws under the mark, and the card lifts
 * away, all inside 1100 ms. The keyframes live in theme.css under the reduced-motion guard; this
 * component only lays the pieces out and says when it is done.
 */

import { useEffect, useRef } from 'react';

import { useReducedMotion } from '@/shell/theme';

import type { IdentProps } from '../../kit/theme';

/** The length of the whole sequence; the host's own ceiling is 1200 ms. */
export const HULU_IDENT_MS = 1100;

export function HuluIdent({ brand, onDone }: IdentProps) {
  const reduced = useReducedMotion();
  // The host may hand a new callback on each render; the timer must not restart because of it.
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    if (reduced) {
      done.current();
      return;
    }
    const timer = window.setTimeout(() => done.current(), HULU_IDENT_MS);
    return () => window.clearTimeout(timer);
  }, [reduced]);

  if (reduced) return null;
  const { Wordmark } = brand;
  return (
    <div className="hulu-ident" data-testid="hulu-ident">
      <div className="hulu-ident-reveal">
        <div className="hulu-ident-mark">
          <Wordmark className="svc-wordmark" />
          <span className="hulu-ident-rule" />
        </div>
      </div>
      <span className="hulu-ident-bar" />
    </div>
  );
}
