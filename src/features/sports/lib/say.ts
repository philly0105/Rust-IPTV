/** A game in words: its clock, its start, its teams, short for a tile and in full for a line or a screen reader. */

import type { TFunction } from 'i18next';

import { formatClock, formatDay } from '@/features/live/lib/epgTime';
import { dateTimeFormat, intlLocale, listSeparator } from '@/lib/intl';

import { isTimed } from './actions';
import type { Game, GameTeam } from './types';

type T = TFunction<'sports'>;

/** The viewer's local date of `t` as 'YYYY-MM-DD', to compare with a game's Eastern date. */
function localDate(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** "Final", or "Final/OT", "Final/2OT", "Final/10" (extra innings) from ESPN's short detail. */
export function finalLabel(game: Game, t: T): string {
  const extra = /^Final\/(\S+)$/i.exec(game.shortDetail.trim())?.[1];
  return extra ? t('finalAfter', { period: extra }) : t('final');
}

/** "Q3", or past the fourth quarter "OT", "2OT". */
function periodShort(period: number, t: T): string {
  if (period <= 4) return t('periodQuarter', { n: period });
  const ot = period - 4;
  return ot === 1 ? t('periodOvertime') : t('periodOvertimeN', { n: ot });
}

/** The number as English and French write it in front of a noun; the other languages' texts carry their own ending. */
function ordinal(n: number, lang: string): string {
  if (/^fr\b/i.test(lang)) return n === 1 ? '1er' : `${n}e`;
  if (!/^en\b/i.test(lang)) return String(n);
  return `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;
}

/** "3rd quarter", "Overtime", "2nd overtime". */
function periodLong(period: number, lang: string, t: T): string {
  if (period <= 4) return t('quarterNth', { nth: ordinal(period, lang) });
  const ot = period - 4;
  return ot === 1 ? t('overtime') : t('overtimeNth', { nth: ordinal(ot, lang) });
}

/**
 * How far a live game is, in the user's language, built from the status ESPN's parser read (lib/espn.ts):
 * `short` for a tile ("Q3 4:12"), else for a line ("3rd quarter, 4:12 left"). A status it could not read (a rain
 * delay) keeps ESPN's words, and English keeps them for breaks and innings ("End of 1st", "Top 5th"). Empty when
 * nothing is known, or nothing may be told.
 */
export function clockLabel(game: Game, lang: string, t: T, short = false): string {
  const theirs = game.shortDetail || game.displayClock;
  const c = game.clock;
  if (!c) return theirs;
  const period = (n: number) => (short ? periodShort(n, t) : periodLong(n, lang, t));
  if (c.kind === 'running') return c.clock ? t(short ? 'clockAt' : 'clockLeft', { period: period(c.period), clock: c.clock }) : period(c.period);
  if (theirs && /^en\b/i.test(lang)) return theirs;
  switch (c.kind) {
    case 'halftime':
      return t('halftime');
    case 'endOfPeriod':
      return t('endOfPeriod', { period: period(c.period) });
    case 'inning':
      return t(c.half === 'top' ? 'inningTop' : c.half === 'bottom' ? 'inningBottom' : c.half === 'middle' ? 'inningMiddle' : 'inningEnd', { n: c.inning });
  }
}

/** Spaces a line does not break at. */
const unbroken = (text: string): string => text.replace(/\s/g, '\u00a0');

/**
 * "8:20 PM", "TBD" without a real time, and "Fri, 1:20 AM" for a late Eastern game that falls on the next day
 * further east: the weekday alone, for the date is the picked day's own or the one after it. A line that is too
 * short for both breaks between the two and nowhere else.
 */
export function startLabel(game: Game, lang: string, t: T): string {
  if (!isTimed(game)) return t('tbd');
  const time = unbroken(formatClock(game.startMs, lang));
  if (localDate(game.startMs) === game.etDate) return time;
  const day = dateTimeFormat(intlLocale(lang), { weekday: 'short' }).format(game.startMs);
  return t('dayTime', { day: unbroken(day), time });
}

/** The same with the day in front, for a game that stands alone: "Today, 8:20 PM", "Fri, Dec 25, 8:20 PM", or the day alone once it is over. */
export function dayLabel(game: Game, today: string, lang: string, t: T): string {
  const over = game.phase === 'final';
  if (over && game.etDate === today) return '';
  const [y = NaN, m = NaN, d = NaN] = game.etDate.split('-').map(Number);
  const day = game.etDate === today ? t('today') : formatDay(new Date(y, m - 1, d, 12).getTime(), lang);
  if (over) return day;
  if (!isTimed(game)) return t('dayTime', { day, time: t('tbd') });
  // A late Eastern game falls on the next day further east.
  const there = localDate(game.startMs) === game.etDate ? day : formatDay(game.startMs, lang);
  return t('dayTime', { day: there, time: formatClock(game.startMs, lang) });
}

/** "Chicago Gales at Boston Harbors": the player's subtitle, a recording's title. */
export function matchUp(game: Game, t: T): string {
  return t('matchup', { away: game.away.displayName, home: game.home.displayName });
}

/** "Gales at Harbors", where room is short. */
export function shortMatchUp(game: Game, t: T): string {
  return t('matchup', { away: game.away.shortDisplayName, home: game.home.shortDisplayName });
}

/** The two teams in the order this language names them, visitors first ("A at B") or hosts first ("B – A"). */
export function inOrder(game: Game, t: T): readonly [GameTeam, GameTeam] {
  const said = t('matchup', { away: '\ue000', home: '\ue001' });
  return said.indexOf('\ue000') < said.indexOf('\ue001') ? [game.away, game.home] : [game.home, game.away];
}

/** The text around the two names of a match-up, to set each name apart: `['', ' at ', '']`. */
export function matchUpParts(t: T): readonly string[] {
  return t('matchup', { away: '\ue000', home: '\ue001' }).split(/[\ue000\ue001]/);
}

/** "Ranked 12 Riverton Academy": a poll rank is a small number on screen. */
const spokenTeam = (team: GameTeam, t: T): string => (team.rank === null ? team.displayName : `${t('ranked', { rank: team.rank })} ${team.displayName}`);

/** For a screen reader: "Chicago Gales 17, Boston Harbors 21", or the match-up while there is no score to tell. */
export function spokenGame(game: Game, lang: string, t: T): string {
  if (game.away.score === null || game.home.score === null) return t('matchup', { away: spokenTeam(game.away, t), home: spokenTeam(game.home, t) });
  return inOrder(game, t)
    .map((team) => `${spokenTeam(team, t)} ${team.score}`)
    .join(listSeparator(lang));
}
