import { useCallback, useEffect, useRef } from 'react';
import { useLocation } from 'react-router';

import { swallowDoubleClick } from './playFromShell';

/**
 * For a press that opens another page and plays something there: the start handed to the returned
 * function waits until that page has taken this one's place. By then the streams of this page are
 * closed (a wall's tiles), so the provider never counts them and the new one together, and the full
 * window the start asks for is not the one that a page opened from the player closes.
 */
export function useStartOnNextPage(): (start: () => void) => void {
  const { pathname } = useLocation();
  const waiting = useRef<(() => void) | undefined>(undefined);
  // The page is left when it unmounts, or when the same component goes on under another address.
  useEffect(
    () => () => {
      const start = waiting.current;
      waiting.current = undefined;
      // A task later: everything that follows the page change has seen it.
      if (start) setTimeout(start, 0);
    },
    [pathname],
  );
  return useCallback((start) => {
    swallowDoubleClick();
    waiting.current = start;
  }, []);
}
