import { useLayoutEffect, useRef, useState } from 'react';

import { cn } from '../cn';
import { pushHeroTarget } from '../stage';

/** Less of the hero than this on screen, and the picture goes back to the strip. */
const MIN_SHARE = 0.3;

/**
 * The slot in a page's hero for the picture that plays (src/shell/Hero.tsx loads it when the page is
 * about that item). The dock moves the player in while enough of the slot is on screen, with nothing
 * over it: the strip keeps the controls. It melts into the page at its foot like the still it stands
 * in for.
 */
export default function HeroStage({ live }: { live: boolean }) {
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
  return <div ref={ref} data-hero-stage="" className={cn('absolute inset-0 overflow-hidden', live ? 'melt-tv' : 'melt')} />;
}
