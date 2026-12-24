import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';

import { cn } from './cn';
import { motionOff } from './motion';
import { OPEN_EASE, OPEN_MS, type OpenAt, type OpenBox, type OpenRow } from './openRow';

export interface OpenCardProps {
  box: OpenBox;
  open: boolean;
  /** The wide picture. It holds still on the screen while the card opens around it. */
  art: ReactNode;
  /** The name and the buttons over it, at the foot. */
  children: ReactNode;
  /** Behind the words and over the picture: what a press beside the buttons does. */
  press?: ReactNode;
  className?: string;
}

/**
 * A card, opened (`useOpenRow`): laid over its own closed picture at the row's height, and uncovered
 * from there. Rendered in the card's cell, and only while it is open or shutting, so its buttons join
 * the Tab order just then.
 */
export function OpenCard({ box, open, art, children, press, className }: OpenCardProps) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!open) {
      delete el.dataset['open'];
      return;
    }
    // The browser has to have seen it shut, or it would simply appear.
    if (!motionOff()) el.getBoundingClientRect();
    el.dataset['open'] = '';
  }, [open]);
  return (
    <div
      ref={ref}
      data-open-card=""
      inert={!open}
      className={cn('open-card bg-deep room-wash', className)}
      style={{ '--open-w': `${box.wide}px`, '--open-h': `${box.height}px`, '--open-c': `${box.width}px`, '--open-d': `${box.shift}px` } as CSSProperties}
    >
      <div className="open-card-art">{art}</div>
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[linear-gradient(8deg,var(--color-deep)_4%,color-mix(in_oklab,var(--color-deep)_78%,transparent)_38%,transparent_78%)]"
      />
      {press}
      <div className="open-card-text pointer-events-none absolute inset-x-4.5 bottom-4.5 grid gap-2.5 [&_a]:pointer-events-auto [&_button]:pointer-events-auto">{children}</div>
    </div>
  );
}

/** A layer's place for one opened card: over the closed one, and sliding with it. */
function LayerCell({ at: { box, open }, children }: { at: OpenAt; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (motionOff()) el.style.transition = 'none';
    else el.getBoundingClientRect();
    el.style.transform = `translateX(${open ? -box.shift : 0}px)`;
  }, [open, box.shift]);
  return (
    <div
      ref={ref}
      data-open-cell={box.index}
      className={cn('absolute', open ? 'z-3' : 'z-2')}
      style={{ left: box.x, top: box.y, width: box.width, height: box.height, transition: `transform ${OPEN_MS}ms ${OPEN_EASE}` }}
    >
      {children}
    </div>
  );
}

/**
 * The opened cards of a grid whose cells may not hold buttons (options of a listbox): drawn beside
 * the listbox, over the cells they belong to. It goes in the element `useOpenRow` was given.
 */
export function OpenLayer({ row, render }: { row: OpenRow; render: (at: OpenAt) => ReactNode }) {
  return row.all.map((at) => (
    <LayerCell key={at.box.index} at={at}>
      {render(at)}
    </LayerCell>
  ));
}
