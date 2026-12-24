import { useLayoutEffect, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';

import { PHONE_QUERY } from '@/shell/navigation';
import { Dialog, cn, focusableIn, usePresence, useScaledPx } from '@/ui';
import { portalContainer } from '@/ui/portal';

import { useMediaQuery } from '../hooks/useMediaQuery';

/** Between the button and the panel, and the least the panel keeps from the window's edge. */
const GAP = 8;
const MARGIN = 8;
/** With less room than this under the button, and more above it, the panel opens upward. */
const ENOUGH = 300;
/** Longer than the page takes to scroll the button up. */
const RISE_MS = 1000;
/** Outside the panel and yet a part of it: a dialog or a menu opened from it, and a notification, whose Undo takes back what was done here. */
const PART = '[data-dialog-layer], [role="menu"], [data-toast-viewport]';

export interface ToolPanelProps {
  open: boolean;
  onClose(): void;
  /** The button it belongs to: the panel hangs under it, end edge under end edge. */
  anchor: RefObject<HTMLElement | null>;
  /** Its name for a screen reader, and the title of the sheet it is on a phone. */
  title: string;
  /** Its width at 100 % UI scale, in px. */
  width: number;
  /**
   * The room it wants under the button, in px on screen, and how the page makes it: by scrolling the
   * button up. True when that takes a moment, so the button is still on its way.
   */
  room?: number;
  makeRoom?(): boolean;
  id?: string;
  testId?: string;
  /** What takes the focus as it opens; the first control when it finds none. */
  focus?(panel: HTMLElement): HTMLElement | null | undefined;
  className?: string;
  children: ReactNode;
}

interface Place {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
}

/**
 * A small panel under a button of a page's tools: its filters, its groups. The page behind it stays
 * live. Escape closes it and gives the focus back to the button, and so does Tab past either end (it
 * is drawn at the end of the document, so the browser's own Tab would leave the page); a press or
 * focus elsewhere closes it too. On a phone it is a sheet.
 */
export function ToolPanel(props: ToolPanelProps) {
  const phone = useMediaQuery(PHONE_QUERY, false);
  const { open, onClose, title, testId, children } = props;
  // Decided per opening, so turning the phone while it is up does not change its shape.
  const [sheet, setSheet] = useState(phone);
  if (!open && sheet !== phone) setSheet(phone);
  if (sheet) {
    return (
      <Dialog open={open} onClose={onClose} title={title} size="sm" testId={testId} className="max-sm:max-h-[calc(100dvh-var(--kb-inset,0px)-4rem)]" bodyClassName="flex min-h-0 flex-col">
        {children}
      </Dialog>
    );
  }
  return <Floating {...props} />;
}

function Floating({ open, onClose, anchor, title, width: baseWidth, room = 0, makeRoom, id, testId, focus, className, children }: ToolPanelProps) {
  const [place, setPlace] = useState<Place | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const { present, closing } = usePresence(open, panel);
  const width = useScaledPx(baseWidth);
  const close = useRef(onClose);
  close.current = onClose;
  const ask = useRef({ room, makeRoom });
  ask.current = { room, makeRoom };

  useLayoutEffect(() => {
    if (!open) return;
    // The page is bringing the button up: until it is there, the panel hangs under it, however little room
    // there is yet. Judged by where the button is on its way, it would open over the page's title first and
    // jump down a moment later.
    let rising = false;
    const measure = () => {
      const el = anchor.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const wide = Math.min(width, window.innerWidth - 2 * MARGIN);
      const rtl = getComputedStyle(el).direction === 'rtl';
      const left = Math.max(MARGIN, Math.min(rtl ? r.left : r.right - wide, window.innerWidth - wide - MARGIN));
      const below = window.innerHeight - r.bottom - GAP - MARGIN;
      const above = r.top - GAP - MARGIN;
      const up = !rising && below < ENOUGH && above > below;
      const maxHeight = Math.max(160, up ? above : below);
      setPlace({ ...(up ? { bottom: window.innerHeight - r.top + GAP } : { top: r.bottom + GAP }), left, width: wide, maxHeight });
    };
    const button = anchor.current;
    if (button && window.innerHeight - button.getBoundingClientRect().bottom - GAP - MARGIN < ask.current.room) rising = ask.current.makeRoom?.() ?? false;
    measure();
    const arrived = () => {
      if (!rising) return;
      rising = false;
      measure();
    };
    // Not every engine says when a scroll has ended.
    const latest = rising ? setTimeout(arrived, RISE_MS) : undefined;
    const onDown = (e: MouseEvent) => {
      if (!(e.target instanceof Node) || panel.current?.contains(e.target) || anchor.current?.contains(e.target)) return;
      if (e.target instanceof Element && e.target.closest(PART)) return;
      close.current();
    };
    const outside = (e: Event) => !(e.target instanceof Node && panel.current?.contains(e.target));
    const onMove = (e: Event) => {
      if (outside(e)) measure();
    };
    const onEnd = (e: Event) => {
      if (outside(e)) arrived();
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('scrollend', onEnd, true);
    return () => {
      clearTimeout(latest);
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('scrollend', onEnd, true);
    };
  }, [open, anchor, width]);

  const wantsFocus = useRef(focus);
  wantsFocus.current = focus;
  const placed = place !== null;
  useLayoutEffect(() => {
    const el = panel.current;
    if (!open || !placed || !el) return;
    (wantsFocus.current?.(el) ?? focusableIn(el)[0] ?? el).focus({ preventScroll: true });
  }, [open, placed]);

  const back = () => {
    onClose();
    anchor.current?.focus({ preventScroll: true });
  };
  // A dialog opened from the panel is its child for React, so its events come by here too.
  const own = (target: EventTarget) => target instanceof Node && !!panel.current?.contains(target);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!own(e.target)) return;
    if (e.key === 'Escape') {
      // Ours alone: the page's shortcuts and a dialog behind do not see it.
      e.preventDefault();
      e.stopPropagation();
      back();
      return;
    }
    if (e.key !== 'Tab' || !panel.current) return;
    // Where Tab stops: a group of radios is one stop, the checked one.
    const stops = focusableIn(panel.current).filter((el) => !(el instanceof HTMLInputElement && el.type === 'radio' && !el.checked));
    const edge = e.shiftKey ? stops[0] : stops.at(-1);
    if (edge && document.activeElement !== edge) return;
    e.preventDefault();
    back();
  };
  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    const to = e.relatedTarget;
    if (!open || !own(e.target) || !(to instanceof Element) || own(to) || anchor.current?.contains(to)) return;
    if (!to.closest(PART)) onClose();
  };

  if (!present || !place) return null;
  return createPortal(
    <div
      ref={panel}
      id={id}
      role="dialog"
      aria-label={title}
      tabIndex={-1}
      data-dialog-layer=""
      data-testid={testId}
      inert={closing || undefined}
      onKeyDown={onKeyDown}
      onBlur={onBlur}
      style={{ ...place, '--pop-from': place.bottom === undefined ? '6px' : '-6px' } as CSSProperties}
      className={cn(
        // A dialog's own layer: one opened from the panel comes later in the document, so it covers it.
        'fixed z-50 flex flex-col overflow-y-auto overscroll-contain rounded-xl bg-deep p-2.5 text-fg shadow-2 outline-none focus-visible:shadow-2 focus-visible:outline-none',
        closing ? 'pointer-events-none motion-safe:animate-pop-out' : 'motion-safe:animate-pop-in',
        className,
      )}
    >
      {children}
    </div>,
    portalContainer(),
  );
}
