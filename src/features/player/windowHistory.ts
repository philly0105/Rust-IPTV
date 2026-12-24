/**
 * Back while the player covers the window: the browser's button, the mouse's and Android's close
 * the full window and show the page underneath, as Escape does, without leaving that page.
 *
 * For as long as the player covers the window, the page has a second history entry: the same
 * address with the router's own state, marked. Back then steps from the marked entry to the page's
 * own, which is this module's sign to close the full window. The router is not told: for it nothing
 * has moved, so the page keeps its place, its scroll (shell/scrollMemory.ts) and its focus.
 *
 * Closed any other way, the marked entry is taken back, so the next Back leaves the page as usual.
 * Where it could not be (another page was opened on top of it), it reads as its page: a Back that
 * arrives there goes one further, never nowhere.
 */

import { usePlayerStore } from './store';

const MARK = 'playerWindow';

interface EntryState {
  /** The router's name for the entry. */
  key?: string;
  [MARK]?: boolean;
}

const stateOf = (value: unknown): EntryState => (typeof value === 'object' && value !== null ? (value as EntryState) : {});
const covers = (s: Pick<ReturnType<typeof usePlayerStore.getState>, 'isFullscreen' | 'isWindowFilled'>): boolean => s.isFullscreen || s.isWindowFilled;

/** A step back of this module's own, which takes the marked entry away. */
interface Step {
  /** The browser has taken it, or nobody waits for it any more. */
  over: Promise<void>;
  end(): void;
  /** Whoever waited went on without it, and may have opened a page since. */
  late: boolean;
}

/** The entry the page is on, as this module last saw it. */
let here: EntryState = {};
/**
 * The step under way. The next `popstate` answers it, however long the browser takes: a slow one taken
 * for the user's Back would leave the page. One at a time, or the second would leave it as well.
 */
let step: Step | null = null;
let bound = 0;

/** How long a caller waits for a step before it goes on without. */
const STEP_MS = 1000;

function mark(): void {
  const state = stateOf(window.history.state);
  if (state[MARK]) {
    here = state;
    return;
  }
  here = { ...state, [MARK]: true };
  window.history.pushState(here, '', window.location.href);
}

/** Takes the marked entry back, when the page is on it. Resolves once the browser has stepped. */
function unmark(): Promise<void> {
  if (step) return step.over;
  if (!stateOf(window.history.state)[MARK]) return Promise.resolve();
  let resolve: () => void = () => undefined;
  const over = new Promise<void>((done) => (resolve = done));
  const timer = setTimeout(() => {
    own.late = true;
    resolve();
  }, STEP_MS);
  const own: Step = {
    over,
    end: () => {
      clearTimeout(timer);
      resolve();
    },
    late: false,
  };
  step = own;
  window.history.back();
  return over;
}

function close(): void {
  if (covers(usePlayerStore.getState())) usePlayerStore.setState({ isFullscreen: false, isWindowFilled: false });
}

function onPopState(e: PopStateEvent): void {
  const to = stateOf(e.state);
  const from = here;
  here = to;
  const own = step;
  step = null;
  own?.end();
  // Another page's entry: the router's business. The player steps aside for it.
  if (to.key !== from.key) {
    close();
    return;
  }
  if (!to[MARK] === !from[MARK]) return;
  // Between the page's two entries: for the router nothing has moved, unless a page was opened by
  // whoever did not wait for this.
  if (!own?.late) e.stopImmediatePropagation();
  if (own) {
    // Filled again while the step was under way: the page needs its second entry back.
    if (covers(usePlayerStore.getState())) mark();
    return;
  }
  if (to[MARK]) {
    // Forward, into a full window that was closed with Back: open again, if anything still plays.
    const s = usePlayerStore.getState();
    if (s.source && s.mode !== 'external' && s.mode !== 'radio') usePlayerStore.setState({ isWindowFilled: true });
    else void unmark();
    return;
  }
  if (covers(usePlayerStore.getState())) close();
  // The full window was closed already and only its entry was left: go where Back was meant to go.
  else window.history.back();
}

/**
 * Leaves full screen and the full window for the page underneath, and resolves once the history is
 * the page's again, so what is opened next lands right after it.
 */
export function leaveFullWindow(): Promise<void> {
  close();
  return bound > 0 ? unmark() : Promise.resolve();
}

/** Follows the player's size for as long as the player is drawn (PlayerDock). */
export function bindWindowHistory(): () => void {
  if (typeof window === 'undefined') return () => undefined;
  bound += 1;
  if (bound > 1) return () => void (bound -= 1);
  here = stateOf(window.history.state);
  let covered = covers(usePlayerStore.getState());
  if (covered) mark();
  const off = usePlayerStore.subscribe((s) => {
    const now = covers(s);
    if (now === covered) return;
    covered = now;
    // A task later: opening and closing at once leaves the history alone, and a page opened in the
    // same breath is on top of the entry by then.
    setTimeout(() => {
      if (covers(usePlayerStore.getState()) !== now) return;
      if (now) mark();
      else void unmark();
    }, 0);
  });
  // Before the router's own listener, which must not see a step between the page's two entries.
  window.addEventListener('popstate', onPopState, true);
  return () => {
    bound -= 1;
    if (bound > 0) return;
    off();
    window.removeEventListener('popstate', onPopState, true);
  };
}
