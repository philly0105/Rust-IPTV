/**
 * Moving around with the arrow keys alone, as with a remote: from whatever has keyboard focus to what
 * is next to it on the screen. Widgets that use the arrows themselves (a row of cards, a list, the
 * guide's grid, a slider, the player) handle them first; this gets what they leave.
 *
 * - Up and down go to the nearest row, and in it to what is straight above or below, so a short row is
 *   never jumped over. Left and right stay in the row.
 * - Above a page's first row is the bar, at the place the page belongs to. Down from the bar goes to the
 *   page's main button, or its first item. In the strip of what plays the arrows are the player's.
 * - A control that lies flat (a slider, a row of choices) uses left and right; up and down pass it, and
 *   pass a closed list too. An arrow on the way down a page of settings changes none of them.
 * - In a `[data-arrow-column]` (a sheet of settings, the list beside it) up and down take every row in
 *   turn, wherever in the row its control is, and never cross into the column beside it.
 * - Only while the focus shows: after a press with the mouse the arrows scroll the page, as anywhere.
 */

export type ArrowDir = 'up' | 'down' | 'left' | 'right';

/** The part of a DOMRect this reads. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Neighbours in a row or column may overlap by this much (a focus frame, a rounded edge). */
const SLACK = 8;

/** How far apart two stretches are; 0 when they share any of their length. */
const apart = (a1: number, a2: number, b1: number, b2: number) => Math.max(0, b1 - a2, a1 - b2);

/** Which of `boxes` is next to `from` in a direction: its index, or -1. Exported for tests. */
export function nextBox(from: Box, boxes: readonly Box[], dir: ArrowDir): number {
  let best = -1;
  let score = Infinity;
  boxes.forEach((b, i) => {
    let cost: number;
    if (dir === 'up' || dir === 'down') {
      const gap = dir === 'down' ? b.top - from.bottom : from.top - b.bottom;
      if (gap < -SLACK) return;
      // Straight above or below first; then the nearest, a long way sideways counting less than another row.
      cost = Math.max(0, gap) + apart(from.left, from.right, b.left, b.right) * 0.3 + Math.abs((from.left + from.right) / 2 - (b.left + b.right) / 2) * 0.02;
    } else {
      const gap = dir === 'right' ? b.left - from.right : from.left - b.right;
      if (gap < -SLACK || apart(from.top, from.bottom, b.top, b.bottom) > 0) return;
      cost = Math.max(0, gap) + Math.abs((from.top + from.bottom) / 2 - (b.top + b.bottom) / 2) * 0.5;
    }
    if (cost < score) {
      score = cost;
      best = i;
    }
  });
  return best;
}

/** Everything that can take focus, a row's cards that are out of the Tab order included. */
const TAKES_FOCUS = 'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]';

function stops(root: Element | null): HTMLElement[] {
  if (!root) return [];
  return [...root.querySelectorAll<HTMLElement>(TAKES_FOCUS)].filter(
    (el) =>
      !el.closest('[inert], [aria-hidden="true"], [data-arrow-skip]') &&
      // Into a row of tabs or radios at the chosen one: the others are its own arrow keys' business.
      !el.matches(':is([role="tab"], [role="radio"])[tabindex="-1"], input[type="radio"]:not(:checked)') &&
      el.id !== 'main' &&
      el.getClientRects().length > 0 &&
      getComputedStyle(el).visibility !== 'hidden',
  );
}

/** Focus, and as much scrolling as it takes; to the very top for what belongs to the page's picture. */
function go(el: HTMLElement): void {
  el.focus({ preventScroll: true });
  const page = el.closest<HTMLElement>('[data-shell-outlet]');
  if (page && el.closest('[data-hero]')) page.scrollTop = 0;
  else el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

/** The bar's link to the place this page belongs to, else its first. */
export function focusBar(): boolean {
  const nav = document.querySelector('[data-testid="top-nav"], [data-testid="tab-bar"]');
  const link = nav?.querySelector<HTMLElement>('[aria-current="page"]') ?? nav?.querySelector<HTMLElement>('a[href]');
  link?.focus();
  return !!link;
}

/** The first control a `data-skip-target="first"` region hands focus to; in a row of radio buttons the chosen one, as Tab does. */
const FIRST_CONTROL =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]):not([type="radio"]), input[type="radio"]:checked, select:not([disabled]), textarea:not([disabled]), [tabindex="0"]';

/**
 * The skip link's target: the page's first `[data-skip-target]` (its main list, grid or rail), at
 * the item in it that takes Tab (the roving row, cell or card), else `main#main` itself. A region
 * of plain controls (a settings section) says `data-skip-target="first"`: its first control.
 */
export function skipToContent(): void {
  const main = document.getElementById('main');
  const target = main?.querySelector<HTMLElement>('[data-skip-target]');
  const into = target?.querySelector<HTMLElement>(target.dataset['skipTarget'] === 'first' ? FIRST_CONTROL : '[tabindex="0"]') ?? target;
  into?.focus();
  if (!into || document.activeElement !== into) main?.focus();
}

/** The main button of the picture at the top of a page. */
const HERO_MAIN = '[data-hero] [data-hero-actions] :is(button:not(:disabled), a[href])';

/** Down from the bar: the page's main button, while its picture shows, else its first item. */
export function enterPage(): void {
  const main = document.getElementById('main');
  const hero = main?.querySelector<HTMLElement>(HERO_MAIN);
  if (hero && hero.getBoundingClientRect().bottom > 0) {
    go(hero);
    return;
  }
  skipToContent();
  // A page that names no first stop: its first control under the head, else in it.
  if (!main || document.activeElement !== main) return;
  const all = stops(main);
  const first = all.find((el) => !el.closest('[data-testid="page-head"]')) ?? all[0];
  if (first) go(first);
}

/** Where an arrow leads from `from`, or null: then the key is the browser's. */
export function arrowTarget(from: HTMLElement, dir: ArrowDir): HTMLElement | null {
  const main = document.getElementById('main');
  if (!main?.contains(from)) return null;
  const column = dir === 'up' || dir === 'down' ? from.closest('[data-arrow-column]') : null;
  const others = stops(main).filter(
    (el) => el !== from && !el.contains(from) && !from.contains(el) && (!column || [null, column].includes(el.closest('[data-arrow-column]'))),
  );
  const at = from.getBoundingClientRect();
  const boxes = others.map((el): Box => {
    const box = el.getBoundingClientRect();
    if (!column?.contains(el)) return box;
    // As wide as to where the focus is: straight above or below it, whichever end of its row it stands at.
    return { top: box.top, bottom: box.bottom, left: Math.min(box.left, at.left), right: Math.max(box.right, at.right) };
  });
  return others[nextBox(at, boxes, dir)] ?? null;
}

const DIRS: Record<string, ArrowDir> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
/** Widgets that use the arrows for themselves, and take none for moving on. */
const OWN_ARROWS = new Set(['slider', 'spinbutton', 'scrollbar', 'listbox', 'grid', 'menu', 'menuitem', 'tree', 'treeitem', 'separator']);

/** Whether a list shows its choices. A browser that has no `:open` keeps an open list's keys from the page itself. */
function listOpen(el: HTMLSelectElement): boolean {
  try {
    return el.matches(':open');
  } catch {
    return false;
  }
}

function keepsArrow(el: HTMLElement, dir: ArrowDir): boolean {
  const role = el.getAttribute('role');
  if (role && OWN_ARROWS.has(role)) return true;
  // Closed, a list would take the next choice at every arrow; Enter or Space opens it.
  if (el instanceof HTMLSelectElement) return listOpen(el);
  if (el instanceof HTMLTextAreaElement || el.isContentEditable) return true;
  const sideways = dir === 'left' || dir === 'right';
  if (el instanceof HTMLInputElement) {
    if (el.type === 'range') return sideways || el.getAttribute('aria-orientation') === 'vertical';
    if (el.type === 'number' || el.type === 'date' || el.type === 'time') return true;
    // The caret's keys stay with a text field, where up and down mean nothing, and a choice's with its row.
    return !['checkbox', 'button', 'submit'].includes(el.type) && sideways;
  }
  return (role === 'tab' || role === 'radio') && sideways;
}

/** What an arrow key does here, as a function to run, or null when it is not for moving. */
export function arrowMove(e: KeyboardEvent): (() => void) | null {
  const dir = DIRS[e.key];
  if (!dir || e.defaultPrevented) return null;
  const from = document.activeElement;
  if (!from || from === document.body || from.id === 'main') return dir === 'up' ? null : enterPage;
  if (!(from instanceof HTMLElement) || !from.matches(':focus-visible') || keepsArrow(from, dir)) return null;
  const to = arrowTarget(from, dir);
  if (to) return () => go(to);
  // Up from the first row: the bar.
  return dir === 'up' && document.getElementById('main')?.contains(from) ? () => void focusBar() : null;
}

/** For a list whose rows take no focus of their own (`onLeaveTop`): on up from its first row. */
export function leaveUp(e: { preventDefault(): void; currentTarget: EventTarget | null }): void {
  const list = e.currentTarget;
  if (!(list instanceof HTMLElement)) return;
  e.preventDefault();
  const to = arrowTarget(list, 'up');
  if (to) go(to);
  else focusBar();
}
