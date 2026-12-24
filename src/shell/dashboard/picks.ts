/**
 * What the top of Home offers: one thing filling the window and a few others a press away. In order, what
 * plays now, what was left half-watched, a favorite channel with something on, a title saved for later,
 * another channel, something new. Pure, from the lists Home reads for its rows anyway.
 */

import { itemKey, type Channel, type EpgProgram, type FavoriteEntry, type ItemRef, type PlaybackPosition, type RecentEntry, type SeriesItem, type VodItem, type WatchlistEntry } from '@/api/types';
import { snapshotTitle } from '@/lib/title';

import type { PlayingArchive, PlayingItem } from '../playing';
import { snapshotChannel } from './ChannelCardMenu';

interface PickBase {
  /** `itemKey(ref)`. */
  key: string;
  ref: ItemRef;
  /** The channel's name as the provider writes it, or the title without its year. */
  name: string;
  /** Its picture, so the same one is not offered twice under two names. */
  picture?: string | undefined;
}

export interface LivePick extends PickBase {
  kind: 'live';
  channel: Channel;
  /** On air now, at the times the app shows. */
  programme?: EpgProgram | undefined;
  /** While a past programme of the channel plays, which one: the picture is of that, and nothing on air is said beside it. */
  archive?: PlayingArchive | undefined;
}

export interface TitlePick extends PickBase {
  kind: 'title';
  /** Half-watched: where it was left. */
  position?: PlaybackPosition | undefined;
  /** The episode that plays, for a series that has no position yet. */
  episodeId?: string | undefined;
  /** Its catalog row, for a new arrival. */
  item?: VodItem | SeriesItem | undefined;
  posterUrl?: string | undefined;
  year?: number | undefined;
}

export type HomePick = LivePick | TitlePick;

/** What Home knows. A list still being asked for is undefined, and nothing after it is offered before it is there. */
export interface PickSources {
  playing: PlayingItem | null;
  /** Half-watched, the last one first. */
  half: readonly PlaybackPosition[] | undefined;
  /**
   * False with Continue watching switched off in Settings: then nothing half-watched is offered, whichever
   * list has it. What plays still is.
   */
  offerHalf: boolean;
  /** Favorite channels, in their order. */
  favorites: readonly FavoriteEntry[] | undefined;
  /** My List, the newest first. */
  saved: readonly WatchlistEntry[] | undefined;
  /** Channels watched lately. */
  recent: readonly RecentEntry[] | undefined;
  /** New movies and shows. */
  arrivals: readonly (VodItem | SeriesItem)[] | undefined;
  /** The first channels of the most used source, for someone with none of their own yet. */
  channels: readonly Channel[] | undefined;
  /** What each of these channels airs (by `itemKey`). */
  airing: ReadonlyMap<string, EpgProgram> | undefined;
  /** The sources there are. What plays from another one, or was on show from it, is not offered. */
  sources: { has(sourceId: string): boolean };
  /**
   * Whether an item (by `itemKey`) asks for the PIN: its picture and its name stay off the top of the
   * page. Undefined while that is being asked, which counts as a list still being asked for.
   */
  locked(key: string): boolean | undefined;
}

/** How many are offered. */
export const PICK_LIMIT = 6;

/** Everything on Home by its key, so that a pick on show keeps up with what changes about it. */
class Known {
  private readonly channels = new Map<string, Channel>();
  private readonly positions = new Map<string, PlaybackPosition>();
  private readonly saved = new Map<string, WatchlistEntry>();
  private readonly rows = new Map<string, VodItem | SeriesItem>();

  constructor(private readonly from: PickSources) {
    // The first of each counts: a real catalog row over a saved snapshot, the last thing watched over an older episode.
    const first = <T extends { ref: ItemRef }, V>(map: Map<string, V>, list: readonly T[] | undefined, value: (entry: T) => V) => {
      for (const e of list ?? []) if (!map.has(itemKey(e.ref))) map.set(itemKey(e.ref), value(e));
    };
    first(this.channels, from.channels, (c) => c);
    first(this.channels, from.favorites, (f) => snapshotChannel(f.ref, f.snapshot));
    first(this.channels, from.recent, (r) => snapshotChannel(r.ref, r.snapshot));
    first(this.positions, from.half, (p) => p);
    first(this.saved, from.saved, (s) => s);
    first(this.rows, from.arrivals, (v) => v);
  }

  get(ref: ItemRef): HomePick | undefined {
    const key = itemKey(ref);
    if (ref.contentType === 'live' || ref.contentType === 'radio') {
      const channel = this.channels.get(key);
      return channel && this.live(channel);
    }
    return this.title(ref);
  }

  live(channel: Channel): LivePick {
    const key = itemKey(channel.ref);
    const programme = this.from.airing?.get(key);
    return { kind: 'live', key, ref: channel.ref, name: channel.name, channel, programme, picture: programme?.icon };
  }

  title(ref: ItemRef): TitlePick | undefined {
    const key = itemKey(ref);
    const position = this.positions.get(key);
    const item = this.rows.get(key);
    const snapshot = position?.snapshot ?? this.saved.get(key)?.snapshot;
    if (!item && !snapshot && !position) return undefined;
    // A snapshot of an older version still carries the provider's year and tags.
    const base = snapshot && snapshotTitle(ref, snapshot.title);
    const posterUrl = item?.posterUrl ?? snapshot?.posterUrl;
    return {
      kind: 'title',
      key,
      ref,
      name: item ? item.titleBase || item.title : (base?.title ?? ''),
      position,
      item,
      posterUrl,
      year: item?.year ?? base?.year,
      picture: item?.backdropUrl ?? posterUrl,
    };
  }

  /** What plays, which may be nothing Home knows of (started from a search, or the guide). */
  playing(now: PlayingItem): HomePick {
    const known = this.get(now.ref);
    if (known?.kind === 'title') return !known.position && now.episodeId ? { ...known, episodeId: now.episodeId } : known;
    const key = itemKey(now.ref);
    if (now.ref.contentType === 'live' || now.ref.contentType === 'radio') {
      const pick = known ?? this.live({ ref: now.ref, name: now.title, categoryId: '', categoryName: '', isRadio: now.ref.contentType === 'radio' });
      // One that failed to play leaves the channel, with what is on it now.
      return now.archive && !now.failed ? { ...pick, archive: now.archive, programme: undefined, picture: undefined } : pick;
    }
    return { kind: 'title', key, ref: now.ref, name: snapshotTitle(now.ref, now.title).title, episodeId: now.episodeId };
  }
}

export interface PicksOnShow {
  /** The ones offered until now: they stay, in their places, for as long as they make sense. */
  picks: readonly HomePick[];
  /** The one that fills the window, which stays even when it leaves the list it came from (the favorite just taken off). */
  chosen: string | null;
}

const NONE: PicksOnShow = { picks: [], chosen: null };

export interface BuiltPicks {
  picks: HomePick[];
  /** More may come: a list, or a lock, is still being asked for. */
  pending: boolean;
  /** The chosen one, when it is there only because it fills the window: no list has it any more. */
  held?: HomePick | undefined;
}

/** `pick` as the lists have it now. While the guide has not answered, what was on is on still. */
function renewed(pick: HomePick, was: HomePick, guide: boolean): HomePick {
  return pick.kind === 'live' && was.kind === 'live' && !guide ? { ...pick, programme: was.programme, picture: was.picture } : pick;
}

/**
 * Up to {@link PICK_LIMIT} picks, and whether more may come. What is on show keeps its place when the
 * lists behind it change; what starts to play goes in front.
 */
export function buildPicks(from: PickSources, shown: PicksOnShow = NONE, limit = PICK_LIMIT): BuiltPicks {
  // Nothing takes the place of one that may be back in a moment.
  if (shown.picks.some((p) => from.locked(p.key) === undefined)) return { picks: [], pending: true };
  const known = new Known(from);
  const picks: HomePick[] = [];
  const keys = new Set<string>();
  const pictures = new Set<string>();
  const add = (pick: HomePick | undefined, again = false): boolean => {
    if (!pick || picks.length >= limit || keys.has(pick.key) || from.locked(pick.key) !== false || !from.sources.has(pick.ref.sourceId)) return false;
    if (!again && pick.picture && pictures.has(pick.picture)) return false;
    keys.add(pick.key);
    if (pick.picture) pictures.add(pick.picture);
    picks.push(pick);
    return true;
  };

  const unwanted = (pick: HomePick | undefined) => !from.offerHalf && pick?.kind === 'title' && !!pick.position;

  let held: HomePick | undefined;
  if (from.playing) add(known.playing(from.playing), true);
  for (const old of shown.picks) {
    const now = known.get(old.ref);
    if (unwanted(old) || unwanted(now)) continue;
    if (now) add(renewed(now, old, !!from.airing), true);
    // A half-watched title taken off that list goes; the one on show otherwise stays as it was, without the
    // archive it no longer plays.
    else if (old.key === shown.chosen && !(old.kind === 'title' && old.position)) {
      const still = old.kind === 'live' ? { ...old, archive: undefined } : old;
      if (add(still, true)) held = still;
    }
  }

  const { half, favorites, saved, recent, arrivals, channels, airing } = from;
  const onAir = (ref: ItemRef) => ref.contentType === 'live' && !!airing?.has(itemKey(ref));
  /** On air, those with a picture of the programme first. */
  const live = (list: readonly { ref: ItemRef }[] | undefined) => {
    const on = (list ?? []).filter((e) => onAir(e.ref)).map((e) => known.get(e.ref));
    return [...on.filter((p) => p?.picture), ...on.filter((p) => !p?.picture)];
  };
  const started = new Set((half ?? []).map((p) => itemKey(p.ref)));
  const guide = !!airing || (favorites?.length === 0 && recent?.length === 0 && channels?.length === 0);
  const fresh = [...(arrivals ?? [])].sort((a, b) => Number(!!b.backdropUrl) - Number(!!a.backdropUrl)).filter((v) => v.backdropUrl || v.posterUrl);

  // Each step: the lists it reads have answered, what it offers, and how many of them it takes at most.
  const steps: [ready: boolean, offers: () => readonly (HomePick | undefined)[], most: number][] = [
    [!!half, () => half!.map((p) => known.title(p.ref)), 1],
    [!!favorites && guide, () => live(favorites), 1],
    [!!saved, () => saved!.filter((e) => !e.watched && !started.has(itemKey(e.ref))).map((e) => known.title(e.ref)), 1],
    [!!favorites && guide, () => live(favorites), 2],
    [!!arrivals, () => fresh.map((v) => known.title(v.ref)), 1],
    [!!recent && guide, () => [...live(favorites), ...live(recent)], limit],
    [!!half, () => half!.map((p) => known.title(p.ref)), 3],
    [!!arrivals, () => fresh.map((v) => known.title(v.ref)), limit],
    [!!channels && guide, () => live(channels), limit],
    // No guide at all: the channels themselves.
    [!!channels, () => [...(favorites ?? []), ...(recent ?? []), ...(channels ?? [])].filter((e) => e.ref.contentType === 'live').map((e) => known.get(e.ref)), limit],
  ];
  let pending = false;
  for (const [ready, offers, most] of steps) {
    if (picks.length >= limit) break;
    pending = !ready;
    // What an earlier step or an earlier look put on show counts towards the most it takes.
    let taken = 0;
    for (const pick of ready ? offers() : []) {
      if (taken >= most || picks.length >= limit) break;
      if (!pick || unwanted(pick)) continue;
      if (from.locked(pick.key) === undefined) {
        pending = true;
        break;
      }
      if (keys.has(pick.key) || add(pick)) taken++;
    }
    if (pending) break;
  }
  return { picks, pending, held };
}

/** The pick that fills the window: the chosen one while it is offered, else the first. */
export function pickOnShow(picks: readonly HomePick[], chosen: string | null): HomePick | undefined {
  return picks.find((p) => p.key === chosen) ?? picks[0];
}
