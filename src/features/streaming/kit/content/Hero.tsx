/**
 * The banner of a service tab: featured titles that take turns over their art, in one of three
 * layouts (`layout.hero`): a full-bleed billboard with the copy at the start edge, a centred
 * spotlight, or a carousel of large cards with the neighbours peeking in.
 *
 * Behaviour, the same in every layout (it lives here; a look's `HeroLayout` only draws):
 *
 * - Slides turn every `motion.heroDwellMs`. The rotation pauses while the pointer is over the
 *   banner or focus is inside it, while the window is hidden or unfocused, while the banner is
 *   scrolled out of view, and rests after two rounds without any input in the window (nobody is
 *   watching); the next input resumes it. A pause keeps the time already spent on the slide.
 * - Previous, next, a pause toggle and one tick per slide (a tablist with roving focus: arrows,
 *   Home, End). A sideways swipe turns the slide on touch.
 * - The change is a crossfade or a slide (`motion.heroChange`); the art drifts slowly when
 *   `motion.heroDrift` and the caller's `motion` allow it.
 * - Art, in order: the provider's backdrop, a backdrop the caller resolved (TMDB), the poster as a
 *   blurred colour field with the poster upright beside it, then the title's tint.
 * - A trailer, when the caller allows it and the slide has a YouTube key: after a short dwell the
 *   active slide plays it muted in YouTube's privacy-enhanced player over the art. It stops when
 *   the slide changes, the banner leaves the view or the window hides, and after
 *   `TRAILER_MAX_MS` at most, when the rotation goes on.
 * - Reduced motion: no rotation, no drift, no trailer, no animated change.
 * - The copy shade (`hero-shade`, one per banner and per carousel card): the banner measures where
 *   the active copy is and sizes the shade's gradient to it, so the light falls off from the
 *   banner's own edges as far as the copy reaches (shadeShape, placeShades).
 */

import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { useNavigate } from 'react-router';

import { QUARTER_BLUR, tintOf, useImageChain, whenIdle } from '@/ui';

import { actionNodes, markActionElements } from './actions';
import { ratingText } from './Card';
import { useDocumentVisible, useInputRest, useInView, useWindowFocused, isRtl } from './hooks';
import { focusFirstTrack } from './rowNav';
import { useContentLook } from './theme';
import './content.css';
import type { CardLabels, ContentComponents, HeroArtKind, HeroLayoutProps, HeroSlideRender, HeroSlideView, HeroVariant } from './types';

/** Automatic rounds through every slide, with no input in the window, before the rotation rests. */
export const HERO_IDLE_ROUNDS = 2;
/** How often the active tick's fill moves while a slide dwells (a timer, not an animation frame loop). */
export const DIAL_TICK_MS = 200;
/** The active slide rests this long before its trailer starts. */
export const TRAILER_DELAY_MS = 2500;
/** A trailer plays at most this long; then the art comes back and the rotation goes on. */
export const TRAILER_MAX_MS = 30_000;
/** The least sideways travel, in CSS px, that turns the slide. */
export const HERO_SWIPE_PX = 48;
/** The privacy-enhanced player, the one host the trailer dialog uses too. */
export const TRAILER_EMBED = 'https://www.youtube-nocookie.com/embed/';

/** The embed address of a muted, chrome-free, looping trailer. */
export function trailerSrc(key: string): string {
  const k = encodeURIComponent(key);
  return `${TRAILER_EMBED}${k}?autoplay=1&mute=1&controls=0&disablekb=1&fs=0&loop=1&playlist=${k}&playsinline=1&rel=0&iv_load_policy=3`;
}

/** The slide step a touch that travelled (dx, dy) asks for. Mostly sideways only. */
export function swipeStep(dx: number, dy: number, rtl: boolean): -1 | 0 | 1 {
  if (Math.abs(dx) < HERO_SWIPE_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return 0;
  return (rtl ? dx > 0 : dx < 0) ? 1 : -1;
}

function wrap(index: number, step: number, count: number): number {
  return count <= 0 ? 0 : (((index + step) % count) + count) % count;
}

/**
 * Copy that starts or ends within this share of the banner's width from an edge is treated as
 * touching that edge, so the shade's light comes from the edge itself rather than from the gutter.
 */
export const SHADE_EDGE_SHARE = 0.2;

/**
 * The banner's shade, in px inside the box that holds it (the banner, or a carousel card).
 * - `band`: the copy spans the box, so the light falls from the foot alone, flat across: full
 *   strength up to `rise`, then a fade.
 * - `pool`: light falling off in ellipses around a point on the foot (the start corner, or under
 *   centred copy). The full-strength core is the smallest ellipse of the fades' proportions that
 *   holds the copy, so a short title shades less than a long one, and its contours are curves with
 *   no straight run or corner to point at.
 */
export type ShadeShape =
  | { kind: 'band'; rise: number }
  | { kind: 'pool'; rise: number; centerX: number; radiusX: number; radiusY: number; core: number };

/**
 * The shade for copy at `copy` (its box, in px from the holder's top inline-start corner) inside a
 * holder of `width` x `height`, with the sideways and upward fades `fadeX` and `fadeY` in px. Copy
 * within SHADE_EDGE_SHARE of a side edge is lit from that edge. Everything is measured from the
 * inline start, and the stylesheet mirrors it in right to left.
 */
export function shadeShape({ width, height, copy, fadeX, fadeY }: { width: number; height: number; copy: { left: number; top: number; width: number; height: number }; fadeX: number; fadeY: number }): ShadeShape {
  const near = width * SHADE_EDGE_SHARE;
  const right = copy.left + copy.width;
  const rise = Math.max(0, Math.round(height - copy.top));
  const fromStart = copy.left <= near;
  const fromEnd = width - right <= near;
  if (fromStart && fromEnd) return { kind: 'band', rise };
  const centerX = fromStart ? 0 : fromEnd ? width : copy.left + copy.width / 2;
  const reach = fromStart ? right : fromEnd ? width - copy.left : copy.width / 2;
  // The core passes through the copy's far top corner; past it each axis fades over its own length.
  const fx = Math.max(1, fadeX);
  const fy = Math.max(1, fadeY);
  const q = Math.max(0.01, Math.hypot(reach / fx, rise / fy));
  return { kind: 'pool', rise, centerX: Math.round(centerX), radiusX: Math.round(fx * (q + 1)), radiusY: Math.round(fy * (q + 1)), core: +((q / (q + 1)) * 100).toFixed(2) };
}

/** The sideways and upward fade lengths the look asks for, resolved to px inside the shade. */
function fadeLengths(shade: HTMLElement): { fadeX: number; fadeY: number } {
  const probe = shade.ownerDocument.createElement('span');
  probe.style.cssText = 'position:absolute;visibility:hidden;inline-size:var(--svc-shade-fx);block-size:var(--svc-shade-fy)';
  shade.appendChild(probe);
  const out = { fadeX: probe.offsetWidth, fadeY: probe.offsetHeight };
  probe.remove();
  return out;
}

/**
 * The offset of `el` inside `host`, by layout boxes, so transforms and the copy's entrance
 * animation don't move it. When the offset chain skips the host (a look that unpositions it), the
 * boxes on screen stand in.
 */
function offsetWithin(el: HTMLElement, host: HTMLElement): { left: number; top: number } {
  let left = 0;
  let top = 0;
  let at: Element | null = el;
  while (at instanceof HTMLElement && at !== host) {
    left += at.offsetLeft;
    top += at.offsetTop;
    at = at.offsetParent;
  }
  if (at === host) return { left, top };
  const a = el.getBoundingClientRect();
  const b = host.getBoundingClientRect();
  return { left: a.left - b.left, top: a.top - b.top };
}

const SHADE_COPY = ":scope > [data-svc='hero-copy'], :scope > [data-svc='hero-slides'] > [data-svc='hero-slide'][data-state='active'] [data-svc='hero-copy']";

/** Writes each shade's extent from the copy it sits behind: the card's own copy, or the active slide's. */
export function placeShades(root: ParentNode): void {
  for (const shade of root.querySelectorAll<HTMLElement>("[data-svc='hero-shade']")) {
    const host = shade.parentElement;
    const copy = host?.querySelector<HTMLElement>(SHADE_COPY);
    if (!host || !copy) continue;
    const at = offsetWithin(copy, host);
    // Measured from the inline start, so the shade stays right when the reading direction flips.
    const width = host.clientWidth;
    const left = isRtl(host) ? width - at.left - copy.offsetWidth : at.left;
    const shape = shadeShape({ width, height: host.clientHeight, copy: { left, top: at.top, width: copy.offsetWidth, height: copy.offsetHeight }, ...fadeLengths(shade) });
    shade.dataset['shape'] = shape.kind;
    shade.style.setProperty('--svc-shade-rise', `${shape.rise}px`);
    if (shape.kind === 'pool') {
      shade.style.setProperty('--svc-shade-x', `${shape.centerX}px`);
      shade.style.setProperty('--svc-shade-rx', `${shape.radiusX}px`);
      shade.style.setProperty('--svc-shade-ry', `${shape.radiusY}px`);
      shade.style.setProperty('--svc-shade-core', `${shape.core}%`);
    }
    shade.dataset['placed'] = '';
  }
}

/** Keeps the shades placed as the slide turns, the banner resizes or the copy's fonts arrive. */
function useShadePlacement(section: RefObject<HTMLElement | null>, activeKey: string | undefined, slides: readonly HeroSlideView[], variant: HeroVariant) {
  useLayoutEffect(() => {
    const el = section.current;
    if (!el) return;
    placeShades(el);
    if (typeof ResizeObserver === 'undefined') return;
    let frame = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => placeShades(el));
    });
    ro.observe(el);
    for (const copy of el.querySelectorAll("[data-svc='hero-copy']")) ro.observe(copy);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, [section, activeKey, slides, variant]);
}

/** The art a slide asks for, in the order the banner tries it. */
export function heroArtSources(view: HeroSlideView): (string | undefined)[] {
  return [view.backdropUrl, view.extraBackdropUrl, view.posterUrl];
}

/** Which kind of art a loaded source is. */
export function heroArtKind(view: HeroSlideView, source: string | undefined, failed: boolean): HeroArtKind {
  if (failed || !source) return 'tint';
  if (source === view.backdropUrl?.trim()) return 'backdrop';
  if (source === view.extraBackdropUrl?.trim()) return 'extra';
  return 'poster';
}

/** The title's tint, for a slide with no usable art. */
function tintBackground(title: string): string {
  const t = tintOf(title);
  return `radial-gradient(120% 140% at 85% 10%, ${t.dark[0]}, transparent 60%), linear-gradient(160deg, ${t.dark[1]}, ${t.deep})`;
}

export interface HeroLabels {
  /** The banner region's name (`Featured`). */
  region: string;
  /** Spoken kind of the region (`carousel`). */
  roleDescription: string;
  /** Spoken kind of one slide (`slide`). */
  slide: string;
  /** `Slide 2 of 5`. */
  slidePosition(index: number, count: number): string;
  previous: string;
  next: string;
  pause: string;
  play: string;
  /** Name of the tick group (`Choose a slide`). */
  ticks: string;
  /** Accessible name of a playing trailer (`Trailer: Cobalt Foundry`). */
  trailer(title: string): string;
  /** Rating text in the meta line. */
  rating?: CardLabels['rating'];
}

export interface HeroBannerProps {
  slides: readonly HeroSlideView[];
  labels: HeroLabels;
  /** The banner motion setting: false stops rotation and drift (as reduced motion does). Default true. */
  motion?: boolean;
  /** Trailers allowed (the trailer setting is on and TMDB is set up). Default false. */
  trailers?: boolean;
  /** Where a slide's art leads. */
  hrefFor?(slide: HeroSlideView): string | undefined;
  /** A slide was opened (a press on its art or carousel card). */
  onOpen?(slide: HeroSlideView, index: number): void;
  /** Layout; default the look's `layout.hero` (the gallery shows all three). */
  variant?: HeroVariant;
  /** Dwell per slide; default the look's `motion.heroDwellMs`. */
  dwellMs?: number;
  /**
   * The slide on show changed (also called once for the first slide). The caller learns it from
   * here, not from the DOM, because a look's own `HeroLayout` may draw its slides without the
   * kit's `data-state` marks.
   */
  onActiveChange?(index: number): void;
}

/**
 * Advances every `dwell` ms while `running`. Pausing keeps the time spent on the slide; the active
 * tick (`dial`) shows that share, moved every DIAL_TICK_MS while running and frozen with the timer.
 */
function useRotation(activeKey: string | undefined, running: boolean, dwell: number, onAdvance: () => void, dial: RefObject<HTMLElement | null>, fill: boolean) {
  const left = useRef<{ key: string | undefined; ms: number }>({ key: undefined, ms: dwell });
  const advance = useRef(onAdvance);
  advance.current = onAdvance;
  // Before paint, so a new slide's tick never flashes full.
  useLayoutEffect(() => {
    if (activeKey === undefined) return;
    const ms = left.current.key === activeKey ? left.current.ms : dwell;
    const paint = (remaining: number) => {
      const el = dial.current;
      if (el) el.style.transform = fill ? `scaleX(${Math.min(1, Math.max(0, 1 - remaining / dwell)).toFixed(4)})` : '';
    };
    paint(ms);
    if (!running) return;
    const started = Date.now();
    const elapsed = () => Date.now() - started;
    const tick = fill ? setInterval(() => paint(ms - elapsed()), DIAL_TICK_MS) : undefined;
    const id = setTimeout(() => {
      left.current = { key: undefined, ms: dwell };
      advance.current();
    }, ms);
    return () => {
      clearTimeout(id);
      if (tick !== undefined) clearInterval(tick);
      left.current = { key: activeKey, ms: Math.max(0, ms - elapsed()) };
    };
  }, [activeKey, running, dwell, dial, fill]);
}

interface HeroArtProps {
  view: HeroSlideView;
  active: boolean;
  /** Mount the trailer frame. */
  trailer: boolean;
  trailerLabel: string;
  onKind(index: number, kind: HeroArtKind): void;
  index: number;
}

/** One slide's art: the first source that loads, the poster as a field, or the tint; the trailer above. */
const HeroArt = memo(function HeroArt({ view, active, trailer, trailerLabel, onKind, index }: HeroArtProps) {
  const image = useImageChain(heroArtSources(view), view.ref.sourceId);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [trailerShown, setTrailerShown] = useState(false);
  const kind = heroArtKind(view, image.source, image.failed);
  const url = image.url;
  const wide = kind === 'backdrop' || kind === 'extra';
  const shown = !!url && loaded === url;
  useEffect(() => onKind(index, kind), [onKind, index, kind]);
  useEffect(() => {
    if (!trailer) setTrailerShown(false);
  }, [trailer]);
  return (
    <div data-svc="hero-art" data-kind={kind} data-loaded={shown || undefined} aria-hidden style={kind === 'tint' ? { background: tintBackground(view.title) } : undefined}>
      {url && (
        <img
          key={url}
          src={url}
          alt=""
          draggable={false}
          loading="eager"
          decoding="async"
          referrerPolicy="no-referrer"
          fetchPriority={active ? 'high' : 'low'}
          data-svc="hero-image"
          data-kind={wide ? 'backdrop' : 'poster-field'}
          onLoad={() => setLoaded(url)}
          onError={image.onError}
          className={wide ? undefined : QUARTER_BLUR}
        />
      )}
      {kind === 'poster' && shown && <img src={url} alt="" draggable={false} decoding="async" referrerPolicy="no-referrer" data-svc="hero-poster" />}
      {trailer && view.trailerKey && (
        <iframe
          data-svc="hero-trailer"
          data-shown={trailerShown || undefined}
          src={trailerSrc(view.trailerKey)}
          title={trailerLabel}
          tabIndex={-1}
          allow="autoplay; encrypted-media; picture-in-picture"
          referrerPolicy="strict-origin-when-cross-origin"
          onLoad={() => setTrailerShown(true)}
        />
      )}
    </div>
  );
});

/** The copy of a slide: kicker, title, meta line, badges, plot and the caller's actions. */
export function HeroCopy({ slide, labels }: { slide: HeroSlideRender; labels: { rating?: CardLabels['rating'] } }) {
  const v = slide.view;
  const actionsRef = useRef<HTMLDivElement>(null);
  // After every commit: an action component that drops data-* props still gets the hook.
  useLayoutEffect(() => markActionElements(actionsRef.current));
  const meta: ReactNode[] = [];
  if (v.meta) meta.push(<span key="meta">{v.meta}</span>);
  else if (v.year !== undefined) meta.push(<span key="year">{v.year}</span>);
  if (v.rating !== undefined)
    meta.push(
      <span key="rating" data-svc="hero-rating">
        {ratingText(v.rating, labels)}
      </span>,
    );
  return (
    <div data-svc="hero-copy">
      {v.kicker && <p data-svc="hero-kicker">{v.kicker}</p>}
      <h2 id={slide.titleId} data-svc="hero-title" dir="auto">
        {v.title}
      </h2>
      {(meta.length > 0 || (v.badges?.length ?? 0) > 0) && (
        <div data-svc="hero-meta">
          {meta}
          {v.badges?.map((b) => (
            <span key={b} data-svc="card-badge">
              {b}
            </span>
          ))}
        </div>
      )}
      {v.plot && (
        <p data-svc="hero-plot" dir="auto">
          {v.plot}
        </p>
      )}
      {v.actions && (
        <div
          ref={actionsRef}
          data-svc="hero-actions"
          onKeyDown={(e) => {
            if (e.key !== 'ArrowDown' || e.altKey || e.ctrlKey || e.metaKey) return;
            if (focusFirstTrack()) e.preventDefault();
          }}
        >
          {actionNodes(v.actions)}
        </div>
      )}
    </div>
  );
}

/**
 * The kit's banner layout. All slides sit in one grid cell, so the banner keeps the height of its
 * tallest copy and nothing below it moves when a slide turns. The carousel lays the slides along a
 * track that moves by one card per turn.
 */
export function HeroLayout({ variant, slides, active, controls, onOpen, onSelect }: HeroLayoutProps) {
  if (variant === 'carousel') {
    return (
      <>
        <div data-svc="hero-track" style={{ '--svc-hero-index': active } as CSSProperties}>
          {slides.map((s) => (
            <div
              key={s.view.key}
              data-svc="hero-slide"
              data-state={s.state}
              {...(s.state === 'active' ? {} : { 'aria-hidden': true, inert: true })}
              onClick={(e) => {
                if (s.state === 'active') {
                  if (!(e.target instanceof Element && e.target.closest('a, button'))) onOpen(s.index);
                } else onSelect(s.index);
              }}
            >
              <div data-svc="hero-card">
                {s.art}
                <div data-svc="hero-scrim" aria-hidden />
                <div data-svc="hero-shade" aria-hidden />
                {s.state === 'active' ? (
                  s.copy
                ) : (
                  <div data-svc="hero-copy">
                    <p data-svc="hero-title">{s.view.title}</p>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
        {controls}
      </>
    );
  }
  return (
    <>
      <div data-svc="hero-stage" onClick={() => onOpen(active)}>
        {slides.map((s) => (
          <div key={s.view.key} data-svc="hero-layer" data-state={s.state}>
            {s.art}
          </div>
        ))}
      </div>
      <div data-svc="hero-scrim" aria-hidden />
      <div data-svc="hero-shade" aria-hidden />
      <div data-svc="hero-slides">
        {slides.map((s) => (
          <div key={s.view.key} data-svc="hero-slide" data-state={s.state} {...(s.state === 'active' ? {} : { 'aria-hidden': true, inert: true })}>
            {s.copy}
          </div>
        ))}
      </div>
      {controls}
    </>
  );
}

const HERO_DEFAULTS = { HeroLayout } satisfies Pick<ContentComponents, 'HeroLayout'>;

/** The banner container: rotation, pauses, controls, swipe, art fallbacks and the trailer. */
export function HeroBanner({ slides, labels, motion = true, trailers = false, hrefFor, onOpen, variant, dwellMs, onActiveChange }: HeroBannerProps) {
  const look = useContentLook(HERO_DEFAULTS);
  const navigate = useNavigate();
  const Layout = look.components.HeroLayout;
  const layoutVariant = variant ?? look.layout.hero;
  const dwell = dwellMs ?? look.motion.heroDwellMs;
  const baseId = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const dialRef = useRef<HTMLSpanElement>(null);
  const count = slides.length;
  // The slides as the layout draws them: each action marked with the hook (actions.ts). Kept
  // with the slides' identity, so the art of a slide never re-renders for it.
  const drawn = useMemo(() => slides.map((s) => (s.actions ? { ...s, actions: actionNodes(s.actions) } : s)), [slides]);

  const [state, setState] = useState<{ key: string | undefined; leaving: string | null; direction: 1 | -1 }>({ key: slides[0]?.key, leaving: null, direction: 1 });
  const found = slides.findIndex((s) => s.key === state.key);
  const index = found >= 0 ? found : 0;
  const activeSlide = slides[index];

  // Told after commit, once per change of index; a new callback alone does not call it again.
  const activeChange = useRef(onActiveChange);
  activeChange.current = onActiveChange;
  useEffect(() => {
    if (count > 0) activeChange.current?.(index);
  }, [index, count]);

  const still = look.reducedMotion || !motion;
  const visible = useDocumentVisible();
  const windowFocused = useWindowFocused();
  const onScreen = useInView(sectionRef, { threshold: 0.1 });
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const canRotate = count > 1 && !still;
  const rest = useInputRest(HERO_IDLE_ROUNDS * count, canRotate);

  // The trailer: armed after a dwell on the active slide while everything allows it.
  const trailerKey = activeSlide?.trailerKey;
  const trailerAllowed = trailers && !look.reducedMotion && !!trailerKey && visible && onScreen;
  const [trailerOn, setTrailerOn] = useState(false);
  useEffect(() => {
    setTrailerOn(false);
    if (!trailerAllowed) return;
    const start = setTimeout(() => setTrailerOn(true), TRAILER_DELAY_MS);
    const stop = setTimeout(() => setTrailerOn(false), TRAILER_DELAY_MS + TRAILER_MAX_MS);
    return () => {
      clearTimeout(start);
      clearTimeout(stop);
    };
  }, [trailerAllowed, activeSlide?.key]);

  const running = canRotate && !userPaused && !hovered && !focused && visible && windowFocused && onScreen && !rest.resting && !trailerOn;

  const go = useCallback(
    (step: number) => {
      if (count === 0) return;
      setState((prev) => {
        const at = Math.max(0, slides.findIndex((s) => s.key === prev.key));
        const next = slides[wrap(at, step, count)]!.key;
        return next === prev.key ? prev : { key: next, leaving: prev.key ?? null, direction: step < 0 ? -1 : 1 };
      });
    },
    [slides, count],
  );
  const choose = useCallback(
    (i: number, focusTab: boolean) => {
      const key = slides[i]?.key;
      if (!key) return;
      setState((prev) => (prev.key === key ? prev : { key, leaving: prev.key ?? null, direction: i < index ? -1 : 1 }));
      if (focusTab) tabsRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[i]?.focus();
    },
    [slides, index],
  );

  useRotation(
    activeSlide?.key,
    running,
    dwell,
    () => {
      rest.countTurn();
      go(1);
    },
    dialRef,
    canRotate,
  );

  // Art mounts once its slide has been on show, and the next slide's when the main thread is idle.
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set(slides[0] ? [slides[0].key] : []));
  const nextKey = count > 1 ? slides[wrap(index, 1, count)]?.key : undefined;
  useEffect(() => {
    const k = activeSlide?.key;
    if (k) setSeen((prev) => (prev.has(k) ? prev : new Set([...prev, k])));
  }, [activeSlide?.key]);
  useEffect(() => {
    if (!nextKey) return;
    return whenIdle(() => setSeen((prev) => (prev.has(nextKey) ? prev : new Set([...prev, nextKey]))));
  }, [nextKey]);

  const [kinds, setKinds] = useState<Record<number, HeroArtKind>>({});
  const onKind = useCallback((i: number, kind: HeroArtKind) => setKinds((prev) => (prev[i] === kind ? prev : { ...prev, [i]: kind })), []);

  // A swipe on touch: from press to lift, no drag that follows the finger.
  const swipeFrom = useRef<{ id: number; x: number; y: number } | null>(null);
  const swipedAt = useRef(Number.NEGATIVE_INFINITY);

  useShadePlacement(sectionRef, activeSlide?.key, slides, layoutVariant);

  if (!activeSlide) return null;

  const open = (i: number) => {
    const s = slides[i];
    if (s) onOpen?.(s, i);
  };
  const leavingIndex = state.leaving ? slides.findIndex((s) => s.key === state.leaving) : -1;
  const renders: HeroSlideRender[] = drawn.map((view, i) => {
    // A carousel shows its neighbours, so their art is due as soon as they peek in.
    const peeking = layoutVariant === 'carousel' && (i === wrap(index, 1, count) || i === wrap(index, -1, count));
    const art = seen.has(view.key) || i === index || peeking ? <HeroArt view={view} index={i} active={i === index} trailer={i === index && trailerOn} trailerLabel={labels.trailer(view.title)} onKind={onKind} /> : null;
    const render: HeroSlideRender = {
      view,
      index: i,
      art,
      copy: null,
      state: i === index ? 'active' : i === leavingIndex && !still ? 'leaving' : 'idle',
      titleId: `${baseId}-title-${i}`,
    };
    render.copy = <HeroCopy slide={render} labels={labels} />;
    return render;
  });

  const onTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const rtl = isRtl(e.currentTarget);
    let next: number | null = null;
    if (e.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) next = wrap(index, 1, count);
    else if (e.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) next = wrap(index, -1, count);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = count - 1;
    else if (e.key === 'ArrowDown') {
      if (focusFirstTrack()) e.preventDefault();
      return;
    }
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    choose(next, true);
  };

  const panelId = `${baseId}-panel`;
  const controls =
    count > 1 ? (
      <div data-svc="hero-controls">
        {canRotate && (
          <button type="button" data-svc="hero-control" data-control="pause" aria-label={userPaused ? labels.play : labels.pause} aria-pressed={userPaused} onClick={() => setUserPaused((p) => !p)}>
            {userPaused ? <Play aria-hidden size={14} fill="currentColor" /> : <Pause aria-hidden size={14} fill="currentColor" />}
          </button>
        )}
        <button type="button" data-svc="hero-control" data-control="previous" aria-label={labels.previous} onClick={() => go(-1)}>
          <ChevronLeft aria-hidden size={18} />
        </button>
        <div ref={tabsRef} role="tablist" aria-label={labels.ticks} data-svc="hero-ticks">
          {slides.map((s, i) => {
            const on = i === index;
            return (
              <button
                key={s.key}
                type="button"
                role="tab"
                aria-selected={on}
                aria-controls={on ? panelId : undefined}
                aria-label={s.title}
                tabIndex={on ? 0 : -1}
                data-svc="hero-tick"
                data-current={on || undefined}
                onClick={() => choose(i, false)}
                onKeyDown={onTabKeyDown}
              >
                <span data-svc="hero-tick-bar" aria-hidden>
                  {on && <span key={s.key} ref={dialRef} data-svc="hero-tick-fill" />}
                </span>
              </button>
            );
          })}
        </div>
        <button type="button" data-svc="hero-control" data-control="next" aria-label={labels.next} onClick={() => go(1)}>
          <ChevronRight aria-hidden size={18} />
        </button>
      </div>
    ) : null;

  const drift = look.motion.heroDrift && !still;
  const change = still ? 'none' : layoutVariant === 'carousel' ? 'slide' : look.motion.heroChange;

  return (
    <section
      ref={sectionRef}
      data-svc="hero"
      data-variant={layoutVariant}
      data-change={change}
      data-direction={state.direction === 1 ? 'next' : 'previous'}
      data-drift={drift && onScreen && visible ? '' : undefined}
      data-running={running || undefined}
      data-trailer={trailerOn || undefined}
      data-art={kinds[index]}
      aria-roledescription={labels.roleDescription}
      aria-label={labels.region}
      onPointerEnter={(e) => e.pointerType !== 'touch' && setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onPointerDown={(e) => {
        swipeFrom.current = count > 1 && e.pointerType !== 'mouse' && e.isPrimary ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null;
      }}
      onPointerUp={(e) => {
        const from = swipeFrom.current;
        swipeFrom.current = null;
        if (!from || from.id !== e.pointerId) return;
        const step = swipeStep(e.clientX - from.x, e.clientY - from.y, isRtl(e.currentTarget));
        if (step === 0) return;
        swipedAt.current = e.timeStamp;
        go(step);
      }}
      onPointerCancel={() => {
        swipeFrom.current = null;
      }}
      onClickCapture={(e) => {
        // The click a swipe's lift fires is not a press of what it ended on.
        if (e.timeStamp - swipedAt.current > 400) return;
        swipedAt.current = Number.NEGATIVE_INFINITY;
        e.preventDefault();
        e.stopPropagation();
      }}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setFocused(false);
      }}
    >
      <div id={panelId} role="group" aria-roledescription={labels.slide} aria-label={labels.slidePosition(index + 1, count)} aria-live={running ? 'off' : 'polite'} data-svc="hero-frame">
        <Layout
          variant={layoutVariant}
          slides={renders}
          active={index}
          direction={state.direction}
          change={change}
          drift={drift}
          controls={controls}
          onOpen={(i) => {
            const s = slides[i];
            if (!s) return;
            open(i);
            const href = hrefFor?.(s);
            if (href) navigate(href);
          }}
          onSelect={(i) => choose(i, false)}
        />
      </div>
    </section>
  );
}

export interface HeroSkeletonProps {
  /** Default the look's `layout.hero`. */
  variant?: HeroVariant;
}

/** The banner while its titles load: the same frame and height, a shimmering field and copy bars. */
export function HeroSkeleton({ variant }: HeroSkeletonProps) {
  const look = useContentLook(HERO_DEFAULTS);
  const v = variant ?? look.layout.hero;
  const copy = (
    <div data-svc="hero-copy">
      <span data-svc="skeleton-line" className="motion-safe:animate-shimmer" data-width="kicker" />
      <span data-svc="skeleton-line" className="motion-safe:animate-shimmer" data-width="hero-title" />
      <span data-svc="skeleton-line" className="motion-safe:animate-shimmer" data-width="meta" />
      <span data-svc="skeleton-line" className="motion-safe:animate-shimmer" data-width="plot" />
      <span data-svc="hero-actions">
        <span data-svc="skeleton-block" className="motion-safe:animate-shimmer" data-shape="button" />
        <span data-svc="skeleton-block" className="motion-safe:animate-shimmer" data-shape="button" />
      </span>
    </div>
  );
  return (
    <div data-svc="hero" data-variant={v} data-skeleton="" aria-hidden>
      <div data-svc="hero-frame">
        {v === 'carousel' ? (
          <div data-svc="hero-track" style={{ '--svc-hero-index': 1 } as CSSProperties}>
            {[0, 1, 2].map((i) => (
              <div key={i} data-svc="hero-slide" data-state={i === 1 ? 'active' : 'idle'}>
                <div data-svc="hero-card">
                  <span data-svc="skeleton-block" className="motion-safe:animate-shimmer" data-shape="fill" />
                  {i === 1 && copy}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <>
            <div data-svc="hero-stage">
              <span data-svc="skeleton-block" className="motion-safe:animate-shimmer" data-shape="fill" />
            </div>
            <div data-svc="hero-slides">
              <div data-svc="hero-slide" data-state="active">
                {copy}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
