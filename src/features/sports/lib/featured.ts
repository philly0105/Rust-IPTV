/**
 * Which game the page is about when nobody has picked one, and in which order it lists them. The teams someone
 * follows come first everywhere.
 */

import type { Game, League } from './types';

/** How far apart the scores of a close game are at most, about one possession, one hot minute or one swing. */
const CLOSE: Record<League, number> = { nfl: 8, cfb: 8, nba: 6, mlb: 2 };
const PERIODS: Record<League, number> = { nfl: 4, cfb: 4, nba: 4, mlb: 9 };

/** How much there is to a game by what is known before it starts: a playoff, ranked teams, a national broadcast. */
export function bigness(game: Game): number {
  const ranked = [game.away.rank, game.home.rank].reduce<number>((sum, r) => sum + (r === null ? 0 : (30 - r) / 25), 0);
  return (game.seasonType === 3 || game.seasonType === 5 ? 2 : 0) + ranked + (game.broadcasts.some((b) => b.market === 'national') ? 0.5 : 0);
}

/** How exciting it is now: close scores count, and more the later it gets. 0 without scores. */
export function closeness(game: Game): number {
  const { away, home, period, league } = game;
  if (game.phase !== 'live' || away.score === null || home.score === null) return 0;
  const apart = Math.abs(away.score - home.score) / CLOSE[league];
  return Math.max(0, 1 - apart / 2) * (0.5 + 1.5 * Math.min(1, period / PERIODS[league]));
}

export interface FeaturedContext {
  /** The key of the game that plays. */
  playing: string | null;
  follows(game: Game): boolean;
  /** One of their channels shows it (or has it to watch again). */
  hasChannel(game: Game): boolean;
}

/**
 * The game to open on: the one that plays, else one of their teams' that is on, else the closest or biggest one
 * on now that a channel of theirs shows, else the next of their teams', else the biggest to come, else a
 * finished one they can watch again. A game nobody can watch only when there is no other.
 */
export function featuredGame(games: readonly Game[], { playing, follows, hasChannel }: FeaturedContext): Game | undefined {
  const watched = games.find((g) => g.key === playing);
  if (watched) return watched;
  const best = (list: readonly Game[], worth: (g: Game) => number) => {
    let top: Game | undefined;
    let most = -Infinity;
    for (const g of list) {
      const w = worth(g);
      if (w > most) {
        most = w;
        top = g;
      }
    }
    return top;
  };
  const live = games.filter((g) => g.phase === 'live');
  const soon = games.filter((g) => g.phase === 'scheduled').sort((a, b) => a.startMs - b.startMs);
  const over = games.filter((g) => g.phase === 'final');
  const worth = (g: Game) => bigness(g) + closeness(g);
  const shown = (list: readonly Game[]) => list.filter(hasChannel);
  const mine = (list: readonly Game[]) => list.filter(follows);
  return (
    best(shown(mine(live)), worth) ??
    best(mine(live), worth) ??
    best(shown(live), worth) ??
    shown(mine(soon))[0] ??
    mine(soon)[0] ??
    best(shown(soon), bigness) ??
    best(shown(mine(over)), bigness) ??
    best(shown(over), bigness) ??
    best(live, worth) ??
    best(soon, bigness) ??
    best(over, bigness) ??
    games[0]
  );
}

/** Games of followed teams first, the rest in the order they came. */
export function followedFirst(games: readonly Game[], follows: (game: Game) => boolean): Game[] {
  return [...games.filter(follows), ...games.filter((g) => !follows(g))];
}
