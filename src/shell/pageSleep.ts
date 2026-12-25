/**
 * Lets the desktop shell close this page while the window is minimized (Rust `page_sleep.rs`),
 * which frees every WebView2 process. The page answers `app.sleep` with its place once its
 * pending saves are done; Rust puts the place back into the page it opens on restore.
 */

import { onAppEvent } from '@/api/events';
import { isDesktop } from '@/api/transport';
import { runQuitSavers } from '@/api/window';

/** The player's resume record (RESUME_KEY in features/player/store.ts): there while anything plays or is paused. */
const PLAYER_RESUME_KEY = 'player.resume';

/** Something a closed page would cut off or lose. */
export function mustStay(): boolean {
  if (document.visibilityState !== 'hidden') return true;
  if (sessionStorage.getItem(PLAYER_RESUME_KEY) !== null) return true;
  if ([...document.querySelectorAll<HTMLMediaElement>('video, audio')].some((m) => !m.paused)) return true;
  if (window.location.pathname.startsWith('/multiview')) return true;
  return document.querySelector('[role="dialog"], [role="alertdialog"]') !== null;
}

/** sessionStorage entry with the scrolled lists of the page that was closed. */
const SCROLL_KEY = 'tsrust.sleepScroll';
/** How long a list may take to load before its scroll position is given up. */
const SCROLL_WAIT_MS = 4000;

type Scrolled = [path: number[], top: number, left: number];

/** An element as child indexes from the body: the page that comes back renders the same tree. */
function pathOf(el: Element): number[] {
  const path: number[] = [];
  for (let e: Element | null = el; e && e !== document.body; e = e.parentElement) path.unshift(e.parentElement ? [...e.parentElement.children].indexOf(e) : 0);
  return path;
}

function scrolledLists(): Scrolled[] {
  return [...document.body.querySelectorAll('*')].filter((e) => e.scrollTop > 0 || e.scrollLeft > 0).map((e) => [pathOf(e), e.scrollTop, e.scrollLeft]);
}

/**
 * Scrolls the lists of a page that came back to where they were, each once it is tall enough
 * again. The user's own first input ends it.
 */
export function restoreScroll(): void {
  const raw = sessionStorage.getItem(SCROLL_KEY);
  sessionStorage.removeItem(SCROLL_KEY);
  if (!raw) return;
  let left = JSON.parse(raw) as Scrolled[];
  const until = performance.now() + SCROLL_WAIT_MS;
  const inputs = ['wheel', 'pointerdown', 'keydown'] as const;
  const stop = (): void => {
    left = [];
    for (const type of inputs) window.removeEventListener(type, stop, true);
  };
  for (const type of inputs) window.addEventListener(type, stop, { capture: true, passive: true });
  const step = (): void => {
    left = left.filter(([path, top, x]) => {
      let el: Element | undefined = document.body;
      for (const i of path) el = el?.children[i];
      if (!el) return true;
      el.scrollTop = top;
      el.scrollLeft = x;
      return Math.abs(el.scrollTop - top) > 1 || Math.abs(el.scrollLeft - x) > 1;
    });
    if (left.length === 0 || performance.now() > until) stop();
    else requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** Where the page is, for the page that takes its place. */
export function currentPlace(): { path: string; state: unknown; session: Record<string, string> } {
  const session: Record<string, string> = { [SCROLL_KEY]: JSON.stringify(scrolledLists()) };
  for (let i = 0; i < sessionStorage.length; i++) {
    const key = sessionStorage.key(i);
    if (key && key !== 'tsrust.woken') session[key] = sessionStorage.getItem(key) ?? '';
  }
  const { pathname, search, hash } = window.location;
  return { path: pathname + search + hash, state: window.history.state as unknown, session };
}

/**
 * Saves what is pending, then lets the shell close this page. `play`: the playback the shell goes
 * on with (features/player/handover.ts). `stay` is asked again after the saves.
 */
export async function closePage({ play, stay }: { play?: object; stay(): boolean }): Promise<void> {
  if (stay()) return;
  await runQuitSavers();
  if (stay()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('page_sleep', { place: currentPlace(), play: play ?? null });
}

async function sleep(): Promise<void> {
  // Embedded mpv plays on without the page: the player hands it over if it can.
  if (sessionStorage.getItem(PLAYER_RESUME_KEY) !== null) window.dispatchEvent(new Event('tsrust:handover'));
  else await closePage({ stay: mustStay });
}

/** Answers `app.sleep`. Returns an unsubscribe function. */
export function bindPageSleep(): () => void {
  if (!isDesktop) return () => {};
  restoreScroll();
  return onAppEvent('app.sleep', () => void sleep().catch((err: unknown) => console.warn('[sleep] page stays', err)));
}
