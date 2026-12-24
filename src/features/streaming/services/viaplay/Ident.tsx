/*
 * Viaplay's entrance: on the blue-violet floor a magenta glow blooms, the white wordmark rises into
 * it, the i's dot pops in, and the brand gradient sweeps through the letters from the start edge
 * while a thin gradient rule draws out beneath. Then the whole layer fades. About 960 ms, built
 * from this look's own wordmark outlines and colours; it borrows nothing from the service's
 * animated logo or its play symbol.
 *
 * The keyframes live in theme.css inside the reduced-motion guard. The host never renders an
 * entrance under reduced motion; the check here only keeps the timer honest if it ever did.
 */

import { useEffect, useId } from 'react';

import { useReducedMotion } from '@/shell/theme';

import type { IdentProps } from '../../kit/theme';
import { VIAPLAY_GRADIENT_END, VIAPLAY_GRADIENT_START, WORDMARK_DOT, WORDMARK_LETTERS, WORDMARK_VIEWBOX } from './brand';

/**
 * When the fade-out has finished (200 ms from 760 ms). It ends well clear of the host's 1200 ms
 * limit, so a late timer on a busy machine still lets the look end the entrance itself.
 */
export const VIAPLAY_IDENT_MS = 960;

/** The wordmark's width in its own units, from the viewBox. */
const WIDTH = 324.6;
const HEIGHT = 95.2;
/** The sweep's soft leading edge, as a share of its width. */
const EDGE = 0.22;

export function ViaplayIdent({ onDone }: IdentProps) {
  const reduced = useReducedMotion();
  const uid = useId().replace(/:/g, '');
  const clip = `vp-ident-clip-${uid}`;
  const sweep = `vp-ident-sweep-${uid}`;
  const dot = `vp-ident-dot-${uid}`;

  useEffect(() => {
    if (reduced) {
      onDone();
      return;
    }
    const timer = window.setTimeout(onDone, VIAPLAY_IDENT_MS);
    return () => window.clearTimeout(timer);
  }, [onDone, reduced]);

  if (reduced) return null;

  const span = WIDTH / (1 - EDGE);
  return (
    <div data-vp-ident="">
      <div data-vp-ident-glow="" />
      <svg data-vp-ident-mark="" viewBox={WORDMARK_VIEWBOX} fill="currentColor" aria-hidden focusable="false">
        <defs>
          <clipPath id={clip}>
            <path d={WORDMARK_LETTERS} />
            <circle cx={WORDMARK_DOT.cx} cy={WORDMARK_DOT.cy} r={WORDMARK_DOT.r} />
          </clipPath>
          <linearGradient id={sweep} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor={VIAPLAY_GRADIENT_START} />
            <stop offset={1 - EDGE - 0.04} stopColor={VIAPLAY_GRADIENT_END} />
            <stop offset={1 - EDGE * 0.45} stopColor="#ffd1dc" stopOpacity="0.9" />
            <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={dot} x1="0" y1="1" x2="1" y2="0">
            <stop offset="0" stopColor={VIAPLAY_GRADIENT_START} />
            <stop offset="1" stopColor={VIAPLAY_GRADIENT_END} />
          </linearGradient>
        </defs>
        <path d={WORDMARK_LETTERS} />
        <g clipPath={`url(#${clip})`}>
          <rect data-vp-ident-sweep="" x="0" y="-4" width={span} height={HEIGHT + 8} fill={`url(#${sweep})`} />
        </g>
        <circle data-vp-ident-dot="" cx={WORDMARK_DOT.cx} cy={WORDMARK_DOT.cy} r={WORDMARK_DOT.r} fill={`url(#${dot})`} />
      </svg>
      <div data-vp-ident-line="" />
    </div>
  );
}
