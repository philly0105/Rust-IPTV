/*
 * Prime Video's entrance: the page dims to the look's midnight, a blue glow rises from below, the
 * lowercase wordmark settles in while a single blue rule draws out beneath it from the start
 * edge, and the whole card lifts away. About 1.1 s. It is an original composition in the look's
 * own colours and wordmark; nothing of the service's animated logo or sound.
 *
 * The keyframes live in theme.css inside the reduced-motion guard. The host never renders this
 * under reduced motion; the check here covers a setting flipped while it plays.
 */

import { useEffect, useRef } from 'react';

import { useReducedMotion } from '@/shell/theme';

import type { IdentProps } from '../../kit/theme';

/** Long enough for the last keyframe, inside the host's 1200 ms cap. */
export const PRIME_IDENT_MS = 1100;

export function PrimeVideoIdent({ brand, onDone }: IdentProps) {
  const reduced = useReducedMotion();
  // The host hands a fresh onDone on every render; the timer must start once, so read it late.
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    if (reduced) {
      done.current();
      return;
    }
    const timer = window.setTimeout(() => done.current(), PRIME_IDENT_MS);
    return () => window.clearTimeout(timer);
  }, [reduced]);

  if (reduced) return null;
  const { Wordmark } = brand;
  return (
    <div data-pv-ident="">
      <span data-pv-ident-glow="" />
      <span data-pv-ident-lockup="">
        <span data-pv-ident-mark="">
          <Wordmark className="svc-wordmark" />
        </span>
        <span data-pv-ident-rule="" />
      </span>
    </div>
  );
}
