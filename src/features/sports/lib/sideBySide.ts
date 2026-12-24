/**
 * Several games at once: which channel each one takes, so that no account is asked for more streams than it
 * allows. A panel counts every open stream and refuses or kicks the one past its limit.
 */

import type { StreamMatch } from './match';

/** As many games as Multi-view has places for. */
export const MOST_GAMES = 4;

/** How many streams an account still allows now, by source id. A source left out has no limit anyone knows of. */
export type StreamRoom = ReadonlyMap<string, number>;

export interface WallGame {
  key: string;
  /** The channels that show it now, best first. */
  streams: readonly StreamMatch[];
}

export interface WallPlan {
  /** The channel each game takes, by game key. */
  channels: ReadonlyMap<string, StreamMatch>;
  /** The games that got none, in the order they were picked. */
  left: readonly string[];
  /** The accounts whose limit is why, by source id. Empty when the games left only share a channel with another. */
  limits: readonly string[];
}

const sameChannel = (a: StreamMatch, b: StreamMatch) => a.sourceId === b.sourceId && a.channel.ref.itemId === b.channel.ref.itemId;

/** The few channels worth trying: with so many games, no account needs to offer one of them more than that. */
function shortlist(streams: readonly StreamMatch[]): StreamMatch[] {
  const perSource = new Map<string, number>();
  return streams.filter((m) => {
    const n = perSource.get(m.sourceId) ?? 0;
    perSource.set(m.sourceId, n + 1);
    return n < MOST_GAMES;
  });
}

/**
 * Gives as many of `games` a channel as their accounts allow, those picked first before the others, and each the
 * best one that leaves the rest theirs. Two games never share a channel. Tries every way there is.
 */
export function planWall(games: readonly WallGame[], room: StreamRoom): WallPlan {
  const lists = games.map((g) => shortlist(g.streams));
  let best: readonly (StreamMatch | null)[] = games.map(() => null);
  let least = Infinity;
  const picked: (StreamMatch | null)[] = [];
  const used = (sourceId: string, among: readonly (StreamMatch | null)[]) => among.filter((m) => m?.sourceId === sourceId).length;
  const walk = (cost: number) => {
    if (cost >= least) return;
    const i = picked.length;
    if (i === games.length) {
      best = [...picked];
      least = cost;
      return;
    }
    lists[i]!.forEach((m, rank) => {
      if (used(m.sourceId, picked) >= (room.get(m.sourceId) ?? Infinity) || picked.some((p) => p && sameChannel(p, m))) return;
      picked.push(m);
      walk(cost + rank);
      picked.pop();
    });
    // Left out: dearer than the last of its channels, and the dearer the earlier it was picked.
    picked.push(null);
    walk(cost + 1000 - i);
    picked.pop();
  };
  walk(0);
  const without = games.filter((_, i) => !best[i]);
  const full = new Set(without.flatMap((g) => g.streams.map((m) => m.sourceId)).filter((id) => used(id, best) >= (room.get(id) ?? Infinity)));
  return {
    channels: new Map(best.flatMap((m, i) => (m ? [[games[i]!.key, m] as const] : []))),
    left: without.map((g) => g.key),
    limits: [...full],
  };
}
