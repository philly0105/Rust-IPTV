/*
 * The Discovery+ entrance: on the graphite page a blue-to-violet glow swells from the centre, the
 * lowercase wordmark rises into it, its plus turns a quarter into place, and the whole layer
 * fades to show the page. About 0.95 s. An original composition from the look's own wordmark and
 * colours; nothing of the service's animated logo or its globe.
 *
 * The keyframes live in theme.css under the reduced-motion guard. The host never renders an
 * entrance under reduced motion, and if the animations do not run at all the timer still ends it.
 */

import { useEffect, useRef } from 'react';

import type { IdentProps } from '../../kit/theme';

/**
 * The fade-out ends here. The host cuts it off at 1200 ms, and a busy first frame can delay this
 * timer by close to 200 ms, so it ends well short of the limit.
 */
const IDENT_MS = 950;

export function DiscoveryPlusIdent({ brand, onDone }: IdentProps) {
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    const timer = window.setTimeout(() => done.current(), IDENT_MS);
    return () => window.clearTimeout(timer);
  }, []);

  const Wordmark = brand.Wordmark;
  return (
    <div data-dp-ident="">
      <div data-dp-ident-glow="" />
      <div data-dp-ident-mark="">
        <Wordmark />
      </div>
    </div>
  );
}
