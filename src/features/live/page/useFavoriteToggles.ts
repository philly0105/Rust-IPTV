import { useCallback, useMemo, useRef, useState } from 'react';

import { itemKey, type Channel, type ItemKey } from '@/api/types';
import { toggleFavoriteWithUndo } from '@/features/library/lib/favoriteToggle';

import { plainChannelName } from '../lib/channelName';

export interface FavoriteToggles {
  /** The heart as it stands: a press that is on its way wins over what was read. */
  favorite(channel: Channel, stored: boolean): boolean;
  toggle(channel: Channel, favorite: boolean): void;
}

/**
 * Hearts that turn at once; the core's answer, or a failure, settles them. One press per channel is
 * on its way at a time, so a double click does not add and remove at once.
 */
export function useFavoriteToggles(stripPrefix: boolean): FavoriteToggles {
  const [pressed, setPressed] = useState<ReadonlyMap<ItemKey, boolean>>(() => new Map());
  const busy = useRef(new Set<ItemKey>());
  const set = useCallback((key: ItemKey, value: boolean | undefined) => {
    setPressed((all) => {
      const next = new Map(all);
      if (value === undefined) next.delete(key);
      else next.set(key, value);
      return next;
    });
  }, []);
  const toggle = useCallback(
    (channel: Channel, favorite: boolean) => {
      const key = itemKey(channel.ref);
      if (busy.current.has(key)) return;
      busy.current.add(key);
      set(key, !favorite);
      void toggleFavoriteWithUndo(
        channel.ref,
        { title: channel.name, subtitle: channel.categoryName, posterUrl: channel.logoUrl, contentType: channel.ref.contentType },
        // As the page names it: "CBS HD (US)".
        plainChannelName(channel.name, stripPrefix),
        favorite,
      ).finally(() => {
        busy.current.delete(key);
        // What is read again from here on is the truth.
        set(key, undefined);
      });
    },
    [stripPrefix, set],
  );
  return useMemo(() => ({ favorite: (channel, stored) => pressed.get(itemKey(channel.ref)) ?? stored, toggle }), [pressed, toggle]);
}
