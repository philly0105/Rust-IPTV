/**
 * The wall and the main player do not play at once (C4: opening multi-view stops the main
 * player). Opening the page stops the in-app player through its public store API, whether or
 * not the wall has tiles yet; an external player (mpv or VLC in its own window) is left alone.
 *
 * The shell restores the last playback after a reload, which can land a moment after this
 * page mounts: that is stopped too, whenever it comes. Playback the user starts on purpose
 * (remote, command palette) wins from the first moment: it keeps playing, in the strip, the
 * wall goes quiet (`mainPlaying`) and the page offers to stop it.
 * Putting the first tile on an empty wall is a fresh request to watch the wall, so it stops the
 * main player again.
 */

import { useCallback, useEffect } from 'react';

import { isBroughtBack, keepInStrip, usePlayerStore } from './deps';

function stopInAppPlayback(): void {
  const s = usePlayerStore.getState();
  if (s.source && s.mode !== 'external') s.stop();
}

export function useMainPlayerHandoff(hasTiles: boolean): { mainPlaying: boolean; stopMain: () => void } {
  const playing = usePlayerStore((s) => !!s.source && s.mode !== 'external');

  // Opening the page: stop now, and stop a restore that lands later.
  useEffect(() => {
    stopInAppPlayback();
    return usePlayerStore.subscribe((s, prev) => {
      if (s.source !== prev.source && isBroughtBack(s.source)) stopInAppPlayback();
    });
  }, []);

  // The first tile going up on an empty wall.
  useEffect(() => {
    if (!hasTiles) return;
    stopInAppPlayback();
    return keepInStrip();
  }, [hasTiles]);

  const stopMain = useCallback(() => stopInAppPlayback(), []);
  return { mainPlaying: hasTiles && playing, stopMain };
}
