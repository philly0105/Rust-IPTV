// Which game Game Day opens on, and the order it lists them in.
import { describe, expect, it } from 'vitest';

import { closeness, featuredGame, followedFirst } from '../lib/featured';
import type { Game } from '../lib/types';
import { HOUR, finalGame, game, liveGame, team } from './harness';

const HOME = team('NY', 'New York Knicks');
const AWAY = team('BOS', 'Boston Celtics');
/** A live game with this score in this period. */
const on = (id: string, away: number, home: number, over: Partial<Game> = {}) => liveGame(id, { period: 4, away: { ...AWAY, score: away }, home: { ...HOME, score: home }, ...over });

interface Known {
  playing?: string;
  mine?: string[];
  seen?: string[];
}
const pick = (games: Game[], { playing, mine = [], seen = games.map((g) => g.key) }: Known = {}) =>
  featuredGame(games, { playing: playing ?? null, follows: (g) => mine.includes(g.key), hasChannel: (g) => seen.includes(g.key) })?.key;

describe('the game it opens on', () => {
  const runaway = on('1', 120, 80);
  const thriller = on('2', 101, 100);
  const soon = game('3', { startMs: Date.now() + HOUR });
  const later = game('4', { startMs: Date.now() + 5 * HOUR });
  const over = finalGame('5');

  it('is the one that plays, whatever else is on', () => {
    expect(pick([runaway, thriller, over], { playing: over.key, mine: [thriller.key] })).toBe(over.key);
  });

  it("is one of their teams' that is on, else the closest", () => {
    expect(pick([thriller, runaway, soon], { mine: [runaway.key] })).toBe(runaway.key);
    expect(pick([runaway, thriller, soon], { mine: [soon.key] })).toBe(thriller.key);
  });

  it('is one that a channel of theirs shows, before a better one that none does', () => {
    expect(pick([thriller, runaway], { seen: [runaway.key] })).toBe(runaway.key);
    // Their own team's is worth telling even so.
    expect(pick([thriller, runaway], { seen: [runaway.key], mine: [thriller.key] })).toBe(thriller.key);
    // With nothing to watch at all, still a game.
    expect(pick([runaway, thriller, over], { seen: [] })).toBe(thriller.key);
  });

  it("with none on is their teams' next, else the biggest to come, else one to watch again", () => {
    expect(pick([later, soon, over], { mine: [later.key] })).toBe(later.key);
    expect(pick([later, soon], { mine: [later.key, soon.key] })).toBe(soon.key);
    const final = { ...later, seasonType: 3 };
    expect(pick([soon, final, over])).toBe(final.key);
    expect(pick([over, finalGame('6', { seasonType: 3 })])).toBe('nba:6');
  });

  it('is none on a day without games', () => {
    expect(pick([])).toBeUndefined();
  });

  it('hears nothing from a score that is hidden', () => {
    const quiet = (g: Game) => ({ ...g, period: 0, away: { ...g.away, score: null }, home: { ...g.home, score: null } });
    expect(closeness(quiet(thriller))).toBe(0);
    expect(pick([runaway, thriller].map(quiet))).toBe(runaway.key);
  });
});

describe('how close a game is', () => {
  it('counts for more the later it gets, and by the measure of its sport', () => {
    expect(closeness(on('1', 50, 49, { period: 1 }))).toBeLessThan(closeness(on('2', 101, 100)));
    expect(closeness(on('1', 100, 100))).toBeGreaterThan(closeness(on('2', 100, 94)));
    // Six runs are far apart, six points are not.
    expect(closeness(on('1', 7, 1, { league: 'mlb', period: 9 }))).toBe(0);
    expect(closeness(on('1', 27, 21, { league: 'nfl' }))).toBeGreaterThan(0);
    expect(closeness(finalGame('1'))).toBe(0);
  });
});

describe('the followed teams', () => {
  it('come first, each group in the order it came in', () => {
    const [a, b, c, d] = ['1', '2', '3', '4'].map((id) => game(id)) as [Game, Game, Game, Game];
    expect(followedFirst([a, b, c, d], (g) => g === d || g === b)).toEqual([b, d, a, c]);
  });
});
