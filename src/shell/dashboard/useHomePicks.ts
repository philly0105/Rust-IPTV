import { useEffect, useMemo, useRef, useState } from 'react';

import { useRpcQuery } from '@/api/query';
import { itemKey, type ItemRef } from '@/api/types';
import { locksShown } from '@/features/live/hooks/useParentalLocks';
import { useParentalStatus } from '@/features/parental/status';

import { buildPicks, pickOnShow, type HomePick, type PicksOnShow, type PickSources } from './picks';

const NONE: ReadonlySet<string> = new Set();

/**
 * Which of these ask for the PIN (Ask mode with nothing unlocked), by `itemKey`; undefined while that is
 * not known. A list that grew counts whole as unknown until it has been checked again.
 */
export function useLocked(refs: readonly ItemRef[]): ReadonlySet<string> | undefined {
  const status = useParentalStatus();
  const ask = locksShown(status.data) && refs.length > 0;
  const args = useMemo(() => ({ items: ask ? refs.map((ref) => ({ ref })) : [] }), [ask, refs]);
  const check = useRpcQuery('parental.check', args, { enabled: ask, staleTime: 30_000 });
  return useMemo(() => {
    if (status.isPending) return undefined;
    if (!ask) return NONE;
    // Not known counts as locked: a failed check offers nothing rather than something behind the PIN.
    return check.data && new Set(check.data.map(itemKey));
  }, [status.isPending, ask, check.data]);
}

/** What Home last had on show, so coming back to it finds the same picture and the same stills in their places. */
const last: PicksOnShow & { playing: string | null; at: number } = { picks: [], chosen: null, playing: null, at: 0 };
/** After this long away Home chooses anew: what was on then is over. */
const KEEP_MS = 15 * 60_000;

/** Tests: a fresh start of the app. */
export function forgetHomePicks(): void {
  Object.assign(last, { picks: [], chosen: null, playing: null, at: 0 });
}

export interface HomePicks {
  picks: readonly HomePick[];
  /** The key of the one that fills the window. */
  chosen: string | null;
  choose(key: string): void;
  /** Nothing to offer yet, but a list that may have something is still on its way. */
  loading: boolean;
  /** The first one this visit to Home showed. The rows leave it out, and stay put when another is chosen. */
  lead: string | null;
}

/** The picks at the top of Home. Something that starts to play takes the top, unless they choose another after. */
export function useHomePicks(from: PickSources): HomePicks {
  const { playing, half, favorites, saved, recent, arrivals, channels, airing, locked } = from;
  const [start] = useState(() => (Date.now() - last.at < KEEP_MS ? { ...last } : { ...last, picks: [], chosen: null }));
  const [chosen, setChosen] = useState(start.chosen);
  const [heard, setHeard] = useState(start.playing);
  const playingKey = playing ? itemKey(playing.ref) : null;
  if (playingKey !== heard) {
    setHeard(playingKey);
    if (playingKey) setChosen(playingKey);
  }

  const onShow = useRef<PicksOnShow>(start);
  const { picks, pending } = useMemo(
    () => buildPicks({ playing, half, favorites, saved, recent, arrivals, channels, airing, locked }, onShow.current),
    [playing, half, favorites, saved, recent, arrivals, channels, airing, locked],
  );
  const current = pickOnShow(picks, chosen)?.key ?? null;
  const [lead, setLead] = useState(current);
  if (lead === null && current !== null) setLead(current);

  useEffect(() => {
    if (picks.length === 0) return;
    onShow.current = { picks, chosen: current };
    Object.assign(last, { picks, chosen: current, playing: playingKey, at: Date.now() });
  }, [picks, current, playingKey]);
  // The time that counts is when they left.
  useEffect(() => () => void (last.at = Date.now()), []);

  return { picks, chosen: current, choose: setChosen, loading: picks.length === 0 && pending, lead };
}
