import { useEffect, useRef } from 'react';

/** The button of an empty state that leads on to something to watch (BrowseAction). */
const BROWSE = '[data-testid="library-empty-browse"], [data-testid="library-empty-add-source"]';

/**
 * Removing the last line of a page (Delete, a button on it) swaps the list for its empty state, and
 * focus, which sat in the line, would drop to <body>. When that happens focus moves to the empty state's
 * button, `first`, else to the page (#main). `count` is how many lines there are, undefined until known.
 */
export function useFocusWhenEmptied(count: number | undefined, first = BROWSE): void {
  const was = useRef(count);
  useEffect(() => {
    const before = was.current;
    was.current = count;
    if (count !== 0 || !before) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body && active.isConnected) return;
    (document.querySelector<HTMLElement>(first) ?? document.getElementById('main'))?.focus();
  }, [count, first]);
}
