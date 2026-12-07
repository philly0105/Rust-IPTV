/** The search fields Ctrl+F and the header's "Search everything" button land in. */
export const SEARCH_FIELD = '[data-page-search], [data-shell-search]';

/**
 * Focuses the search field once it exists. The search page loads lazily, so on a first visit its
 * field (in the header) mounts only after the chunk arrives, which can take well over a frame:
 * poll briefly instead of guessing one delay.
 */
export function focusSearchWhenReady(deadline = Date.now() + 3000): void {
  // A poll can outlive the page it was for: a unit test's jsdom is torn down under its timer.
  if (typeof document === 'undefined') return;
  const field = document.querySelector<HTMLInputElement>(SEARCH_FIELD);
  if (field) field.focus();
  else if (Date.now() < deadline) setTimeout(() => focusSearchWhenReady(deadline), 50);
}
