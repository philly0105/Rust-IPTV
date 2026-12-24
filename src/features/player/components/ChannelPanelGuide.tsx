import { QueryClientContext } from '@tanstack/react-query';
import { useCallback, useContext, useMemo, type ReactNode } from 'react';
import { useInRouterContext } from 'react-router';

import { useRpcQuery } from '@/api/query';
import { itemKey, type Channel, type EpgProgram, type ItemRef } from '@/api/types';
import { useDisplayPrefs } from '@/features/live/hooks/useDisplayPrefs';
import { useNow } from '@/features/live/hooks/useNow';
import { useShortEpgEnabled, useShortEpgPreviews } from '@/features/live/hooks/useShortEpg';
import { nowNextFrom } from '@/features/live/lib/epgMerge';
import { MINUTE } from '@/features/live/lib/epgTime';
import { needsFallback } from '@/features/live/lib/shortEpg';

/**
 * What is on each channel of the player's channel panel. The player also renders outside the app
 * shell (tests, a bare mount): without a query client or router the tiles have no programme
 * instead of throwing.
 */
function useAppContext(): boolean {
  const inRouter = useInRouterContext();
  const client = useContext(QueryClientContext);
  return inRouter && !!client;
}

/** Rows per `epg.nowNext` request; visible rows are rounded out to this so scrolling reuses answers. */
const NOW_CHUNK = 20;

type NowFor = (ref: ItemRef) => EpgProgram | undefined;
const nothing: NowFor = () => undefined;

interface NowLinesProps {
  sourceId: string | undefined;
  first: number;
  last: number;
  rowAt(i: number): Channel | undefined;
  children(nowFor: NowFor): ReactNode;
}

/** Hands the rows a lookup of the programme on now: XMLTV first, Xtream's short guide where XMLTV has nothing. */
export function PanelNowLines(props: NowLinesProps) {
  return useAppContext() ? <NowLines {...props} /> : <>{props.children(nothing)}</>;
}

function NowLines({ sourceId, first, last, rowAt, children }: NowLinesProps) {
  const prefs = useDisplayPrefs();
  const now = useNow(30_000);
  const source = useRpcQuery('sources.get', { id: sourceId ?? '' }, { enabled: !!sourceId, staleTime: 5 * 60_000 });

  const from = Math.floor(first / NOW_CHUNK) * NOW_CHUNK;
  const to = (Math.floor(last / NOW_CHUNK) + 1) * NOW_CHUNK;
  const refs: ItemRef[] = [];
  for (let i = from; i < to; i++) {
    const c = rowAt(i);
    if (c) refs.push(c.ref);
  }
  // The rows show titles only: no descriptions (about half the bytes).
  const nowNext = useRpcQuery(
    'epg.nowNext',
    { refs, offsetMinutes: prefs.epgOffsetMinutes, withDescription: false },
    { enabled: refs.length > 0, staleTime: 60_000 },
  );

  const shortOn = useShortEpgEnabled(source.data?.kind);
  const data = nowNext.data;
  const fallbackKey = data ? refs.filter((r) => needsFallback(data[itemKey(r)])).map(itemKey).join('\n') : '';
  const fallbackRefs = useMemo(
    () => (data ? refs.filter((r) => needsFallback(data[itemKey(r)])) : []),
    // `fallbackKey` stands for the refs it lists.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fallbackKey],
  );
  const shortFor = useShortEpgPreviews(sourceId ?? '', shortOn, fallbackRefs, now);
  const guideNow = now - prefs.epgOffsetMinutes * MINUTE;

  const nowFor = useCallback<NowFor>(
    (ref) => data?.[itemKey(ref)]?.now ?? (shortOn ? nowNextFrom(shortFor(ref), guideNow)?.now : undefined),
    [data, shortOn, shortFor, guideNow],
  );
  return <>{children(nowFor)}</>;
}
