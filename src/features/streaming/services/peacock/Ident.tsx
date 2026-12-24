/*
 * The Peacock entrance: on black, six thin bands in the brand's colours sweep across one after
 * another, fold together into one short rule, and the lowercase wordmark rises off it before the
 * layer fades. About a second from first frame to last. The motion lives in theme.css under the
 * reduced-motion guard; this component only lays out the parts and says when it is done.
 */

import { useEffect, useRef, type CSSProperties } from 'react';

import { useReducedMotion } from '@/shell/theme';

import type { IdentProps } from '../../kit/theme';

/** Yellow, orange, red, violet, blue, green: the brand's colours in spectrum order. */
const BANDS = ['#fccc12', '#ff6a08', '#f5003a', '#8a5cf0', '#00a1df', '#00ab49'] as const;

/** The fade ends at 1040 ms; a frame of slack, still inside the host's 1200 ms cap. */
const DONE_MS = 1060;

export function PeacockIdent({ brand, onDone }: IdentProps) {
  const reduced = useReducedMotion();
  // The host hands a new callback on each render; holding it in a ref keeps the timer from
  // restarting, so the animation still ends on time.
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  }, [onDone]);

  useEffect(() => {
    if (reduced) {
      done.current();
      return;
    }
    const timer = window.setTimeout(() => done.current(), DONE_MS);
    return () => window.clearTimeout(timer);
  }, [reduced]);

  if (reduced) return null;
  const Wordmark = brand.Wordmark;
  return (
    <div data-pk-ident="">
      <div data-pk-ident-stage="">
        <div data-pk-ident-mark="">
          <Wordmark />
        </div>
        <div data-pk-ident-bands="">
          {BANDS.map((color, i) => (
            <span key={color} data-pk-ident-band="" style={{ '--pk-i': i, '--pk-c': color } as CSSProperties} />
          ))}
          <span data-pk-ident-rule="" />
        </div>
      </div>
    </div>
  );
}
