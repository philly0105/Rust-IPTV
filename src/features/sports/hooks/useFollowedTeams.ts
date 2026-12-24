/**
 * The teams the user follows on Game Day, by `${league}:${ESPN team id}`. A UI preference, so in
 * localStorage like the page's filters, and one store for every card, so following a team in one place
 * marks it in all of them at once. What a team looks like is kept beside it, from the last game it was
 * seen in, so a followed team can be shown on a day it does not play.
 */

import { useSyncExternalStore } from 'react';

import type { Game, GameTeam, League } from '../lib/types';

const KEY = 'tsrust.sportsTeams';
const LOOKS_KEY = 'tsrust.sportsTeamLooks';

/** What it takes to draw a team without a game of it at hand. */
export type TeamLook = Pick<GameTeam, 'abbreviation' | 'displayName' | 'shortDisplayName' | 'logo' | 'color' | 'alternateColor'>;

let followed: ReadonlySet<string> | null = null;
let looks: ReadonlyMap<string, TeamLook> | null = null;
const listeners = new Set<() => void>();

function stored(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

function store(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage blocked: the team stays followed until the app closes
  }
}

function read(): ReadonlySet<string> {
  if (!followed) {
    const raw = stored(KEY);
    followed = new Set(Array.isArray(raw) ? raw.filter((k): k is string => typeof k === 'string') : []);
  }
  return followed;
}

const isLook = (v: unknown): v is TeamLook => typeof v === 'object' && v !== null && typeof (v as TeamLook).displayName === 'string' && typeof (v as TeamLook).shortDisplayName === 'string';

function readLooks(): ReadonlyMap<string, TeamLook> {
  if (!looks) {
    const raw = stored(LOOKS_KEY);
    looks = new Map(typeof raw === 'object' && raw !== null ? Object.entries(raw).filter((e): e is [string, TeamLook] => isLook(e[1])) : []);
  }
  return looks;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const lookOf = ({ abbreviation, displayName, shortDisplayName, logo, color, alternateColor }: TeamLook): TeamLook => ({
  abbreviation,
  displayName,
  shortDisplayName,
  logo,
  color,
  alternateColor,
});

/** Keeps the looks of the teams still followed, with `more` added; stored only when that changes them. */
function keepLooks(more: readonly (readonly [string, TeamLook])[]): boolean {
  const next = new Map([...readLooks(), ...more].filter(([key]) => read().has(key)));
  const json = JSON.stringify(Object.fromEntries(next));
  if (json === JSON.stringify(Object.fromEntries(readLooks()))) return false;
  looks = next;
  store(LOOKS_KEY, Object.fromEntries(next));
  return true;
}

function changed(): void {
  for (const l of listeners) l();
}

/** The key a followed team is stored under: ESPN's team ids are unique within a league. */
export function teamKey(league: League, team: Pick<GameTeam, 'id'>): string {
  return `${league}:${team.id}`;
}

/** The league a key was made for. */
export function leagueOfKey(key: string): League {
  return key.slice(0, key.indexOf(':')) as League;
}

export function setFollowed(key: string, on: boolean, team?: TeamLook): void {
  const next = new Set(read());
  if (on) next.add(key);
  else next.delete(key);
  followed = next;
  store(KEY, [...next]);
  // The look stays in memory after an unfollow, so taking it back shows the team as it was.
  if (on && team) keepLooks([[key, lookOf(team)]]);
  changed();
}

/** Takes the looks of the followed teams from games at hand: a new logo, and the teams followed before looks were kept. */
export function noteTeams(games: readonly Game[]): void {
  const teams = read();
  if (teams.size === 0) return;
  const seen = games.flatMap((g) => [g.away, g.home].map((t) => [teamKey(g.league, t), lookOf(t)] as const)).filter(([key]) => teams.has(key));
  if (seen.length > 0 && keepLooks(seen)) changed();
}

/** True when either team of `game` is followed. */
export function followsGame(teams: ReadonlySet<string>, game: Game): boolean {
  return teams.has(teamKey(game.league, game.home)) || teams.has(teamKey(game.league, game.away));
}

export function useFollowedTeams(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, read, read);
}

/** What the followed teams look like, by key. One without a look has not had a game since it was followed. */
export function useTeamLooks(): ReadonlyMap<string, TeamLook> {
  return useSyncExternalStore(subscribe, readLooks, readLooks);
}

/** Tests: read localStorage again on the next use. */
export function forgetFollowedTeamsForTests(): void {
  followed = null;
  looks = null;
}
