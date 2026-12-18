/*
 * The Paramount+ entrance: a blue bloom opens from the centre of a night-navy screen, a beam of
 * light runs out to both edges under it, and the wordmark rises into place, all over in 960 ms.
 * The shapes and timing live in theme.css, inside the reduced-motion guard; this component lays
 * them out and ends on the outer fade's animationend.
 *
 * A timer backs that event up: on a busy machine animationend can arrive late, and the host cuts
 * anything still running at 1200 ms. The timer fires a little after the fade should have ended, so
 * the fade normally finishes first, and either way the look ends the entrance itself, well before
 * the host's limit.
 */

import { useEffect, useRef } from 'react';
import type { AnimationEvent } from 'react';

import { useReducedMotion } from '@/shell/theme';

import type { IdentProps } from '../../kit/theme';

/** Length of the outer fade in theme.css (`pp-ident-out`). */
export const PARAMOUNT_IDENT_MS = 960;
/**
 * The backstop: the fade's length plus room for the animation starting a few frames after mount
 * (measured at 40 to 70 ms in the gallery), still 120 ms short of the host's 1200.
 */
const BACKSTOP_MS = PARAMOUNT_IDENT_MS + 120;

export function ParamountIdent({ brand, onDone }: IdentProps) {
  const reduced = useReducedMotion();
  // The host may hand a new callback on each render; the timer must not restart because of it,
  // and the fade and the timer must not both report the end.
  const done = useRef(onDone);
  done.current = onDone;
  const ended = useRef(false);
  const finish = () => {
    if (ended.current) return;
    ended.current = true;
    done.current();
  };
  const finishRef = useRef(finish);
  finishRef.current = finish;

  useEffect(() => {
    if (reduced) {
      finishRef.current();
      return;
    }
    const timer = window.setTimeout(() => finishRef.current(), BACKSTOP_MS);
    return () => window.clearTimeout(timer);
  }, [reduced]);

  if (reduced) return null;
  const { Wordmark } = brand;
  const onEnd = (e: AnimationEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) finish();
  };
  return (
    <div className="pp-ident" data-ident="paramount-plus" onAnimationEnd={onEnd}>
      <span className="pp-ident-bloom" />
      <span className="pp-ident-beam" />
      <span className="pp-ident-mark">
        <Wordmark className="svc-wordmark" />
      </span>
    </div>
  );
}
