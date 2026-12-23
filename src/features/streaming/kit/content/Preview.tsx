/**
 * The preview panel an expanding card opens, and the hover intent that opens it.
 *
 * Intent: the pointer has to rest on a card for the look's `hoverDelayMs` before the panel opens,
 * so sweeping across a row opens nothing. The panel then grows out of the card, kept inside the
 * window, and stays while the pointer is on the card or on the panel; leaving both closes it after
 * a short grace, so crossing the gap between them does not. A touch never opens it (a tap is a
 * press of the card). The keyboard path: focus rests on the card, Space opens the panel with focus
 * on its first action, and Escape closes it and gives focus back to the card.
 *
 * The panel is drawn in a layer under <body> with fixed coordinates taken from the card when it
 * opens, so a row's sideways scroller cannot clip it. A scroll anywhere closes it: the coordinates
 * would no longer match the card.
 */

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router';

import { Poster, useScaledPx } from '@/ui';

import { actionNodes, markActionElements } from './actions';
import { WidePosterArt, cardArtSource, ratingText } from './Card';
import './content.css';
import type { CardLabels, PreviewPanelProps, TitleView } from './types';

/** Grace after the pointer leaves the card and the panel before the panel closes. */
export const PREVIEW_CLOSE_GRACE_MS = 120;
/** Distance kept between the panel and the window's edges, in CSS px at 100 %. */
const EDGE_PX = 12;
/** The art's width hint when the panel is pinned in place rather than placed over a card. */
const PREVIEW_ART_WIDTH = 416;

/** The kit's preview panel: art, title, meta line, badges, a plot excerpt and the caller's actions. */
export function PreviewPanel({ view, labels, actions, id, label, pinned, href, style, rootProps }: PreviewPanelProps) {
  const actionsRef = useRef<HTMLDivElement>(null);
  // After every commit: an action component that drops data-* props still gets the hook.
  useLayoutEffect(() => markActionElements(actionsRef.current));
  // A title with only a poster gets the wide card's whole-poster treatment rather than a crop of
  // the poster's middle band: one image request, and the initials tile when it fails.
  const panelWidth = typeof style?.width === 'number' ? style.width : PREVIEW_ART_WIDTH;
  const art = cardArtSource(view, 'landscape') === 'poster' ? (
    <WidePosterArt view={view} width={panelWidth} eager />
  ) : (
    <Poster
      src={view.backdropUrl ?? view.posterUrl}
      fallbackSrc={view.posterUrl}
      alt=""
      label={view.title}
      aspect="wide"
      sourceId={view.ref.sourceId}
      rounded="md"
      tint="dark"
      className="svc-poster"
    />
  );
  return (
    <section
      {...rootProps}
      id={id}
      role="dialog"
      aria-modal={false}
      aria-label={label}
      data-svc="preview"
      data-pinned={pinned || undefined}
      style={style}
    >
      <div data-svc="preview-art">
        {href ? (
          <Link to={href} tabIndex={-1} aria-hidden>
            {art}
          </Link>
        ) : (
          art
        )}
        {!view.watched && view.progress !== undefined && view.progress > 0 && (
          <span data-svc="card-progress" aria-hidden>
            <span data-svc="card-progress-fill" style={{ transform: `scaleX(${Math.min(1, view.progress).toFixed(4)})` }} />
          </span>
        )}
      </div>
      <div data-svc="preview-body">
        {actions && (
          <div ref={actionsRef} data-svc="preview-actions">
            {actionNodes(actions)}
          </div>
        )}
        <h3 data-svc="preview-title" dir="auto">
          {view.title}
        </h3>
        <PreviewMeta view={view} labels={labels} />
        {view.plot && (
          <p data-svc="preview-plot" dir="auto">
            {view.plot}
          </p>
        )}
      </div>
    </section>
  );
}

function PreviewMeta({ view, labels }: { view: TitleView; labels: CardLabels }) {
  const items: ReactNode[] = [];
  if (view.meta) items.push(<span key="meta">{view.meta}</span>);
  else if (view.year !== undefined) items.push(<span key="year">{view.year}</span>);
  if (view.rating !== undefined)
    items.push(
      <span key="rating" data-svc="preview-rating">
        {ratingText(view.rating, labels)}
      </span>,
    );
  const badges = view.badges ?? [];
  if (items.length === 0 && badges.length === 0 && !view.watched) return null;
  return (
    <div data-svc="preview-meta">
      {items}
      {view.watched && labels.watched && <span data-svc="card-mark" data-mark="watched">{labels.watched}</span>}
      {badges.map((b) => (
        <span key={b} data-svc="card-badge">
          {b}
        </span>
      ))}
    </div>
  );
}

/** A placeholder panel the size of the real one. */
export function PreviewPanelSkeleton() {
  return (
    <div data-svc="preview" data-pinned="" data-skeleton="" aria-hidden>
      <div data-svc="preview-art">
        <span data-svc="skeleton-block" className="motion-safe:animate-shimmer" data-shape="wide" />
      </div>
      <div data-svc="preview-body">
        <span data-svc="skeleton-line" className="motion-safe:animate-shimmer" data-width="title" />
        <span data-svc="skeleton-line" className="motion-safe:animate-shimmer" data-width="meta" />
        <span data-svc="skeleton-line" className="motion-safe:animate-shimmer" data-width="plot" />
        <span data-svc="skeleton-line" className="motion-safe:animate-shimmer" data-width="plot-short" />
      </div>
    </div>
  );
}

/** The elements inside `root` that Tab stops on, in order. */
function tabStops(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]')).filter((el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled && !el.closest('[inert], [hidden]'));
}

/** Where an open panel sits, worked out from the card's box when it opens. */
export interface PreviewPlacement {
  left: number;
  width: number;
  /** Set when the panel hangs from above the card's top. */
  top?: number;
  /** Set when the panel stands on the card's bottom (cards low in the window). */
  bottom?: number;
  /** The card's centre within the panel, where the open animation grows from. */
  originX: number;
  /** The card's width over the panel's, the scale the panel grows from. */
  fromScale: number;
}

/**
 * Places a panel over a card: as wide as `minWidth` or 1.5 cards, centred on the card and kept
 * `edge` px inside the window; hanging from just above the card, or standing on its bottom when the
 * card sits in the lower part of the window. Pure, for tests.
 */
export function placePreview(
  card: { left: number; top: number; width: number; height: number },
  viewport: { width: number; height: number },
  minWidth: number,
  edge: number,
): PreviewPlacement {
  const width = Math.min(Math.max(card.width * 1.5, minWidth), viewport.width - edge * 2);
  const centre = card.left + card.width / 2;
  const left = Math.min(Math.max(centre - width / 2, edge), Math.max(edge, viewport.width - width - edge));
  const lift = Math.round(card.height * 0.08);
  const low = card.top + card.height / 2 > viewport.height * 0.55;
  const place: PreviewPlacement = { left: Math.round(left), width: Math.round(width), originX: Math.round(centre - left), fromScale: +(card.width / width).toFixed(3) };
  if (low) place.bottom = Math.max(edge, Math.round(viewport.height - (card.top + card.height) - lift));
  else place.top = Math.max(edge, Math.round(card.top - lift));
  return place;
}

interface OpenPreview {
  key: string;
  placement: PreviewPlacement;
  /** Opened from the keyboard: focus goes into the panel and comes back on Escape. */
  keyboard: boolean;
}

export interface PreviewHost {
  /** The key of the card whose panel is open. */
  openKey: string | null;
  /** Handlers for a card's focusable root. Stable per key and element. */
  cardHandlers(key: string): {
    onPointerEnter(e: PointerEvent<HTMLElement>): void;
    onPointerLeave(e: PointerEvent<HTMLElement>): void;
    onPointerDown(e: PointerEvent<HTMLElement>): void;
    onKeyDown(e: KeyboardEvent<HTMLElement>): void;
  };
  /** Registers a card's element so the panel can be placed over it and focus can come back. */
  register(key: string, el: HTMLElement | null): void;
  close(returnFocus: boolean): void;
  /** The panel layer, or null while none is open. */
  panel(render: (key: string, props: { id: string; style: CSSProperties; rootProps: NonNullable<PreviewPanelProps['rootProps']> }) => ReactNode): ReactNode;
  /** Id of the open panel, for `aria-controls`. */
  panelId: string;
  /** Cards open a panel here (the look's hover is 'expand'). */
  enabled: boolean;
}

/**
 * Hover intent and the open panel for one row or grid. Pass `enabled` only for the 'expand' hover.
 * Reduced motion keeps the panel (it is information, not decoration); the stylesheet drops its
 * growing animation.
 */
export function usePreviewHost({ enabled, delayMs }: { enabled: boolean; delayMs: number }): PreviewHost {
  const panelId = useId();
  const [open, setOpen] = useState<OpenPreview | null>(null);
  const cards = useRef(new Map<string, HTMLElement>());
  const openTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const openRef = useRef<OpenPreview | null>(null);
  openRef.current = open;
  const panelEl = useRef<HTMLElement | null>(null);
  const minWidth = useScaledPx(340);
  const edge = useScaledPx(EDGE_PX);

  const clearTimers = () => {
    clearTimeout(openTimer.current);
    clearTimeout(closeTimer.current);
    openTimer.current = undefined;
    closeTimer.current = undefined;
  };

  const close = useCallback((returnFocus: boolean) => {
    clearTimeout(openTimer.current);
    clearTimeout(closeTimer.current);
    const was = openRef.current;
    if (!was) return;
    setOpen(null);
    if (returnFocus) cards.current.get(was.key)?.focus({ preventScroll: true });
  }, []);

  const show = useCallback(
    (key: string, keyboard: boolean) => {
      const el = cards.current.get(key);
      if (!el || !el.isConnected) return;
      // Read once, when the panel opens (a timer or a key press, never a commit).
      const r = el.getBoundingClientRect();
      const placement = placePreview({ left: r.left, top: r.top, width: r.width, height: r.height }, { width: window.innerWidth, height: window.innerHeight }, minWidth, edge);
      setOpen({ key, placement, keyboard });
    },
    [minWidth, edge],
  );

  // Any scroll moves the card from under the panel; a resize as well.
  useEffect(() => {
    if (!open) return;
    const onMove = (e: Event) => {
      if (panelEl.current && e.target instanceof Node && panelEl.current.contains(e.target)) return;
      close(false);
    };
    document.addEventListener('scroll', onMove, { capture: true, passive: true });
    window.addEventListener('resize', onMove);
    return () => {
      document.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
    };
  }, [open, close]);

  // Keyboard opening: focus the panel's first action, else the panel itself.
  useEffect(() => {
    if (!open?.keyboard) return;
    const el = panelEl.current;
    if (!el) return;
    const first = el.querySelector<HTMLElement>('[data-svc="preview-actions"] :is(a[href], button:not(:disabled))');
    (first ?? el).focus({ preventScroll: true });
  }, [open]);

  useEffect(() => clearTimers, []);
  useEffect(() => {
    if (!enabled) {
      clearTimers();
      setOpen(null);
    }
  }, [enabled]);

  const scheduleClose = () => {
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => close(false), PREVIEW_CLOSE_GRACE_MS);
  };

  const cardHandlers = (key: string) => ({
    onPointerEnter(e: PointerEvent<HTMLElement>) {
      if (!enabled || e.pointerType === 'touch') return;
      clearTimeout(closeTimer.current);
      if (openRef.current?.key === key) return;
      clearTimeout(openTimer.current);
      // Another card's panel open: the pointer moved on, so it switches after the same rest.
      openTimer.current = setTimeout(() => show(key, false), delayMs);
    },
    onPointerLeave(e: PointerEvent<HTMLElement>) {
      if (e.pointerType === 'touch') return;
      clearTimeout(openTimer.current);
      if (openRef.current) scheduleClose();
    },
    onPointerDown(e: PointerEvent<HTMLElement>) {
      // A touch, or a press: the card is being opened, not previewed.
      clearTimeout(openTimer.current);
      if (e.pointerType === 'touch') close(false);
    },
    onKeyDown(e: KeyboardEvent<HTMLElement>) {
      if (!enabled) return;
      if (e.key === ' ' && !e.repeat && !e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        if (openRef.current?.key === key) close(true);
        else show(key, true);
      } else if (e.key === 'Escape' && openRef.current?.key === key) {
        e.preventDefault();
        e.stopPropagation();
        close(true);
      }
    },
  });

  const register = useCallback((key: string, el: HTMLElement | null) => {
    if (el) cards.current.set(key, el);
    else cards.current.delete(key);
  }, []);

  const panel: PreviewHost['panel'] = (render) => {
    if (!open || typeof document === 'undefined') return null;
    const p = open.placement;
    const style: CSSProperties & Record<`--${string}`, string> = {
      position: 'fixed',
      left: p.left,
      width: p.width,
      ...(p.top !== undefined ? { top: p.top } : { bottom: p.bottom }),
      '--svc-preview-origin-x': `${p.originX}px`,
      '--svc-preview-origin-y': p.top !== undefined ? 'top' : 'bottom',
      '--svc-preview-from': String(p.fromScale),
    };
    const rootProps: NonNullable<PreviewPanelProps['rootProps']> = {
      ref: (el) => {
        panelEl.current = el;
      },
      tabIndex: -1,
      onPointerEnter: () => clearTimeout(closeTimer.current),
      onPointerLeave: (e) => {
        if (e.pointerType !== 'touch') scheduleClose();
      },
      onKeyDown: (e) => {
        if (e.key === 'Tab' && !e.altKey && !e.ctrlKey && !e.metaKey) {
          // The panel lives at the end of <body>, so Tab past its edges would leave for the end of
          // the document or the page's last control. Its edges lead back to the card instead.
          const stops = tabStops(e.currentTarget);
          const edge = e.shiftKey ? stops[0] : stops[stops.length - 1];
          if (stops.length === 0 || e.target === edge || (e.shiftKey && e.target === e.currentTarget)) {
            e.preventDefault();
            e.stopPropagation();
            close(true);
          }
          return;
        }
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        close(true);
      },
      onBlur: (e) => {
        const to = e.relatedTarget;
        const card = cards.current.get(open.key);
        if (to instanceof Node && (e.currentTarget.contains(to) || card?.contains(to))) return;
        if (to) {
          close(false);
          return;
        }
        // Focus went nowhere in particular (the page itself, or out of the window). Once it settles,
        // close unless it came back or the window lost focus to another app.
        const panel = e.currentTarget;
        setTimeout(() => {
          const at = document.activeElement;
          if (!document.hasFocus() || (at && (panel.contains(at) || card?.contains(at)))) return;
          close(false);
        }, 0);
      },
    };
    return createPortal(
      <div data-svc="preview-layer" data-placement={p.top !== undefined ? 'below' : 'above'}>
        {render(open.key, { id: panelId, style, rootProps })}
      </div>,
      document.body,
    );
  };

  return { openKey: open?.key ?? null, cardHandlers, register, close, panel, panelId, enabled };
}
