import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ComponentPropsWithRef, type CSSProperties, type Ref } from 'react';
import { flushSync } from 'react-dom';

import { cn } from './cn';
import { motionOff } from './motion';
import { useMergedRef } from './Tooltip';

/** Physical edges of a sideways scroller that hide content. RTL scrollLeft runs from 0 to negative. */
export function hiddenTabEdges(b: { scrollLeft: number; scrollWidth: number; clientWidth: number; rtl: boolean }): {
  left: boolean;
  right: boolean;
} {
  const max = b.scrollWidth - b.clientWidth;
  if (max <= 1) return { left: false, right: false };
  const x = b.rtl ? b.scrollLeft + max : b.scrollLeft;
  return { left: x > 1, right: x < max - 1 };
}

const NO_EDGES = { left: false, right: false };

/** Which ends of `list` hide something, kept up to date as it scrolls and resizes. */
export function useHiddenEdges(list: HTMLElement | null): { left: boolean; right: boolean } {
  const [edges, setEdges] = useState(NO_EDGES);
  useEffect(() => {
    if (!list) return;
    const measure = () => {
      const next = hiddenTabEdges({
        scrollLeft: list.scrollLeft,
        scrollWidth: list.scrollWidth,
        clientWidth: list.clientWidth,
        rtl: getComputedStyle(list).direction === 'rtl',
      });
      setEdges((prev) => (prev.left === next.left && prev.right === next.right ? prev : next));
    };
    list.addEventListener('scroll', measure, { passive: true });
    // P2-RAILS-5: every reading comes from the observer, after the browser's own layout. Read right
    // after a commit (search opening on its tabs, the categories arriving), it forced that layout.
    // The callback comes before paint, and flushSync puts the fade on screen in that frame.
    const ro = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => flushSync(measure));
    const watch = () => {
      if (!ro) return measure();
      // What is newly observed is reported after the next layout, changed or not.
      ro.disconnect();
      ro.observe(list);
      // Chips that arrive or go change what is hidden without changing the row's own box.
      if (list.firstElementChild) ro.observe(list.firstElementChild);
      if (list.lastElementChild && list.lastElementChild !== list.firstElementChild) ro.observe(list.lastElementChild);
    };
    watch();
    const mo = typeof MutationObserver === 'undefined' ? undefined : new MutationObserver(watch);
    mo?.observe(list, { childList: true });
    return () => {
      list.removeEventListener('scroll', measure);
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [list]);
  return edges;
}

/** The fade at the ends that hide chips: past the arrow with a mouse, at the very edge for a finger. */
function fadeMask(edges: { left: boolean; right: boolean }): CSSProperties | undefined {
  if (!edges.left && !edges.right) return undefined;
  const start = edges.left ? 'transparent var(--chip-arrow), #000 calc(var(--chip-arrow) + 1.75rem)' : '#000 0';
  const end = edges.right ? '#000 calc(100% - var(--chip-arrow) - 1.75rem), transparent calc(100% - var(--chip-arrow))' : '#000 100%';
  const mask = `linear-gradient(to right, ${start}, ${end})`;
  return { maskImage: mask, WebkitMaskImage: mask };
}

/** How far a selected chip is kept from an end that hides more, in px: the row's own scroll padding. */
export function chipFadePx(list: HTMLElement): number {
  return parseFloat(getComputedStyle(list).scrollPaddingInlineStart) || 24;
}

/** Scrolls the row just far enough for `chip` to stand whole and clear of the fades. */
function showWhole(list: HTMLElement, chip: Element): void {
  if (list.scrollWidth - list.clientWidth <= 1) return;
  const box = list.getBoundingClientRect();
  const r = chip.getBoundingClientRect();
  if (box.width <= 0) return;
  const fade = chipFadePx(list);
  if (r.left < box.left + fade) list.scrollLeft -= box.left + fade - r.left;
  else if (r.right > box.right - fade) list.scrollLeft += r.right - (box.right - fade);
}

/**
 * Keeps the chosen chip of a row whole and clear of the fades: when a page opens on a later one, when
 * a cut one is pressed, under the arrow keys. `find` gets it from the row; `chosen` changes with it.
 */
export function useChipInView(list: HTMLElement | null, chosen: string | undefined, find: (list: HTMLElement) => HTMLElement | null | undefined): void {
  const finder = useRef(find);
  finder.current = find;
  useLayoutEffect(() => {
    if (!list || chosen === undefined) return;
    const reveal = () => {
      const chip = finder.current(list);
      if (chip) showWhole(list, chip);
    };
    // P2-RAILS-5: from a one-shot observer, whose callback comes after the browser's layout and
    // before paint, so the chip is in view in the first frame and the commit reads no layout.
    if (typeof ResizeObserver === 'undefined') return reveal();
    const ro = new ResizeObserver(() => {
      ro.disconnect();
      reveal();
    });
    ro.observe(list);
    return () => ro.disconnect();
  }, [list, chosen]);
}

const ARROW =
  'absolute top-1/2 z-1 inline-flex size-9 -translate-y-1/2 items-center justify-center rounded-control bg-hover text-fg hover:bg-active active:bg-pressed ' +
  'motion-safe:transition-[background-color,scale] motion-safe:active:scale-90 pointer-coarse:hidden';

export interface ChipRowProps extends ComponentPropsWithRef<'div'> {
  /** Classes for the box around the row (its width, its margins). `className` styles the row itself. */
  wrapperClassName?: string;
  /** Space between chips; the default suits chips with no fill at rest. */
  gap?: string;
}

/**
 * A row of chips that never wraps: what does not fit scrolls sideways. The end that hides chips
 * fades out and, for a mouse, carries an arrow, because a wheel does not scroll sideways and a cut
 * label alone does not say "there is more". The arrows are a second way to do what the row's own
 * scrolling does, so they stay out of the Tab order and out of a screen reader's way: the chips
 * themselves are reached with the keyboard, and the row scrolls to the focused one.
 */
export function ChipRow({ wrapperClassName, className, gap = 'gap-1.5', children, ref, style, onFocus, ...rest }: ChipRowProps) {
  const [list, setList] = useState<HTMLDivElement | null>(null);
  const merged = useMergedRef<HTMLDivElement>(ref as Ref<HTMLDivElement> | undefined, setList);
  const edges = useHiddenEdges(list);
  const page = (dir: 1 | -1) => list?.scrollBy?.({ left: dir * list.clientWidth * 0.7, behavior: motionOff() ? 'auto' : 'smooth' });
  return (
    <div className={cn('relative min-w-0 max-w-full [--chip-arrow:2.25rem] pointer-coarse:[--chip-arrow:0rem]', wrapperClassName)}>
      <div
        ref={merged}
        // The padding, taken back by the margin, is room for a chip's focus ring and for the touch
        // band around it, which the scroll clip would otherwise cut.
        className={cn(
          'relative -m-1.5 flex items-center overflow-x-auto p-1.5 scrollbar-none [scroll-padding-inline:calc(var(--chip-arrow)+1.75rem)]',
          gap,
          className,
        )}
        style={{ ...fadeMask(edges), ...style }}
        onFocus={(e) => {
          onFocus?.(e);
          // The browser leaves a chip that is only half in the row where it is, under the arrow. Not for
          // the focus of a press: a chip that moves away under the pointer would not get the click.
          if (e.target.matches(':focus-visible')) showWhole(e.currentTarget, e.target);
        }}
        {...rest}
      >
        {children}
      </div>
      {edges.left && (
        <button type="button" aria-hidden tabIndex={-1} data-chip-arrow="left" onClick={() => page(-1)} className={cn(ARROW, '[left:0]')}>
          <ChevronLeft aria-hidden size={16} />
        </button>
      )}
      {edges.right && (
        <button type="button" aria-hidden tabIndex={-1} data-chip-arrow="right" onClick={() => page(1)} className={cn(ARROW, '[right:0]')}>
          <ChevronRight aria-hidden size={16} />
        </button>
      )}
    </div>
  );
}
