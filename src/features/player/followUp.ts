/**
 * The rest of a press whose control is gone. A press on Watch, Play or a card fills the window with
 * the picture (`PlayItemArgs.fill`), and one on the player's own Full window, Back or Channels puts
 * something else under the pointer, before the second click of a double click or the repeats of a
 * held Enter arrive. Those are still about what was pressed: whatever stands there now must not
 * take them for a press of its own.
 */

/**
 * Windows' default double-click time: long enough for the second click, short enough not to eat a
 * press meant for the player.
 */
export const FOLLOW_UP_MS = 500;

let until = 0;
let endClicks: (() => void) | null = null;
let endKeys: (() => void) | null = null;

/** True while a click may be the second of a double click on the card. The native video window asks: its clicks are no DOM events. */
export function followUpPending(): boolean {
  return Date.now() < until;
}

function drop(e: Event): void {
  e.stopPropagation();
  e.preventDefault();
}

/** Capture on the window runs before React's own listeners. `win` is kept: a test environment can be gone by the time the timer fires. */
function watchClicks(slowest: number): void {
  endClicks?.();
  const win = window;
  const onClick = (e: MouseEvent): void => {
    if (followUpPending() || e.detail > 1) drop(e);
    // It counts from one again: a press of its own, and so is all that follows it.
    else end();
  };
  const end = (): void => {
    endClicks = null;
    clearTimeout(timer);
    win.removeEventListener('click', onClick, true);
    win.removeEventListener('dblclick', drop, true);
  };
  win.addEventListener('click', onClick, true);
  win.addEventListener('dblclick', drop, true);
  const timer = setTimeout(end, slowest);
  endClicks = end;
}

function watchEnter(): void {
  endKeys?.();
  const win = window;
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Enter' && e.repeat) drop(e);
    else end();
  };
  const end = (): void => {
    endKeys = null;
    win.removeEventListener('keydown', onKeyDown, true);
    win.removeEventListener('keyup', end, true);
  };
  win.addEventListener('keydown', onKeyDown, true);
  win.addEventListener('keyup', end, true);
  endKeys = end;
}

/**
 * Drops what the system itself counts as the rest of the last press: a second click no slower than
 * `slowest`, and the repeats of a held Enter. A press of its own always goes through.
 */
export function dropRepeats(slowest: number): void {
  watchClicks(slowest);
  watchEnter();
}

/**
 * The same for a press that starts something and fills the window with it, which can come up long
 * after the press: any click within {@link FOLLOW_UP_MS} is dropped too.
 */
export function dropFollowUps(slowest: number): void {
  until = Date.now() + FOLLOW_UP_MS;
  dropRepeats(slowest);
}

/** Testing only: nothing is waited for any more. */
export function __forgetFollowUpsForTests(): void {
  until = 0;
  endClicks?.();
  endKeys?.();
}
