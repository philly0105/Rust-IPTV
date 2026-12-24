import { useEffect, useState } from 'react';

import { itemKey, type EpgNowNext, type EpgProgram, type ItemRef } from '@/api/types';
import { ms } from '@/features/live/lib/epgTime';

import { airingPair, fetchNowNext, peekNowNext } from '../nowNext';
import { isLockedZap, usePlayerStore } from '../store';
import { fetchChannelInfo, peekChannelInfo, type ZapChannelInfo } from '../zapBanner';

/*
 * What a channel is and airs, for the player's chrome (the zap banner, the strip, the full
 * window). Everything goes through the shared caches of nowNext.ts and zapBanner.ts, so any
 * number of these ask the core once per channel.
 */

export interface ChannelData {
  key: string | null;
  info?: ZapChannelInfo;
  /** undefined while loading, null when the guide has nothing (or is not asked: locked). */
  guide?: EpgNowNext | null;
  locked?: boolean;
}

/**
 * Number, logo and now/next for `ref`: the caches first, then one lookup each. `locked`: a zap
 * passing a channel parental controls lock (Ask mode). Its guide is neither read nor asked
 * until the PIN lets it play; the guide shows then, when the placeholder makes way.
 */
export function useChannelData(ref: ItemRef | undefined, now: number, locked = false): ChannelData {
  const key = ref ? itemKey(ref) : null;
  const [data, setData] = useState<ChannelData>({ key: null });
  // The airing programme ended while it shows (a hover across the hour): ask again.
  const airing = data.key === key ? data.guide?.now : undefined;
  const ended = !!airing && ms(airing.end) <= now;
  useEffect(() => {
    if (!ref || !key) return;
    let stale = false;
    const info = peekChannelInfo(ref);
    const guide = locked ? null : ended ? undefined : peekNowNext(ref);
    setData({ key, info, guide, locked });
    if (!info) {
      void fetchChannelInfo(ref).then((i) => {
        if (!stale) setData((d) => (d.key === key ? { ...d, info: i } : d));
      });
    }
    if (guide === undefined) {
      void fetchNowNext(ref, { force: ended }).then((g) => {
        if (!stale) setData((d) => (d.key === key ? { ...d, guide: g } : d));
      });
    }
    return () => {
      stale = true;
    };
    // `ref` is identified by `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ended, locked]);
  if (data.key === key && !!data.locked === locked) return data;
  return ref ? { key, info: peekChannelInfo(ref), guide: locked ? null : peekNowNext(ref) } : { key };
}

/** The time, read again every `everyMs` while something on screen counts with it. */
export function useClock(active: boolean, everyMs = 5000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [active, everyMs]);
  return now;
}

/** How often the minutes left are worked out again (ms). */
const LEFT_TICK_MS = 20_000;

export interface OnAir {
  now: number;
  info?: ZapChannelInfo | undefined;
  /** The guide is still being asked. */
  asking: boolean;
  current?: EpgProgram;
  upcoming?: EpgProgram;
  /** Whole minutes left of `current`, at least one. */
  left?: number;
}

/** What the channel that plays airs now and next. Nothing for a title, and no programme for a locked channel. */
export function useOnAir(active = true): OnAir {
  const ref = usePlayerStore((s) => (active && s.source?.isLive ? s.source.ref : undefined));
  const locked = usePlayerStore((s) => isLockedZap(s.source));
  const now = useClock(!!ref, LEFT_TICK_MS);
  const { info, guide } = useChannelData(ref, now, locked);
  const { current, upcoming } = airingPair(guide, now);
  const out: OnAir = { now, info, asking: !!ref && guide === undefined };
  if (current) {
    out.current = current;
    out.left = Math.max(1, Math.round((ms(current.end) - now) / 60_000));
  }
  if (upcoming) out.upcoming = upcoming;
  return out;
}
