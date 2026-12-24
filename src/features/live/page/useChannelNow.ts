import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import { useRpcQuery } from '@/api/query';
import type { EpgNowNext, ItemRef, SourceKind } from '@/api/types';

import { STALKER_RIBBON_LIMIT } from '../hooks/useChannelPrograms';
import { usePortalEpg } from '../hooks/usePortalEpg';
import { useShortEpg, useShortEpgEnabled } from '../hooks/useShortEpg';
import { refreshNowNext } from '../hooks/refreshNowNext';
import { nowNextFrom, preferNowNext } from '../lib/epgMerge';
import { MINUTE, ms } from '../lib/epgTime';
import { needsFallback } from '../lib/shortEpg';

const NO_REF: ItemRef = { sourceId: '', contentType: 'live', itemId: '' };

export interface ChannelNow {
  /** At the guide's own times, as every now/next. */
  nowNext: EpgNowNext | undefined;
  /** Still being asked: too early to say that nothing is on. */
  pending: boolean;
  /** The app's own guide has answered. A provider's may still be on its way, and take its time. */
  known: boolean;
}

/**
 * What is on one channel and what follows, with descriptions: the XMLTV guide, a Stalker portal's
 * own, and an Xtream panel's short guide where the first has nothing.
 */
export function useChannelNow(ref: ItemRef | undefined, opts: { kind: SourceKind | undefined; now: number; offsetMinutes: number }): ChannelNow {
  const { kind, now, offsetMinutes } = opts;
  const client = useQueryClient();
  const refs = ref ? [ref] : [];
  const xmltv = useRpcQuery('epg.nowNext', offsetMinutes ? { refs, offsetMinutes } : { refs }, { enabled: !!ref, staleTime: 60_000 });
  // One question to the portal per channel, the same for everything that shows its programmes.
  const portal = usePortalEpg({ ref: ref ?? NO_REF, limit: STALKER_RIBBON_LIMIT }, { enabled: !!ref && kind === 'stalker', staleTime: 60_000 });
  const own = xmltv.data ? Object.values(xmltv.data)[0] : undefined;
  const short = useShortEpg(ref, useShortEpgEnabled(kind) && !!xmltv.data && needsFallback(own));
  // Programmes come unshifted: the one shown as on now is the one on at `now - offset`.
  const guideNow = now - offsetMinutes * MINUTE;
  const nowNext = ref
    ? preferNowNext(kind === 'stalker' ? nowNextFrom(portal.data, guideNow) : undefined, preferNowNext(own, nowNextFrom(short, guideNow)))
    : undefined;
  const until = own?.now ? ms(own.now.end) : ms(own?.next?.start);
  const over = until > 0 && until <= guideNow;
  useEffect(() => {
    if (over) refreshNowNext(client, now);
  }, [client, over, now]);
  return { nowNext, pending: !!ref && !nowNext?.now && (xmltv.isPending || (kind === 'stalker' && portal.isPending)), known: !xmltv.isPending };
}
