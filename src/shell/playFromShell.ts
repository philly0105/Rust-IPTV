/**
 * Playing from Home and the command palette, in the full window unless `fill` is false. The player
 * loads on the press (performance audit SH-2), so neither chunk carries it. A series episode also gets
 * the series queue, so the next episode follows on its own, as it does from the detail page and from
 * Recently watched (library resumePosition); without it the player had no Up next and playback stopped
 * after the episode.
 */

export type PlayItemArgs = Parameters<typeof import('@/features/player').playItem>[0];

/** As long as a double click may take by default (Windows, GTK; macOS is shorter), and a little more. */
const DOUBLE_CLICK_MS = 600;
let release: (() => void) | undefined;

/**
 * A double click counts as the one press it was meant as. By its second click the player may be where
 * the button was, and would go full screen (or the button is still there, and would open the stream
 * again, one more connection for the provider to count). Called on the press itself, which it lets through.
 */
export function swallowDoubleClick(): void {
  release?.();
  const drop = (e: MouseEvent) => {
    // `detail` counts the clicks of one series; the keyboard's have 0.
    if (e.type === 'click' && e.detail < 2) return;
    e.preventDefault();
    e.stopPropagation();
  };
  // The window of the press: a test's is gone by the time the wait ends.
  const on = window;
  on.addEventListener('click', drop, true);
  on.addEventListener('dblclick', drop, true);
  const timer = setTimeout(() => release?.(), DOUBLE_CLICK_MS);
  release = () => {
    clearTimeout(timer);
    on.removeEventListener('click', drop, true);
    on.removeEventListener('dblclick', drop, true);
    release = undefined;
  };
}

export async function playFromShell(args: PlayItemArgs): Promise<void> {
  swallowDoubleClick();
  const { playItem } = await import('@/features/player');
  await playItem({ fill: true, ...args });
  if (args.ref.contentType !== 'series' || !args.episodeId) return;
  // Light (the player is in by now): the series detail is fetched and the queue starts only if
  // this episode is the one playing (a refused PIN leaves what played alone).
  const { queueSeriesFrom } = await import('@/features/vod/lib/episodeQueue');
  await queueSeriesFrom({
    ref: args.ref,
    sourceKind: args.sourceKind,
    title: args.title,
    episodeId: args.episodeId,
    ...(args.posterUrl ? { posterUrl: args.posterUrl } : {}),
  });
}

/** Pauses what plays, or goes on with it: the press on a hero's button about a station. */
export async function togglePlayer(): Promise<void> {
  const { usePlayerStore } = await import('@/features/player');
  usePlayerStore.getState().togglePlay();
}

/** What plays takes the whole window: the press on a hero's moving picture. */
export async function openPlayer(): Promise<void> {
  const { usePlayerStore } = await import('@/features/player');
  const { isWindowFilled, toggleWindowFill } = usePlayerStore.getState();
  if (!isWindowFilled) toggleWindowFill();
}
