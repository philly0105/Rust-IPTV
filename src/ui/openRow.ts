import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';

import { motionOff } from './motion';

/** How long the pointer, or keyboard focus, rests on a card before it opens. */
export const OPEN_REST_MS = 350;
/** The same once a card in the row is open: whoever is browsing wants the next one sooner. */
export const OPEN_NEXT_MS = 150;
/** How long a card stays open once the pointer has left it, so crossing a gap does not shut it. */
export const OPEN_LEAVE_MS = 140;
/** How long a card takes to open or shut (`--open-ms` in globals.css is the same). */
export const OPEN_MS = 270;
export const OPEN_EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

/** A card that opens in its row, in px: the picture it opens from, how wide it gets, and how far it slides. */
export interface OpenBox {
  index: number;
  width: number;
  height: number;
  wide: number;
  /** How far the card, and those to the left of it, move to the left; those to the right make up the rest. */
  shift: number;
  /** Where the picture stands in the element round the cells, for a card drawn over it (`OpenLayer`). */
  x: number;
  y: number;
}

const between = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/**
 * How far to the left a card slides as it opens: toward the middle of the window, so one at the edge
 * opens inward, never past `lo` and `hi`, and never out from under the pointer.
 */
export function openShift(at: { left: number; width: number; wide: number; lo: number; hi: number; pointer: number | null }): number {
  const { left, width, wide, lo, hi, pointer } = at;
  const share = between((left - lo) / Math.max(1, hi - width - lo), 0, 1);
  let to = between(left - (wide - width) * share, lo, hi - wide);
  if (pointer !== null) to = between(to, pointer - wide + 16, pointer - 16);
  return Math.round(left - to);
}

/** Takes back what opening a card set on a cell. Its other styles are the page's own (a shelf's card width). */
function release(cell: HTMLElement): void {
  cell.style.transition = '';
  cell.style.transform = '';
  cell.style.zIndex = '';
}

/** How far a cell is moved right now, an unfinished movement included. */
function movedBy(cell: HTMLElement): number {
  const { transform } = getComputedStyle(cell);
  if (!transform || transform === 'none' || typeof DOMMatrixReadOnly === 'undefined') return 0;
  return new DOMMatrixReadOnly(transform).m41;
}

export interface OpenRowOptions {
  /** Nothing opens while false. */
  enabled: boolean;
  /** Changes when the cards do: an open one shuts at once, since its place may hold another title. */
  resetKey?: unknown;
  /** What stands at a place: an open card shuts at once when something else takes it (a move, a removal). */
  itemAt?: ((index: number) => unknown) | undefined;
  /** How wide a card opens, from its closed size in px. By default as wide as a 16:9 picture of its height. */
  widen?: (card: { width: number; height: number }) => number;
  /**
   * The card under the keyboard's cursor, for cells that take no focus themselves (a listbox and its
   * aria-activedescendant); null while the pointer is in charge.
   */
  cursor?: number | null;
  /** A card opened, or (null) the row has none open any more. */
  onOpen?: ((index: number | null) => void) | undefined;
}

/** A card that is open, or on its way shut. */
export interface OpenAt {
  box: OpenBox;
  open: boolean;
}

/** What a row or grid of cards needs to open them: its `open` prop (PosterRail, DashboardRail, VirtualGrid). */
export interface OpenCards<T> {
  /** The card `item` opens into, an `OpenCard`. */
  render(item: T, index: number, at: OpenAt): ReactNode;
  /** The item that is open now, or null once none is: for the colour of the room. */
  onOpen?(item: T | null): void;
}

export interface OpenRow {
  /** The card at `index` while it is open, or on its way shut. */
  at(index: number): OpenAt | undefined;
  /** Every such card, for cells that cannot hold their own (`OpenLayer`). */
  all: readonly OpenAt[];
  close(): void;
  /** For the element round the cells. */
  handlers: {
    onPointerMove(e: PointerEvent<HTMLElement>): void;
    onPointerLeave(): void;
    onFocus(e: FocusEvent<HTMLElement>): void;
    onBlur(e: FocusEvent<HTMLElement>): void;
  };
}

/**
 * Cards that open in place. Rest the pointer on a card, or keyboard focus, and it widens where it
 * stands into the title's own wide picture, name and buttons (`OpenCard`), while its neighbours slide
 * aside. The row keeps its height, nothing under it moves, and the pointer stays inside the card.
 *
 * It works on any row or grid: each card's cell is `data-open-cell={index}` (and a containing block),
 * the picture in it `data-open-art`, and cells with the same parent are one line. A card without an
 * art mark does not open. The cells are moved here, on the elements, so opening one renders that card
 * alone; the movement is CSS transitions, which the browser runs off the main thread and bends when
 * the target changes half way. Never by touch, which has no hover, and without movement when that is
 * switched off.
 */
export function useOpenRow(root: RefObject<HTMLElement | null>, { enabled, resetKey, itemAt, widen, cursor, onOpen }: OpenRowOptions): OpenRow {
  const [state, setState] = useState<{ open: OpenBox | null; closing: readonly OpenBox[] }>({ open: null, closing: [] });
  const { open, closing } = state;
  const openRef = useRef<OpenBox | null>(null);
  openRef.current = open;
  const tell = useRef(onOpen);
  tell.current = onOpen;
  const size = useRef(widen);
  size.current = widen;
  const placed = useRef(itemAt);
  placed.current = itemAt;
  /** What the open card is about. */
  const openItem = useRef<unknown>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** The cell under the pointer (-1: none), and where the pointer is. */
  const over = useRef<{ index: number; x: number; y: number }>({ index: -1, x: NaN, y: NaN });
  /** What a pending rest will open, to be put off while the page still scrolls. */
  const pending = useRef<{ index: number; byPointer: boolean } | null>(null);
  /** Cells that carry a movement of ours. */
  const moved = useRef(new Set<HTMLElement>());

  const cellAt = useCallback((index: number) => root.current?.querySelector<HTMLElement>(`[data-open-cell="${index}"]`) ?? null, [root]);
  const cancel = () => {
    clearTimeout(timer.current);
    pending.current = null;
  };

  /**
   * The focus on one of an opened card's buttons goes back to the card (in a listbox, to the list)
   * before those go away: lost, it would start over at the top of the page.
   */
  const handBack = useCallback(
    (index: number) => {
      const held = document.activeElement;
      if (!held?.closest('[data-open-card]') || !root.current?.contains(held)) return;
      const to = cellAt(index)?.querySelector<HTMLElement>('a[href], button') ?? root.current.querySelector<HTMLElement>('[role="listbox"]');
      to?.focus({ preventScroll: true });
    },
    [root, cellAt],
  );

  const close = useCallback(() => {
    const was = openRef.current;
    if (was) handBack(was.index);
    // The focus it takes back opens nothing.
    cancel();
    if (!was) return;
    openRef.current = null;
    setState((s) => ({ open: null, closing: [...s.closing.filter((b) => b.index !== was.index), was] }));
    tell.current?.(null);
  }, [handBack]);

  const show = useCallback(
    (index: number, byPointer: boolean) => {
      pending.current = null;
      const cell = cellAt(index);
      const art = cell?.querySelector<HTMLElement>('[data-open-art]');
      if (!cell || !art) {
        close();
        return;
      }
      const r = art.getBoundingClientRect();
      const edge = Math.max(16, window.innerWidth * 0.032);
      const wide = Math.min(Math.round(size.current?.(r) ?? (r.height * 16) / 9), Math.floor(window.innerWidth - 2 * edge));
      // A window too narrow for it: a card that hardly grows would only jump.
      if (!(r.width > 0) || wide < r.width * 1.4) return;
      const left = r.left - movedBy(cell);
      const shift = openShift({ left, width: r.width, wide, lo: edge, hi: window.innerWidth - edge, pointer: byPointer ? over.current.x : null });
      const frame = root.current!.getBoundingClientRect();
      const box: OpenBox = { index, width: r.width, height: r.height, wide, shift, x: left - frame.left, y: r.top - frame.top };
      const was = openRef.current;
      if (was && was.index !== index) {
        handBack(was.index);
        cancel();
      }
      openRef.current = box;
      openItem.current = placed.current?.(index);
      setState((s) => ({ open: box, closing: [...s.closing.filter((b) => b.index !== index && b.index !== was?.index), ...(was ? [was] : [])] }));
      tell.current?.(index);
    },
    [root, cellAt, close, handBack],
  );

  const want = useCallback(
    (index: number, byPointer: boolean, ms: number) => {
      cancel();
      if (openRef.current?.index === index) return;
      pending.current = { index, byPointer };
      timer.current = setTimeout(() => show(index, byPointer), ms);
    },
    [show],
  );

  // The neighbours make room, in the commit that draws the opened card, so all of it starts in one frame.
  useLayoutEffect(() => {
    const target = open ? cellAt(open.index) : null;
    if (!target && moved.current.size === 0) return;
    const still = motionOff();
    const at = new Map<HTMLElement, number>();
    if (open && target?.parentElement) {
      const place = target.offsetLeft;
      for (const cell of target.parentElement.children) {
        if (!(cell instanceof HTMLElement) || cell.dataset['openCell'] === undefined) continue;
        at.set(cell, cell.offsetLeft > place ? open.wide - open.width - open.shift : -open.shift);
      }
    }
    for (const cell of new Set([...moved.current, ...at.keys()])) {
      const by = at.get(cell) ?? 0;
      cell.style.transition = still ? 'none' : `transform ${OPEN_MS}ms ${OPEN_EASE}`;
      cell.style.transform = `translateX(${by}px)`;
      cell.style.zIndex = cell === target ? '3' : closing.some((b) => cell.dataset['openCell'] === String(b.index)) ? '2' : '';
      moved.current.add(cell);
    }
    const id = setTimeout(
      () => {
        for (const cell of moved.current) {
          if (at.has(cell)) continue;
          release(cell);
          moved.current.delete(cell);
        }
        setState((s) => (s.closing.length === 0 ? s : { ...s, closing: [] }));
      },
      still ? 0 : OPEN_MS + 40,
    );
    return () => clearTimeout(id);
  }, [open, closing, cellAt]);

  // Other cards in the same places: nothing slides back, the row is simply new.
  const shown = useRef(resetKey);
  useLayoutEffect(() => {
    const at = openRef.current;
    if (shown.current === resetKey && !(at && placed.current && placed.current(at.index) !== openItem.current)) return;
    shown.current = resetKey;
    cancel();
    over.current.index = -1;
    for (const cell of moved.current) release(cell);
    moved.current.clear();
    if (at) {
      handBack(at.index);
      tell.current?.(null);
    }
    openRef.current = null;
    setState((s) => (s.open || s.closing.length > 0 ? { open: null, closing: [] } : s));
  });

  // A scroll shuts it (the row moved on, not the pointer), and puts off one that is about to open.
  // Something else on the page that scrolls, the notification its own button brought up, does not.
  useEffect(() => {
    if (!enabled) return;
    const onScroll = (e: Event) => {
      const row = root.current;
      if (row && e.target instanceof Node && !e.target.contains(row) && !row.contains(e.target)) return;
      if (openRef.current) {
        close();
        return;
      }
      const p = pending.current;
      if (p) want(p.index, p.byPointer, OPEN_REST_MS);
    };
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => window.removeEventListener('scroll', onScroll, true);
  }, [root, enabled, close, want]);

  // The keyboard's cursor moves on: the pointer, wherever it was left, has no say until it moves again.
  useEffect(() => {
    if (cursor === undefined || !enabled) return;
    if (cursor !== null && cursor >= 0) {
      over.current.index = -1;
      want(cursor, false, openRef.current ? OPEN_NEXT_MS : OPEN_REST_MS);
    } else if (over.current.index < 0) close();
  }, [cursor, enabled, want, close]);

  // Escape puts away what hover or focus brought up, before anything else hears it. Only a menu or a
  // dialog that is over the card goes before it.
  const isOpen = open !== null;
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const over = e.target instanceof Element ? e.target.closest('[role="menu"], [role="dialog"], [role="alertdialog"]') : null;
      if (over && !over.contains(root.current)) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [root, isOpen, close]);

  // Leaving the page gives the room its colour back.
  useEffect(
    () => () => {
      cancel();
      if (openRef.current) tell.current?.(null);
    },
    [],
  );

  const indexOf = (target: EventTarget | null): number => {
    const cell = target instanceof Element ? target.closest<HTMLElement>('[data-open-cell]') : null;
    return cell && root.current?.contains(cell) ? Number(cell.dataset['openCell']) : -1;
  };
  /** Keyboard focus is inside the open card: the pointer leaving it does not shut it. */
  const holdsFocus = () => {
    const el = document.activeElement;
    return !!openRef.current && !!el && el.matches(':focus-visible') && (indexOf(el) === openRef.current.index || cursor === openRef.current.index);
  };

  const all: OpenAt[] = closing.map((box) => ({ box, open: false }));
  if (open) all.push({ box: open, open: true });
  return {
    at: (index) => all.find((o) => o.box.index === index),
    all,
    close,
    handlers: {
      onPointerMove: (e) => {
        if (!enabled || e.pointerType === 'touch') return;
        const at = over.current;
        // The browser reports a move when the page slides under a pointer that stood still.
        if (at.x === e.clientX && at.y === e.clientY) return;
        at.x = e.clientX;
        at.y = e.clientY;
        const index = indexOf(e.target);
        if (index === at.index) return;
        at.index = index;
        if (index >= 0) want(index, true, openRef.current ? OPEN_NEXT_MS : OPEN_REST_MS);
        else {
          cancel();
          if (openRef.current && !holdsFocus()) timer.current = setTimeout(close, OPEN_LEAVE_MS);
        }
      },
      onPointerLeave: () => {
        cancel();
        over.current.index = -1;
        if (openRef.current && !holdsFocus()) timer.current = setTimeout(close, OPEN_LEAVE_MS);
      },
      onFocus: (e) => {
        const index = indexOf(e.target);
        if (!enabled || index < 0 || !e.target.matches(':focus-visible')) return;
        over.current.index = -1;
        want(index, false, openRef.current ? OPEN_NEXT_MS : OPEN_REST_MS);
      },
      onBlur: (e) => {
        if (over.current.index >= 0 || (e.relatedTarget instanceof Node && root.current?.contains(e.relatedTarget))) return;
        cancel();
        close();
      },
    },
  };
}
