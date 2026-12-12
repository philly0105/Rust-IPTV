/**
 * TV mode's D-pad focus model. Pure: the page keeps one {@link TvFocus} and feeds it remote
 * keys, so the whole screen is driven by an index per column instead of DOM focus, which keeps
 * working when the channel list is virtualized and most rows are not in the document.
 *
 * Columns run left to right: sources (only when there is more than one), groups, channels. Left and
 * Right move between columns, Up and Down within one, Page Up/Down jump a screen, and Back steps
 * one column to the left. Moving in the sources column resets the group and channel; moving in the
 * groups column resets the channel, because the column to the right now lists something else.
 */

export type TvColumn = 'sources' | 'groups' | 'channels';

export interface TvFocus {
  column: TvColumn;
  sources: number;
  groups: number;
  channels: number;
}

/** What a remote or keyboard key means in TV mode. */
export type TvKey = 'up' | 'down' | 'left' | 'right' | 'pageUp' | 'pageDown' | 'home' | 'end' | 'ok' | 'back';

/** Rows in each column right now; a column with 0 rows cannot take focus. */
export interface TvCounts {
  sources: number;
  groups: number;
  channels: number;
}

/** Rows one Page Up/Down moves. */
export const TV_PAGE = 8;

export const INITIAL_FOCUS: TvFocus = { column: 'groups', sources: 0, groups: 0, channels: 0 };

/** The columns on screen, left to right. A single source needs no sources column. */
export function tvColumns(counts: TvCounts): TvColumn[] {
  return counts.sources > 1 ? ['sources', 'groups', 'channels'] : ['groups', 'channels'];
}

const clamp = (n: number, count: number) => (count <= 0 ? 0 : Math.min(Math.max(n, 0), count - 1));

/** Clamps every index to its column and moves focus off a column that is gone or empty. */
export function normalizeFocus(f: TvFocus, counts: TvCounts): TvFocus {
  const columns = tvColumns(counts);
  let column = f.column;
  if (!columns.includes(column)) column = columns[0] ?? 'groups';
  if (counts[column] === 0) column = columns.find((c) => counts[c] > 0) ?? column;
  const next: TvFocus = {
    column,
    sources: clamp(f.sources, counts.sources),
    groups: clamp(f.groups, counts.groups),
    channels: clamp(f.channels, counts.channels),
  };
  return sameFocus(next, f) ? f : next;
}

export function sameFocus(a: TvFocus, b: TvFocus): boolean {
  return a.column === b.column && a.sources === b.sources && a.groups === b.groups && a.channels === b.channels;
}

/** Sets one column's index, resetting the columns to its right when it changed. */
function setIndex(f: TvFocus, column: TvColumn, index: number): TvFocus {
  if (f[column] === index) return f;
  if (column === 'sources') return { ...f, sources: index, groups: 0, channels: 0 };
  if (column === 'groups') return { ...f, groups: index, channels: 0 };
  return { ...f, channels: index };
}

/**
 * The focus after `key`. `ok` and `back` are answered by the page (play, leave); here `back` only
 * moves one column left, and returns the same object when there is no column to go back to, so the
 * page can tell the key was not used (the app then closes, as Back does on a TV home screen).
 */
export function moveFocus(f: TvFocus, key: TvKey, counts: TvCounts): TvFocus {
  const columns = tvColumns(counts);
  const at = columns.indexOf(f.column);
  const count = counts[f.column];
  switch (key) {
    case 'up':
      return setIndex(f, f.column, clamp(f[f.column] - 1, count));
    case 'down':
      return setIndex(f, f.column, clamp(f[f.column] + 1, count));
    case 'pageUp':
      return setIndex(f, f.column, clamp(f[f.column] - TV_PAGE, count));
    case 'pageDown':
      return setIndex(f, f.column, clamp(f[f.column] + TV_PAGE, count));
    case 'home':
      return setIndex(f, f.column, 0);
    case 'end':
      return setIndex(f, f.column, clamp(count - 1, count));
    case 'right': {
      const next = columns.slice(at + 1).find((c) => counts[c] > 0);
      return next ? { ...f, column: next } : f;
    }
    case 'left':
    case 'back': {
      const prev = columns
        .slice(0, Math.max(at, 0))
        .reverse()
        .find((c) => counts[c] > 0);
      return prev ? { ...f, column: prev } : f;
    }
    case 'ok':
      // OK on a list moves right (a source opens its groups, a group its channels); on a channel
      // the page plays it.
      return f.column === 'channels' ? f : moveFocus(f, 'right', counts);
  }
}

/**
 * The TV key for a keydown, or null for keys TV mode leaves alone. Fire TV's WebView sends the
 * D-pad as arrow keys and Select as Enter; Back reaches the page from the app (`tsrustTv.back`), and
 * Escape or Backspace stand in for it in a browser.
 */
export function tvKeyOf(e: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey'>): TvKey | null {
  if (e.altKey || e.ctrlKey || e.metaKey) return null;
  switch (e.key) {
    case 'ArrowUp':
      return 'up';
    case 'ArrowDown':
      return 'down';
    case 'ArrowLeft':
      return 'left';
    case 'ArrowRight':
      return 'right';
    case 'PageUp':
    case 'ChannelUp':
      return 'pageUp';
    case 'PageDown':
    case 'ChannelDown':
      return 'pageDown';
    case 'Home':
      return 'home';
    case 'End':
      return 'end';
    case 'Enter':
    case ' ':
    case 'Select':
      return 'ok';
    case 'Escape':
    case 'Backspace':
    case 'GoBack':
    case 'BrowserBack':
      return 'back';
    default:
      return null;
  }
}

/** The channel index a zap of `step` lands on, wrapping at both ends like a TV does. */
export function zapIndex(current: number, step: number, count: number): number {
  if (count <= 0) return 0;
  return (((current + step) % count) + count) % count;
}
