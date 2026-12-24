import { useCallback, useState } from 'react';

/** Saved titles as pictures side by side, or one on a line with its place and more about it. */
export type SavedView = 'grid' | 'list';

function read(key: string): SavedView {
  try {
    return localStorage.getItem(key) === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

/** How a page shows what is saved: pictures, or lines. A preference of this browser for each page, so it is kept in localStorage. */
export function useSavedView(key: string): [SavedView, (view: SavedView) => void] {
  const [view, setView] = useState(() => read(key));
  const choose = useCallback(
    (next: SavedView) => {
      setView(next);
      try {
        if (next === 'list') localStorage.setItem(key, 'list');
        else localStorage.removeItem(key);
      } catch {
        // Private mode or a full store: the choice lasts for this visit only.
      }
    },
    [key],
  );
  return [view, choose];
}
