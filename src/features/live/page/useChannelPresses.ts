import { useMemo, type KeyboardEvent, type RefObject } from 'react';

import type { PagedChannels } from '../hooks/usePagedChannels';
import { isSeparatorName } from '../lib/channelName';
import { documentIsRtl } from '../lib/rtl';
import type { LiveShared } from './channelView';

/** The place in its list of the card or line `el` is in, if any. */
export function rowIndexOf(el: EventTarget | null): number | null {
  const row = el instanceof Element ? el.closest<HTMLElement>('[data-row-index]') : null;
  const i = row ? Number(row.dataset['rowIndex']) : NaN;
  return Number.isInteger(i) ? i : null;
}

export interface ChannelPresses {
  /** Plays the channel; a single click only where one click plays. */
  activate(index: number, how: 'click' | 'double' | 'key'): void;
  onFavorite(index: number): void;
  onMenu(pos: { x: number; y: number }, index: number): void;
  /**
   * Enter, `s` and the menu key, for the channel at `index`. True when the key was one of them.
   * `e.target` is the channel's own button or the list; the buttons beside a channel keep their keys.
   */
  key(e: KeyboardEvent<HTMLElement>, index: number): boolean;
}

interface Pressed {
  paged: Pick<PagedChannels, 'getChannel' | 'getNowNext' | 'isFavorite'>;
  live: LiveShared;
}

/** What a press or a key does to a channel, the same for a grid and a shelf. `latest` holds the last props; the functions never change. */
export function useChannelPresses(root: RefObject<HTMLElement | null>, latest: RefObject<Pressed>, setCursor: (index: number) => void): ChannelPresses {
  return useMemo(() => {
    const at = (index: number) => {
      const { paged, live } = latest.current;
      const channel = paged.getChannel(index);
      return channel && { channel, nowNext: paged.getNowNext(index), favorite: live.favorite(channel, paged.isFavorite(index)) };
    };
    const element = (index: number) => root.current?.querySelector<HTMLElement>(`[data-row-index="${index}"]`) ?? null;
    const activate: ChannelPresses['activate'] = (index, how) => {
      setCursor(index);
      const hit = at(index);
      if (!hit || isSeparatorName(hit.channel.name)) return;
      if (how !== 'click' || !latest.current.live.openOnDoubleClick) latest.current.live.play(hit.channel, hit.nowNext);
    };
    const onFavorite: ChannelPresses['onFavorite'] = (index) => {
      const hit = at(index);
      if (hit && !isSeparatorName(hit.channel.name)) latest.current.live.toggleFavorite(hit.channel, hit.favorite);
    };
    const onMenu: ChannelPresses['onMenu'] = (pos, index) => {
      const hit = at(index);
      if (!hit) return;
      setCursor(index);
      // Focused, so closing the menu hands focus back to this channel; an opened card keeps its own.
      const el = element(index);
      if (el && !el.closest('[data-open-cell]')?.contains(document.activeElement)) el.focus({ preventScroll: true });
      latest.current.live.openMenu(pos, hit);
    };
    const key: ChannelPresses['key'] = (e, index) => {
      // Ctrl+S, Alt+Enter and friends belong to the app and the browser, not to the channel.
      const bare = !e.ctrlKey && !e.metaKey && !e.altKey;
      if (e.key === 'Enter' && bare) {
        // A held Enter must not start the stream again on every repeat.
        if (!e.repeat) activate(index, 'key');
        return true;
      }
      if ((e.key === 's' || e.key === 'S') && bare) {
        if (!e.repeat) onFavorite(index);
        return true;
      }
      if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return false;
      const box = element(index)?.getBoundingClientRect();
      if (box) onMenu({ x: documentIsRtl() ? box.right - 48 : box.left + 48, y: Math.min(box.bottom - 8, box.top + 96) }, index);
      return true;
    };
    return { activate, onFavorite, onMenu, key };
  }, [root, latest, setCursor]);
}
