/*
 * The Paramount+ entrance: a blue bloom opens from the centre of a night-navy screen, a beam of
 * light runs out to both edges under it, and the wordmark rises into place, all over in 1150 ms.
 * The shapes and timing live in theme.css, inside the reduced-motion guard; this component only
 * lays them out and reports the end of the outer fade. The host never mounts it under reduced
 * motion, and it ends it at 1200 ms anyway, so no timer is needed here.
 */

import type { AnimationEvent } from 'react';

import type { IdentProps } from '../../kit/theme';

export function ParamountIdent({ brand, onDone }: IdentProps) {
  const { Wordmark } = brand;
  const finish = (e: AnimationEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) onDone();
  };
  return (
    <div className="pp-ident" data-ident="paramount-plus" onAnimationEnd={finish}>
      <span className="pp-ident-bloom" />
      <span className="pp-ident-beam" />
      <span className="pp-ident-mark">
        <Wordmark className="svc-wordmark" />
      </span>
    </div>
  );
}
