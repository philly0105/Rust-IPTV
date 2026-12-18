/**
 * Arrow keys between the regions of a service page: up and down from one row (or the brand tiles)
 * to the next, landing on the card nearest the same place on screen, and up from the first row to
 * the banner's actions. Every navigable track carries `data-svc-nav`; its items carry
 * `data-grid-index`, and the one holding the Tab stop has `tabindex="0"`.
 */

/** The banner's actions on the slide on show. */
export const HERO_ACTIONS = '[data-svc="hero-slide"][data-state="active"]:not([data-clone]) [data-svc="hero-actions"] :is(a[href], button:not(:disabled))';

/** The tracks of the page, in document order. */
function tracks(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-svc-nav]'));
}

function itemsOf(track: HTMLElement): HTMLElement[] {
  return Array.from(track.querySelectorAll<HTMLElement>('[data-grid-index]'));
}

/**
 * The item of `items` nearest `x` (a centre in client coordinates), or the one at `index` when
 * nothing has a box (a test page, or a track that has not laid out).
 */
export function nearestItem(items: readonly HTMLElement[], x: number | null, index: number): HTMLElement | undefined {
  if (items.length === 0) return undefined;
  if (x !== null) {
    let best: HTMLElement | undefined;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const el of items) {
      const r = el.getBoundingClientRect();
      if (r.width === 0) continue;
      const d = Math.abs(r.left + r.width / 2 - x);
      if (d < bestDistance) {
        bestDistance = d;
        best = el;
      }
    }
    if (best) return best;
  }
  return items[Math.min(index, items.length - 1)];
}

/** Frames to wait for a track scrolled into view to mount its items. */
const MOUNT_RETRY_FRAMES = 12;

/**
 * Focuses the item of `track` nearest `x` (a centre in client coordinates; null for the item that
 * holds the track's Tab stop) and scrolls it into view. Returns whether anything took focus.
 */
export function focusTrackItem(track: HTMLElement | null, x: number | null): boolean {
  if (!track) return false;
  const items = itemsOf(track);
  const el = x === null ? (items.find((i) => i.tabIndex === 0) ?? items[0]) : nearestItem(items, x, 0);
  if (!el) return false;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  return true;
}

/**
 * Moves focus from `item` in `from` to the next track up (`dir = -1`) or down. A row whose cards
 * are not drawn yet offers a stand-in item (`data-svc="row-pending"`): it takes focus at once, told
 * the column it came from (`data-nav-x`), and hands focus to the nearest card once they are drawn.
 * A track with no item at all (a look's own placeholder) is scrolled into view and focused once its
 * items arrive. Up from the first track goes to the banner's actions. Returns whether it moved.
 */
export function focusAcrossTracks(from: HTMLElement, item: HTMLElement, dir: 1 | -1): boolean {
  const all = tracks();
  const at = all.indexOf(from);
  if (at < 0) return false;
  const target = all[at + dir];
  if (!target) {
    if (dir === -1) {
      const action = document.querySelector<HTMLElement>(HERO_ACTIONS);
      if (action) {
        action.focus();
        return true;
      }
    }
    return false;
  }
  const r = item.getBoundingClientRect();
  const x = r.width > 0 ? r.left + r.width / 2 : null;
  const index = Number(item.dataset['gridIndex']) || 0;
  const land = (): boolean => {
    const next = nearestItem(itemsOf(target), x, index);
    if (!next) return false;
    if (next.dataset['svc'] === 'row-pending') {
      if (x !== null) next.dataset['navX'] = String(x);
      // Into view first: the row's cards may take its place as it takes focus.
      next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      next.focus({ preventScroll: true });
      return true;
    }
    next.focus({ preventScroll: true });
    next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    return true;
  };
  if (land()) return true;
  target.scrollIntoView({ block: 'nearest' });
  let frames = 0;
  const retry = () => {
    if (land() || ++frames >= MOUNT_RETRY_FRAMES) return;
    requestAnimationFrame(retry);
  };
  requestAnimationFrame(retry);
  return true;
}

/** Down from the banner's actions: the first track's item that holds its Tab stop. */
export function focusFirstTrack(): boolean {
  return focusTrackItem(tracks()[0] ?? null, null);
}

/**
 * The index a key moves to within a track of `count` items, or null for keys the track does not
 * handle. Arrows follow the screen: in a right-to-left layout ArrowLeft moves forward.
 */
export function trackStep(key: string, index: number, count: number, rtl: boolean): number | null {
  switch (key) {
    case 'ArrowRight':
      return Math.min(count - 1, Math.max(0, rtl ? index - 1 : index + 1));
    case 'ArrowLeft':
      return Math.min(count - 1, Math.max(0, rtl ? index + 1 : index - 1));
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}
