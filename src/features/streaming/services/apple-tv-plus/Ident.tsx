/*
 * The Apple TV+ entrance: a dark room before the lights come up. A soft white bloom opens behind
 * the centre, the "tv+" letters surface out of focus and settle from a slight overscale, a band of
 * light glances across them the way a focused tile catches a highlight, and the whole layer lifts
 * away to the page. IDENT_MS long, drawn from the look's own wordmark and colours; the motion
 * lives in theme.css under the reduced-motion guard.
 */

import { useEffect, useRef, type ReactElement } from 'react';

import { useReducedMotion } from '@/shell/theme';

import type { IdentProps } from '../../kit/theme';

/** Matches the room's animation in theme.css; the host cuts any entrance off at 1200 ms. */
const IDENT_MS = 1100;

export function AppleIdent({ brand, onDone }: IdentProps): ReactElement | null {
  const reduced = useReducedMotion();
  const done = useRef(onDone);
  done.current = onDone;

  // A timer rather than animationend: it ends on time even when the tab is in the background
  // and no frame runs. Under reduced motion there is nothing to wait for.
  useEffect(() => {
    if (reduced) {
      done.current();
      return;
    }
    const timer = window.setTimeout(() => done.current(), IDENT_MS);
    return () => window.clearTimeout(timer);
  }, [reduced]);

  if (reduced) return null;

  const Mark = brand.Wordmark;
  return (
    <div data-atv="ident">
      <div data-atv="ident-bloom" />
      <div data-atv="ident-mark">
        <Mark className="svc-wordmark" />
      </div>
    </div>
  );
}
