import { useLayoutEffect, useRef, useState } from 'react';

import { cn } from '../cn';
import { pushHeroTarget } from '../stage';

/** Less of the hero than this on screen, and the picture goes back to the strip. */
const MIN_SHARE = 0.3;

const MELT = {
  /** Into the page at its foot, as the still it stands in for. */
  still: 'melt',
  /** At its top as well: a live picture starts right under the bar. */
  tv: 'melt-tv',
  /** A picture in a frame of its own. */
  none: '',
} as const;

/**
 * The slot in a page's hero for the picture that plays (src/shell/Hero.tsx loads it when the page is
 * about that item; the guide has a small one for a channel the page is not about). The dock moves the
 * player in while enough of the slot is on screen, with nothing over it: the strip keeps the controls.
 */
export default function HeroStage({ melt }: { melt: keyof typeof MELT }) {
  const ref = useRef<HTMLDivElement>(null);
  const [onScreen, setOnScreen] = useState(true);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => {
      const last = entries.at(-1);
      if (last) setOnScreen(last.intersectionRatio >= MIN_SHARE);
    }, { threshold: [0, MIN_SHARE, 0.6] });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  // A layout effect, as PlayerStage's: its cleanup moves the player out before React drops the slot.
  useLayoutEffect(() => {
    const el = ref.current;
    return el && onScreen ? pushHeroTarget(el) : undefined;
  }, [onScreen]);
  return <div ref={ref} data-hero-stage="" className={cn('absolute inset-0 overflow-hidden', MELT[melt])} />;
}
