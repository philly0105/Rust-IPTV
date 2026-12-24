import { Ellipsis, GripVertical } from 'lucide-react';
import { useId, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { buttonMenuAnchor } from '@/shell/dashboard/cards';
import { IconButton, ProgressBar } from '@/ui';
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
  onOpen: () => void;
  onMenu: (pos: { x: number; y: number }) => void;
  testId: string;
  contentType: string;
}

/** What a press does: `twice` takes a double click, or the keyboard's Enter, whose click counts no presses. */
export function openHandlers(onOpen: () => void, twice: boolean | undefined) {
  return twice ? { onClick: (e: MouseEvent) => e.detail === 0 && onOpen(), onDoubleClick: onOpen } : { onClick: onOpen };
}

/**
 * One saved title or channel in a list that puts each on a line: its picture, its name with a line of
 * facts, how far it was watched, one button and a menu with the rest. A press anywhere else opens it.
 *
 * The line around it (VirtualRows) is what the keyboard stops at, so nothing in it is in the Tab order.
 */
export function SavedLine({ entryKey, name, title, picture, facts, progress, left, airing, place, action, openLabel, twice, current, busy, drag, held, drop, onOpen, onMenu, testId, contentType }: SavedLineProps) {
  const { t } = useTranslation('library');
  const id = useId();
  return (
    <div
      className={cn(ROW, 'h-full in-focus-visible:bg-hover max-sm:flex-nowrap max-sm:gap-x-2', current && 'bg-active', held && 'opacity-40', busy && 'opacity-60')}
      data-entry-key={entryKey}
      data-testid={testId}
      data-content-type={contentType}
      onDragOver={drag && ((e) => drag.onOver(entryKey, e))}
      onDrop={drag && ((e) => drag.onDrop(entryKey, e))}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu({ x: e.clientX, y: e.clientY });
      }}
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
      <button
        type="button"
        tabIndex={-1}
        {...openHandlers(onOpen, twice)}
        aria-current={current ? 'true' : undefined}
        aria-label={openLabel}
        // With a name of its own the button no longer says the words in it.
        aria-describedby={openLabel && `${id}-facts ${id}-left`}
        className={cn(ROW_HIT, 'after:absolute after:inset-0')}
        data-action="open"
      >
        {picture}
        <span className={ROW_TEXT}>
          <span dir="auto" className={ROW_TITLE} title={name}>
            {title ?? name}
          </span>
          <span id={`${id}-facts`} className={ROW_LINE}>
            <Facts parts={facts} />
          </span>
          {!!(progress || left) && (
            <span className="mt-1 flex min-w-0 items-center gap-2.5 text-caption text-fg-muted">
              {!!progress && <ProgressBar value={progress} max={1} size="xs" tone={airing ? 'quiet' : 'fg'} className="w-28 shrink-0 max-sm:w-16" decorative />}
              {left && (
                <span id={`${id}-left`} className="tabular min-w-0 truncate">
                  {left}
                </span>
              )}
            </span>
          )}
        </span>
      </button>
      <span className={cn(ROW_ACTIONS, 'relative z-1')}>
        {action}
        <IconButton
          size="sm"
          tabIndex={-1}
          label={t('entryMenu', { title: name })}
          aria-haspopup="menu"
          icon={<Ellipsis aria-hidden size={18} />}
          onClick={(e) => onMenu(buttonMenuAnchor(e.currentTarget))}
          data-action="menu"
        />
      </span>
    </div>
  );
}
