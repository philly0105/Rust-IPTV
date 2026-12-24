import { useMediaStore } from './media';
import { usePlayerStore } from './store';

/*
 * The full window's panels (components/cinema): the channels, what comes next, episodes, subtitles
 * and sound, and the rest. One at a time, rising from the foot while the picture steps up; a zap
 * keeps the open one, leaving the full window closes it.
 */
export type PlayerPanel = 'channels' | 'next' | 'episodes' | 'similar' | 'sound' | 'more';

/** The player covers the whole window (full window or full screen), which is where panels are. */
export function coversWindow(): boolean {
  const { isFullscreen, isWindowFilled } = usePlayerStore.getState();
  return isFullscreen || isWindowFilled;
}

export function openPanel(panel: PlayerPanel): void {
  if (useMediaStore.getState().panel !== panel) useMediaStore.setState({ panel });
}

/** True when one was open, so a key that closes it does nothing more. */
export function closePanel(): boolean {
  if (!useMediaStore.getState().panel) return false;
  useMediaStore.setState({ panel: null });
  return true;
}

export function togglePanel(panel: PlayerPanel): void {
  if (useMediaStore.getState().panel === panel) closePanel();
  else openPanel(panel);
}
