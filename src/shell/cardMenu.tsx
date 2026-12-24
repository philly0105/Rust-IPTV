/**
 * A card's menu, however it is asked for: a right click, the menu key, or the "more" button on it. The
 * cards of every page share these, so the menu comes up in the same place everywhere.
 */

import { Ellipsis } from 'lucide-react';
import type { KeyboardEvent, MouseEvent } from 'react';

import { Tooltip, cn } from '@/ui';

/** Anchor for a menu opened from the keyboard: near the card's inline start, low on its artwork. */
function menuAnchor(el: HTMLElement): { x: number; y: number } {
  const r = el.getBoundingClientRect();
  const rtl = getComputedStyle(el).direction === 'rtl';
  return { x: rtl ? r.right - 48 : r.left + 48, y: r.top + Math.min(r.height - 8, 96) };
}

/**
 * Anchor for a menu a "more" button opens: just under the button, from its inline start (the
 * menu grows toward the inline end and keeps inside the window).
 */
export function buttonMenuAnchor(el: HTMLElement): { x: number; y: number } {
  const r = el.getBoundingClientRect();
  const rtl = getComputedStyle(el).direction === 'rtl';
  return { x: rtl ? r.right : r.left, y: r.bottom + 4 };
}

/** Right click, the context-menu key and Shift+F10 on a card, as one pair of handlers (`open` gets where to draw the menu). */
export function menuHandlers<E extends HTMLElement>(open: ((pos: { x: number; y: number }) => void) | undefined) {
  if (!open) return {};
  return {
    onContextMenu: (e: MouseEvent<E>) => {
      e.preventDefault();
      // Focused, so closing the menu hands focus back to this card.
      e.currentTarget.focus({ preventScroll: true });
      // A keyboard-made contextmenu event (no keydown seen) has no pointer position.
      open(e.clientX === 0 && e.clientY === 0 ? menuAnchor(e.currentTarget) : { x: e.clientX, y: e.clientY });
    },
    onKeyDown: (e: KeyboardEvent<E>) => {
      if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return;
      e.preventDefault();
      e.stopPropagation();
      open(menuAnchor(e.currentTarget));
    },
  };
}

/**
 * The visible "more" button of a card, beside the card's own button (a button inside a button is a
 * nested control), in the picture's corner. It shows on hover and on the focused card, and always on
 * touch screens, where there is no hover and no reliable long press.
 */
export function CardMenuButton({ label, tabIndex, onOpen, className }: { label: string; tabIndex?: number | undefined; onOpen: (anchor: HTMLElement) => void; className?: string }) {
  return (
    <Tooltip content={label} side="top" describe={false}>
      <button
        type="button"
        tabIndex={tabIndex}
        aria-label={label}
        aria-haspopup="menu"
        onClick={(e) => onOpen(e.currentTarget)}
        data-card-menu=""
        className={cn(
          'absolute top-2.5 end-2.5 z-3 inline-flex size-8 items-center justify-center rounded-full bg-glass-strong text-on-glass',
          'opacity-0 group-hover/wide:opacity-100 group-focus-within/wide:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100',
          // On touch it is on every card at once: a lighter disc, so a row of them is not a row of dark dots.
          '[@media(hover:none)]:bg-glass/50',
          // A finger gets the 44 px target every phone control has: an invisible band round the 30 px
          // disc, above the card's own button, so a near miss opens the menu instead of playing.
          "pointer-coarse:after:absolute pointer-coarse:after:-inset-[calc(7rem/15)] pointer-coarse:after:rounded-full pointer-coarse:after:content-['']",
          'hover:on-white active:scale-95 motion-safe:transition-[opacity,scale] motion-safe:duration-(--duration-fast)',
          className,
        )}
      >
        <Ellipsis aria-hidden size={16} />
      </button>
    </Tooltip>
  );
}
