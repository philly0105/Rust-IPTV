/**
 * Lets the desktop shell close this page while the window is minimized (Rust `page_sleep.rs`),
 * which frees every WebView2 process. The page answers `app.sleep` with its place once its
 * pending saves are done; Rust puts the place back into the page it opens on restore.
 */

import { onAppEvent } from '@/api/events';
import { callsUnanswered, isDesktop } from '@/api/transport';
import type { ImportProgressEvent } from '@/api/types';
import { runQuitSavers } from '@/api/window';

/** The player's resume record (RESUME_KEY in features/player/store.ts): there while anything plays or is paused. */
const PLAYER_RESUME_KEY = 'player.resume';

/** Fields the user has typed in and this page still shows. */
const typedIn = new Set<Element>();

/** The page's `input` listener: a field stays in question after the user has left it. */
export function noteTyping(e: Event): void {
  for (const el of typedIn) if (!el.isConnected) typedIn.delete(el);
  if (e.target instanceof Element) typedIn.add(e.target);
}

/** Words that would be lost. A search field's are in the address or quickly typed again. */
function unsaved(el: Element | null): boolean {
  if (!el?.isConnected) return false;
  if (el instanceof HTMLTextAreaElement) return el.value !== '';
  if (!(el instanceof HTMLInputElement) || el.value === '') return false;
  return ['text', 'url', 'password', 'email', 'number', 'tel'].includes(el.type) && !el.matches('[data-page-search], [data-shell-search]');
}

/** A field the user is in the middle of, or left half filled. */
const typing = (): boolean => unsaved(document.activeElement) || [...typedIn].some(unsaved);

/** What each import said last (`import.progress`), for the notice of it that is still up. */
const imports = new Map<string, ImportProgressEvent>();

export function noteImport(p: ImportProgressEvent): void {
  imports.set(p.sourceId, p);
}

const noticeIds = (): string[] => [...document.querySelectorAll<HTMLElement>('[data-toast-id]')].map((e) => e.dataset['toastId'] ?? '');
/** The import a notice is about (its id in shell/effects.ts). */
const importOf = (id: string): ImportProgressEvent | undefined => (id.startsWith('import-') ? imports.get(id.slice('import-'.length)) : undefined);

/**
 * A notice on screen that only this page can show: its buttons (Undo) work here alone. One about an
 * import does not keep the page, or a long import, or a failed one nobody has seen, would for as
 * long as it is up: the page that comes back says it again ({@link currentPlace}).
 */
const noticeUp = (): boolean => noticeIds().some((id) => !importOf(id));

/** Something a closed page would cut off or lose. */
export function mustStay(): boolean {
  if (document.visibilityState !== 'hidden') return true;
  if (sessionStorage.getItem(PLAYER_RESUME_KEY) !== null) return true;
  if ([...document.querySelectorAll<HTMLMediaElement>('video, audio')].some((m) => !m.paused)) return true;
  if (window.location.pathname.startsWith('/multiview') || typing()) return true;
  return document.querySelector('[role="dialog"], [role="alertdialog"]') !== null;
}

/** sessionStorage entry with the scrolled lists of the page that was closed. */
const SCROLL_KEY = 'tsrust.sleepScroll';
/** How long a list may take to load before its scroll position is given up. */
const SCROLL_WAIT_MS = 4000;
/** How long at least it is kept where it was, against what the page still adds above it. */
const SCROLL_HOLD_MS = 1500;
const HELD_FRAMES = 6;

type Scrolled = [path: number[], top: number, left: number];

/** Lists are still on their way to where they were ({@link restoreScroll}). */
let scrolling = false;

/** An element as child indexes from the body: the page that comes back renders the same tree. */
function pathOf(el: Element): number[] {
  const path: number[] = [];
  for (let e: Element | null = el; e && e !== document.body; e = e.parentElement) path.unshift(e.parentElement ? [...e.parentElement.children].indexOf(e) : 0);
  return path;
}

/** A list whose sideways position is in the address (the guide's time) comes back by that alone. */
const ownsLeft = (e: Element): boolean => e.hasAttribute('data-owns-scroll-left');

function scrolledLists(): Scrolled[] {
  return [...document.body.querySelectorAll('*')].filter((e) => e.scrollTop > 0 || (e.scrollLeft > 0 && !ownsLeft(e))).map((e) => [pathOf(e), e.scrollTop, e.scrollLeft]);
}

/**
 * Scrolls the lists of a page that came back to where they were, each once it is tall enough
 * again. The user's own first input ends it.
 */
export function restoreScroll(): void {
  const raw = sessionStorage.getItem(SCROLL_KEY);
  sessionStorage.removeItem(SCROLL_KEY);
  if (!raw) return;
  const lists = JSON.parse(raw) as Scrolled[];
  const from = performance.now();
  /** Frames in a row that found every list in its place. */
  let held = 0;
  let over = lists.length === 0;
  const inputs = ['wheel', 'pointerdown', 'keydown'] as const;
  scrolling = true;
  const stop = (): void => {
    over = true;
    scrolling = false;
    for (const type of inputs) window.removeEventListener(type, stop, true);
  };
  for (const type of inputs) window.addEventListener(type, stop, { capture: true, passive: true });
  const step = (): void => {
    if (over) return;
    let moved = false;
    for (const [path, top, x] of lists) {
      let el: Element | undefined = document.body;
      for (const i of path) el = el?.children[i];
      const near = (at: number, to: number): boolean => Math.abs(at - to) <= 1;
      if (el && near(el.scrollTop, top) && (ownsLeft(el) || near(el.scrollLeft, x))) continue;
      moved = true;
      if (!el) continue;
      el.scrollTop = top;
      if (!ownsLeft(el)) el.scrollLeft = x;
    }
    held = moved ? 0 : held + 1;
    if (held >= HELD_FRAMES) scrolling = false;
    const now = performance.now() - from;
    // What a page adds above a list a moment later would push it on (Home's rows): it is held for a while.
    if (now > SCROLL_WAIT_MS || (now > SCROLL_HOLD_MS && held >= HELD_FRAMES)) stop();
    else requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** How long a page that came back may take to look as it did; the shell shows it then as it is. */
const PAINTED_WAIT_MS = 2500;
/** Pictures get this much of it once all else is there: one that no longer loads must not hold the page up. */
const PICTURES_WAIT_MS = 500;
const CALM_FRAMES = 4;
/** Transitions longer than this are part of the page (a slow zoom), not of its arrival. */
const ARRIVAL_MS = 1000;

function onScreen(el: Element): boolean {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth;
}

/** Something on screen is still a placeholder, or a list not where it was. */
export function arriving(): boolean {
  if (scrolling || document.querySelector('[data-boot-splash]')) return true;
  if ((document as { fonts?: FontFaceSet }).fonts?.status === 'loading') return true;
  // Not the ones under a poster: those are pictures (picturesDue).
  return [...document.querySelectorAll('.skeleton-surface:not([data-poster-placeholder])')].some(onScreen);
}

/** The player has yet to take over the video the page before left playing (features/player/handover.ts). */
function playerDue(): boolean {
  return document.querySelector('[data-mpv-surface]') === null || document.querySelector('[data-testid="mpv-connecting"]') !== null;
}

/** A picture on screen is loading, or waits for its turn to (it has no `src` until then, src/ui/imageGate.ts). */
export function picturesDue(): boolean {
  return [...document.images].some((img) => (!img.complete || !img.hasAttribute('src')) && onScreen(img));
}

/** Nobody sees things fade in under the picture: they are there at once. True when there were any. */
function skipFades(): boolean {
  const fades = (document.getAnimations?.() ?? []).filter((a) => a.playState === 'running' && Number(a.effect?.getComputedTiming().endTime) <= ARRIVAL_MS);
  for (const fade of fades) fade.finish();
  return fades.length > 0;
}

/**
 * Tells the shell that this page, opened in place of a closed one, looks like the picture that
 * covers it (Rust `page_picture.rs`), so the picture goes.
 */
function reportPainted(): void {
  if (sessionStorage.getItem('tsrust.woken') === null) return;
  const until = performance.now() + PAINTED_WAIT_MS;
  const takesOver = sessionStorage.getItem('player.adopt') !== null;
  let calm = 0;
  let there = Infinity;
  const step = (): void => {
    const now = performance.now();
    // Decoded apart, as they ask for, they would be missing from the first frames that have them.
    for (const img of document.images) if (img.decoding !== 'sync') img.decoding = 'sync';
    const moving = skipFades() || arriving() || (takesOver && playerDue());
    if (!moving) there = Math.min(there, now);
    calm = moving || (now - there < PICTURES_WAIT_MS && picturesDue()) ? 0 : calm + 1;
    // The changes of the first calm frame are on the screen for certain two frames on.
    if (calm < CALM_FRAMES && now < until) requestAnimationFrame(step);
    else void import('@tauri-apps/api/core').then(({ invoke }) => invoke('page_painted')).catch(() => undefined);
  };
  requestAnimationFrame(step);
}

/** Steps Back offers in the page that comes back. */
const MAX_BACK = 20;

/** The addresses Back would go through, oldest first (an entry's own history state cannot be read from here). */
function backPaths(): string[] {
  const nav = (window as { navigation?: { entries(): { url: string | null }[]; currentEntry: { index: number } | null } }).navigation;
  const entries = nav?.entries().slice(0, nav.currentEntry?.index ?? 0) ?? [];
  // The full window's second entry (features/player/windowHistory.ts) is added again on its own.
  const marked = (window.history.state as { playerWindow?: boolean } | null)?.playerWindow === true;
  return (marked ? entries.slice(0, -1) : entries).slice(-MAX_BACK).flatMap(({ url }) => (url ? [url.slice(window.location.origin.length)] : []));
}

/** The video this page takes over fills the window (`Adoption` in features/player/handover.ts). */
function playerCovers(): boolean {
  const adopt = JSON.parse(sessionStorage.getItem('player.adopt') ?? 'null') as { filled?: boolean; fullscreen?: boolean } | null;
  return !!adopt && (adopt.filled === true || adopt.fullscreen === true);
}

/** sessionStorage entry with the addresses of {@link backPaths}. */
const BACK_KEY = 'tsrust.sleepBack';

/**
 * Gives a page that came back the entries Back goes through, and its own a second time when the
 * player filled the window (features/player/windowHistory.ts keeps one then). Before the router
 * exists, and not in Rust's script: entries added before the page has arrived are dropped.
 */
export function restoreBack(): void {
  const raw = sessionStorage.getItem(BACK_KEY);
  sessionStorage.removeItem(BACK_KEY);
  if (!raw) return;
  const here = window.location.pathname + window.location.search + window.location.hash;
  const state = window.history.state as ({ playerWindow?: boolean } & Record<string, unknown>) | null;
  const entries: [state: unknown, path: string][] = (JSON.parse(raw) as string[]).map((path, idx) => [{ idx, key: `woken${idx}` }, path]);
  if (state?.playerWindow && !playerCovers()) {
    // The user left the full window on the native bar.
    const { playerWindow: _gone, ...own } = state;
    entries.push([own, here]);
    entries.forEach(([s, path], i) => (i === 0 ? window.history.replaceState(s, '', path) : window.history.pushState(s, '', path)));
    return;
  }
  if (state?.playerWindow) {
    const { playerWindow: _second, ...own } = state;
    entries.push([own, here]);
  }
  entries.push([state, here]);
  entries.forEach(([s, path], i) => (i === 0 ? window.history.replaceState(s, '', path) : window.history.pushState(s, '', path)));
}

/** Where the page is, for the page that takes its place. */
export function currentPlace(): { path: string; state: unknown; notices: ImportProgressEvent[]; session: Record<string, string> } {
  const session: Record<string, string> = { [SCROLL_KEY]: JSON.stringify(scrolledLists()), [BACK_KEY]: JSON.stringify(backPaths()) };
  for (let i = 0; i < sessionStorage.length; i++) {
    const key = sessionStorage.key(i);
    if (key && key !== 'tsrust.woken') session[key] = sessionStorage.getItem(key) ?? '';
  }
  const { pathname, search, hash } = window.location;
  return { path: pathname + search + hash, state: window.history.state as unknown, notices: noticeIds().flatMap((id) => importOf(id) ?? []), session };
}

/** How long calls to the core may take to be answered before the page stays for them. */
const ANSWER_WAIT_MS = 2000;

/** False while the page waits for an answer it goes on with: an import started here loads the guide next. */
async function answered(): Promise<boolean> {
  for (let waited = 0; callsUnanswered() && waited < ANSWER_WAIT_MS; waited += 100) await new Promise((resolve) => setTimeout(resolve, 100));
  return !callsUnanswered();
}

/**
 * Saves what is pending, then lets the shell close this page. `play`: the playback the shell goes
 * on with (features/player/handover.ts). `stay` is asked again after the saves.
 */
export async function closePage({ play, stay }: { play?: object; stay(): boolean }): Promise<void> {
  const wanted = (): boolean => stay() || noticeUp();
  if (wanted() || !(await answered())) return;
  await runQuitSavers();
  if (wanted() || callsUnanswered()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('page_sleep', { place: currentPlace(), play: play ?? null });
}

async function sleep(): Promise<void> {
  // Embedded mpv plays on without the page: the player hands it over if it can.
  if (sessionStorage.getItem(PLAYER_RESUME_KEY) !== null) window.dispatchEvent(new Event('tsrust:handover'));
  else await closePage({ stay: mustStay });
}

/** sessionStorage: events wait for this page (Rust `page_sleep.rs`), most of them for its player. */
export const EVENTS_KEY = 'tsrust.events';

let restoring: Promise<unknown> = Promise.resolve();

/** The playback the last page left is on its way back: what the shell sends next has to find it there. */
export function noteRestoring(playback: Promise<unknown>): void {
  restoring = playback.catch(() => undefined);
}

/** Settles once the playback of the page before is back (at once when there was none). */
export const playbackBack = (): Promise<unknown> => restoring;

/** Tells the shell that everything here listens, so it delivers the events it held. */
export async function announceListening(): Promise<void> {
  if (!isDesktop) return;
  sessionStorage.removeItem(EVENTS_KEY);
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('page_listening').catch(() => undefined);
}

/** Answers `app.sleep`. Returns an unsubscribe function. */
export function bindPageSleep(): () => void {
  if (!isDesktop) return () => {};
  restoreScroll();
  reportPainted();
  document.addEventListener('input', noteTyping, true);
  return onAppEvent('app.sleep', () => void sleep().catch((err: unknown) => console.warn('[sleep] page stays', err)));
}
