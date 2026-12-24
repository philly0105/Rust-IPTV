import { useEffect, useState } from 'react';

import { SHELF_CHANNELS, liveRecentArgs } from '@/api/bootPrefetch';
import { useRpcQuery } from '@/api/query';
import { itemKey, sameRef, type Category, type Channel, type ItemRef } from '@/api/types';
import { useLockedAway } from '@/features/parental/useLockedAway';

import { useLiveViewChannels } from '../hooks/useLiveViewChannels';
import { usePagedChannels } from '../hooks/usePagedChannels';
import { isSeparatorName } from '../lib/channelName';

const NO_REF: ItemRef = { sourceId: '', contentType: 'live', itemId: '' };
const ROW_STALE_MS = 5 * 60_000;

export interface HeroChannelArgs {
  sourceId: string;
  contentType: 'live' | 'radio';
  /** The channel of this page that plays, once a zap has settled on it. */
  playing: ItemRef | undefined;
  /** The groups to show; undefined while they load. */
  groups: readonly Category[] | undefined;
  now: number;
  epgOffsetMinutes: number;
}

export interface HeroChannel {
  channel: Channel | undefined;
  /** Not known yet; without this and without a channel there is none to show. */
  pending: boolean;
}

const asChannel = (item: unknown): Channel | undefined => (item && typeof item === 'object' && 'isRadio' in item ? (item as Channel) : undefined);

/**
 * The channel's row in the catalog, so a new name, logo or number shows. Mostly at hand already. `locked`:
 * Hide mode has closed over it, and the last answer is no longer for anybody's eyes.
 */
function useRow(ref: ItemRef | undefined) {
  const query = useRpcQuery('catalog.item', { ref: ref ?? NO_REF }, { enabled: !!ref, staleTime: ROW_STALE_MS });
  const locked = useLockedAway(ref);
  return { channel: ref && !locked ? asChannel(query.data) : undefined, pending: !!ref && query.isPending, locked };
}

/**
 * The channel the top of the page is about: the one that plays, else the one last watched, else the
 * first favorite, else the first with something on. Once chosen it stays for the visit: only playing
 * another one changes it, or a lock that hides it.
 */
export function useHeroChannel({ sourceId, contentType, playing, groups, now, epgOffsetMinutes }: HeroChannelArgs): HeroChannel {
  const scope = `${contentType}:${sourceId}`;
  const [kept, setKept] = useState<{ scope: string; channel: Channel } | null>(null);
  const held = kept?.scope === scope ? kept.channel : undefined;
  const ref = playing ?? held?.ref;
  const row = useRow(ref);
  const known = row.locked ? undefined : (row.channel ?? (held && ref && sameRef(held.ref, ref) ? held : undefined));

  // Each next place is only looked at once the one before it has answered with nothing.
  const looking = (!ref || row.locked) && !!sourceId;
  const recent = useRpcQuery('recent.list', liveRecentArgs(sourceId), { enabled: looking, staleTime: 60_000 });
  const last = looking ? recent.data?.find((e) => e.ref.contentType === contentType && e.ref.sourceId === sourceId)?.ref : undefined;
  const lastRow = useRow(last);
  // The list from before the lock has that channel first: the next one is in the new list.
  const listed = !recent.isPending && !(row.locked && recent.isFetching);
  const noLast = looking && listed && (!last || (!lastRow.pending && !lastRow.channel));

  const favorites = useLiveViewChannels(noLast ? 'favorites' : undefined, { sourceId, contentType, now, epgOffsetMinutes });
  const noFavorite = !!favorites && (!!favorites.error || favorites.total === 0);

  const group = noFavorite ? groups?.find((g) => g.itemCount > 0) : undefined;
  const first = usePagedChannels({
    sourceId: group ? sourceId : '',
    categoryId: group?.id,
    radio: contentType === 'radio',
    pageSize: SHELF_CHANNELS,
    now,
    epgOffsetMinutes,
  });
  // Until its own channels are in, the hook goes on answering with those of the page before.
  const answered = !!group && first.total !== undefined && !first.refreshing && !first.guidePending;
  const channels = answered ? first.loaded.filter(({ channel }) => !isSeparatorName(channel.name)) : [];
  const onNow = (channels.find(({ index }) => first.getNowNext(index)?.now) ?? channels[0])?.channel;

  const found = lastRow.channel ?? (noLast ? favorites?.getChannel(0) : undefined) ?? onNow;
  const none = noFavorite && !!groups && (!group || !!first.error || (answered && !onNow));

  const next = known ?? found;
  const nextKey = next && itemKey(next.ref);
  useEffect(() => {
    if (next) setKept({ scope, channel: next });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the same channel, whichever object it came in
  }, [scope, nextKey]);

  return { channel: next, pending: ref && !row.locked ? !known && row.pending : !found && !none && !!sourceId };
}
