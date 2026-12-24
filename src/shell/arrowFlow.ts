/**
 * Moving around with the arrow keys alone, as with a remote: from whatever has keyboard focus to what
 * is next to it on the screen. Widgets that use the arrows themselves (a row of cards, a list, the
 * guide's grid, a slider, the player) handle them first; this gets what they leave.
 *
 * - Up and down go to the nearest row, and in it to what is straight above or below: a short row is
 *   never jumped over, however far to the side it stands. The links in a section's heading
 *   (`data-arrow-loose`) are no row of their own: they are on the way for what stands near them.
 *   Left and right stay in the row.
 * - Of two columns side by side (`data-arrow-column`: the sections of Settings, and the one that is
 *   open) each keeps up and down to itself, and takes every row in turn, wherever in the row its
 *   control is; left and right lead from one to the other.
 * - A row of tools that holds under the bar while the page scrolls (Tools.tsx) counts where it stands
 *   in the page, or it would lie between any two sections further down.
 * - Above a page's first row is the bar, at the place the page belongs to. Down from the bar goes to the
 *   page's main button, or its first item. In the strip of what plays the arrows are the player's.
 * - A control that lies flat (a slider, a row of choices) uses left and right; up and down pass it, and
 *   pass a closed list too. An arrow on the way down a page of settings changes none of them. A box
 *   for text of several lines lets go of them where its text begins and ends.
 * - Only while the focus shows: after a press with the mouse the arrows scroll the page, as anywhere.
 *   With nothing chosen yet they lead into the page, unless that press was on a page already scrolled.
 */

import { PAGE_SCROLLER } from '@/ui/pageScroll';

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

/** How far on `b` begins, seen from `from`; negative for what lies beside or behind it. */
function gapTo(from: Box, b: Box, dir: ArrowDir): number {
  if (dir === 'down') return b.top - from.bottom;
  if (dir === 'up') return from.top - b.bottom;
  return dir === 'right' ? b.left - from.right : from.left - b.right;
}

/**
 * Which of `boxes` is next to `from` in a direction: its index, or -1. `loose` ones make no row for up
 * and down: one is taken when it comes before the nearest row and is nearer than anything in it.
 * Exported for tests.
 */
export function nextBox(from: Box, boxes: readonly Box[], dir: ArrowDir, loose: (index: number) => boolean = () => false): number {
  const across = dir === 'left' || dir === 'right';
  const ahead = boxes.flatMap((b, i) => {
    const gap = gapTo(from, b, dir);
    return gap < -SLACK || (across && apart(from.top, from.bottom, b.top, b.bottom) > 0) ? [] : [{ b, i, gap, loose: !across && loose(i) }];
  });
  // The nearest row: whatever shares some of the height of the nearest thing in it.
  const near = across ? undefined : ahead.filter((a) => !a.loose).reduce<(typeof ahead)[number] | undefined>((n, a) => (n && n.gap <= a.gap ? n : a), undefined);
  let best = -1;
  let score = Infinity;
  for (const a of ahead) {
    const { b, gap } = a;
    if (near && a !== near && (a.loose ? gap > near.gap : Math.min(b.bottom, near.b.bottom) - Math.max(b.top, near.b.top) <= SLACK)) continue;
    const cost = across
      ? Math.max(0, gap) + Math.abs((from.top + from.bottom) / 2 - (b.top + b.bottom) / 2) * 0.5
      : // Straight above or below first, then the nearest to the side.
        Math.max(0, gap) + apart(from.left, from.right, b.left, b.right) * 0.3 + Math.abs((from.left + from.right) / 2 - (b.left + b.right) / 2) * 0.02;
    if (cost < score) {
      score = cost;
      best = a.i;
    }
  }
  return best;
}

/** Everything that can take focus, a row's cards that are out of the Tab order included. */
const TAKES_FOCUS = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex]';
/**
 * What only the app gives the focus to, to say where someone has come: a title, a message, a panel. A card or
 * a row out of the Tab order has `tabindex="-1"` too, but it is a control, or its role says what it is.
 */
const GIVEN_FOCUS = '[tabindex="-1"]:is(h1, h2, h3, [role="tabpanel"], :not(a, button, input, select, textarea, summary, [role]))';

function stops(root: Element | null): HTMLElement[] {
  if (!root) return [];
  return [...root.querySelectorAll<HTMLElement>(TAKES_FOCUS)].filter(
    (el) =>
      !el.matches(':disabled') &&
      !el.matches(GIVEN_FOCUS) &&
      !el.closest('[inert], [aria-hidden="true"], [data-arrow-skip]') &&
      // Into a row of tabs or radios at the chosen one: the others are its own arrow keys' business.
      !el.matches(':is([role="tab"], [role="radio"])[tabindex="-1"], input[type="radio"]:not(:checked)') &&
      // A list or grid that takes the focus itself moves a cursor through its rows: they, and the buttons in them, are its own.
      !el.parentElement?.closest(':is([role="listbox"], [role="grid"])[tabindex]') &&
      el.id !== 'main' &&
      el.getClientRects().length > 0 &&
      getComputedStyle(el).visibility !== 'hidden',
  );
}

/** Focus, and as much scrolling as it takes; to the very top for what belongs to the page's picture. */
function go(el: HTMLElement): void {
  el.focus({ preventScroll: true });
  const page = el.closest<HTMLElement>(PAGE_SCROLLER);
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

/** The main button of the picture at the top of a page (Watch or Play, else Details). */
export const HERO_MAIN = '[data-hero] [data-hero-actions] :is(button:not(:disabled), a[href])';

/** What the page leads with, the main button of its picture, while that shows. */
export function pageLead(): HTMLElement | null {
  const hero = document.getElementById('main')?.querySelector<HTMLElement>(HERO_MAIN);
  return hero && hero.getBoundingClientRect().bottom > 0 ? hero : null;
}

/** Down from the bar: what the page leads with, else its first item. */
export function enterPage(): void {
  const main = document.getElementById('main');
  const lead = pageLead();
  if (lead) {
    go(lead);
    return;
  }
  skipToContent();
  // A page that names no first stop: its first control under the head, else in it.
  if (!main || document.activeElement !== main) return;
  const all = stops(main);
  const first = all.find((el) => !el.closest('[data-testid="page-head"]')) ?? all[0];
  if (first) go(first);
}

/** A row of tools (Tools.tsx) that holds under the bar while the page scrolls beneath it. */
const HELD = '[data-page-tools][data-stuck]';

/**
 * Where something stands in the page. One of a held row's stands where the row began, which the mark
 * before it keeps: the way up leads through what is hidden behind the row first.
 */
function placeOf(el: HTMLElement): Box {
  const r = el.getBoundingClientRect();
  const held = el.closest(HELD);
  const mark = held?.previousElementSibling;
  if (!held || !mark) return r;
  const by = held.getBoundingClientRect().top - mark.getBoundingClientRect().top;
  return { left: r.left, right: r.right, top: r.top - by, bottom: r.bottom - by };
}

const COLUMN = '[data-arrow-column]';

/** Where an arrow leads from `from` in `page`, or null: then the key is the browser's. */
export function arrowTarget(from: HTMLElement, dir: ArrowDir, page: Element | null = document.getElementById('main')): HTMLElement | null {
  if (!page?.contains(from)) return null;
  const at = from.getBoundingClientRect();
  const along = dir === 'left' || dir === 'right';
  const column = from.closest<HTMLElement>(COLUMN);
  const columnOf = (el: Element) => el.closest<HTMLElement>(COLUMN);
  const others = (root: Element) => stops(root).filter((el) => el !== from && !el.contains(from) && !from.contains(el));
  // From a held row itself down is what shows under it, and above it is only the bar.
  const held = from.closest<HTMLElement>(HELD);
  const boxOf = (el: HTMLElement): Box => {
    const box = held ? el.getBoundingClientRect() : placeOf(el);
    if (along || !column?.contains(el)) return box;
    // As wide as to where the focus is: straight above or below it, whichever end of its row it stands at.
    return { top: box.top, bottom: box.bottom, left: Math.min(box.left, at.left), right: Math.max(box.right, at.right) };
  };
  for (const root of held && dir === 'up' ? [held] : column ? [column, page] : [page]) {
    // Up and down out of a column lead to what stands over or under both, never into the other one.
    const all = others(root).filter((el) => along || !column || [null, column].includes(columnOf(el)));
    const to = all[nextBox(at, all.map(boxOf), dir, (i) => !!all[i]!.closest('[data-arrow-loose]'))];
    if (to) return to;
  }
  if (!column || !along) return null;
  // The other column has nothing at this height: what is nearest to it there.
  let best: HTMLElement | null = null;
  let score = Infinity;
  for (const el of others(page)) {
    const other = columnOf(el);
    const b = el.getBoundingClientRect();
    const off = apart(at.top, at.bottom, b.top, b.bottom);
    if (!other || other === column || gapTo(at, b, dir) < -SLACK || off >= score) continue;
    score = off;
    best = el;
  }
  return best;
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
  if (el.isContentEditable) return true;
  const sideways = dir === 'left' || dir === 'right';
  if (el instanceof HTMLTextAreaElement) {
    // Up and down take the caret through the lines, and move on where the text ends that way: an empty box holds nobody.
    const { selectionStart: from, selectionEnd: to, value } = el;
    return sideways || from !== to || (dir === 'up' ? from > 0 : to < value.length);
  }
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
  if (!from || from === document.body || from.id === 'main') {
    // A press on an empty part gives the page itself the focus. Further down it, the arrows go on from there.
    const pressed = from?.id === 'main' && from.scrollTop > 0 && !from.matches(':focus-visible');
    return dir === 'up' || pressed ? null : enterPage;
  }
  if (!(from instanceof HTMLElement) || !from.matches(':focus-visible') || keepsArrow(from, dir)) return null;
  const to = arrowTarget(from, dir);
  if (to) return () => go(to);
  // Up from the first row: the bar.
  return dir === 'up' && document.getElementById('main')?.contains(from) ? () => void focusBar() : null;
}

/**
 * The same inside something that lies over the page (the player's panels): to the next control in
 * `root` and never out of it. The arrows work there from any control that has the focus.
 */
export function arrowMoveIn(root: Element, e: Pick<KeyboardEvent, 'key' | 'defaultPrevented' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>): (() => void) | null {
  const dir = DIRS[e.key];
  const from = document.activeElement;
  if (!dir || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return null;
  if (!(from instanceof HTMLElement) || !root.contains(from) || keepsArrow(from, dir)) return null;
  const to = arrowTarget(from, dir, root);
  return to ? () => go(to) : null;
}

/** Up from an element at the top of a list or a row: to what stands above it in the page, else to the bar. */
export function goUp(from: HTMLElement): void {
  const to = arrowTarget(from, 'up');
  if (to) go(to);
  else focusBar();
}

/** For a list whose rows take no focus of their own (`onLeaveTop`): on up from its first row, from the row or card its cursor is on. */
export function leaveUp(e: { preventDefault(): void; currentTarget: EventTarget | null }): void {
  const list = e.currentTarget;
  if (!(list instanceof HTMLElement)) return;
  e.preventDefault();
  goUp(document.getElementById(list.getAttribute('aria-activedescendant') ?? '') ?? list);
}
