/**
 * What the top of the guide is about, for the page that takes this one's place when the desktop
 * shell closed it (src/shell/pageSleep.ts hands sessionStorage over): scrolled as the grid is then,
 * its first row is another channel, and the page would come back in other colours.
 */

import { useEffect } from 'react';

import type { Channel } from '@/api/types';

import type { GuideSubject } from './subject';

const KEY = 'guide.top';

export interface GuideTopChoice {
  picked: (GuideSubject & { live: boolean }) | null;
  lead: { list: string; channel: Channel; row: number } | null;
}

/** The choice left behind, with the list it was made in. */
export function leftTopChoice(): (GuideTopChoice & { list: string }) | null {
  return JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as (GuideTopChoice & { list: string }) | null;
}

/** Keeps the choice while the guide is open; leaving the guide forgets it, as before. */
export function useKeepTopChoice(list: string, { picked, lead }: GuideTopChoice): void {
  useEffect(() => {
    sessionStorage.setItem(KEY, JSON.stringify({ list, picked, lead }));
    return () => sessionStorage.removeItem(KEY);
  }, [list, picked, lead]);
}
