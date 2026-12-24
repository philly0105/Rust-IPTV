/**
 * What the top of Home offers: one thing filling the window and a few others a press away. In order, what
 * plays now, what was left half-watched, a favorite channel with something on, a title saved for later,
 * another channel, something new. Pure, from the lists Home reads for its rows anyway.
 */

import { itemKey, type Channel, type EpgProgram, type FavoriteEntry, type ItemRef, type PlaybackPosition, type RecentEntry, type SeriesItem, type VodItem, type WatchlistEntry } from '@/api/types';
import { snapshotTitle } from '@/lib/title';

import type { PlayingItem } from '../playing';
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
  /** Items that ask for the PIN: their pictures and programmes stay off the top of the page. */
  locked: ReadonlySet<string> | undefined;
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
    if (known) return known.kind === 'title' && !known.position && now.episodeId ? { ...known, episodeId: now.episodeId } : known;
    const key = itemKey(now.ref);
    if (now.ref.contentType === 'live' || now.ref.contentType === 'radio') {
      return this.live({ ref: now.ref, name: now.title, categoryId: '', categoryName: '', isRadio: now.ref.contentType === 'radio' });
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

/**
 * Up to {@link PICK_LIMIT} picks, and whether more may come. What is on show keeps its place when the
 * lists behind it change; what starts to play goes in front.
 */
export function buildPicks(from: PickSources, shown: PicksOnShow = NONE, limit = PICK_LIMIT): { picks: HomePick[]; pending: boolean } {
  if (!from.locked) return { picks: [], pending: true };
  const known = new Known(from);
  const locked = from.locked;
  const picks: HomePick[] = [];
  const keys = new Set<string>();
  const pictures = new Set<string>();
  const add = (pick: HomePick | undefined, again = false): boolean => {
    if (!pick || picks.length >= limit || keys.has(pick.key) || locked.has(pick.key)) return false;
    if (!again && pick.picture && pictures.has(pick.picture)) return false;
    keys.add(pick.key);
    if (pick.picture) pictures.add(pick.picture);
    picks.push(pick);
    return true;
  };

  if (from.playing) add(known.playing(from.playing), true);
  for (const old of shown.picks) {
    // A half-watched title taken off that list goes; the one on show otherwise stays as it was.
    add(known.get(old.ref) ?? (old.key === shown.chosen && !(old.kind === 'title' && old.position) ? old : undefined), true);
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
    if (!ready) {
      pending = true;
      break;
    }
    // What an earlier step or an earlier look put on show counts towards the most it takes.
    let taken = 0;
    for (const pick of offers()) {
      if (taken >= most) break;
      if (pick && (keys.has(pick.key) || add(pick))) taken++;
    }
  }
  return { picks, pending };
}

/** The pick that fills the window: the chosen one while it is offered, else the first. */
export function pickOnShow(picks: readonly HomePick[], chosen: string | null): HomePick | undefined {
  return picks.find((p) => p.key === chosen) ?? picks[0];
}
