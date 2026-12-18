/*
 * The Disney+ entrance: "first star". The navy sky fades up, a scatter of stars wakes one after
 * another, a thin band of light opens along the horizon, and the wordmark rises out of a soft
 * focus while a glint crosses its letters. Then the sky lets go of the page. About 920 ms.
 *
 * It ends on the sky's own animationend. A timer at 1000 ms backs that up, so a dropped or late
 * animation event on a busy frame still ends it before the host's 1200 ms limit.
 *
 * It is an original composition in the look's own colours and the wordmark's outlines: no arc,
 * no castle, nothing taken from the service's animated logo or its sound. The motion lives in
 * theme.css under the reduced-motion guard, and the component draws nothing when motion is
 * reduced, so the host's own check is not the only one.
 */

import { useCallback, useEffect, useId, useRef, type AnimationEvent, type CSSProperties } from 'react';

import { useReducedMotion } from '@/shell/theme';

import type { IdentProps } from '../../kit/theme';
import { WORDMARK_PATH, WORDMARK_VIEWBOX } from './brand';

/** Star positions (percent of the screen), sizes (px at a 15 px root) and wake order. */
const STARS: readonly { x: number; y: number; r: number; d: number }[] = [
  { x: 18, y: 28, r: 3, d: 40 },
  { x: 31, y: 16, r: 2, d: 130 },
  { x: 44, y: 34, r: 2, d: 210 },
  { x: 57, y: 20, r: 4, d: 80 },
  { x: 69, y: 30, r: 2, d: 170 },
  { x: 82, y: 22, r: 3, d: 250 },
  { x: 12, y: 62, r: 2, d: 290 },
  { x: 26, y: 72, r: 3, d: 150 },
  { x: 74, y: 70, r: 2, d: 100 },
  { x: 88, y: 60, r: 3, d: 230 },
  { x: 50, y: 78, r: 2, d: 320 },
  { x: 38, y: 64, r: 2, d: 270 },
  { x: 63, y: 58, r: 2, d: 190 },
  { x: 7, y: 40, r: 2, d: 140 },
  { x: 94, y: 42, r: 2, d: 70 },
];

/** Ends the entrance even if the sky's animationend never arrives; the sky itself runs 920 ms. */
const BACKSTOP_MS = 1000;

export function DisneyPlusIdent({ onDone }: IdentProps) {
  const reduced = useReducedMotion();
  // SVG references want a plain name; useId may carry colons.
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const clipId = `dp-ident-clip-${uid}`;
  const glintId = `dp-ident-glint-${uid}`;
  const done = useRef(false);

  const finishOnce = useCallback(() => {
    if (done.current) return;
    done.current = true;
    onDone();
  }, [onDone]);

  useEffect(() => {
    if (reduced) {
      finishOnce();
      return;
    }
    const timer = window.setTimeout(finishOnce, BACKSTOP_MS);
    return () => window.clearTimeout(timer);
  }, [reduced, finishOnce]);

  if (reduced) return null;

  const finish = (event: AnimationEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) finishOnce();
  };

  return (
    <div className="dp-ident" onAnimationEnd={finish}>
      <div className="dp-ident-sky">
        {STARS.map((s, i) => (
          <span
            key={i}
            className="dp-ident-star"
            style={
              {
                insetInlineStart: `${s.x}%`,
                top: `${s.y}%`,
                '--dp-star': `calc(${s.r}rem / 15)`,
                animationDelay: `${s.d}ms`,
              } as CSSProperties
            }
          />
        ))}
      </div>
      <div className="dp-ident-stage">
        <svg className="dp-ident-mark" viewBox={WORDMARK_VIEWBOX} fill="currentColor" aria-hidden focusable="false">
          <defs>
            <clipPath id={clipId}>
              <path d={WORDMARK_PATH} />
            </clipPath>
            <linearGradient id={glintId} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stopColor="#bdf3ff" stopOpacity="0" />
              <stop offset="0.5" stopColor="#ffffff" stopOpacity="0.95" />
              <stop offset="1" stopColor="#bdf3ff" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={WORDMARK_PATH} />
          <g clipPath={`url(#${clipId})`}>
            <rect className="dp-ident-glint" x="-90" y="-10" width="80" height="112" fill={`url(#${glintId})`} />
          </g>
        </svg>
        <span className="dp-ident-horizon" />
      </div>
    </div>
  );
}
