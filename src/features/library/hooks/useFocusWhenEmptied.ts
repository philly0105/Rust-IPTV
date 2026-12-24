import { useEffect, useRef } from 'react';

/** Focus was in something that is no longer there. */
function focusIsLost(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || !active.isConnected;
}

/**
 * Removing the last line of a list (Delete, a button on it) swaps the list for its empty state, and
 * focus, which sat in the line, would drop to <body>. When that happens focus moves to the first of the
 * empty state's buttons, else to the page (#main). `count` is how many lines there are, undefined until known.
 */
export function useFocusWhenEmptied(count: number | undefined): void {
  const was = useRef(count);
  useEffect(() => {
    const before = was.current;
    was.current = count;
    if (count !== 0 || !before || !focusIsLost()) return;
    (document.querySelector<HTMLElement>('[data-empty-actions] :is(a, button)') ?? document.getElementById('main'))?.focus();
  }, [count]);
}

/**
 * The same where a page has several lists and one of them goes with its last tile: focus moves to the
 * list that takes its place, else to the one before it. `lists`: their test ids, from the top down.
 */
export function useFocusWhenListGoes(lists: readonly string[]): void {
  const was = useRef(lists);
  useEffect(() => {
    const gone = was.current.findIndex((id) => !lists.includes(id));
    was.current = lists;
    const next = lists[Math.min(gone, lists.length - 1)];
    if (gone < 0 || !next || !focusIsLost()) return;
    const list = document.querySelector<HTMLElement>(`[data-testid="${next}"]`);
    (list?.tabIndex === 0 ? list : list?.querySelector<HTMLElement>('[tabindex="0"]'))?.focus();
  }, [lists]);
}
