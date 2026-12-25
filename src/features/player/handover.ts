/**
 * Hands a playing embedded mpv to the desktop shell so this page can close (Rust `watch.rs`), and
 * takes it back in the page that replaces it without reloading the stream.
 *
 * The shell saves the position and the watch time meanwhile, and opens the page again for anything
 * it cannot do itself, for a failure, and shortly before a movie or episode ends. So a page only
 * hands over what those few things cover: anything else in use ({@link busy}) keeps it.
 */

import { closePage } from '@/shell/pageSleep';
import type { ItemRef, PlayerSource } from '@/api/types';

import { archiveRequest } from './archiveRequest';
import { useHistoryStore, type HistoryEntry } from './history';
import { livePinSources } from './livePins';
import { useMediaStore } from './media';
import { nativeBar, noteControls, type NativeBar } from './nativeBar';
import { usePipStore } from './pip';
import { useSleepTimer } from './sleepTimer';
import { snapshotOf, tracksPosition, usePlayerStore, type PlayerState, type ZapContext } from './store';
import { useStreamInfoStore } from './streamInfo';
import { useSyncStore } from './sync';

/** sessionStorage record of what the closed page left playing. */
const ADOPT_KEY = 'player.adopt';
/** How long the controls stay hidden before the page hands over. */
const QUIET_MS = 4000;
const CHECK_MS = 1000;
/** The page is back this long before the end, for Up next and the end of the film. */
export const END_MARGIN_SECONDS = 120;

export interface Adoption {
  key: string;
  filled: boolean;
  fullscreen: boolean;
  queue: PlayerSource[];
  zapContext?: ZapContext;
  durationSeconds?: number;
  /** The channels watched before, for the last-channel button. */
  history: HistoryEntry[];
  /** The shell tuned this channel just now and mpv is still opening it. */
  loading?: boolean;
}

/** What the shell needs to change channels by itself (Rust `watch_zap.rs`). */
export interface NativeZap {
  ref: ItemRef;
  context?: ZapContext;
  history: HistoryEntry[];
  pins: Record<string, string>;
}

/** What the shell needs to stand in for the page. */
export interface Handover {
  /** Fullscreen, or over the whole window. */
  filled: boolean;
  windowFilled: boolean;
  /** `positions.set` arguments without the position; absent when the item keeps none. */
  position?: Record<string, unknown>;
  /** `stats.record` arguments without the seconds and the day. */
  stats?: Record<string, unknown>;
  /** Open the page again at this position. */
  wakeAt?: number;
  /** The controls to show over a video that fills the window. */
  bar?: NativeBar;
  zap?: NativeZap;
}

/** Something plays or is set up that only a page can go on with. */
function busy(s: PlayerState): boolean {
  const media = useMediaStore.getState();
  const { audioMs, subMs } = useSyncStore.getState();
  return (
    media.panel !== null ||
    media.upNext !== undefined ||
    media.mpv?.recording === true ||
    media.rate !== 1 ||
    media.externalRuns.length > 0 ||
    audioMs !== 0 ||
    subMs !== 0 ||
    s.pendingSeek !== undefined ||
    // Waiting for data: only the page can tell a stall and reconnect (reconnect.ts).
    media.waiting ||
    usePipStore.getState().active ||
    useStreamInfoStore.getState().open ||
    useSleepTimer.getState().target !== null
  );
}

/** What to hand over for `key`, the item mpv plays; null while the page has to stay. */
export function handoverOf(key: string | null): { play: Handover; adopt: Adoption } | null {
  const s = usePlayerStore.getState();
  const { source } = s;
  if (!key || !source?.url || s.mode !== 'embedded-mpv' || s.status !== 'playing' || busy(s)) return null;
  // Catch-up: Watch live, Up next and the clock of an archive that comes in pieces are the page's.
  if (source.catchupProgramStart || archiveRequest(source, 0)) return null;
  const { durationSeconds } = s;
  const vod = !source.isLive;
  if (vod && !(durationSeconds && durationSeconds - s.positionSeconds > END_MARGIN_SECONDS * 1.5)) return null;
  const play: Handover = { filled: s.isFullscreen || s.isWindowFilled, windowFilled: s.isWindowFilled };
  if (vod && durationSeconds) play.wakeAt = durationSeconds - END_MARGIN_SECONDS;
  if (tracksPosition(source)) {
    play.position = { ref: source.ref, snapshot: snapshotOf(source), ...(source.episodeId ? { episodeId: source.episodeId } : {}) };
    if (durationSeconds) play.position['durationSeconds'] = Math.floor(durationSeconds);
  }
  if (source.ref) play.stats = { ref: source.ref, title: source.title, ...(source.posterUrl ? { posterUrl: source.posterUrl } : {}) };
  const history = useHistoryStore.getState().entries;
  if (source.isLive && !source.isRadio && source.ref?.contentType === 'live') {
    play.zap = { ref: source.ref, history, pins: livePinSources(), ...(s.zapContext ? { context: s.zapContext } : {}) };
  }
  const adopt: Adoption = { key, filled: s.isWindowFilled, fullscreen: s.isFullscreen, queue: s.queue, history };
  if (s.zapContext) adopt.zapContext = s.zapContext;
  if (durationSeconds) adopt.durationSeconds = durationSeconds;
  return { play, adopt };
}

/** Closes the page over the playing video. False when it had to stay. */
export async function handOver(key: string | null): Promise<boolean> {
  const h = handoverOf(key);
  const { source } = usePlayerStore.getState();
  if (!h || !source) return false;
  if (h.play.filled) h.play.bar = await nativeBar(source);
  if (handoverOf(key)?.adopt.key !== h.adopt.key) return false;
  sessionStorage.setItem(ADOPT_KEY, JSON.stringify(h.adopt));
  try {
    await closePage({ play: h.play, stay: () => handoverOf(key) === null });
  } finally {
    // Still here: this page plays on and has nothing to adopt.
    sessionStorage.removeItem(ADOPT_KEY);
  }
  return true;
}

/** Watches for quiet full-window playback and hands it over. `key` reads the item mpv has loaded. */
export function bindHandover(key: () => string | null): () => void {
  let quietSince = 0;
  const timer = setInterval(() => {
    noteControls();
    const quiet = document.querySelector('[data-testid="mpv-player"][data-cinema][data-chrome="hidden"]') !== null && document.querySelector('[role="dialog"], [role="alertdialog"]') === null;
    if (!quiet) {
      quietSince = 0;
      return;
    }
    quietSince ||= Date.now();
    if (Date.now() - quietSince < QUIET_MS) return;
    quietSince = 0;
    void handOver(key()).catch((err: unknown) => console.warn('[handover] page stays', err));
  }, CHECK_MS);
  // The window was minimized: whatever the player's size, nobody looks at the page.
  const onAsk = (): void => void handOver(key()).catch(() => undefined);
  window.addEventListener(ASK_EVENT, onAsk);
  return () => {
    clearInterval(timer);
    window.removeEventListener(ASK_EVENT, onAsk);
  };
}

/** Raised by the shell's page sleep when only playback keeps the page. */
export const ASK_EVENT = 'tsrust:handover';

let adopted: Adoption | null = null;

/** The playback the last page left running, once: `restorePlayback` takes it over. */
export function takeAdoption(): Adoption | null {
  try {
    const raw = sessionStorage.getItem(ADOPT_KEY);
    sessionStorage.removeItem(ADOPT_KEY);
    adopted = raw ? (JSON.parse(raw) as Adoption) : null;
  } catch {
    adopted = null;
  }
  if (adopted?.history?.length) useHistoryStore.setState({ entries: adopted.history });
  return adopted;
}

/** This page is about to take a running video over. */
export const adoptionDue = (): boolean => adopted !== null;

/** mpv already plays (or opens) `key` for this page: no load. Asked once per wake. */
export function adoptsLoad(key: string, loaded: boolean): boolean {
  const mine = adopted?.key === key && (loaded || adopted.loading === true);
  adopted = null;
  return mine;
}
