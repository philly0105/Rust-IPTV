/**
 * Which game the picture at the top of the page is of. Someone who picks one, in the line of games or on a card,
 * has it until they pick another or change what the page lists. Else the page picks (lib/featured.ts), once: it
 * never changes under anybody's hands because a score did. What starts to play is always shown.
 */

import { useEffect, useMemo, useRef, useState } from 'react';

import { featuredGame, type FeaturedContext } from '../lib/featured';
import type { Game } from '../lib/types';

/** How long the picture waits for the channels to be looked through, so that it does not open on a game nobody can watch. */
export const CHANNELS_WAIT_MS = 1_200;

export interface HeroGameInput extends FeaturedContext {
  /** Every game on the page's line of games. */
  all: readonly Game[];
  /** The ones of the picked league, teams and day, to open on. */
  listed: readonly Game[];
  /** What the page lists: another day or league asks for another game. */
  view: string;
  /** The key picked, or null. */
  asked: string | null;
  /** The day's games are still on their way. */
  loading: boolean;
  /** Their channels are. */
  matching: boolean;
}

interface Pick {
  key: string;
  view: string;
  playing: string | null;
  /** Made with every channel looked through. */
  sure: boolean;
}

/** The game, or null while there is none to show (yet). */
export function useHeroGame({ all, listed, view, asked, loading, matching, playing, follows, hasChannel }: HeroGameInput): Game | null {
  const [pick, setPick] = useState<Pick | null>(null);
  const byKey = useMemo(() => new Map(all.map((g) => [g.key, g])), [all]);
  const [waited, setWaited] = useState<string | null>(null);
  const waiting = matching && all.length > 0 && waited !== view;
  useEffect(() => {
    if (!waiting) return;
    const id = setTimeout(() => setWaited(view), CHANNELS_WAIT_MS);
    return () => clearTimeout(id);
  }, [waiting, view]);

  const choice = asked === null ? undefined : byKey.get(asked);
  let key = choice?.key ?? pick?.key;
  if (!choice && all.length > 0 && !loading && !waiting) {
    const gone = !pick || !byKey.has(pick.key);
    const elsewhere = pick !== null && pick.view !== view && listed.length > 0 && !listed.some((g) => g.key === pick.key);
    const started = pick !== null && playing !== null && playing !== pick.playing && byKey.has(playing);
    const blind = pick !== null && !pick.sure && !matching && !hasChannel(byKey.get(pick.key) ?? all[0]!) && listed.some(hasChannel);
    if (gone || elsewhere || started || blind) {
      const next = featuredGame(started ? all : listed.length > 0 ? listed : all, { playing, follows, hasChannel });
      if (next) {
        key = next.key;
        setPick({ key, view, playing, sure: !matching });
      }
    } else if (!pick.sure && !matching) setPick({ ...pick, sure: true });
  }
  // Between two days the last game stays, rather than an empty frame for a moment.
  const last = useRef<Game | null>(null);
  const game = key === undefined ? undefined : byKey.get(key);
  if (game) last.current = game;
  else if (!loading && !waiting) last.current = null;
  return game ?? last.current;
}
