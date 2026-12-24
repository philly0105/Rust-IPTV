import { useMemo, useRef, type RefObject } from 'react';
import { useLocation, useNavigationType } from 'react-router';

import { scrollerOf } from '@/ui';

import { hasEarlierPage } from './useBackKey';
import { useScrollMemory } from './useScrollMemory';

export interface PageScroller {
  /** For the page's own root element. */
  page: RefObject<HTMLDivElement | null>;
  /** What the page scrolls with. Looked up as it is read: a row's effects run before the page's own. */
  scroller: RefObject<HTMLElement | null>;
}

/**
 * A page grows inside the window's one scroller, or in a Streaming tab inside the tab's frame. What
 * waits until it is near the view, or remembers how far down the page was, asks here which one it is.
 */
export function usePageScroller(): PageScroller {
  const page = useRef<HTMLDivElement>(null);
  return useMemo(
    () => ({
      page,
      scroller: {
        get current() {
          return page.current && scrollerOf(page.current);
        },
      },
    }),
    [],
  );
}

/**
 * Where the page was left, by its address. In the app the shell brings Back and Forward to their place
 * (shell/scrollMemory.ts); this adds the page the app opens with, after a restart, and a frame that
 * scrolls by itself, which the shell leaves alone.
 */
export function usePageScrollMemory(scroller: PageScroller['scroller'], key: string, ready: boolean): void {
  const navigationType = useNavigationType();
  const { key: entry } = useLocation();
  useScrollMemory({
    key,
    getScroller: () => scroller.current,
    ready,
    restore: () => {
      if (!hasEarlierPage(entry)) return true;
      return navigationType === 'POP' && !scroller.current?.hasAttribute('data-shell-outlet');
    },
  });
}
