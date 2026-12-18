/*
 * The HBO Max entrance: on black, a violet-blue light rises from below while the wordmark comes up
 * in graphite, a band of white light sweeps across the heavy capitals and leaves the whole mark lit,
 * then everything dims away. About 1.1 s, drawn from the look's own wordmark and colours; the
 * keyframes live in theme.css under the reduced-motion guard.
 */

import { useEffect, useRef } from 'react';

import { useReducedMotion } from '@/shell/theme';

import type { IdentProps } from '../../kit/theme';

/** The whole sequence; the keyframes in theme.css are timed to it. */
const IDENT_MS = 1100;

export function HboMaxIdent({ brand, onDone }: IdentProps) {
  const reduced = useReducedMotion();
  const Wordmark = brand.Wordmark;
  // The host hands a fresh callback each render; the timer must not restart with it.
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  }, [onDone]);

  useEffect(() => {
    if (reduced) {
      done.current();
      return;
    }
    const timer = window.setTimeout(() => done.current(), IDENT_MS);
    return () => window.clearTimeout(timer);
  }, [reduced]);

  if (reduced) return null;
  return (
    <div className="hbo-ident">
      <div className="hbo-ident-bloom" />
      <div className="hbo-ident-mark">
        <Wordmark className="hbo-ident-base" />
        <Wordmark className="hbo-ident-sweep" />
        <Wordmark className="hbo-ident-lit" />
      </div>
    </div>
  );
}
