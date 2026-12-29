/**
 * The part of the page's sleep (pageSleep.ts) that has to be there from the start: its history is
 * put back before the router exists, and what happens before the rest has loaded is noted. Small,
 * because it is in the entry chunk.
 */

import type { ImportProgressEvent } from '@/api/types';

/** What each import said last (`import.progress`), for the notice of it that is still up. */
const imports = new Map<string, ImportProgressEvent>();

export function noteImport(p: ImportProgressEvent): void {
  imports.set(p.sourceId, p);
}

/** The import a notice is about (its id in shell/effects.ts). */
export const importOf = (id: string): ImportProgressEvent | undefined => (id.startsWith('import-') ? imports.get(id.slice('import-'.length)) : undefined);

/** The video this page takes over fills the window (`Adoption` in features/player/handover.ts). */
function playerCovers(): boolean {
  const adopt = JSON.parse(sessionStorage.getItem('player.adopt') ?? 'null') as { filled?: boolean; fullscreen?: boolean } | null;
  return !!adopt && (adopt.filled === true || adopt.fullscreen === true);
}

/** sessionStorage entry with the addresses Back goes through (`backPaths` in pageSleep.ts). */
export const BACK_KEY = 'tsrust.sleepBack';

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

/** sessionStorage: events wait for this page (Rust `page_sleep.rs`), most of them for its player. */
export const EVENTS_KEY = 'tsrust.events';

let restoring: Promise<unknown> = Promise.resolve();

/** The playback the last page left is on its way back: what the shell sends next has to find it there. */
export function noteRestoring(playback: Promise<unknown>): void {
  restoring = playback.catch(() => undefined);
}

/** Settles once the playback of the page before is back (at once when there was none). */
export const playbackBack = (): Promise<unknown> => restoring;
