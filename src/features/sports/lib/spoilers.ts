/**
 * Scores off: the games as if nobody had told how they go. Everything that says a score or hints at the
 * winner is taken out of the game itself, before any part of the page sees it, so no picture, line, menu or
 * name read by a screen reader can give one away.
 */

import type { Game, GameTeam } from './types';

/** A record after the game tells who won it, and one from today how yesterday went. */
const quietTeam = (team: GameTeam): GameTeam => ({ ...team, score: null, winner: null, record: null });

/** A note about the game's place in the season stays ("NFC Championship"), one that tells a result goes. */
const TELLS = /\b(?:leads?|leading|wins?|won|beats?|lost|tied?|ties|advances?|eliminated?|clinch\w*|sweeps?|\d+-\d+)\b/i;

const quiet = new WeakMap<Game, Game>();

/**
 * `game` without its scores, winner, records and series, and while it is on without its clock: overtime, extra
 * innings and a home side that still bats in the ninth all say how it stands. The same object for the same
 * game, so a card that did not change keeps its render.
 */
export function withoutScores(game: Game): Game {
  let out = quiet.get(game);
  if (!out) {
    const { situation: _situation, clock: _clock, ...rest } = game;
    out = {
      ...rest,
      home: quietTeam(game.home),
      away: quietTeam(game.away),
      detail: '',
      shortDetail: '',
      displayClock: '',
      period: 0,
      seriesSummary: null,
      note: game.note !== null && TELLS.test(game.note) ? null : game.note,
    };
    quiet.set(game, out);
  }
  return out;
}

/** The games as the page may show them. */
export function gamesToShow(games: readonly Game[], scores: boolean): readonly Game[] {
  return scores ? games : games.map(withoutScores);
}
