import { useEffect, useState } from 'react';

import { useMediaStore, type Readout } from '../media';

/** As long as the readout's fade takes (player.css, `player-osd`). */
export const READOUT_MS = 2400;

/**
 * What a key just did, for `ms` from when it did it, not from when this mounts: the press may be what
 * brought the controls up, and the strip or the full window that comes later must not say it again.
 */
export function useReadout(ms = READOUT_MS): Readout | undefined {
  const osd = useMediaStore((s) => s.osd);
  /** The key of the last one whose time is over. */
  const [over, setOver] = useState(0);
  useEffect(() => {
    const left = osd ? osd.at + ms - Date.now() : 0;
    if (!osd || left <= 0) return;
    const id = setTimeout(() => setOver(osd.key), left);
    return () => clearTimeout(id);
  }, [osd, ms]);
  return osd && osd.key !== over && Date.now() < osd.at + ms ? osd : undefined;
}
