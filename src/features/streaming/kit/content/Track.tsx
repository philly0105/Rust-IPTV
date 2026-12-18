/**
 * The sideways track every row of the kit sits in: snap scrolling, edge fades, paging arrows for
 * pointers that hover, one Tab stop with the arrow keys along it and up and down to the tracks
 * around it, and cards mounted only as the track scrolls toward them.
 *
 * Measurements (the scroll position against the track's width) are read in the scroll handler and
 * in a ResizeObserver callback, after layout, never in a commit. A reading that changes nothing
 * keeps the state, so scrolling renders only when an edge is reached or more cards are due.
 */

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';

import { isRtl } from './hooks';
import { focusAcrossTracks, trackStep } from './rowNav';
import './content.css';

/** Cards mounted past the last one on screen, so a page step finds them drawn. */
const MOUNT_AHEAD = 4;
/** Slack for the edge checks: a snap that settles a few px from the edge still counts as the edge. */
const EDGE_TOLERANCE = 6;

export interface TrackEdges {
  start: boolean;
  end: boolean;
}

/** Whether a track sits at its inline start or end; `scrollLeft` runs negative in right-to-left. */
export function trackEdges(scrollLeft: number, clientWidth: number, scrollWidth: number): TrackEdges {
  const pos = Math.abs(scrollLeft);
  return { start: pos <= EDGE_TOLERANCE, end: pos + clientWidth >= scrollWidth - EDGE_TOLERANCE };
}

/** How many items a track of `count` should have mounted when it shows up to `seenPx` from its start. */
export function mountedFor(seenPx: number, step: number, count: number): number {
  if (step <= 0) return count;
  return Math.min(count, Math.ceil(seenPx / step) + MOUNT_AHEAD);
}

export interface TrackProps {
  count: number;
  /** One item's width plus the gap, in CSS px: paging and lazy mounting work in these steps. */
  step: number;
  /** Draws item `index`. `current` holds the Tab stop; `mounted` false asks for a sized placeholder. */
  renderItem(index: number, state: { current: boolean; mounted: boolean }): ReactNode;
  labels: { previous: string; next: string };
  /** Labelled by the row's heading. */
  labelledBy: string;
  /** Extra attributes for looks: the row's variant and art. */
  variant: string;
  /** Called when focus enters or leaves the track (the My List key listens only meanwhile). */
  onFocusChange?(focused: boolean): void;
  /** Enter on an item that is not a link (the container decides what opening means). */
  onEnter?(index: number): void;
}

export function Track({ count, step, renderItem, labels, labelledBy, variant, onFocusChange, onEnter }: TrackProps) {
  const ref = useRef<HTMLUListElement>(null);
  const [current, setCurrent] = useState(0);
  const [edges, setEdges] = useState<TrackEdges>({ start: true, end: false });
  const [mounted, setMounted] = useState(() => mountedFor(typeof window === 'undefined' ? 1280 : window.innerWidth, step, count));
  const shown = Math.min(count, Math.max(mounted, mountedFor(typeof window === 'undefined' ? 1280 : window.innerWidth, step, count)));

  useEffect(() => {
    if (current >= count && count > 0) setCurrent(count - 1);
  }, [count, current]);

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const next = trackEdges(el.scrollLeft, el.clientWidth, el.scrollWidth);
    setEdges((prev) => (prev.start === next.start && prev.end === next.end ? prev : next));
    const due = mountedFor(Math.abs(el.scrollLeft) + el.clientWidth, step, count);
    setMounted((prev) => (due > prev ? due : prev));
  }, [step, count]);

  // Observed from a layout effect so the first callback lands in the frame this commit paints.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.addEventListener('scroll', measure, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => flushSync(measure)) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener('scroll', measure);
      ro?.disconnect();
    };
  }, [measure]);

  const page = (dir: 1 | -1) => {
    const el = ref.current;
    if (!el) return;
    const rtl = isRtl(el);
    const reduced = document.documentElement.dataset['reducedMotion'] === 'true';
    el.scrollBy({ left: dir * (rtl ? -1 : 1) * Math.max(step, el.clientWidth - step), behavior: reduced ? 'auto' : 'smooth' });
  };

  const items = () => Array.from(ref.current?.querySelectorAll<HTMLElement>('[data-grid-index]') ?? []);

  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const from = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-grid-index]') : null;
    if (!from || !ref.current) return;
    const index = Number(from.dataset['gridIndex']);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (focusAcrossTracks(ref.current, from, e.key === 'ArrowDown' ? 1 : -1)) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    // Links and buttons turn Enter into a click themselves; an override's plain element does not.
    if (e.key === 'Enter' && onEnter && from.tagName !== 'A' && from.tagName !== 'BUTTON') {
      e.preventDefault();
      onEnter(index);
      return;
    }
    const next = trackStep(e.key, index, count, isRtl(ref.current));
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    // The item may not be drawn yet (End, or a step past the mounted run).
    if (next >= shown) flushSync(() => setMounted(Math.min(count, next + MOUNT_AHEAD)));
    const target = items().find((el) => Number(el.dataset['gridIndex']) === next);
    if (!target) return;
    setCurrent(next);
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
  };

  const onFocus = (e: FocusEvent<HTMLUListElement>) => {
    onFocusChange?.(true);
    const cell = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-grid-index]') : null;
    const index = Number(cell?.dataset['gridIndex']);
    if (cell && Number.isInteger(index) && index !== current) setCurrent(index);
  };
  const onBlur = (e: FocusEvent<HTMLUListElement>) => {
    if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) onFocusChange?.(false);
  };

  const list: ReactNode[] = [];
  for (let i = 0; i < count; i++) {
    const isMounted = i < shown || i === current;
    list.push(
      <li key={i} data-svc="row-item" data-placeholder={isMounted ? undefined : ''}>
        {renderItem(i, { current: i === current, mounted: isMounted })}
      </li>,
    );
  }

  return (
    <div data-svc="row-body" data-at-start={edges.start || undefined} data-at-end={edges.end || undefined}>
      <button type="button" tabIndex={-1} data-svc="row-page" data-dir="previous" aria-label={labels.previous} onClick={() => page(-1)} hidden={edges.start}>
        <ChevronLeft aria-hidden size={24} />
      </button>
      <ul ref={ref} data-svc="row-track" data-svc-nav="" data-variant={variant} aria-labelledby={labelledBy} onKeyDown={onKeyDown} onFocus={onFocus} onBlur={onBlur}>
        {list}
      </ul>
      <button type="button" tabIndex={-1} data-svc="row-page" data-dir="next" aria-label={labels.next} onClick={() => page(1)} hidden={edges.end}>
        <ChevronRight aria-hidden size={24} />
      </button>
    </div>
  );
}
