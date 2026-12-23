/** True when movement is off: the app's own switch (html[data-reduced-motion]) or the system's setting. */
export function motionOff(): boolean {
  if (typeof document === 'undefined') return true;
  if (document.documentElement.dataset['reducedMotion'] === 'true') return true;
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}
