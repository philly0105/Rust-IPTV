import { Ellipsis, GripVertical, Play } from 'lucide-react';
import { useId, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { buttonMenuAnchor } from '@/shell/dashboard/cards';
import { Button, IconButton, ProgressBar, Tooltip, TOUCH_TARGET_SQUARE, type ButtonProps } from '@/ui';
import { cn } from '@/ui/cn';
import { ROW, ROW_ACTIONS, ROW_HIT, ROW_LINE, ROW_TEXT, ROW_TITLE } from '@/ui/rows';

import type { DragHandlers, DropSide } from '../hooks/useRowDrag';
import { Facts } from './Facts';

/** The height of a line at 100 % UI scale: its picture (a poster 48 units wide, or a still) with a little room. */
export const LINE_HEIGHT = 86;
/** The part of {@link LINE_HEIGHT} that compact density tightens: all but the small text under the title. */
export const LINE_SPACING = 50;

/** Lines stand side by side while each keeps this width, in a list that is only read, not put in order. */
export const LINE_COLUMN = 480;

/** The poster of a movie or a show at the start of a line. */
export const LINE_POSTER = 'relative aspect-[2/3] w-12 shrink-0 overflow-hidden rounded-md';

export interface SavedLineProps {
  /** Finds the line again (entryAtFocus), and names it to the drag handlers. */
  entryKey: string;
  /** The title as plain text, for the tooltip of a name that is cut. */
  name: string;
  /** The title as the line writes it; `name` by default. */
  title?: ReactNode;
  picture: ReactNode;
  /** Short facts under the title. */
  facts: readonly ReactNode[];
  /** How far it has got, 0..1, and what is left of it in words. `airing`: that is a programme's time, not the user's. */
  progress?: number | undefined;
  left?: string | undefined;
  airing?: boolean;
  /** Stands there in place of the two: a transfer's bar and numbers, what went wrong. */
  foot?: ReactNode;
  /** Its place in the user's order. */
  place?: string | undefined;
  /** The line's own button; the menu's stands after it. */
  action?: ReactNode;
  /** What a press on the line does, when that is not opening the title: "Play BBC One". */
  openLabel?: string | undefined;
  /** It takes a double click (`settings.openStreamOnDoubleClick`); one click only puts the keyboard there. */
  twice?: boolean | undefined;
  /** This is what plays. */
  current?: boolean | undefined;
  busy?: boolean;
  /** Set where lines can be moved with the mouse. */
  drag?: DragHandlers | undefined;
  held?: boolean;
  drop?: DropSide | null;
  /** The line is the list's Tab stop, and its buttons come after it. Without this they are reached with the arrow keys alone. */
  tabbable?: boolean;
  /** What a press on the line does; one that has only its buttons leaves it out. */
  onOpen?: (() => void) | undefined;
  /** The page a press leads to, for a line that is a link, and what goes with it (its way back). */
  to?: string | undefined;
  linkState?: unknown;
  onMenu?: ((pos: { x: number; y: number }) => void) | undefined;
  testId: string;
  contentType: string;
}

/** On the picture of a line that plays when it is pressed. */
export function PlayMark() {
  return (
    <span
      aria-hidden
      className="absolute inset-0 z-1 grid place-items-center bg-black/45 text-white opacity-0 group-hover/row:opacity-100 in-focus-visible:opacity-100 motion-safe:transition-opacity motion-safe:duration-(--duration-fast)"
    >
      <Play size={20} className="translate-x-px fill-current" />
    </span>
  );
}

/** What a press does: `twice` takes a double click, or the keyboard's Enter, whose click counts no presses. */
export function openHandlers(onOpen: () => void, twice: boolean | undefined) {
  return twice ? { onClick: (e: MouseEvent) => e.detail === 0 && onOpen(), onDoubleClick: onOpen } : { onClick: onOpen };
}

/** The one button of a line, in words. A phone has room for its icon alone. `shortcut`: its key, told with the pointer over it. */
export function LineButton({ shortcut, tabbable, className, children, ...rest }: Omit<ButtonProps, 'size'> & { shortcut?: string | undefined; tabbable?: boolean | undefined }) {
  const button = (
    <Button size="sm" tabIndex={tabbable ? 0 : -1} className={cn('max-sm:size-10 max-sm:p-0', TOUCH_TARGET_SQUARE, className)} {...rest}>
      <span className="max-sm:sr-only">{children}</span>
    </Button>
  );
  return shortcut ? (
    <Tooltip content={children} shortcut={shortcut} describe={false}>
      {button}
    </Tooltip>
  ) : (
    button
  );
}

/**
 * One title or channel in a list that puts each on a line: its picture, its name with a line of facts,
 * how far it has got, one button and a menu with the rest. A press anywhere else opens it. Attributes
 * of its own (`data-status`) go on the line.
 *
 * The line around it (VirtualRows) is what the keyboard stops at, so nothing in it is in the Tab order
 * unless it is `tabbable`.
 */
export function SavedLine({ entryKey, name, title, picture, facts, progress, left, airing, foot, place, action, openLabel, twice, current, busy, drag, held, drop, tabbable, onOpen, to, linkState, onMenu, testId, contentType, ...rest }: SavedLineProps) {
  const { t } = useTranslation('library');
  const id = useId();
  const hit = {
    'aria-label': openLabel,
    // With a name of its own the button no longer says the words in it.
    'aria-describedby': openLabel && `${id}-facts ${id}-left`,
    className: cn(ROW_HIT, 'after:absolute after:inset-0'),
    'data-action': 'open',
  };
  const about = (
    <>
      {picture}
      <span className={ROW_TEXT}>
        <span dir="auto" className={ROW_TITLE} title={name} data-testid="line-title">
          {title ?? name}
        </span>
        <span id={`${id}-facts`} className={ROW_LINE}>
          <Facts parts={facts} />
        </span>
        {foot ? (
          <span id={`${id}-left`} className="contents">
            {foot}
          </span>
        ) : (
          !!(progress || left) && (
            <span className="mt-1 flex min-w-0 items-center gap-2.5 text-caption text-fg-muted">
              {!!progress && <ProgressBar value={progress} max={1} size="xs" tone={airing ? 'quiet' : 'fg'} className="w-28 shrink-0 max-sm:w-16" decorative />}
              {left && (
                <span id={`${id}-left`} className="tabular min-w-0 truncate">
                  {left}
                </span>
              )}
            </span>
          )
        )}
      </span>
    </>
  );
  return (
    <div
      className={cn(ROW, 'h-full in-focus-visible:bg-hover max-sm:flex-nowrap max-sm:gap-x-2', current && 'bg-active', held && 'opacity-40', busy && 'opacity-60')}
      data-entry-key={entryKey}
      data-testid={testId}
      data-content-type={contentType}
      {...rest}
      onDragOver={drag && ((e) => drag.onOver(entryKey, e))}
      onDrop={drag && ((e) => drag.onDrop(entryKey, e))}
      onContextMenu={
        onMenu &&
        ((e) => {
          e.preventDefault();
          onMenu({ x: e.clientX, y: e.clientY });
        })
      }
    >
      {drop && <span aria-hidden className={cn('pointer-events-none absolute inset-x-2 z-2 h-0.5 rounded-full bg-light', drop === 'before' ? '-top-px' : '-bottom-px')} data-testid="drop-mark" />}
      {(place !== undefined || drag) && (
        <span className={cn('relative z-1 grid w-7 shrink-0 place-items-center self-stretch', place === undefined && 'pointer-coarse:hidden')}>
          {place !== undefined && (
            <span aria-hidden className={cn('tabular text-ui text-fg-subtle', drag && 'pointer-fine:group-hover/row:opacity-0')} data-testid="line-place">
              {place}
            </span>
          )}
          {drag && (
            <span
              aria-hidden
              draggable
              onDragStart={(e) => drag.onStart(entryKey, name, e)}
              onDragEnd={drag.onEnd}
              title={t('dragToReorder')}
              className={cn(
                'absolute inset-0 hidden cursor-grab place-items-center text-fg-subtle hover:text-fg active:cursor-grabbing pointer-fine:grid',
                place !== undefined && 'opacity-0 group-hover/row:opacity-100',
              )}
              data-testid="line-grip"
            >
              <GripVertical size={18} />
            </span>
          )}
        </span>
      )}
      {to !== undefined ? (
        <Link to={to} state={linkState} tabIndex={tabbable ? 0 : -1} {...hit}>
          {about}
        </Link>
      ) : onOpen ? (
        <button type="button" tabIndex={-1} {...openHandlers(onOpen, twice)} aria-current={current ? 'true' : undefined} {...hit}>
          {about}
        </button>
      ) : (
        <div className={ROW_HIT}>{about}</div>
      )}
      <span className={cn(ROW_ACTIONS, 'relative z-1')}>
        {action}
        {onMenu && (
          <IconButton
            size="sm"
            tabIndex={tabbable ? 0 : -1}
            label={t('entryMenu', { title: name })}
            aria-haspopup="menu"
            icon={<Ellipsis aria-hidden size={18} />}
            onClick={(e) => onMenu(buttonMenuAnchor(e.currentTarget))}
            data-action="menu"
          />
        )}
      </span>
    </div>
  );
}
