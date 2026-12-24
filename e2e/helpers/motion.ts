import type { Page } from '@playwright/test';

/**
 * Notes everything that is animated for longer than a blink, on every page from the next one on. (With
 * reduced motion the app's own rule makes each animation and transition 0.01 ms long.)
 */
export async function noteMotion(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const noted = new Set<string>();
    (window as unknown as { __motion: Set<string> }).__motion = noted;
    setInterval(() => {
      for (const a of document.getAnimations()) {
        if (a.playState !== 'running' || !(a.effect instanceof KeyframeEffect) || Number(a.effect.getComputedTiming().duration) <= 1) continue;
        const what = a instanceof CSSAnimation ? a.animationName : a instanceof CSSTransition ? `the ${a.transitionProperty}` : 'an animation';
        noted.add(`${what} of [${a.effect.target?.closest('[data-testid]')?.getAttribute('data-testid') ?? ''}] .${String(a.effect.target?.getAttribute('class')).slice(0, 60)}`);
      }
    }, 30);
  });
}

/** What has moved on this page so far, and forgets it. */
export function motionNoted(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const noted = (window as unknown as { __motion: Set<string> }).__motion;
    const all = [...noted];
    noted.clear();
    return all;
  });
}
