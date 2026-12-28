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
 *   `motion.heroDrift` and the caller's `motion` allow it. It holds still where it is while the
 *   window is hidden or unfocused, while the banner is out of view, when the rotation rests, and
 *   after `HERO_DRIFT_IDLE_MS` without input on a slide that does not turn (a banner of one, a
 *   pointer left on it): each step of it is a new frame of the whole window. It goes on from there.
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
import { useDocumentVisible, useInputIdle, useInputRest, useInView, useWindowFocused, isRtl } from './hooks';
import { focusFirstTrack } from './rowNav';
import { useContentLook } from './theme';
import './content.css';
import type { CardLabels, ContentComponents, HeroArtKind, HeroLayoutProps, HeroSlideRender, HeroSlideView, HeroVariant } from './types';

/** Automatic rounds through every slide, with no input in the window, before the rotation rests. */
export const HERO_IDLE_ROUNDS = 2;
/** With no input in the window for this long, the drift of a slide that does not turn holds still. */
export const HERO_DRIFT_IDLE_MS = 90_000;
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
/** The origin the player's messages come from. */
const TRAILER_ORIGIN = new URL(TRAILER_EMBED).origin;
/**
 * A trailer that has not started playing this long after its frame mounted is given up: the frame
 * goes and that slide does not try again. Blocked, offline, or a video its owner keeps off other
 * sites all end here, with the art and the rotation as they were.
 */
export const TRAILER_START_MS = 10_000;
/** How often the banner asks the player for its state until it answers. */
const TRAILER_HELLO_MS = 250;

/**
 * The embed address of a muted, chrome-free, looping trailer. The player reports its state by
 * message (`enablejsapi`), so the banner shows the frame only once the video really plays; `origin`
 * is the page's own, which the player already learns from the request.
 */
export function trailerSrc(key: string): string {
  const k = encodeURIComponent(key);
  const here = typeof location !== 'undefined' && /^https?:$/.test(location.protocol) ? `&origin=${encodeURIComponent(location.origin)}` : '';
  return `${TRAILER_EMBED}${k}?autoplay=1&mute=1&controls=0&disablekb=1&fs=0&loop=1&playlist=${k}&playsinline=1&rel=0&iv_load_policy=3&enablejsapi=1${here}`;
}

/**
 * What a message from the player says about playback: 'playing' once the video runs, 'error' when
 * it cannot play (the owner keeps it off other sites, it was removed), null for anything else.
 */
export function trailerState(data: unknown): 'playing' | 'error' | null {
  let msg = data;
  if (typeof data === 'string') {
    try {
      msg = JSON.parse(data);
    } catch {
      return null;
    }
  }
  if (!msg || typeof msg !== 'object') return null;
  const { event, info } = msg as { event?: unknown; info?: unknown };
  if (event === 'onError') return 'error';
  if (event === 'onStateChange') return info === 1 ? 'playing' : null;
  if ((event === 'infoDelivery' || event === 'initialDelivery') && info && typeof info === 'object') return (info as { playerState?: unknown }).playerState === 1 ? 'playing' : null;
  return null;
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

/** The nearest ancestor that scrolls vertically: the page area the banner sits in. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let at = el.parentElement; at && at !== document.body; at = at.parentElement) {
    const y = getComputedStyle(at).overflowY;
    if (y === 'auto' || y === 'scroll') return at;
  }
  return null;
}

/** Below this room, in rem, the compact banner also drops its kicker and meta line. */
export const HERO_TIGHT_REM = 20;

/**
 * The banner's room tier for `room` px when it needs `natural` px from its top: the foot of its
 * lowest action or slide control (useHeroRoom), so art that runs on under a bottom bar does not
 * count, only what a person reads or presses.
 */
export function heroRoomTier(room: number, natural: number, rem: number): 'short' | 'tight' | undefined {
  if (room <= 0 || natural <= room + 1) return undefined;
  return room < HERO_TIGHT_REM * rem ? 'tight' : 'short';
}

/** The space, in px, kept between the banner's actions and slide controls stacked under them. */
export const HERO_CONTROLS_GAP_PX = 8;
/** The most the copy is lifted for the controls, in rem: past it the controls are not where the kit thinks. */
export const HERO_CONTROLS_CLEAR_MAX_REM = 6;
/** The touch floor of the banner's controls, in rem: `calc(44rem / 15)`, the top bar's floor. */
const TOUCH_FLOOR_REM = 44 / 15;

/**
 * How far, in px, the copy should sit above where its layout puts it, so the slide controls under
 * it keep `gap` px clear of the actions. `current` is the lift in force when the boxes were read;
 * the controls are pinned to the banner's foot, so a lift moves the actions away from them one for
 * one (in a banner that grows with its copy, the foot moves down instead). Small surpluses are kept
 * so the copy does not twitch.
 */
export function heroControlsClear(current: number, actionsBottom: number, controlsTop: number, gap: number, max: number): number {
  const deficit = actionsBottom + gap - controlsTop;
  if (deficit < 0 && deficit > -1) return current;
  return Math.min(max, Math.max(0, Math.ceil(current + deficit)));
}

interface Span {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/**
 * A control's box grown to the touch floor about its centre, the area a finger can press, in px
 * from the top of `host`. Read from the screen, where a carousel's track has slid its card; a copy
 * still rising in its entrance animation is read again when the animation ends (useHeroRoom).
 */
function hitSpan(el: HTMLElement, host: DOMRect, floor: number): Span {
  const b = el.getBoundingClientRect();
  const half = Math.max(b.height, floor) / 2;
  const mid = (b.top + b.bottom) / 2 - host.top;
  return { top: mid - half, bottom: mid + half, left: b.left, right: b.right };
}

function drawn(el: HTMLElement): boolean {
  return el.offsetHeight > 0 && el.offsetWidth > 0;
}

/**
 * The active slide's actions and the slide controls, as boxes a finger can press, in px from the
 * banner's top. Null when there are no controls. The controls are pinned to the banner's foot (or,
 * in a carousel, follow the card in the flow), never to the copy, which is what lets a lift of the
 * copy open a gap.
 */
function readControls(el: HTMLElement, floor: number): { actions: Span[]; controls: Span[] } | null {
  const box = el.querySelector<HTMLElement>("[data-svc='hero-controls']");
  if (!box || !drawn(box)) return null;
  const slide = el.querySelector(
    "[data-svc='hero-slides'] > [data-svc='hero-slide'][data-state='active'], [data-svc='hero-track'] > [data-svc='hero-slide'][data-state='active']:not([data-clone])",
  );
  if (!slide) return null;
  const host = el.getBoundingClientRect();
  const actions = [...slide.querySelectorAll<HTMLElement>("[data-svc='hero-actions'] [data-svc='action']")].filter(drawn).map((a) => hitSpan(a, host, 0));
  const parts = [...box.querySelectorAll<HTMLElement>("[data-svc='hero-control'], [data-svc='hero-tick']")].filter(drawn);
  const controls = [hitSpan(box, host, 0), ...parts.map((p) => hitSpan(p, host, floor))];
  return { actions, controls };
}

/**
 * Lifts the copy (`--svc-hero-controls-clear` on the banner) so the slide controls never lie over
 * the actions: it reads where the controls really are, with their touch hit areas, and keeps
 * `HERO_CONTROLS_GAP_PX` between the actions and any control below them in the same column.
 * Controls beside the actions, or above them, need nothing. Returns the foot, in px from the
 * banner's top, of the lowest action or control: what must stay in the room.
 */
function placeControlsClear(el: HTMLElement, rem: number): number {
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const floor = coarse ? TOUCH_FLOOR_REM * rem : 0;
  const max = HERO_CONTROLS_CLEAR_MAX_REM * rem;
  const current = parseFloat(el.style.getPropertyValue('--svc-hero-controls-clear')) || 0;
  let seen = readControls(el, floor);
  let next = 0;
  for (const a of seen?.actions ?? []) {
    for (const c of seen?.controls ?? []) {
      const across = Math.min(a.right, c.right) - Math.max(a.left, c.left);
      // Only a control in the actions' column and below their middle can be cleared by a lift.
      if (across <= 0 || c.bottom <= (a.top + a.bottom) / 2) continue;
      next = Math.max(next, heroControlsClear(current, a.bottom, c.top, HERO_CONTROLS_GAP_PX, max));
    }
  }
  if (next !== current) {
    if (next > 0) el.style.setProperty('--svc-hero-controls-clear', `${next}px`);
    else el.style.removeProperty('--svc-hero-controls-clear');
    seen = readControls(el, floor);
  }
  const feet = seen ? [...seen.actions, ...seen.controls].map((s) => s.bottom) : [];
  if (!seen) {
    for (const node of el.querySelectorAll<HTMLElement>("[data-svc='hero-slide'][data-state='active'] [data-svc='action']")) {
      if (drawn(node)) feet.push(node.getBoundingClientRect().bottom - el.getBoundingClientRect().top);
    }
  }
  return feet.length ? Math.ceil(Math.max(...feet)) : el.offsetHeight;
}

/**
 * Measures the room the banner has, from its top (scrolled to the page's start) to the foot of the
 * page area or the top of a bottom bar over it, and writes it as `--svc-hero-room`. When the
 * banner's actions or slide controls would reach past that room, it marks `data-room` so the
 * stylesheet draws the compact copy; art under a bottom bar is not a reason to. It leaves that
 * mode only once the room holds what it needed before. It also keeps the slide controls clear of
 * the actions (placeControlsClear). Read in a layout effect and in ResizeObserver callbacks, after
 * layout.
 */
function useHeroRoom(section: RefObject<HTMLElement | null>, ready: boolean) {
  useLayoutEffect(() => {
    const el = section.current;
    if (!el || !ready) return;
    const scroller = scrollerOf(el);
    let natural = 0;
    let frame = 0;
    const measure = () => {
      const top = el.getBoundingClientRect().top + (scroller ? scroller.scrollTop : window.scrollY);
      let bottom = scroller ? scroller.getBoundingClientRect().bottom : window.innerHeight;
      const bar = document.querySelector<HTMLElement>("[data-svc='bottom-bar']");
      const barBox = bar?.getBoundingClientRect();
      if (barBox && barBox.height > 0 && barBox.top < bottom) bottom = barBox.top;
      const room = Math.max(0, Math.round(bottom - top));
      el.style.setProperty('--svc-hero-room', `${room}px`);
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const needs = placeControlsClear(el, rem);
      if (el.dataset['room'] === undefined) natural = needs;
      const tier = heroRoomTier(room, natural, rem);
      if (tier === el.dataset['room']) return;
      if (tier) el.dataset['room'] = tier;
      else delete el.dataset['room'];
      // The compact copy changes how many lines a title may take, and where the actions sit.
      for (const t of el.querySelectorAll<HTMLElement>("[data-svc='hero-title'][aria-label]")) fitTitle(t, t.getAttribute('aria-label') ?? '');
      placeControlsClear(el, rem);
    };
    measure();
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    // A copy that rises or fades in is read where it comes to rest, and a new slide's copy where it is.
    const settled = (e: Event) => {
      if (e.target instanceof Element && e.target.closest("[data-svc='hero-copy'], [data-svc='hero-slide'], [data-svc='hero-track']")) later();
    };
    el.addEventListener('animationend', settled);
    el.addEventListener('transitionend', settled);
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(later);
    ro?.observe(el);
    if (scroller) ro?.observe(scroller);
    return () => {
      cancelAnimationFrame(frame);
      ro?.disconnect();
      el.removeEventListener('animationend', settled);
      el.removeEventListener('transitionend', settled);
    };
  }, [section, ready]);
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
  /** The trailer of slide `key` is really playing, or will not play. */
  onTrailer(key: string, state: 'playing' | 'failed'): void;
  index: number;
}

/**
 * Asks the player in `frame` for its state and reports when the video really plays or cannot. An
 * iframe fires `load` for a browser error page too (offline, blocked by a filter), so only the
 * player's own word counts; with none by TRAILER_START_MS the trailer has failed.
 */
function useTrailerState(frame: RefObject<HTMLIFrameElement | null>, on: boolean, report: (state: 'playing' | 'failed') => void) {
  const reportRef = useRef(report);
  reportRef.current = report;
  useEffect(() => {
    const el = frame.current;
    if (!on || !el) return;
    let heard = false;
    let playing = false;
    const hello = () => {
      if (!heard) el.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), TRAILER_ORIGIN);
    };
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== TRAILER_ORIGIN || e.source !== el.contentWindow) return;
      heard = true;
      const state = trailerState(e.data);
      if (state === 'playing' && !playing) {
        playing = true;
        reportRef.current('playing');
      } else if (state === 'error') reportRef.current('failed');
    };
    window.addEventListener('message', onMessage);
    el.addEventListener('load', hello);
    const asking = window.setInterval(hello, TRAILER_HELLO_MS);
    const giveUp = window.setTimeout(() => {
      if (!playing) reportRef.current('failed');
    }, TRAILER_START_MS);
    return () => {
      window.removeEventListener('message', onMessage);
      el.removeEventListener('load', hello);
      window.clearInterval(asking);
      window.clearTimeout(giveUp);
    };
  }, [frame, on]);
}

/** One slide's art: the first source that loads, the poster as a field, or the tint; the trailer above once it plays. */
const HeroArt = memo(function HeroArt({ view, active, trailer, trailerLabel, onKind, onTrailer, index }: HeroArtProps) {
  const image = useImageChain(heroArtSources(view), view.ref.sourceId);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [trailerShown, setTrailerShown] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const kind = heroArtKind(view, image.source, image.failed);
  const url = image.url;
  const wide = kind === 'backdrop' || kind === 'extra';
  const shown = !!url && loaded === url;
  const withTrailer = trailer && !!view.trailerKey;
  useEffect(() => onKind(index, kind), [onKind, index, kind]);
  useEffect(() => {
    if (!trailer) setTrailerShown(false);
  }, [trailer]);
  useTrailerState(frameRef, withTrailer, (state) => {
    if (state === 'playing') setTrailerShown(true);
    onTrailer(view.key, state);
  });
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
      {withTrailer && (
        <iframe
          ref={frameRef}
          data-svc="hero-trailer"
          data-shown={trailerShown || undefined}
          src={trailerSrc(view.trailerKey!)}
          title={trailerLabel}
          tabIndex={-1}
          allow="autoplay; encrypted-media; picture-in-picture"
          referrerPolicy="strict-origin-when-cross-origin"
        />
      )}
    </div>
  );
});

/**
 * Shortens the title shown in `el` to whole words and an ellipsis when it would overflow its
 * clamp. The clamp's box is padded below so the last line's descenders show; a third line would
 * show its tops in that padding, so the text is cut until no third line exists. Measured after
 * layout (a layout effect, then a ResizeObserver), and the full title stays the heading's name.
 */
export function fitTitle(el: HTMLElement, full: string): void {
  const node = el.firstChild;
  if (!(node instanceof Text)) return;
  node.nodeValue = full;
  const over = () => el.scrollHeight - el.clientHeight > 1;
  if (!over()) return;
  const words = full.split(/(\s+)/).filter((w) => w.trim());
  let lo = 0;
  let hi = words.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    node.nodeValue = `${words.slice(0, mid).join(' ')}…`;
    if (over()) hi = mid - 1;
    else lo = mid;
  }
  node.nodeValue = lo > 0 ? `${words.slice(0, lo).join(' ')}…` : full;
}

function useFitTitle(ref: RefObject<HTMLElement | null>, full: string) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    fitTitle(el, full);
    let live = true;
    // The look's display face arriving rewraps the lines.
    void document.fonts?.ready.then(() => live && fitTitle(el, full));
    if (typeof ResizeObserver === 'undefined')
      return () => {
        live = false;
      };
    let width = el.clientWidth;
    let frame = 0;
    const ro = new ResizeObserver(() => {
      // Only a new width changes the lines; the fit's own height changes are ignored.
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => fitTitle(el, full));
    });
    ro.observe(el);
    return () => {
      live = false;
      cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, [ref, full]);
}

/**
 * The copy of a slide: kicker, title, meta line, badges, plot and the caller's actions. `copyOf`
 * draws it for a looping layout's copy of the slide: the same block without the title's id.
 */
export function HeroCopy({ slide, labels, copyOf = false }: { slide: HeroSlideRender; labels: { rating?: CardLabels['rating'] }; copyOf?: boolean }) {
  const v = slide.view;
  const actionsRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  // After every commit: an action component that drops data-* props still gets the hook.
  useLayoutEffect(() => markActionElements(actionsRef.current));
  useFitTitle(titleRef, v.title);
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
      <h2 ref={titleRef} id={copyOf ? undefined : slide.titleId} data-svc="hero-title" dir="auto" aria-label={v.title}>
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
 * Copies of the slides drawn before the first and after the last card of a carousel, so a
 * neighbour peeks in at both sides of every card and the track can turn forward from the last card
 * to the first. Two a side keep the edges filled however wide the banner is next to its cards.
 */
export const CAROUSEL_CLONES = 2;

/** The longest transition the element runs, in ms (0 when it has none). */
function transitionMs(el: HTMLElement): number {
  const cs = getComputedStyle(el);
  const list = (v: string) => v.split(',').map((s) => (s.trim().endsWith('ms') ? parseFloat(s) : parseFloat(s) * 1000) || 0);
  const durations = list(cs.transitionDuration);
  const delays = list(cs.transitionDelay);
  return Math.max(0, ...durations.map((d, i) => d + (delays[i % delays.length] ?? 0)));
}

/**
 * Moves the carousel track to `active`, by position along [start copies, slides, end copies]. A turn
 * from the last card forward to the first slides on to the copy of the first and then lands on the
 * real one without motion (back from the first to the last the same way), so the track never sweeps
 * back across every card. A turn while a landing is due lands it first. Written on the element, not
 * through React's style, so the landing and the next move are two separate style changes.
 */
function useLoopTrack(track: RefObject<HTMLDivElement | null>, active: number, count: number, direction: 1 | -1, clones: number) {
  const last = useRef<number | null>(null);
  const land = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    const el = track.current;
    if (!el) return;
    const from = last.current;
    last.current = active;
    const place = (pos: number, animate: boolean) => {
      el.style.transition = animate ? '' : 'none';
      el.style.setProperty('--svc-hero-index', String(pos));
      if (!animate) {
        // Applied without motion before the transition comes back.
        void el.offsetWidth;
        el.style.transition = '';
      }
    };
    land.current?.();
    if (from === null || from === active || count < 2) {
      place(clones + active, false);
      return;
    }
    const loop = direction === 1 && from === count - 1 && active === 0 ? clones + count : direction === -1 && from === 0 && active === count - 1 ? clones - 1 : null;
    const ms = loop === null ? 0 : transitionMs(el);
    if (loop === null || ms <= 0) {
      place(clones + active, true);
      return;
    }
    place(loop, true);
    let timer = 0;
    const done = () => {
      el.removeEventListener('transitionend', onEnd);
      window.clearTimeout(timer);
      land.current = null;
      place(clones + active, false);
    };
    const onEnd = (e: TransitionEvent) => {
      if (e.target === el && e.propertyName === 'transform') done();
    };
    el.addEventListener('transitionend', onEnd);
    // A hidden window runs no transition and sends no end.
    timer = window.setTimeout(done, ms + 60);
    land.current = done;
  }, [track, active, count, direction, clones]);
  // Unmounting: drop the pending landing without touching the element.
  useEffect(
    () => () => {
      land.current = null;
    },
    [],
  );
}

/** One carousel card: the real slide, or a copy of one (inert, hidden from assistive tech, no ids). */
function CarouselCard({ s, clone, onOpen, onSelect }: { s: HeroSlideRender; clone?: 'start' | 'end'; onOpen(index: number): void; onSelect(index: number): void }) {
  const art = clone ? (s.clone?.art ?? null) : s.art;
  const copy = clone ? (s.clone?.copy ?? null) : s.copy;
  return (
    <div
      data-svc="hero-slide"
      data-state={s.state}
      data-clone={clone}
      {...(s.state === 'active' && !clone ? {} : { 'aria-hidden': true, inert: true })}
      onClick={(e) => {
        if (clone) return;
        if (s.state === 'active') {
          if (!(e.target instanceof Element && e.target.closest('a, button'))) onOpen(s.index);
        } else onSelect(s.index);
      }}
    >
      <div data-svc="hero-card">
        {art}
        <div data-svc="hero-scrim" aria-hidden />
        <div data-svc="hero-shade" aria-hidden />
        {s.state === 'active' && copy ? (
          copy
        ) : (
          <div data-svc="hero-copy">
            <p data-svc="hero-title">{s.view.title}</p>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The kit's banner layout. All slides sit in one grid cell, so the banner keeps the height of its
 * tallest copy and nothing below it moves when a slide turns. The carousel lays the slides along a
 * looping track that moves by one card per turn, with copies of the slides at both ends (after the
 * real slides in the document, the start ones placed first by `order`, so the real slides come
 * first for anything that reads the page).
 */
export function HeroLayout({ variant, slides, active, direction, controls, onOpen, onSelect }: HeroLayoutProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const count = slides.length;
  const clones = variant === 'carousel' && count > 1 ? CAROUSEL_CLONES : 0;
  useLoopTrack(trackRef, active, count, direction, clones);
  if (variant === 'carousel') {
    const ends: ReactNode[] = [];
    for (let k = 0; k < clones; k++) {
      const head = slides[wrap(k, 0, count)]!;
      ends.push(<CarouselCard key={`end:${k}`} s={head} clone="end" onOpen={onOpen} onSelect={onSelect} />);
    }
    for (let k = 0; k < clones; k++) {
      const tail = slides[wrap(k - clones, 0, count)]!;
      ends.push(<CarouselCard key={`start:${k}`} s={tail} clone="start" onOpen={onOpen} onSelect={onSelect} />);
    }
    return (
      <>
        <div ref={trackRef} data-svc="hero-track" data-clones={clones || undefined}>
          {slides.map((s) => (
            <CarouselCard key={s.view.key} s={s} onOpen={onOpen} onSelect={onSelect} />
          ))}
          {ends}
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

  // The trailer: armed after a dwell on the active slide while everything allows it. It shows, and
  // holds the rotation, only once the player says it plays; a slide whose trailer failed keeps its
  // art and does not try again.
  const trailerKey = activeSlide?.trailerKey;
  const [trailerFailed, setTrailerFailed] = useState<ReadonlySet<string>>(() => new Set());
  const trailerAllowed = trailers && !look.reducedMotion && !!trailerKey && visible && onScreen && !!activeSlide && !trailerFailed.has(activeSlide.key);
  const [trailerOn, setTrailerOn] = useState(false);
  const [trailerPlaying, setTrailerPlaying] = useState(false);
  useEffect(() => {
    setTrailerOn(false);
    setTrailerPlaying(false);
    if (!trailerAllowed) return;
    const start = setTimeout(() => setTrailerOn(true), TRAILER_DELAY_MS);
    const stop = setTimeout(() => {
      setTrailerOn(false);
      setTrailerPlaying(false);
    }, TRAILER_DELAY_MS + TRAILER_MAX_MS);
    return () => {
      clearTimeout(start);
      clearTimeout(stop);
    };
  }, [trailerAllowed, activeSlide?.key]);
  const activeKeyRef = useRef(activeSlide?.key);
  activeKeyRef.current = activeSlide?.key;
  const onTrailer = useCallback((key: string, state: 'playing' | 'failed') => {
    if (key !== activeKeyRef.current) return;
    if (state === 'playing') {
      setTrailerPlaying(true);
      return;
    }
    setTrailerFailed((prev) => (prev.has(key) ? prev : new Set([...prev, key])));
    setTrailerOn(false);
    setTrailerPlaying(false);
  }, []);

  const drift = look.motion.heroDrift && !still;
  const idle = useInputIdle(HERO_DRIFT_IDLE_MS, drift && count > 0);
  const running = canRotate && !userPaused && !hovered && !focused && visible && windowFocused && onScreen && !rest.resting && !trailerPlaying;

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

  useHeroMark(sectionRef, count > 0);
  useShadePlacement(sectionRef, activeSlide?.key, slides, layoutVariant);
  useHeroRoom(sectionRef, count > 0);

  if (!activeSlide) return null;

  const open = (i: number) => {
    const s = slides[i];
    if (s) onOpen?.(s, i);
  };
  const leavingIndex = state.leaving ? slides.findIndex((s) => s.key === state.leaving) : -1;
  const renders: HeroSlideRender[] = drawn.map((view, i) => {
    // A carousel shows its neighbours, so their art is due as soon as they peek in.
    const peeking = layoutVariant === 'carousel' && (i === wrap(index, 1, count) || i === wrap(index, -1, count));
    const due = seen.has(view.key) || i === index || peeking;
    const art = due ? <HeroArt view={view} index={i} active={i === index} trailer={i === index && trailerOn} trailerLabel={labels.trailer(view.title)} onKind={onKind} onTrailer={onTrailer} /> : null;
    const render: HeroSlideRender = {
      view,
      index: i,
      art,
      copy: null,
      state: i === index ? 'active' : i === leavingIndex && !still ? 'leaving' : 'idle',
      titleId: `${baseId}-title-${i}`,
    };
    render.copy = <HeroCopy slide={render} labels={labels} />;
    if (layoutVariant === 'carousel')
      render.clone = {
        art: due ? <HeroArt view={view} index={i} active={false} trailer={false} trailerLabel="" onKind={onKind} onTrailer={onTrailer} /> : null,
        copy: <HeroCopy slide={render} labels={labels} copyOf />,
      };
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

  // While the slides turn, the drift follows their rest; a slide that stays never counts a turn.
  const moving = onScreen && visible && windowFocused && !rest.resting && (running || !idle);
  const change = still ? 'none' : layoutVariant === 'carousel' ? 'slide' : look.motion.heroChange;

  return (
    <section
      ref={sectionRef}
      data-svc="hero"
      data-variant={layoutVariant}
      data-change={change}
      data-direction={state.direction === 1 ? 'next' : 'previous'}
      data-drift={drift && moving ? '' : undefined}
      data-drift-held={drift && !moving ? '' : undefined}
      data-running={running || undefined}
      data-trailer={(trailerOn && trailerPlaying) || undefined}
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

/**
 * Marks the chrome while a banner is on the page (`data-has-hero`), for looks whose top bar changes
 * over one. A :has() on the chrome would restyle the whole page on every change inside it.
 */
function useHeroMark(ref: RefObject<HTMLElement | null>, drawn = true) {
  useLayoutEffect(() => {
    const chrome = ref.current?.closest("[data-svc='chrome']");
    if (!chrome) return;
    chrome.setAttribute('data-has-hero', '');
    return () => chrome.removeAttribute('data-has-hero');
  }, [ref, drawn]);
}

/** The banner while its titles load: the same frame and height, a shimmering field and copy bars. */
export function HeroSkeleton({ variant }: HeroSkeletonProps) {
  const look = useContentLook(HERO_DEFAULTS);
  const v = variant ?? look.layout.hero;
  const ref = useRef<HTMLDivElement>(null);
  useHeroMark(ref);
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
    <div ref={ref} data-svc="hero" data-variant={v} data-skeleton="" aria-hidden>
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
