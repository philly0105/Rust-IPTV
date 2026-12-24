/** Which saved title or channel the keyboard is on, for a page's own keys (Delete, W, Alt with an arrow). */

/** The poster under a grid's cursor, or the line that has focus (or holds the button that has). */
function focusedBox(): HTMLElement | null {
  const el = document.activeElement;
  return document.getElementById(el?.getAttribute('aria-activedescendant') ?? '') ?? el?.closest<HTMLElement>('[role="listitem"]') ?? null;
}

/** The `data-entry-key` of it, if any. */
export function entryAtFocus(): string | undefined {
  return focusedBox()?.querySelector<HTMLElement>('[data-entry-key]')?.dataset['entryKey'];
}

/** Where a menu opened with the keyboard hangs: on the poster or the line, near its start. */
export function menuAtFocus(): { x: number; y: number } | undefined {
  const box = focusedBox()?.getBoundingClientRect();
  return box && { x: box.left + Math.min(box.width / 2, 72), y: box.top + Math.min(box.height / 2, 120) };
}
