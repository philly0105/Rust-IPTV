/**
 * What the Search page makes of its results: the one answer it puts first, the guide's programmes in
 * the order a person would want them, and what was most likely meant when nothing matched.
 */

import { itemKey, type Channel, type GuideSearchHit, type SeriesItem, type VodItem } from '@/api/types';
import { ms } from '@/features/live/lib/epgTime';
import { splitPlaceTag } from '@/lib/channelName';

import { groupDuplicateHits, searchTerms, type SearchGroup, type SearchHit } from './search';

/** A name as it is compared: its words, without case, accents and punctuation. */
const folded = (text: string) => searchTerms(text).join(' ');

/**
 * How well a name answers what was typed: all of it (5), its beginning (4), the start of some of its
 * words (3), somewhere inside (2), or not at all (0; the match was in something else, or in an
 * earlier query still on screen).
 */
export function fitOf(name: string, query: string): number {
  const terms = searchTerms(query);
  if (terms.length === 0) return 0;
  const typed = terms.join(' ');
  const whole = folded(name);
  if (whole === typed) return 5;
  if (whole.startsWith(typed)) return 4;
  const words = whole.split(' ');
  if (terms.every((t) => words.some((w) => w.startsWith(t)))) return 3;
  return whole.includes(typed) ? 2 : 0;
}

/** One programme of the guide, with the other channels that air the same thing at the same time. */
export interface ProgrammeRow {
  key: string;
  hit: GuideSearchHit;
  /** Its place among all hits: what Back's return and the keyboard find it by. */
  index: number;
  at: number;
  end: number;
  also: { hit: GuideSearchHit; index: number }[];
}

/**
 * Hits (in start order) folded by title and start, as the guide's own search folds them (foldHits):
 * one airing on fifty channels is one thing to find, not fifty.
 */
export function foldProgrammes(hits: readonly GuideSearchHit[]): ProgrammeRow[] {
  const rows = new Map<string, ProgrammeRow>();
  hits.forEach((hit, index) => {
    const at = ms(hit.program.start);
    const key = `${hit.program.title.trim().toLowerCase()}\u0000${at}`;
    const row = rows.get(key);
    if (row) row.also.push({ hit, index });
    else rows.set(key, { key: `${itemKey(hit.ref)}@${at}`, hit, index, at, end: ms(hit.program.end), also: [] });
  });
  return [...rows.values()];
}

/** Local midnight of the day `at` falls on. */
function dayStart(at: number): number {
  const d = new Date(at);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function programmesByDay(rows: readonly ProgrammeRow[]): { day: number; rows: ProgrammeRow[] }[] {
  const days: { day: number; rows: ProgrammeRow[] }[] = [];
  for (const row of rows) {
    const day = dayStart(row.at);
    const last = days[days.length - 1];
    if (last?.day === day) last.rows.push(row);
    else days.push({ day, rows: [row] });
  }
  return days;
}

/**
 * The rows in the order Top results shows them: what fits the query best first, the soonest among
 * equals, and every title once before any title's later airings, so a show on every hour does not
 * fill the list by itself. What is over is left out.
 */
export function leadingProgrammes(rows: readonly ProgrammeRow[], query: string, now: number): ProgrammeRow[] {
  const scored = rows
    .filter((row) => row.end > now)
    .map((row) => ({ row, fit: fitOf(row.hit.program.title, query) }))
    .sort((a, b) => b.fit - a.fit || a.row.at - b.row.at || a.row.index - b.row.index);
  const seen = new Set<string>();
  const first: ProgrammeRow[] = [];
  const again: ProgrammeRow[] = [];
  for (const { row } of scored) {
    const title = folded(row.hit.program.title);
    (seen.has(title) ? again : first).push(row);
    seen.add(title);
  }
  return [...first, ...again];
}

export type BestAnswer =
  /** `others`: copies of the title in more sources. */
  | { kind: 'title'; hit: SearchHit; others: readonly SearchHit[] }
  | { kind: 'channel'; hit: SearchHit }
  | { kind: 'programme'; row: ProgrammeRow };

export interface BestAnswerInput {
  groups: readonly SearchGroup[];
  /** In the order of {@link leadingProgrammes}. */
  programmes: readonly ProgrammeRow[];
  query: string;
  /** What asks for the PIN is no answer to show: its picture and what it is about are what the PIN keeps. */
  locked: (hit: SearchHit) => boolean;
  /** Something the user has already: started, saved, a favorite. */
  known: (hit: SearchHit) => boolean;
}

/** Hits of a type that are weighed: the catalogue ranks them, so the best fit is near the top. */
const WEIGHED = 24;

/**
 * The likeliest answer to a query: what fits it best, and among equals what the user has already, a
 * title before a channel, a channel before a programme. A number is the channel at that number.
 */
export function bestAnswer({ groups, programmes, query, locked, known }: BestAnswerInput): BestAnswer | undefined {
  let best: BestAnswer | undefined;
  let score = 0;
  const weigh = (value: number, answer: () => BestAnswer) => {
    if (value <= score) return;
    score = value;
    best = answer();
  };
  const number = /^\d{1,5}$/.test(query.trim()) ? Number(query) : undefined;
  for (const group of groups) {
    if (group.kind === 'live') {
      for (const hit of group.hits.slice(0, WEIGHED)) {
        if (locked(hit)) continue;
        const channel = hit.item as Channel;
        const fit = number !== undefined && channel.number === number ? 5 : fitOf(splitPlaceTag(channel.name).name, query);
        weigh(fit + 0.1 + (known(hit) ? 0.5 : 0), () => ({ kind: 'channel', hit }));
      }
      continue;
    }
    for (const { hit, others } of groupDuplicateHits(group.hits.slice(0, WEIGHED))) {
      if (locked(hit)) continue;
      const item = hit.item as VodItem | SeriesItem;
      // A title can match by more than its name, and is still something to watch.
      const fit = fitOf(item.titleBase || hit.title, query) || 1.5;
      weigh(fit + 0.2 + ([hit, ...others].some(known) ? 0.5 : 0), () => ({ kind: 'title', hit, others }));
    }
  }
  const row = programmes[0];
  if (row) weigh(fitOf(row.hit.program.title, query), () => ({ kind: 'programme', row }));
  return best;
}

/** How many slips of the finger lie between two words: a letter missing, added, wrong, or swapped with its neighbour. */
export function slips(a: string, b: string): number {
  const from = [...a];
  const to = [...b];
  let before: number[] = [];
  let last = Array.from({ length: to.length + 1 }, (_, j) => j);
  for (let i = 1; i <= from.length; i++) {
    const row = [i];
    for (let j = 1; j <= to.length; j++) {
      let cost = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + (from[i - 1] === to[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && from[i - 1] === to[j - 2] && from[i - 2] === to[j - 1]) cost = Math.min(cost, before[j - 2]! + 1);
      row.push(cost);
    }
    before = last;
    last = row;
  }
  return last[to.length]!;
}

/** Shorter than this, nearly every word is a near miss of every other. */
const NEAR_MIN = 4;
/** Letters of a word that are asked for when the whole of it found nothing. */
const PROBE_HEAD = 3;
const PROBE_TAIL = 4;

/**
 * What to ask the library for when a query found nothing, to find names near it: the beginning of its
 * longest word, then its end, since a slip is seldom in both. None for a query too short to guess at.
 */
export function nearProbes(query: string): string[] {
  const longest = searchTerms(query).sort((a, b) => b.length - a.length)[0] ?? '';
  const letters = [...longest];
  if (letters.length < NEAR_MIN) return [];
  return [letters.slice(0, PROBE_HEAD).join(''), letters.slice(-PROBE_TAIL).join('')];
}

/**
 * What was most likely meant by a query that found nothing: whole names within a slip or so for every
 * four letters, or single words of them, nearest first.
 */
export function nearMisses(query: string, names: readonly string[], limit = 4): string[] {
  const typed = folded(query);
  const length = [...typed].length;
  const most = Math.floor(length / NEAR_MIN);
  if (most < 1) return [];
  const found = new Map<string, { say: string; slips: number; count: number }>();
  const weigh = (say: string) => {
    const name = folded(say);
    // Too long or too short to lie that near: skipped before the letters are compared.
    if (!name || name === typed || Math.abs([...name].length - length) > most) return;
    const seen = found.get(name);
    if (seen) {
      seen.count += 1;
      return;
    }
    const n = slips(typed, name);
    if (n <= most) found.set(name, { say, slips: n, count: 1 });
  };
  for (const name of names) {
    weigh(name);
    const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    if (words.length > 1) words.forEach(weigh);
  }
  return [...found.values()]
    .sort((a, b) => a.slips - b.slips || b.count - a.count)
    .slice(0, limit)
    .map((x) => x.say);
}
