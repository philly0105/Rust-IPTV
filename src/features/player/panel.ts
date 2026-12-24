import { dropRepeats } from './followUp';
import { useMediaStore } from './media';
import { usePipStore } from './pip';
import { DOUBLE_CLICK_MS, usePlayerStore } from './store';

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

/**
 * For what is drawn over the picture, asked for by its key: the strip (and a page's hero above it) has
 * no room for it, so there the full window opens. True when it had to; elsewhere the player shows it
 * where it is.
 */
export function roomForPanel(): boolean {
  if (usePlayerStore.getState().dock !== 'mini' || coversWindow() || usePipStore.getState().active) return false;
  usePlayerStore.getState().toggleWindowFill();
  return true;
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

/**
 * The player's size, its panel and the card for the next episode each put other controls under a
 * pointer that has not moved: what is left of the press that changed them stays off those.
 */
export function bindPressGuard(): () => void {
  const guard = (changed: boolean): void => {
    if (changed) dropRepeats(DOUBLE_CLICK_MS);
  };
  const offs = [
    usePlayerStore.subscribe((s, before) => guard(s.isFullscreen !== before.isFullscreen || s.isWindowFilled !== before.isWindowFilled)),
    useMediaStore.subscribe((s, before) => guard(s.panel !== before.panel || !s.upNext !== !before.upNext)),
  ];
  return () => offs.forEach((off) => off());
}
