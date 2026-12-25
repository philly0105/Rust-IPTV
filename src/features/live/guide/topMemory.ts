/**
 * What the top of the guide is about, for the page that takes this one's place when the desktop
 * shell closed it (src/shell/pageSleep.ts hands sessionStorage over): scrolled as the grid is then,
 * its first row is another channel, and the page would come back in other colours.
 */

import { useEffect, useRef } from 'react';

import type { Channel } from '@/api/types';
import { QUIT_FLUSH_EVENT } from '@/api/window';

import type { GuideSubject } from './subject';

const KEY = 'guide.top';
const TIME_KEY = 'guide.time';

/** The time the guide of the closed page stood at, when the user had moved it; once. */
export function takeLeftTime(): number | null {
  const at = Number(sessionStorage.getItem(TIME_KEY));
  sessionStorage.removeItem(TIME_KEY);
  return at > 0 ? at : null;
}

/** Leaves the exact time on screen for the page that takes this one's place: the address has its half hour. */
export function useKeepTime(time: () => number | null): void {
  const read = useRef(time);
  read.current = time;
  useEffect(() => {
    const keep = (): void => {
      const at = read.current();
      if (at !== null) sessionStorage.setItem(TIME_KEY, String(at));
    };
    window.addEventListener(QUIT_FLUSH_EVENT, keep);
    return () => window.removeEventListener(QUIT_FLUSH_EVENT, keep);
  }, []);
}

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
