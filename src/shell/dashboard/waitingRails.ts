/**
 * Rows of Home that draw their cards only once they are on screen or about to be. A key can move the
 * focus further than that in one step, so before Tab or an arrow does its work the row on either side
 * of the focus is drawn, and before the browser's own search (F3) all of them are.
 */

import { flushSync } from 'react-dom';

import { observeNear } from './nearView';

const waiting = new Map<Element, () => void>();

/** Without an IntersectionObserver (jsdom, very old engines) nothing would say when: every row draws at once. */
export const canWait = () => typeof IntersectionObserver === 'function';

function drawBeside(from: Element | null): void {
  const rails = [...document.querySelectorAll('[data-dash-rail], [data-dash-grid]')];
  // The row the focus is in, or the last one before it.
  const at = from ? rails.findLastIndex((r) => r.contains(from) || !!(r.compareDocumentPosition(from) & Node.DOCUMENT_POSITION_FOLLOWING)) : -1;
  for (const dir of [1, -1]) {
    // A row with no cards at all (an error, still loading) is passed by, as focusAdjacentRail does.
    for (let i = at + dir; i >= 0 && i < rails.length; i += dir) {
      const draw = waiting.get(rails[i]!);
      draw?.();
      if (draw || rails[i]!.querySelector('[data-rail-card], [data-now-tile]')) break;
    }
  }
  if (at >= 0) waiting.get(rails[at]!)?.();
}

function onKey(e: KeyboardEvent): void {
  // Ctrl+F is the app's search, which leaves the page.
  const find = e.key === 'F3';
  if (!find && e.key !== 'Tab' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  flushSync(() => {
    if (find) for (const draw of [...waiting.values()]) draw();
    else drawBeside(document.activeElement);
  });
}

/** Calls `draw` once `rail` is near the window, or before a key that may lead into it. Returns the cancel function. */
export function waitForNear(rail: Element, draw: () => void): () => void {
  if (waiting.size === 0) window.addEventListener('keydown', onKey, true);
  waiting.set(rail, draw);
  const stop = observeNear(rail, (near) => near && draw());
  return () => {
    stop();
    waiting.delete(rail);
    if (waiting.size === 0) window.removeEventListener('keydown', onKey, true);
  };
}
