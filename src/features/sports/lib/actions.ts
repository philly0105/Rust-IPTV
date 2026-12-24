/**
 * What can be done about a game on a channel that shows it: watch it, from shortly before it starts; start it
 * over, or watch it again once it is over, from the channel's archive; record it, or be reminded of it, before.
 */

import type { EpgProgram } from '@/api/types';
import { canCatchUp, ms } from '@/features/live/lib/epgTime';

import { gameWindow } from './espn';
import type { StreamMatch } from './match';
import type { Game } from './types';

const MINUTE = 60_000;
/** Watch shows this long before the listed start: the broadcast's pre-game is on by then. */
export const WATCH_BEFORE_MS = 15 * MINUTE;
/** A synthetic programme starts this long before the listed start, so a replay or recording opens on the pre-game. */
const LEAD_MS = 10 * MINUTE;

const iso = (t: number): string => new Date(t).toISOString();

/** A real start time, not a placeholder (TBD, or a flex window note). */
export const isTimed = (game: Game): boolean => game.timeValid && !game.timeNote;

/**
 * The programme a replay or recording covers, titled with the game: the guide's when the match came
 * from it, else from 10 minutes before the start. Games often run past the league's typical length
 * (overtime, extra innings, a late first pitch), and a catch-up link or a recording stops at the
 * end, so the end is generous: an hour past the typical length (gameWindow), or the guide slot's
 * end when that is later. Null for a game without a real start time and no guide programme; with one,
 * the slot is kept as it is.
 */
export function gameProgram(game: Game, m: StreamMatch, title: string): EpgProgram | null {
  const end = isTimed(game) ? gameWindow(game).to : null;
  if (m.program) return end !== null && end > ms(m.program.end) ? { ...m.program, title, end: iso(end) } : { ...m.program, title };
  if (end === null) return null;
  return {
    channelId: m.channel.ref.itemId,
    start: iso(game.startMs - LEAD_MS),
    end: iso(end),
    title,
    // Not a guide programme: nothing may build a series rule on it.
    fromProvider: true,
  };
}

export type StreamAction = { kind: 'watch' } | { kind: 'replay' | 'record'; program: EpgProgram } | null;

/** A game with a real start time whose Watch is still to come: more than {@link WATCH_BEFORE_MS} before the start. */
export function watchesLater(game: Game, now: number): boolean {
  return game.phase === 'scheduled' && isTimed(game) && game.startMs - now > WATCH_BEFORE_MS;
}

/** The one action a channel offers for `game` at `now`, or null (no archive, no recording, or a postponed game). */
export function streamAction(game: Game, m: StreamMatch, now: number, canRecord: boolean, title: string): StreamAction {
  const soon = game.phase === 'scheduled' && isTimed(game) && game.startMs - now <= WATCH_BEFORE_MS;
  if (game.phase === 'live' || soon) return { kind: 'watch' };
  const program = gameProgram(game, m, title);
  if (!program) return null;
  if (game.phase === 'final') {
    if (!canCatchUp(program, m.channel, m.sourceKind, now)) return null;
    // A game that ended minutes ago: ask the archive for nothing past now.
    const end = Math.max(ms(program.start) + MINUTE, Math.min(ms(program.end), now));
    return { kind: 'replay', program: { ...program, end: iso(end) } };
  }
  if (game.phase === 'scheduled' && canRecord) return { kind: 'record', program };
  return null;
}

/** What a game on now starts over from, where the channel keeps an archive of it. */
export function startOverProgram(game: Game, m: StreamMatch, now: number, title: string): EpgProgram | null {
  if (game.phase !== 'live') return null;
  const program = gameProgram(game, m, title);
  return program && canCatchUp(program, m.channel, m.sourceKind, now) ? program : null;
}

/** What a reminder is set for before Watch comes, or null once it has, or when the programme is on already. */
export function remindProgram(game: Game, m: StreamMatch, now: number, title: string): EpgProgram | null {
  return watchesLater(game, now) ? gameProgram(game, m, title) : null;
}

/**
 * The channels of a game in the order they are offered: those that can do something now first, in matchGame's
 * order within each group, so a finished game's one archived copy never hides behind ones with nothing to
 * press. A name a source lists twice ("CA: TSN 1 (BK)" three times) is there once, the first of them: the
 * player's failover and its Alternate sources menu reach the other copies.
 */
export function orderStreams(game: Game, streams: readonly StreamMatch[] | undefined, now: number, canRecord: boolean, title: string): StreamMatch[] {
  const list = streams ?? [];
  const acts = (m: StreamMatch) => streamAction(game, m, now, canRecord, title) !== null;
  const seen = new Set<string>();
  return [...list.filter(acts), ...list.filter((m) => !acts(m))].filter((m) => {
    const name = `${m.sourceId}\n${m.channel.name.trim()}`;
    if (seen.has(name)) return false;
    seen.add(name);
    return true;
  });
}

/** What a game offers now, on the best of its channels. */
export interface GameOffer {
  /** Its channels, the best one first. */
  channels: readonly StreamMatch[];
  best: StreamMatch | undefined;
  /** What the best one can do now. */
  action: StreamAction;
  /** The first channel that can start a game on now over, and from where. */
  over: { match: StreamMatch; program: EpgProgram } | null;
  /** What a reminder is set for, before Watch comes. */
  remind: EpgProgram | null;
  /** What a recording covers: a game to come, and the rest of one on now. */
  record: EpgProgram | null;
}

export function gameOffer(game: Game, streams: readonly StreamMatch[] | undefined, { now, canRecord }: { now: number; canRecord: boolean }, title: string): GameOffer {
  const channels = orderStreams(game, streams, now, canRecord, title);
  const best = channels[0];
  if (!best) return { channels, best, action: null, over: null, remind: null, record: null };
  const action = streamAction(game, best, now, canRecord, title);
  let over: GameOffer['over'] = null;
  for (const match of channels) {
    const program = startOverProgram(game, match, now, title);
    if (program) {
      over = { match, program };
      break;
    }
  }
  const record = canRecord && (game.phase === 'live' || game.phase === 'scheduled') ? gameProgram(game, best, title) : null;
  return { channels, best, action, over, remind: remindProgram(game, best, now, title), record: record && ms(record.end) > now ? record : null };
}
