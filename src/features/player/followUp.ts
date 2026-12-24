/**
 * The rest of the press that started playback. A press on Watch, Play or a card fills the window
 * with the picture (`PlayItemArgs.fill`), under the pointer and with focus in the player, before the
 * second click of a double click or the repeats of a held Enter arrive. Those are still about the
 * card: the player must not take them for pause or full screen.
 */

/**
 * Windows' default double-click time: long enough for the second click, short enough not to eat a
 * press meant for the player.
 */
export const FOLLOW_UP_MS = 500;

let until = 0;
let stopListening: (() => void) | null = null;

/** True while a click may be the second of a double click on the card. The native video window asks: its clicks are no DOM events. */
export function followUpPending(): boolean {
  return Date.now() < until;
}

/**
 * Drops what is left of the press that is filling the window now. `slowest` is the longest a double
 * click may take: past {@link FOLLOW_UP_MS} only a click the system counts as a second one is
 * dropped. Capture on the window runs before React's own listeners.
 */
export function dropFollowUps(slowest: number): void {
  stopListening?.();
  // Kept for the timer: a test environment can be gone by the time it fires.
  const win = window;
  until = Date.now() + FOLLOW_UP_MS;
  const drop = (e: Event): void => {
    e.stopPropagation();
    e.preventDefault();
  };
  const onClick = (e: MouseEvent): void => {
    if (followUpPending() || e.detail > 1) drop(e);
    // It counts from one again: a press of its own, and so is all that follows it.
    else endClicks();
  };
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Enter' && e.repeat) drop(e);
    else endKeys();
  };
  const endClicks = (): void => {
    clearTimeout(timer);
    win.removeEventListener('click', onClick, true);
    win.removeEventListener('dblclick', drop, true);
  };
  const endKeys = (): void => {
    win.removeEventListener('keydown', onKeyDown, true);
    win.removeEventListener('keyup', endKeys, true);
  };
  win.addEventListener('click', onClick, true);
  win.addEventListener('dblclick', drop, true);
  win.addEventListener('keydown', onKeyDown, true);
  win.addEventListener('keyup', endKeys, true);
  const timer = setTimeout(endClicks, slowest);
  stopListening = () => {
    stopListening = null;
    until = 0;
    endClicks();
    endKeys();
  };
}

/** Testing only: nothing is waited for any more. */
export function __forgetFollowUpsForTests(): void {
  stopListening?.();
}
