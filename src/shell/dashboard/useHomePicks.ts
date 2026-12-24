import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useRpcQuery } from '@/api/query';
import { itemKey, sameRef, type ItemRef } from '@/api/types';
import { locksShown } from '@/features/live/hooks/useParentalLocks';
import { hideFilterChangedAt, hidesContent, useParentalStatus } from '@/features/parental/status';

import { buildPicks, pickOnShow, type HomePick, type PicksOnShow, type PickSources } from './picks';
import { useInCatalog } from './useInCatalog';

/**
 * Which of these ask for the PIN (Ask mode with nothing unlocked), by `itemKey`; undefined for one that
 * is still being asked about. When the list grows, what is known about the rest of it stays known, so the
 * picture on show does not go out for as long as the check takes.
 */
export function useLocked(refs: readonly ItemRef[]): (key: string) => boolean | undefined {
  const status = useParentalStatus();
  const ask = locksShown(status.data) && refs.length > 0;
  const args = useMemo(() => ({ items: ask ? refs.map((ref) => ({ ref })) : [] }), [ask, refs]);
  const check = useRpcQuery('parental.check', args, { enabled: ask, staleTime: 30_000 });
  const [answer, setAnswer] = useState<{ args: unknown; data: unknown; asked: ReadonlySet<string>; locked: ReadonlySet<string> } | null>(null);
  if (!ask) {
    // Locks may change while everything is open: the next time they count, they are asked for anew.
    if (answer) setAnswer(null);
  } else if (check.data && (answer?.data !== check.data || answer.args !== args)) {
    setAnswer({ args, data: check.data, asked: new Set(refs.map(itemKey)), locked: new Set(check.data.map(itemKey)) });
  }
  const { isPending } = status;
  const failed = check.isError;
  return useCallback(
    (key) => {
      if (isPending) return undefined;
      if (!ask) return false;
      if (answer?.asked.has(key)) return answer.locked.has(key);
      // Not known counts as locked: a failed check offers nothing rather than something behind the PIN.
      return failed ? true : undefined;
    },
    [isPending, ask, answer, failed],
  );
}

const NO_REF: ItemRef = { sourceId: '', contentType: 'live', itemId: '' };

/**
 * Whether the one that fills the window, but that no list has any more, was taken away: Hide mode hides
 * it, or they hid the channel. Anything else (the heart just pressed on it, newer titles in its place)
 * leaves it there, because the picture never changes by itself.
 */
function useTakenAway(pick: HomePick | undefined): boolean {
  const status = useParentalStatus();
  const channel = pick?.kind === 'live';
  // The hero reads the same row for its words. Hide mode answers for nothing that is hidden.
  const listed = useInCatalog(pick?.ref);
  const row = useRpcQuery('catalog.item', { ref: pick?.ref ?? NO_REF }, { enabled: listed, staleTime: 10 * 60_000 });
  const edits = useRpcQuery('channels.edits', { sourceId: channel ? pick.ref.sourceId : '' }, { enabled: channel });
  if (!pick) return false;
  if (status.data && hidesContent(status.data) && !row.isSuccess) return true;
  return channel && !!edits.data?.some((e) => e.hidden && sameRef(e.ref, pick.ref));
}

/** What Home last had on show, so coming back to it finds the same picture and the same stills in their places. */
const last: PicksOnShow & { playing: string | null; at: number } = { picks: [], chosen: null, playing: null, at: 0 };
/** After this long away Home chooses anew: what was on then is over. */
const KEEP_MS = 15 * 60_000;

/** Tests: a fresh start of the app. */
export function forgetHomePicks(): void {
  Object.assign(last, { picks: [], chosen: null, playing: null, at: 0 });
}

/** What was on show, unless it is too long ago, or may hold what Hide mode has hidden since. */
function remembered(): typeof last {
  const hidden = performance.timeOrigin + hideFilterChangedAt() > last.at;
  return Date.now() - last.at < KEEP_MS && !hidden ? { ...last } : { ...last, picks: [], chosen: null };
}

export interface HomePicks {
  picks: readonly HomePick[];
  /** The key of the one that fills the window. */
  chosen: string | null;
  choose(key: string): void;
  /** More may come: a list, or a lock, is still on its way. */
  pending: boolean;
  /** Nothing to offer yet, but something may come. */
  loading: boolean;
  /**
   * The first one this visit to Home showed, while it is offered. The rows leave it out, and stay put when
   * another is chosen.
   */
  lead: string | null;
  /** It is not known yet, and may be something half-watched or a favorite: what the first row shows too. */
  leadPending: boolean;
}

/** The picks at the top of Home (none while it is off). Something that starts to play takes the top, unless they choose another after. */
export function useHomePicks(from: Omit<PickSources, 'locked'>, on: boolean): HomePicks {
  const { playing, half, offerHalf, favorites, saved, recent, arrivals, channels, airing, sources } = from;
  const [start] = useState(remembered);
  const [chosen, setChosen] = useState(start.chosen);
  const [heard, setHeard] = useState(start.playing);
  const playingKey = playing ? itemKey(playing.ref) : null;
  if (playingKey !== heard) {
    setHeard(playingKey);
    if (playingKey) setChosen(playingKey);
  }

  const onShow = useRef<PicksOnShow>(start);
  // Everything that may be offered, in one question: what is on show counts even when no list has it now.
  const refs = useMemo(() => {
    if (!on) return [];
    const all = new Map<string, ItemRef>();
    for (const list of [playing ? [playing] : [], onShow.current.picks, half, favorites, saved, recent, arrivals, channels]) for (const { ref } of list ?? []) all.set(itemKey(ref), ref);
    return [...all.values()];
  }, [on, playing, half, favorites, saved, recent, arrivals, channels]);
  const locked = useLocked(refs);
  const all = useMemo<PickSources>(
    () => ({ playing, half, offerHalf, favorites, saved, recent, arrivals, channels, airing, sources, locked }),
    [playing, half, offerHalf, favorites, saved, recent, arrivals, channels, airing, sources, locked],
  );
  const built = useMemo(() => (on ? buildPicks(all, onShow.current) : NOTHING), [on, all]);
  const gone = useTakenAway(built.held);
  const { picks, pending } = useMemo(() => (gone ? buildPicks(all, { ...onShow.current, chosen: null }) : built), [gone, all, built]);
  const current = pickOnShow(picks, chosen)?.key ?? null;
  const [lead, setLead] = useState(current);
  if (lead === null && current !== null) setLead(current);

  useEffect(() => {
    if (picks.length === 0) return;
    onShow.current = { picks, chosen: current };
    Object.assign(last, { picks, chosen: current, playing: playingKey, at: Date.now() });
  }, [picks, current, playingKey]);
  // The time that counts is when they left.
  useEffect(
    () => () => {
      if (onShow.current.picks.length > 0) last.at = Date.now();
    },
    [],
  );

  const loading = picks.length === 0 && pending;
  const own = [...(half ?? []), ...(favorites ?? [])];
  return {
    picks,
    chosen: current,
    choose: setChosen,
    pending,
    loading,
    // While the locks are asked for anew it is out of sight, and nothing takes it into a row for that moment.
    lead: loading || picks.some((p) => p.key === lead) ? lead : null,
    leadPending: loading && lead === null && (!half || !favorites || (favorites.length > 0 && !airing) || own.some((e) => locked(itemKey(e.ref)) === undefined)),
  };
}

const NOTHING = { picks: [], pending: false, held: undefined };
