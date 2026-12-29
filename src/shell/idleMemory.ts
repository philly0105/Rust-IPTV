/**
 * Tells the desktop shell when nobody uses the page (Rust `page_idle`, memory.rs), which then asks
 * WebView2 to give back the memory it can: about half of what the app holds on a page someone reads
 * or has left open. The first movement of the pointer or key press ends it.
 */

import { isDesktop } from '@/api/transport';

/** How long without any input counts as idle. */
export const IDLE_AFTER_MS = 10_000;
/**
 * How often the shell hears it again while it lasts: what still runs on an idle page (the hero's next
 * picture, a refresh, a garbage collection) brings memory back.
 */
export const IDLE_AGAIN_MS = 30_000;

const INPUTS = ['pointermove', 'pointerdown', 'wheel', 'keydown', 'touchstart'] as const;

/** Playback needs its memory at hand, input or not: the player (its resume record), multi-view, a trailer (a frame), any other media. */
function playing(): boolean {
  if (sessionStorage.getItem('player.resume') !== null) return true;
  if (window.location.pathname.startsWith('/multiview') || document.querySelector('iframe')) return true;
  return [...document.querySelectorAll<HTMLMediaElement>('video, audio')].some((m) => !m.paused);
}

/** Watches for input. Returns an unsubscribe function. */
export function bindIdleMemory(): () => void {
  if (!isDesktop) return () => {};
  let usedAt = performance.now();
  let idle = false;
  let timer = 0;
  const tell = (): void => {
    void import('@tauri-apps/api/core').then(({ invoke }) => invoke('page_idle', { idle })).catch((err: unknown) => console.debug('[memory] page_idle', err));
  };
  // One timer that looks when the last input was, rather than one started anew by every movement.
  const check = (): void => {
    const left = usedAt + IDLE_AFTER_MS - performance.now();
    if (left > 0 || playing()) {
      // Something started to play without input, on the phone remote say.
      if (idle) {
        idle = false;
        tell();
      }
      timer = window.setTimeout(check, left > 0 ? left : IDLE_AFTER_MS);
      return;
    }
    idle = true;
    tell();
    timer = window.setTimeout(check, IDLE_AGAIN_MS);
  };
  const used = (): void => {
    usedAt = performance.now();
    if (!idle) return;
    idle = false;
    tell();
    window.clearTimeout(timer);
    timer = window.setTimeout(check, IDLE_AFTER_MS);
  };
  for (const type of INPUTS) window.addEventListener(type, used, { capture: true, passive: true });
  timer = window.setTimeout(check, IDLE_AFTER_MS);
  return () => {
    window.clearTimeout(timer);
    for (const type of INPUTS) window.removeEventListener(type, used, true);
  };
}
