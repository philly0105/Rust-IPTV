/*
 * The Showtime entrance: on a black screen a thin red bar snaps across, opens into a broad red
 * band, the wordmark is uncovered inside it from the start edge, and the band slides off toward
 * the inline end like a reel running out of frame. About 1050 ms in all.
 *
 * Every movement is a CSS animation in theme.css, under the reduced-motion guard. The host never
 * mounts this with motion reduced; the check here keeps the timer honest if it ever does.
 */

import { useEffect, useRef } from 'react';

import { useReducedMotion } from '@/shell/theme';

import type { IdentProps } from '../../kit/theme';

/** When the band has left the screen. theme.css times its keyframes to the same total. */
const IDENT_MS = 1050;

export function ShowtimeIdent({ brand, onDone }: IdentProps) {
  const reduced = useReducedMotion();
  // The host hands a fresh callback on each render; the timer must not restart because of it.
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  }, [onDone]);

  useEffect(() => {
    const timer = window.setTimeout(() => done.current(), reduced ? 0 : IDENT_MS);
    return () => window.clearTimeout(timer);
  }, [reduced]);

  if (reduced) return null;
  const { Wordmark } = brand;
  return (
    <div data-sho-ident="root">
      <div data-sho-ident="band">
        <div data-sho-ident="mark">
          <Wordmark />
        </div>
      </div>
      <div data-sho-ident="bar" />
    </div>
  );
}
