import { Ellipsis } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import { IconButton, TOUCH_TARGET } from './Button';
import { cn } from './cn';
import { portalContainer } from './portal';
import { usePresence } from './presence';
import { Tooltip, type TooltipPlacement } from './Tooltip';

export interface MenuAction {
  id: string;
  label: ReactNode;
  icon?: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** Combo hint shown on the right, e.g. `mod+k`. Display only. */
  hint?: ReactNode;
}

export interface MenuSeparator {
  id: string;
  type: 'separator';
}

export type MenuItem = MenuAction | MenuSeparator;

/** What a phone's sheet is about, drawn above its items: a row's logo or poster, its title and a line under it. */
export interface MenuSheetHeader {
  title: ReactNode;
  subtitle?: ReactNode;
  media?: ReactNode;
}

export interface MenuProps {
  items: MenuItem[];
  /** Accessible name of the trigger. Defaults to "More actions". */
  label?: string;
  /** Trigger content; defaults to the vertical ellipsis ⋮, the app's one 'more' glyph (an IconButton whose tooltip is `label`). */
  trigger?: ReactNode;
  /** The default trigger's glyph instead of the ⋮ at 18 px (a smaller ⋮ for a compact row). */
  triggerIcon?: ReactNode;
  triggerClassName?: string;
  /** Tooltip for a custom icon-only `trigger` (the default trigger already shows `label`). */
  tooltip?: ReactNode;
  tooltipSide?: TooltipPlacement;
  align?: 'start' | 'end';
  /**
   * `block` (default): below the trigger (or above it). `inline-end`: beside the trigger on its
   * inline-end side (right in LTR, left in RTL), top edges lined up; for a trigger in a narrow
   * column such as the collapsed rail. `align` applies to `block` only.
   */
  placement?: 'block' | 'inline-end';
  /**
   * Drawn at the top of the phone's sheet only (see `MENU_SHEET_QUERY`): the sheet covers the row
   * it was opened from, so it names it, as the channel menu's sheet does. A popover opens beside
   * its trigger, with the row in view, and leaves it out.
   */
  sheetHeader?: MenuSheetHeader;
  /**
   * Up and down on the closed button move on through the page, as they do past a closed list
   * (src/shell/arrowFlow.ts), instead of opening it: for one that lies on the way to the page's
   * content. Enter, Space or a press opens it.
   */
  passArrows?: boolean;
  className?: string;
}

/**
 * A phone held in the hand: below sm with a finger for a pointer. The channel menu asks the same
 * (src/features/live/components/ContextMenu.tsx). There a menu is a bottom sheet over a scrim, as
 * dialogs are: a popover pinned under a row's button covered the tab bar or the rows near it, and
 * the same channel opened a sheet from Live TV but a popover from Favorites. A narrow window
 * driven by a mouse keeps the popover.
 */
export const MENU_SHEET_QUERY = '(max-width: 639.98px) and (pointer: coarse)';

function opensAsSheet(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(MENU_SHEET_QUERY).matches;
}

/**
 * A menu item: the one under the pointer or the keyboard turns white with dark text, so where you
 * are is never in doubt. Shared by the other menus that build their own rows (the channel menu,
 * the player's).
 */
export const MENU_ITEM =
  'flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3.5 py-2 text-ui font-medium outline-hidden select-none ' +
  'focus-visible:shadow-none focus-visible:outline-none aria-disabled:cursor-not-allowed aria-disabled:opacity-42';
export const MENU_ITEM_PLAIN = 'text-fg not-aria-disabled:hover:on-white focus-visible:on-white active:bg-accent-solid-pressed';

/**
 * A destructive item (Remove, Delete): pink as a whole, its icon included, and solid red with white
 * text under the pointer and focus, so it never looks like its neighbours. Exported for
 * src/ui/test/contrast.test.ts.
 */
export const MENU_DANGER =
  'text-danger not-aria-disabled:hover:bg-danger-solid not-aria-disabled:hover:text-white focus-visible:bg-danger-solid focus-visible:text-white active:bg-danger-solid-pressed';

/** The box a menu's items sit in: solid, with the widest corners after a dialog's. */
export const MENU_BOX = 'min-w-56 max-w-80 rounded-xl bg-deep p-1.75 shadow-2';

function isAction(i: MenuItem): i is MenuAction {
  return !('type' in i);
}

/**
 * The size an element is laid out at. Its box on screen is smaller while the pop-in scales it, and
 * a menu placed by that box ended below the window. (jsdom lays nothing out: there it is the box.)
 */
export function laidOutSize(el: HTMLElement): { width: number; height: number } {
  const box = el.getBoundingClientRect();
  return { width: el.offsetWidth || box.width, height: el.offsetHeight || box.height };
}

/** Gap between trigger and menu, and the minimum distance kept from the viewport edge. */
const GAP = 6;
const MARGIN = 8;

/** What takes focus when pressed: a press outside the menu on one of these keeps it there. */
const CONTROL = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  'audio[controls]',
  'video[controls]',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

interface MenuAnchor {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/**
 * Where a menu of `size` opens next to its trigger. It drops below the
 * trigger, or opens upward when it would leave the viewport and there is more
 * room above; `align` lines it up with the trigger's start or end edge
 * (logical, so `end` is the left edge in RTL). A menu too tall for either
 * opens beside the trigger when a side has room: over it, the item under the
 * pointer would take a double click. With `placement: 'inline-end'`
 * it opens beside the trigger in any case, on its inline-end side (the other side
 * when that has more room), top edges lined up, or bottom edges near the
 * bottom of the screen. The result is clamped so the menu stays fully on
 * screen.
 */
export function placeMenu(
  anchor: MenuAnchor,
  size: { width: number; height: number },
  viewport: { width: number; height: number },
  opts: { align: 'start' | 'end'; rtl: boolean; placement?: 'block' | 'inline-end' },
): { top: number; left: number; side: 'below' | 'above' | 'inline-end' | 'inline-start' } {
  const clamp = (v: number, max: number) => Math.max(MARGIN, Math.min(v, max - MARGIN));
  if (opts.placement === 'inline-end') {
    const roomRight = viewport.width - anchor.right - GAP - MARGIN;
    const roomLeft = anchor.left - GAP - MARGIN;
    const endRoom = opts.rtl ? roomLeft : roomRight;
    const startRoom = opts.rtl ? roomRight : roomLeft;
    const side = size.width > endRoom && startRoom > endRoom ? 'inline-start' : 'inline-end';
    const toRight = (side === 'inline-end') !== opts.rtl;
    const left = toRight ? anchor.right + GAP : anchor.left - GAP - size.width;
    const below = viewport.height - anchor.top - MARGIN;
    const above = anchor.bottom - MARGIN;
    const top = size.height > below && above > below ? anchor.bottom - size.height : anchor.top;
    return { top: clamp(top, viewport.height - size.height), left: clamp(left, viewport.width - size.width), side };
  }
  const below = viewport.height - anchor.bottom - GAP - MARGIN;
  const above = anchor.top - GAP - MARGIN;
  if (size.height > below && size.height > above) {
    const beside = placeMenu(anchor, size, viewport, { ...opts, placement: 'inline-end' });
    if (beside.left >= anchor.right || beside.left + size.width <= anchor.left) return beside;
  }
  const side = size.height > below && above > below ? 'above' : 'below';
  let top = side === 'below' ? anchor.bottom + GAP : anchor.top - GAP - size.height;
  const alignRight = (opts.align === 'end') !== opts.rtl;
  let left = alignRight ? anchor.right - size.width : anchor.left;
  left = clamp(left, viewport.width - size.width);
  top = clamp(top, viewport.height - size.height);
  return { top, left, side };
}

/**
 * Menu button (WAI-ARIA menu pattern): Enter/Space/ArrowDown open on the
 * first item, ArrowUp opens on the last; roving focus with arrows, Home/End,
 * type-ahead; Escape/Tab close and restore focus to the trigger. On a phone
 * (MENU_SHEET_QUERY) it opens as a bottom sheet with the same items and keys.
 */
export function Menu({ items, label, trigger, triggerIcon, triggerClassName, tooltip, tooltipSide, align = 'end', placement = 'block', sheetHeader, passArrows = false, className }: MenuProps) {
  const { t } = useTranslation('common');
  const [open, setOpen] = useState(false);
  // Decided once per opening, so a rotation while it is up does not swap the menu's shape.
  const [sheet, setSheet] = useState(false);
  const [anchor, setAnchor] = useState<{ rect: MenuAnchor; rtl: boolean } | null>(null);
  const [pos, setPos] = useState<ReturnType<typeof placeMenu> | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // Closing keeps the menu on screen for its pop-out, inert, at the place it opened.
  const { present, closing } = usePresence(open, menuRef);
  const focusOnOpen = useRef<'first' | 'last'>('first');
  const menuId = useId();
  const actions = items.filter(isAction);

  const place = () => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setAnchor({ rect: { top: r.top, bottom: r.bottom, left: r.left, right: r.right }, rtl: getComputedStyle(el).direction === 'rtl' });
  };

  // Measure the rendered (still hidden) menu, then flip and clamp it into the viewport before paint.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!open) {
      // A closing menu stays where it was; once it is gone the next open measures afresh.
      if (!present) setPos(null);
      return;
    }
    if (!anchor || !menu) {
      setPos(null);
      return;
    }
    // A sheet sits on the bottom edge: nothing to measure or place.
    if (sheet) {
      setPos({ top: 0, left: 0, side: 'below' });
      return;
    }
    setPos(
      placeMenu(anchor.rect, laidOutSize(menu), { width: window.innerWidth, height: window.innerHeight }, {
        align,
        rtl: anchor.rtl,
        placement,
      }),
    );
  }, [open, present, anchor, align, placement, items.length, sheet]);

  const openMenu = (where: 'first' | 'last') => {
    focusOnOpen.current = where;
    setSheet(opensAsSheet());
    place();
    setOpen(true);
  };

  const close = (restore = true) => {
    setOpen(false);
    if (restore) triggerRef.current?.focus();
  };

  // Focus once the menu is placed: a `visibility: hidden` element cannot take focus.
  const placed = pos !== null;
  useLayoutEffect(() => {
    if (!open || !placed) return;
    // The sheet itself takes focus, so no item looks chosen before a tap; the arrows start at the
    // first item (or, from ArrowUp on the trigger, the last).
    if (sheet && focusOnOpen.current === 'first') {
      menuRef.current?.focus({ preventScroll: true });
      return;
    }
    const nodes = menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])');
    if (!nodes || nodes.length === 0) {
      menuRef.current?.focus();
      return;
    }
    (focusOnOpen.current === 'first' ? nodes[0] : nodes[nodes.length - 1])?.focus();
  }, [open, placed]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      // A press on another control leaves focus to it. Anywhere else (empty page, text, #main) the
      // press would move focus to <body> or a container, so the trigger takes it back instead.
      if (!(target instanceof Element && target.closest(CONTROL))) {
        e.preventDefault();
        triggerRef.current?.focus({ preventScroll: true });
      }
      setOpen(false);
    };
    const onScroll = () => place();
    document.addEventListener('mousedown', onDown);
    window.addEventListener('resize', onScroll);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('resize', onScroll);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  const focusItem = (dir: 1 | -1 | 'first' | 'last') => {
    const nodes = Array.from(
      menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? [],
    );
    if (nodes.length === 0) return;
    const idx = nodes.indexOf(document.activeElement as HTMLElement);
    let next: number;
    if (dir === 'first') next = 0;
    else if (dir === 'last') next = nodes.length - 1;
    // No item has focus yet (a sheet focuses itself on open): Down starts at the first item and
    // Up at the last, as they would wrap from an item.
    else if (idx === -1) next = dir === 1 ? 0 : nodes.length - 1;
    else next = (idx + dir + nodes.length) % nodes.length;
    nodes[next]?.focus();
  };

  const onMenuKey = (e: KeyboardEvent<HTMLDivElement>) => {
    switch (e.key) {
      case 'ArrowDown':
        focusItem(1);
        break;
      case 'ArrowUp':
        focusItem(-1);
        break;
      case 'Home':
        focusItem('first');
        break;
      case 'End':
        focusItem('last');
        break;
      case 'Escape':
        close();
        break;
      case 'Tab':
        // The menu is portaled to the end of <body>, so the browser's own Tab
        // would leave the document. Putting focus back on the trigger first
        // lets Tab and Shift+Tab continue from where the menu was opened.
        close();
        return;
      default: {
        if (e.key.length === 1 && /\S/.test(e.key)) {
          const ch = e.key.toLowerCase();
          const nodes = Array.from(
            menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? [],
          );
          const start = nodes.indexOf(document.activeElement as HTMLElement) + 1;
          const ordered = [...nodes.slice(start), ...nodes.slice(0, start)];
          ordered.find((n) => n.textContent?.trim().toLowerCase().startsWith(ch))?.focus();
          break;
        }
        return;
      }
    }
    e.preventDefault();
    e.stopPropagation();
  };

  const triggerProps = {
    'aria-haspopup': 'menu' as const,
    'aria-expanded': open,
    'aria-controls': open ? menuId : undefined,
    onClick: () => (open ? close(false) : openMenu('first')),
    onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => {
      if (passArrows) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        openMenu('first');
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        openMenu('last');
      }
    },
  };

  return (
    <>
      {trigger ? (
        <Tooltip content={open ? null : tooltip} side={tooltipSide} describe={false}>
          <button ref={triggerRef} type="button" aria-label={label} {...triggerProps} className={triggerClassName}>
            {trigger}
          </button>
        </Tooltip>
      ) : (
        <IconButton
          ref={triggerRef}
          label={label ?? t('moreActions')}
          // The vertical ⋮ drawn as the rail's ⋯ turned upright (the same three dots): that icon is
          // in the entry already, and EllipsisVertical's own small chunk merged into one that put
          // 10 kB more in front of Sports' first render.
          icon={triggerIcon ?? <Ellipsis aria-hidden size={18} className="rotate-90" />}
          {...triggerProps}
          className={triggerClassName}
        />
      )}
      {present &&
        anchor &&
        sheet &&
        createPortal(
          // The scrim takes the tap that closes the sheet, so it never goes through to the page.
          <div
            aria-hidden
            data-menu-scrim=""
            className={cn('fixed inset-0 z-[60] touch-none bg-scrim', closing ? 'pointer-events-none motion-safe:animate-fade-out' : 'motion-safe:animate-fade-in')}
          />,
          portalContainer(),
        )}
      {present &&
        anchor &&
        createPortal(
          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            tabIndex={-1}
            data-dialog-layer=""
            data-state={closing ? 'closed' : 'open'}
            inert={closing || undefined}
            aria-label={label}
            onKeyDown={onMenuKey}
            // Rendered hidden for one layout pass so placeMenu can measure it. A menu placed above its
            // trigger rises from above (--pop-from, read by the pop-in keyframes in globals.css).
            data-sheet={sheet ? '' : undefined}
            style={
              sheet
                ? undefined
                : pos
                  ? ({ top: pos.top, left: pos.left, '--pop-from': pos.side === 'above' ? '-6px' : '6px' } as CSSProperties)
                  : { top: 0, left: 0, visibility: 'hidden' }
            }
            className={cn(
              'fixed z-[60] bg-deep',
              // The sheet takes focus as a whole; as on the kit Dialog's panel, a ring around all of
              // it would read as a stray highlight, so the global focus-visible outline is off there.
              sheet
                ? 'inset-x-0 bottom-0 max-h-[calc(100dvh-3rem)] overflow-y-auto overscroll-contain rounded-t-sheet px-2 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom,0px))] text-body shadow-3 outline-none focus-visible:shadow-3 focus-visible:outline-none'
                : MENU_BOX,
              closing
                ? cn('pointer-events-none', sheet ? 'motion-safe:animate-sheet-out' : 'motion-safe:animate-pop-out')
                : sheet
                  ? 'motion-safe:animate-sheet-in'
                  : 'motion-safe:animate-pop-in',
              className,
            )}
          >
            {sheet && sheetHeader && (
              <>
                <div className="flex min-w-0 items-center gap-3 px-3.5 pt-2.5 pb-2.5" data-testid="menu-sheet-header">
                  {sheetHeader.media ? <span className="shrink-0">{sheetHeader.media}</span> : null}
                  <span className="flex min-w-0 flex-col">
                    <span dir="auto" className="truncate text-match-parent text-body font-semibold text-fg">
                      {sheetHeader.title}
                    </span>
                    {sheetHeader.subtitle ? (
                      <span dir="auto" className="truncate text-match-parent text-caption text-fg-subtle">
                        {sheetHeader.subtitle}
                      </span>
                    ) : null}
                  </span>
                </div>
                <div role="separator" className="mx-3 my-1.5 h-px bg-divider" />
              </>
            )}
            {items.map((item) =>
              isAction(item) ? (
                <div
                  key={item.id}
                  role="menuitem"
                  tabIndex={-1}
                  aria-disabled={item.disabled || undefined}
                  onClick={() => {
                    if (item.disabled) return;
                    close();
                    item.onSelect();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      e.stopPropagation();
                      if (item.disabled) return;
                      close();
                      item.onSelect();
                    }
                  }}
                  // A menu opened by a click or a tap focuses its first item too; the fill follows
                  // keyboard focus only, or that first item would read as already chosen.
                  className={cn(MENU_ITEM, sheet && 'text-body', TOUCH_TARGET, item.danger ? MENU_DANGER : MENU_ITEM_PLAIN)}
                >
                  {item.icon && (
                    <span aria-hidden data-menu-icon="" className={cn('flex w-5 shrink-0 justify-center', !item.danger && 'text-fg-muted')}>
                      {item.icon}
                    </span>
                  )}
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {/* A key hint means nothing to a finger. */}
                  {item.hint && <span className="text-caption font-normal text-fg-subtle pointer-coarse:hidden">{item.hint}</span>}
                </div>
              ) : (
                <div key={item.id} role="separator" className="mx-3 my-1.5 h-px bg-divider" />
              ),
            )}
            {actions.length === 0 && (
              <div className="px-3.5 py-2.5 text-ui text-fg-subtle">{t('noActions')}</div>
            )}
          </div>,
          portalContainer(),
        )}
    </>
  );
}
