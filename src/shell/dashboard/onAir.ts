/** What is on now on the channels Home shows: pure helpers over one `epg.nowNext` answer. */

import { itemKey, type Channel, type EpgNowNext, type EpgProgram, type ItemRef, type RecentEntry } from '@/api/types';
import { isValidProgram, ms, shiftProgram } from '@/features/live/lib/epgTime';

import { snapshotChannel } from './ChannelCardMenu';

type NowNext = Readonly<Record<string, EpgNowNext>>;

/** How far a programme has run, 0..1. `offsetMinutes`: `settings.epgOffsetMinutes`; the programme is shown moved by it. */
export function programmeProgress(start?: string, end?: string, offsetMinutes = 0, now = Date.now()): number | undefined {
  if (!start || !end) return undefined;
  const s = Date.parse(start);
  const e = Date.parse(end);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return undefined;
  return Math.max(0, Math.min(1, (now - offsetMinutes * 60_000 - s) / (e - s)));
}

/** Whole minutes until `end` (at least 1), with the guide offset applied; undefined without an end. */
export function programmeMinutesLeft(end: string | undefined, offsetMinutes = 0, now = Date.now()): number | undefined {
  const e = end ? Date.parse(end) : NaN;
  if (!Number.isFinite(e)) return undefined;
  return Math.max(1, Math.round((e - (now - offsetMinutes * 60_000)) / 60_000));
}

/**
 * When a now/next answer first goes out of date (epoch ms, with the guide offset applied): the
 * earliest end of a programme on now, or start of the next one on a channel with nothing on.
 * Undefined when it lists neither; a guide that arrives later comes in through epg.changed.
 */
export function firstProgrammeEnd(nowNext: NowNext | undefined, offsetMinutes = 0): number | undefined {
  let first: number | undefined;
  for (const entry of Object.values(nowNext ?? {})) {
    const at = entry.now ? entry.now.end : entry.next?.start;
    const t = at ? Date.parse(at) : NaN;
    if (Number.isFinite(t) && (first === undefined || t < first)) first = t;
  }
  return first === undefined ? undefined : first + offsetMinutes * 60_000;
}

/**
 * What each channel of an answer airs, by `itemKey`, at the times the app shows (moved by the guide
 * offset). A programme the answer still lists but that has ended is not on air. What is on a channel that
 * asks for the PIN, or that may (`locked`), is left out, as Live TV's lists leave it out.
 */
export function airingNow(nowNext: NowNext | undefined, offsetMinutes = 0, now = Date.now(), locked?: (key: string) => boolean | undefined): Map<string, EpgProgram> {
  const out = new Map<string, EpgProgram>();
  for (const [key, entry] of Object.entries(nowNext ?? {})) {
    const { now: programme } = entry;
    if (!programme || (locked && locked(key) !== false)) continue;
    if (!isValidProgram(programme)) {
      out.set(key, programme);
      continue;
    }
    const shown = shiftProgram(programme, offsetMinutes);
    if (ms(shown.end) > now) out.set(key, shown);
  }
  return out;
}

/** A live channel Home can show on air: where it came from and the channel the menu acts on. */
export interface LiveCandidate {
  ref: ItemRef;
  name: string;
  logoUrl?: string;
  channel: Channel;
  /** From the source's first channels, not the user's own. */
  fill?: boolean;
}

/** On now shows at most this many programmes. */
export const ON_NOW_LIMIT = 24;
/** At most this many channels are asked about in the one `epg.nowNext` call Home makes. */
export const NOW_NEXT_LIMIT = 48;

/**
 * The channels On now asks the guide about, in order: the favorites, recently watched channels, then the
 * first channels of the most used source (so someone with nothing watched yet, an M3U user above all,
 * still sees live TV on Home: SH-home-empty-m3u, CB-PROGRAM-ART), marked `fill`. One entry per channel;
 * radio stays out (stations rarely have a guide).
 */
export function liveCandidates(own: readonly LiveEntry[], fill: readonly Channel[], limit = NOW_NEXT_LIMIT): LiveCandidate[] {
  const seen = new Set<string>();
  const out: LiveCandidate[] = [];
  const add = (c: LiveCandidate) => {
    if (out.length >= limit || c.ref.contentType !== 'live') return;
    const key = itemKey(c.ref);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(c);
  };
  // The source's own row says more than the snapshot of a favorite (its number, its archive).
  const rows = new Map(fill.map((c) => [itemKey(c.ref), c]));
  for (const e of own) {
    add({ ref: e.ref, name: e.snapshot.title, logoUrl: e.snapshot.posterUrl, channel: rows.get(itemKey(e.ref)) ?? snapshotChannel(e.ref, e.snapshot) });
  }
  for (const ch of fill) add({ ref: ch.ref, name: ch.name, logoUrl: ch.logoUrl, channel: ch, fill: true });
  return out;
}

/** A favorite or a recently watched channel. */
export type LiveEntry = Pick<RecentEntry, 'ref' | 'snapshot'>;

export type OnNowItem = LiveCandidate & { programme: EpgProgram; progress: number | undefined; left: number | undefined };

/** The candidates with a programme on air now, in candidate order, at most `limit`. */
export function onNowItems(
  candidates: readonly LiveCandidate[],
  nowNext: NowNext | undefined,
  offsetMinutes = 0,
  now = Date.now(),
  limit = ON_NOW_LIMIT,
): OnNowItem[] {
  if (!nowNext) return [];
  const out: OnNowItem[] = [];
  for (const c of candidates) {
    const programme = nowNext[itemKey(c.ref)]?.now;
    if (!programme) continue;
    const progress = programmeProgress(programme.start, programme.end, offsetMinutes, now);
    // A programme the guide still lists as now but that ended (a stale cache) is not on air.
    if (progress !== undefined && progress >= 1) continue;
    out.push({ ...c, programme, progress, left: programmeMinutesLeft(programme.end, offsetMinutes, now) });
    if (out.length >= limit) break;
  }
  return out;
}

/** What fits: three lines of tiles, so the grid is a block however many channels there are. */
export const ON_NOW_LINES = 3;

/** How many tiles stand side by side in a window `width` px wide, with a page margin of `gutter` px; `rem` in px. */
export function onNowColumns(width: number, gutter: number, rem: number): number {
  return Math.max(2, Math.floor((width - 2 * gutter + 1.75 * rem) / (22.75 * rem)));
}
