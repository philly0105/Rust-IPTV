/**
 * The sideways track every row of the kit sits in: snap scrolling, edge fades, paging arrows for
 * pointers that hover, one Tab stop with the arrow keys along it and up and down to the tracks
 * around it, and cards mounted only as the track scrolls toward them.
 *
 * Measurements (the scroll position against the track's width) are read in the scroll handler and
 * in a ResizeObserver callback, after layout, never in a commit. A reading that changes nothing
 * keeps the state, so scrolling renders only when an edge is reached or more cards are due.
 *
 * The arrows page with a scripted slide of the look's `pageMs` and `pageEase` (slide.ts). A second
 * press during a slide sets a new end and goes on from where the track is, never queueing; a wheel,
 * touch, pointer press or key on the track ends the slide where it is and takes over. Reduced
 * motion, a hidden window or a track off screen jump straight to the end. While a slide runs the
 * scroll handler stands aside; the edges and the page marks are read once it ends.
 */

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';

import { useReducedMotion } from '@/shell/theme';

import { useServiceTheme } from '../loader/context';
import { isRtl } from './hooks';
import { focusAcrossTracks, trackStep } from './rowNav';
import { cubicBezier, maxScroll, pageStride, pageTarget, readScroll, slideScroll, trackPages, writeScroll, type SlideHandle, type TrackPages } from './slide';
import { pageEaseOf, pageMsOf } from './theme';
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
  /** The page marks changed: how many pages the track holds and which is in view. At most once a frame. */
  onPages?(pages: TrackPages): void;
}

/** Input on the track that ends a running slide: the person has taken over. */
const TAKEOVER_EVENTS = ['wheel', 'touchstart', 'pointerdown'] as const;

/** The app's own reduced-motion flag on <html> (the OS setting comes through `useReducedMotion`). */
function appReducedMotion(): boolean {
  return typeof document !== 'undefined' && document.documentElement.dataset['reducedMotion'] === 'true';
}

export function Track({ count, step, renderItem, labels, labelledBy, variant, onFocusChange, onEnter, onPages }: TrackProps) {
  const ref = useRef<HTMLUListElement>(null);
  const motion = useServiceTheme().motion;
  const pageMs = pageMsOf(motion.pageMs);
  const [x1, y1, x2, y2] = pageEaseOf(motion.pageEase);
  const ease = useMemo(() => cubicBezier(x1, y1, x2, y2), [x1, y1, x2, y2]);
  const osReduced = useReducedMotion();
  const slideRef = useRef<SlideHandle | null>(null);
  const onScreen = useRef(true);
  const pagesFrame = useRef(0);
  const onPagesRef = useRef(onPages);
  onPagesRef.current = onPages;
  const [current, setCurrent] = useState(0);
  const [edges, setEdges] = useState<TrackEdges>({ start: true, end: false });
  const [mounted, setMounted] = useState(() => mountedFor(typeof window === 'undefined' ? 1280 : window.innerWidth, step, count));
  const shown = Math.min(count, Math.max(mounted, mountedFor(typeof window === 'undefined' ? 1280 : window.innerWidth, step, count)));

  useEffect(() => {
    if (current >= count && count > 0) setCurrent(count - 1);
  }, [count, current]);

  /** Reads the page marks in the next frame, once however many scroll events come before it. */
  const reportPages = useCallback(() => {
    if (!onPagesRef.current || pagesFrame.current) return;
    pagesFrame.current = requestAnimationFrame(() => {
      pagesFrame.current = 0;
      const el = ref.current;
      if (!el || slideRef.current) return;
      onPagesRef.current?.(trackPages(readScroll(el), maxScroll(el), pageStride(el.clientWidth, step)));
    });
  }, [step]);

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el || slideRef.current) return;
    const next = trackEdges(el.scrollLeft, el.clientWidth, el.scrollWidth);
    setEdges((prev) => (prev.start === next.start && prev.end === next.end ? prev : next));
    const due = mountedFor(Math.abs(el.scrollLeft) + el.clientWidth, step, count);
    setMounted((prev) => (due > prev ? due : prev));
    reportPages();
  }, [step, count, reportPages]);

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

  // A wheel, touch or press on the track ends a slide where it is; scrolling off screen finishes it.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const takeOver = () => slideRef.current?.cancel();
    for (const type of TAKEOVER_EVENTS) el.addEventListener(type, takeOver, { passive: true });
    const io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver((entries) => {
            const on = entries.some((e) => e.isIntersecting);
            onScreen.current = on;
            if (!on) slideRef.current?.finish();
          })
        : null;
    io?.observe(el);
    return () => {
      for (const type of TAKEOVER_EVENTS) el.removeEventListener(type, takeOver);
      io?.disconnect();
    };
  }, []);

  useEffect(
    () => () => {
      // Unmounting: stop without reading anything back.
      const running = slideRef.current;
      slideRef.current = null;
      running?.cancel();
      cancelAnimationFrame(pagesFrame.current);
      pagesFrame.current = 0;
    },
    [],
  );

  const page = (dir: 1 | -1) => {
    const el = ref.current;
    if (!el) return;
    const rtl = isRtl(el);
    const running = slideRef.current;
    const from = readScroll(el);
    // A press during a slide moves the end on from where that slide was heading.
    const to = pageTarget(running ? running.to : from, dir, el.clientWidth, step, maxScroll(el));
    slideRef.current = null;
    running?.cancel();
    // The cards the slide will show are drawn before it starts.
    const due = mountedFor(to + el.clientWidth, step, count);
    setMounted((prev) => (due > prev ? due : prev));
    const jump = osReduced || appReducedMotion() || pageMs <= 0 || !onScreen.current || document.visibilityState === 'hidden';
    if (jump || Math.abs(to - from) < 1) {
      writeScroll(el, to, rtl);
      measure();
      return;
    }
    const handle = slideScroll(el, {
      from,
      to,
      ms: pageMs,
      ease,
      rtl,
      onEnd: () => {
        // A slide replaced by the next press hands over without reading anything.
        if (slideRef.current !== handle) return;
        slideRef.current = null;
        measure();
      },
    });
    slideRef.current = handle;
  };

  const items = () => Array.from(ref.current?.querySelectorAll<HTMLElement>('[data-grid-index]') ?? []);

  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    slideRef.current?.cancel();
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

/** A tiny store for a row's page marks, so a new page re-renders the marks and nothing else. */
export interface PagesStore {
  get(): TrackPages;
  set(pages: TrackPages): void;
  subscribe(listener: () => void): () => void;
}

const ONE_PAGE: TrackPages = { count: 1, current: 0 };

export function createPagesStore(): PagesStore {
  let value = ONE_PAGE;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next) => {
      if (next.count === value.count && next.current === value.current) return;
      value = next;
      for (const l of listeners) l();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** One store per row for its life. */
export function usePagesStore(): PagesStore {
  return useState(createPagesStore)[0];
}

/**
 * The row's page marks: one per page, the page in view `data-current="true"`. Decorative (the
 * arrows and the keyboard are the controls), hidden by the kit's base CSS until a look shows them,
 * and drawn only when the track holds more than one page.
 */
export function RowPages({ store }: { store: PagesStore }) {
  const pages = useSyncExternalStore(store.subscribe, store.get, store.get);
  if (pages.count < 2) return null;
  const marks: ReactNode[] = [];
  for (let i = 0; i < pages.count; i++) marks.push(<span key={i} data-svc="row-page" data-current={i === pages.current ? 'true' : undefined} />);
  return (
    <div data-svc="row-pages" data-count={pages.count} aria-hidden>
      {marks}
    </div>
  );
}
