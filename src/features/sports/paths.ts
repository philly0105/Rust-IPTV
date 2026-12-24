import { LEAGUES, type League } from './lib/types';

/** Where Game Day lives (a child of the shell layout route `/`). */
export const SPORTS_PATH = '/sports';

/** Game Day with one game in the picture at its top: where a card on another page leads. */
export function gamePath(key: string): string {
  return `${SPORTS_PATH}?game=${encodeURIComponent(key)}`;
}

/** `?league=nba` in the URL; anything else (or nothing) is every league, read as null. */
export function readLeague(value: string | null): League | null {
  return LEAGUES.find((l) => l === value) ?? null;
}

/** Days picked on the strip since the app started. */
const pickedDays = new Set<string>();

/** Notes a day picked on the strip, so its `?day=` holds for the rest of this run of the app. */
export function pickDay(day: string): void {
  pickedDays.add(day);
}

/**
 * `?day=YYYY-MM-DD` when it is one of `days` (the strip's Eastern dates) and was picked in this run
 * of the app; anything else is `today`. lastRoute saves the query and startup restores it, so a day
 * picked in an earlier run, or one that has slid out of the window, opens today, not an old date.
 */
export function readDay(value: string | null, days: readonly string[], today: string): string {
  return value !== null && days.includes(value) && pickedDays.has(value) ? value : today;
}

/** Whether "On my channels" hides the games no channel was found for: a UI preference, kept in localStorage. */
const STREAMS_ONLY_KEY = 'tsrust.sportsStreamsOnly';

export function readStreamsOnly(): boolean {
  try {
    return localStorage.getItem(STREAMS_ONLY_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeStreamsOnly(on: boolean): void {
  try {
    localStorage.setItem(STREAMS_ONLY_KEY, on ? '1' : '0');
  } catch {
    // storage blocked: the filter still applies, until the page opens again
  }
}

/**
 * Whether "1080p+" hides the streams whose channel name marks a lower quality: the page's own filter,
 * kept on this device like "On my channels". Live TV's quality filter is a setting of its own.
 */
const HD_ONLY_KEY = 'tsrust.sportsHdOnly';

export function readHdOnly(): boolean {
  try {
    return localStorage.getItem(HD_ONLY_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeHdOnly(on: boolean): void {
  try {
    localStorage.setItem(HD_ONLY_KEY, on ? '1' : '0');
  } catch {
    // storage blocked: the filter still applies, until the page opens again
  }
}

/** Whether "My teams" shows only the games of the teams the user follows (hooks/useFollowedTeams.ts). */
const MY_TEAMS_ONLY_KEY = 'tsrust.sportsMyTeamsOnly';

export function readMyTeamsOnly(): boolean {
  try {
    return localStorage.getItem(MY_TEAMS_ONLY_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeMyTeamsOnly(on: boolean): void {
  try {
    localStorage.setItem(MY_TEAMS_ONLY_KEY, on ? '1' : '0');
  } catch {
    // storage blocked: the filter still applies, until the page opens again
  }
}

/** The league picked last, opened when the URL names none: kept in localStorage like the filters. */
const LEAGUE_KEY = 'tsrust.sportsLeague';

export function readRememberedLeague(): League | null {
  try {
    return readLeague(localStorage.getItem(LEAGUE_KEY));
  } catch {
    return null;
  }
}

export function rememberLeague(league: League | null): void {
  try {
    if (league) localStorage.setItem(LEAGUE_KEY, league);
    else localStorage.removeItem(LEAGUE_KEY);
  } catch {
    // storage blocked: the league holds while the page is open
  }
}
