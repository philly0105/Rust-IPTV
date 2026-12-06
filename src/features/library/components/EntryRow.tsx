/**
 * Row for a favorite or recent entry: artwork, title, what is on (live) or what it is (VOD),
 * source, time, actions.
 *
 * Drawn like Live TV's channel rows, so a channel looks the same here as in its list: the
 * channel's own logo tile (or its monogram), its name, the programme on now with the time left,
 * and a quiet progress line under them; a movie or series keeps a small poster in the same 40 px
 * column, so every title in the list starts at one x.
 *
 * The row itself is the keyboard stop (VirtualRows roves focus between rows), so its buttons stay
 * out of the Tab order. On a fine pointer the actions (the move arrows, Play, remove) and the drag
 * grip float over the row's end on hover or keyboard focus, as Live's do, so they take no width at
 * rest and the time sits at the row's end. On touch a tap on the row already plays or opens it, so
 * the row carries one menu button instead (Play, the moves, remove), and a stray tap at the row's
 * end no longer removes anything. A channel's menu, from that button, the strip's ⋮ or a right click,
 * is Live TV's channel menu, which the page draws (`onChannelMenu`, EntryChannelMenu). A title stopped part way carries its progress and resumes
 * (`resume`); its menu adds the title's page and taking it out of Continue watching.
 */

import { k } from '../lib/keys';
import { ArrowDown, ArrowUp, EllipsisVertical, GripVertical, Info, Play, Trash2, X } from 'lucide-react';
import { memo, useRef, useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';

import type { ItemSnapshot, ItemRef, Source } from '@/api/types';
// Straight from live, as useCoverColumn takes useMediaQuery: deps.ts hands over ChannelLogo only.
import { ChannelName } from '@/features/live/components/ChannelLogo';
// Already in the Library pages' first load (Live's rows share it), so the keyboard's row menu adds no chunk.
import { ContextMenu } from '@/features/live/components/ContextMenu';
import { snapshotTitle } from '@/lib/title';
import { cn } from '@/ui/cn';

import { ChannelLogo, IconButton, Menu, Poster, PosterCellWidthContext, ProgressBar, Skeleton, useBusyButtons, usePosterWidthBox, useRowHeight, useScaledPx, type MenuItem } from '../deps';
import type { NowOn } from '../hooks/useNowOn';
import { ContentIcon, SourceBadge } from './bits';

/** Live TV's channel row height (CHANNEL_ROW_HEIGHT): the two lists read as one design. */
export const ENTRY_ROW_HEIGHT = 60;
/**
 * The part of {@link ENTRY_ROW_HEIGHT} that is not the row's two text lines (text-body-sm and
 * text-caption, 36 px at 100 %): the room around them, which compact density tightens.
 */
export const ENTRY_ROW_SPACING = 24;

export interface EntryRowProps {
  entryRef: ItemRef;
  snapshot: ItemSnapshot;
  /** Shown when the page aggregates several sources. */
  source?: Source | undefined;
  showSource: boolean;
  time: string;
  /** The hover strip's remove button's name, with the title ("Remove Heat from favorites"). */
  removeLabel: string;
  /** The name in the row's button labels (`spokenEntryTitle`: a channel's cleaned name); the shown title by default. */
  spokenTitle?: string;
  /**
   * The touch menu's remove item, without the title ("Remove from favorites"): the menu is already
   * named for the row, and a long channel name cut the titled label to "Remove US| ESPN Alt…",
   * losing what the one destructive item does.
   */
  menuRemoveLabel: string;
  busy?: boolean;
  /** The programme on air now, for a live or radio entry with a guide. */
  now?: NowOn | undefined;
  /**
   * A movie or series stopped part way (Recently watched): the row shows how far in the accent,
   * the user's own progress, and its open action (`onOpen`) resumes, so the page needs no
   * Continue watching cards that repeat the row. The title's page and forgetting the progress
   * wait in the row's menu, which joins the hover strip on a fine pointer.
   */
  resume?: EntryResume | undefined;
  onOpen: () => void;
  onRemove: () => void;
  /**
   * A live or radio row's menu is Live TV's channel menu (library-04), drawn by the page
   * (EntryChannelMenu) at `pos`: a right click, the touch ⋮, or the strip's ⋮ ask for it.
   */
  onChannelMenu?: ((pos: { x: number; y: number }) => void) | undefined;
  /**
   * A movie or series row's own menu (the touch menu's items) drawn at `menuAt`: Shift+F10 or the
   * Menu key on the row ask for it, as they open a channel row's menu. `onMenuClose` clears it.
   */
  menuAt?: { x: number; y: number } | null | undefined;
  onMenuClose?: (() => void) | undefined;
  /** Reorder affordances (favorites only). */
  reorder?: {
    canUp: boolean;
    canDown: boolean;
    onMove: (delta: -1 | 1) => void;
    dragging: boolean;
    dropTarget: 'before' | 'after' | null;
    onDragStart: (e: DragEvent<HTMLElement>) => void;
    onDragEnd: () => void;
    onDragOver: (e: DragEvent<HTMLElement>) => void;
    onDrop: (e: DragEvent<HTMLElement>) => void;
  };
}

export interface EntryResume {
  /** Share watched, 0..1; undefined without a duration. */
  fraction: number | undefined;
  /** Minutes left, when the duration is known. */
  minutesLeft: number | undefined;
  /** Where it stopped ("30:00"): the row's end says it when the time left is unknown. */
  at?: string | undefined;
  /** The episode it resumes, for a series. */
  episode?: string | undefined;
  /** The strip's Play button: "Continue Heat at 30:00", as the Continue watching card said it. */
  label: string;
  onDetails: () => void;
  /** Takes the title out of Continue watching (the saved spot goes; the history entry stays). */
  onForget: () => void;
}

/**
 * Hidden until hover or keyboard focus on a fine pointer; always visible on touch. `in-focus-visible`
 * covers the focused list item around the row, `focus-within` a focused button inside it.
 */
export const REVEAL_ON_FINE =
  'pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:in-focus-visible:opacity-100 pointer-fine:focus-within:opacity-100 motion-safe:transition-opacity';

/** A poster's width, `w-8`: 30 px at 100 % scale, centred in the 40 px art column. */
const ART_PX = 30;
/** Live TV's logo tile, so a channel's tile is the same size in both lists. */
const LOGO_PX = 40;

/**
 * The floating action strip of Live TV's rows (ChannelRow's ROW_ACTIONS): over the row's end on
 * hover or keyboard focus, on a fine pointer only (touch gets the menu button).
 */
const HOVER_ACTIONS =
  'absolute inset-y-0 end-1 my-auto hidden h-fit items-center gap-0.5 rounded-lg border border-edge bg-surface-2 p-0.5 shadow-2 opacity-0 group-hover:opacity-100 in-focus-visible:opacity-100 focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100 not-pointer-coarse:flex';

/**
 * The time hides while the strip shows over it (on the same hover, keyboard focus or focused strip
 * button), as Live's row hides its marks: a strip of two buttons is narrower than "4 minutes ago"
 * and left a cut-off "4 m" beside it. Invisible, not removed, so the row does not reflow.
 */
const HIDE_UNDER_ACTIONS =
  'not-pointer-coarse:group-hover:invisible not-pointer-coarse:in-focus-visible:invisible not-pointer-coarse:group-has-[[data-testid=entry-actions]:focus-within]:invisible not-pointer-coarse:group-has-[[aria-expanded=true]]:invisible';

function EntryRowImpl({ entryRef, snapshot, source, showSource, time, removeLabel, spokenTitle, menuRemoveLabel, busy, now, resume, onOpen, onRemove, onChannelMenu, menuAt, onMenuClose, reorder }: EntryRowProps) {
  const { t } = useTranslation('library');
  const type = entryRef.contentType;
  const playable = type === 'live' || type === 'radio';
  // Older movie and series snapshots hold the provider's raw name ("EN - Heat (1995)"); show what the VOD cards show.
  const title = snapshotTitle(entryRef, snapshot.title).title;
  const spoken = spokenTitle ?? title;
  const busyButton = useBusyButtons(!!busy);
  const minutesLeft = now ? Math.max(1, Math.round(now.leftSeconds / 60)) : 0;
  // P2-POSTERS-2: the artwork's width is known, so it does not read its frame as it mounts.
  const artWidth = usePosterWidthBox(useScaledPx(ART_PX, true));
  const openLabel = resume ? resume.label : playable ? t('playTitle', { title: spoken }) : t('openTitle', { title: spoken });
  const rowRef = useRef<HTMLDivElement>(null);
  // The strip's ⋮ on a resumable row: its menu holds what the strip has no button for.
  const [stripMenuAt, setStripMenuAt] = useState<{ x: number; y: number } | null>(null);
  // What a resumable row adds to its menu: on a fine pointer these are the strip's own menu, beside
  // its Resume and remove buttons; on touch they join the one menu at the row's end.
  const resumeItems: MenuItem[] = resume
    ? [
        { id: 'details', label: t('rowDetails'), icon: <Info size={16} aria-hidden />, onSelect: resume.onDetails },
        {
          id: 'forget',
          label: t('removeFromContinue'),
          icon: <X size={16} aria-hidden />,
          disabled: !!busy,
          onSelect: () => {
            // The menu hands focus back to its trigger, and the strip's trigger goes with the saved
            // spot, which would drop focus to the page. The row stays, so it takes focus first.
            rowRef.current?.closest<HTMLElement>('[role=listitem]')?.focus();
            resume.onForget();
          },
        },
      ]
    : [];
  const menuItems: MenuItem[] = [
    { id: 'open', label: resume ? t('rowResume') : playable ? t('episodePlay') : t('rowOpen'), icon: <Play size={16} aria-hidden />, onSelect: onOpen },
    ...resumeItems,
    ...(reorder
      ? [
          { id: 'up', label: t('rowMoveUp'), icon: <ArrowUp size={16} aria-hidden />, disabled: !reorder.canUp || !!busy, onSelect: () => reorder.onMove(-1) },
          { id: 'down', label: t('rowMoveDown'), icon: <ArrowDown size={16} aria-hidden />, disabled: !reorder.canDown || !!busy, onSelect: () => reorder.onMove(1) },
        ]
      : []),
    { id: 'sep', type: 'separator' as const },
    { id: 'remove', label: menuRemoveLabel, icon: <Trash2 size={16} aria-hidden />, danger: true, disabled: !!busy, onSelect: onRemove },
  ];
  const menuHeader = {
    media: playable ? <ChannelLogo src={snapshot.posterUrl ?? undefined} name={title} size={28} sourceId={entryRef.sourceId} /> : undefined,
    title: playable ? <ChannelName name={title} className="truncate text-match-parent" /> : title,
    subtitle: now ? now.title : resume?.episode ?? t(k('type', type)),
  };
  return (
    <div
      ref={rowRef}
      className={cn(
        'group relative flex h-full items-center gap-3 rounded-md px-2 hover:bg-hover in-focus-visible:bg-hover motion-safe:transition-colors',
        reorder?.dragging && 'opacity-40',
      )}
      data-testid="entry-row"
      data-content-type={type}
      onDragOver={reorder?.onDragOver}
      onDrop={reorder?.onDrop}
      onDoubleClick={onOpen}
      onContextMenu={
        onChannelMenu
          ? (e) => {
              e.preventDefault();
              onChannelMenu({ x: e.clientX, y: e.clientY });
            }
          : undefined
      }
    >
      {reorder?.dropTarget && (
        <div
          aria-hidden
          className={cn('pointer-events-none absolute inset-x-2 h-0.5 rounded-full bg-accent-mark', reorder.dropTarget === 'before' ? 'top-0' : 'bottom-0')}
        />
      )}
      {/* Artwork is a mouse shortcut only: the title button beside it and the Play button carry the name for keyboard and AT. */}
      <div aria-hidden data-testid="entry-artwork" onClick={onOpen} className="flex w-10 shrink-0 cursor-pointer justify-center">
        {playable ? (
          <ChannelLogo src={snapshot.posterUrl ?? undefined} name={title} size={LOGO_PX} sourceId={entryRef.sourceId} />
        ) : (
          <div className="w-8 overflow-hidden rounded-sm ring-1 ring-edge">
            <PosterCellWidthContext.Provider value={artWidth}>
              <Poster src={snapshot.posterUrl} sourceId={entryRef.sourceId} alt="" label={title} aspect="poster" rounded="sm" />
            </PosterCellWidthContext.Provider>
          </div>
        )}
      </div>
      <button type="button" tabIndex={-1} onClick={onOpen} className="flex min-w-0 flex-1 flex-col items-start gap-0.5 text-start">
        {/* A channel's provider tag trails its name, quiet, as in Live TV's rows. */}
        {playable ? (
          <ChannelName name={title} className="w-full truncate text-match-parent text-body-sm font-medium text-fg pointer-coarse:text-body" />
        ) : (
          <span dir="auto" className="w-full truncate text-match-parent text-body-sm font-medium text-fg pointer-coarse:text-body">
            {title}
          </span>
        )}
        {now ? (
          // What is on now, as Live TV's rows say it: a guide answers "what is this?" better than
          // "Live channel" under a heading that already says so.
          <span className="flex w-full min-w-0 flex-col" data-testid="entry-now">
            {/* A step up on touch, as Live's rows. */}
            <span className="flex w-full min-w-0 items-baseline gap-2 text-caption text-fg-muted pointer-coarse:text-body-sm">
              <span dir="auto" className="min-w-0 flex-1 truncate text-match-parent">
                {now.title}
              </span>
              {/* Live's compact "48m": in full it read as one phrase with the "34 minutes ago" beside
                  it. The full words stay for the pointer's tooltip and for a screen reader. */}
              <span className="shrink-0 tabular-nums text-fg-subtle" title={t('minutesLeft', { count: minutesLeft })} data-testid="entry-left">
                <span aria-hidden>{t('minutesLeftShort', { count: minutesLeft })}</span>
                <span className="sr-only">{t('minutesLeft', { count: minutesLeft })}</span>
              </span>
            </span>
            {/* Quiet, as on Live TV's rows that are not playing: a hairline track with a neutral fill,
                since a list of amber bars read as stripes and 3 px grey ones as ruled paper. */}
            <ProgressBar
              value={Math.round(now.progress * 100)}
              max={100}
              size="xs"
              className="mt-1 h-0.5 bg-fg/7 [&>div]:bg-fg-subtle/50"
              label={t('nowProgress', { title: now.title })}
            />
          </span>
        ) : resume ? (
          // A title stopped part way says so in words (library-10): what it is and where it stopped
          // ("Movie · Stopped at 30:00"), "60m left" at the end, where a channel row's bare "60m" is the
          // programme's time, and a bar under them, amber because it is the user's own progress.
          <span className="flex w-full min-w-0 flex-col" data-testid="entry-resume">
            <span className="flex w-full min-w-0 items-baseline gap-2 text-caption text-fg-muted">
              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                <ContentIcon type={type} size={12} className="shrink-0 text-fg-subtle" />
                <span className="shrink-0">{t(k('type', type))}</span>
                {resume.episode && (
                  <>
                    <span aria-hidden className="shrink-0 text-fg-subtle">
                      ·
                    </span>
                    <span dir="auto" className="truncate text-match-parent">
                      {resume.episode}
                    </span>
                  </>
                )}
                {/* The first part to give way: on a phone "N min left" and the bar already say where it
                    stopped, and in Greek or Russian the three parts did not fit beside the time left
                    (they painted over it). Wider, it ellipsizes before it could touch the time left. */}
                {resume.at !== undefined && (
                  <span
                    className={cn('min-w-0 truncate tabular-nums', resume.minutesLeft !== undefined && 'max-sm:hidden')}
                    data-testid="entry-stopped"
                  >
                    <span aria-hidden className="me-1.5 text-fg-subtle">
                      ·
                    </span>
                    {t('stoppedAt', { time: resume.at })}
                  </span>
                )}
              </span>
              {resume.minutesLeft !== undefined && (
                <span className="shrink-0 tabular-nums text-fg-subtle" title={t('minutesLeft', { count: resume.minutesLeft })} data-testid="entry-left">
                  <span aria-hidden>{t('minutesLeftShortResume', { count: resume.minutesLeft })}</span>
                  <span className="sr-only">{t('minutesLeft', { count: resume.minutesLeft })}</span>
                </span>
              )}
            </span>
            {resume.fraction !== undefined && (
              <ProgressBar
                value={Math.round(resume.fraction * 100)}
                max={100}
                size="xs"
                className="mt-1"
                label={t('watchedPercent', { percent: Math.round(resume.fraction * 100) })}
              />
            )}
          </span>
        ) : (
          <span className="flex w-full min-w-0 items-center gap-1.5 text-caption text-fg-muted pointer-coarse:text-body-sm">
            <ContentIcon type={type} size={12} className="shrink-0 text-fg-subtle" />
            <span className="shrink-0">{t(k('type', type))}</span>
            {/* A dot between the type and the subtitle, as the resume line has: "Movie 2019" read as one phrase. */}
            {snapshot.subtitle && (
              <>
                <span aria-hidden className="shrink-0 text-fg-subtle">
                  ·
                </span>
                <span dir="auto" className="truncate text-match-parent">
                  {snapshot.subtitle}
                </span>
              </>
            )}
          </span>
        )}
      </button>
      {/* A fixed column, so the monograms line up down the list. */}
      {showSource && <SourceBadge source={source} className="hidden w-40 shrink-0 md:inline-flex" />}
      {/* One line at any length ("Added 2 minutes ago"): rows keep one height. A fixed width, so a
          longer date ("Added 2 weeks ago") never pushes the source column left on its row. On
          Favorites the strip is six controls wide (the move arrows, Play, ⋮, remove and the grip,
          184 px), so the column is 192 px there and the strip stays over it, clear of the programme
          line and its time left. */}
      <span
        className={cn(
          'hidden shrink-0 truncate whitespace-nowrap text-end text-caption tabular-nums text-fg-subtle sm:block',
          reorder ? 'w-48' : 'w-36',
          HIDE_UNDER_ACTIONS,
        )}
        title={time}
        data-testid="entry-time"
      >
        {time}
      </span>
      <div className={HOVER_ACTIONS} data-testid="entry-actions">
        {reorder && (
          <>
            <IconButton
              size="sm"
              tabIndex={-1}
              label={t('moveUp', { title: spoken })}
              icon={<ArrowUp size={14} aria-hidden />}
              disabled={!reorder.canUp}
              {...busyButton('up', () => reorder.onMove(-1))}
              className={REORDER_ARROW}
            />
            <IconButton
              size="sm"
              tabIndex={-1}
              label={t('moveDown', { title: spoken })}
              icon={<ArrowDown size={14} aria-hidden />}
              disabled={!reorder.canDown}
              {...busyButton('down', () => reorder.onMove(1))}
              className={REORDER_ARROW}
            />
          </>
        )}
        <IconButton
          size="sm"
          tabIndex={-1}
          variant="ghost"
          label={openLabel}
          icon={<Play size={14} aria-hidden className="fill-current" />}
          onClick={onOpen}
          className="rounded-full"
          data-action="open"
        />
        {resume && (
          // Out of the Tab order like its siblings: the row is the keyboard stop, and Shift+F10 on it
          // opens the row's own menu, which holds these items too (w-a11y-10).
          <IconButton
            size="sm"
            tabIndex={-1}
            label={t('entryMenu', { title: spoken })}
            aria-haspopup="menu"
            aria-expanded={stripMenuAt !== null}
            icon={<EllipsisVertical size={14} aria-hidden />}
            onClick={(e) => setStripMenuAt(menuAnchor(e.currentTarget))}
          />
        )}
        {onChannelMenu && (
          <IconButton
            size="sm"
            tabIndex={-1}
            label={t('entryMenu', { title: spoken })}
            aria-haspopup="menu"
            icon={<EllipsisVertical size={14} aria-hidden />}
            onClick={(e) => onChannelMenu(menuAnchor(e.currentTarget))}
            data-action="menu"
          />
        )}
        <IconButton
          size="sm"
          tabIndex={-1}
          label={removeLabel}
          icon={<X size={14} aria-hidden />}
          {...busyButton('remove', onRemove)}
          className="hover:text-danger"
          data-action="remove"
        />
        {/* The drag handle sits last, after the row's buttons (the iOS reorder control's place), so
            the artwork keeps the page's left edge with the headings. */}
        {reorder && (
          <span
            draggable
            onDragStart={reorder.onDragStart}
            onDragEnd={reorder.onDragEnd}
            className="flex h-8 w-5 shrink-0 cursor-grab items-center justify-center text-fg-subtle hover:text-fg active:cursor-grabbing"
            title={t('dragToReorder')}
            aria-hidden
          >
            <GripVertical size={16} />
          </span>
        )}
      </div>
      {/* Touch: one button at the row's end, and its menu holds every action the hover strip has.
          On a phone it is a bottom sheet, as Live TV's channel menu is, headed by the row it
          covers: the logo or poster, the title and what is on (or what it is). */}
      {onChannelMenu ? (
        <IconButton
          label={t('entryMenu', { title: spoken })}
          aria-haspopup="menu"
          icon={<EllipsisVertical aria-hidden size={18} />}
          onClick={(e) => onChannelMenu(menuAnchor(e.currentTarget))}
          className="-me-1 shrink-0 not-pointer-coarse:hidden"
        />
      ) : (
        <Menu
          items={menuItems}
          label={t('entryMenu', { title: spoken })}
          align="end"
          triggerClassName="-me-1 shrink-0 not-pointer-coarse:hidden"
          sheetHeader={menuHeader}
        />
      )}
      {menuAt && onMenuClose && <ContextMenu pos={menuAt} items={menuItems} label={t('entryMenu', { title: spoken })} header={menuHeader} onClose={onMenuClose} />}
      {stripMenuAt && (
        <ContextMenu pos={stripMenuAt} items={resumeItems} label={t('entryMenu', { title: spoken })} header={menuHeader} onClose={() => setStripMenuAt(null)} />
      )}
    </div>
  );
}

/** Where a menu opened from a button starts: under it, from its inline start (as Live's row menu). */
export function menuAnchor(el: HTMLElement): { x: number; y: number } {
  const r = el.getBoundingClientRect();
  return { x: document.documentElement.dir === 'rtl' ? r.right : r.left, y: r.bottom + 2 };
}

/**
 * Move up/down arrows in the floating strip: a disabled one (the first row's up, the last row's
 * down) is left out, so the strip never shows a dead button.
 */
const REORDER_ARROW = 'disabled:hidden';

export const EntryRow = memo(EntryRowImpl);

/**
 * The loading stand-in for a page of these rows (Favorites, Recently watched): the first
 * heading's row, then rows of the real height with the 40 px art column, two text lines and the
 * time at the end, in the list's box (-mx-2, the reading width), so nothing moves when the rows
 * arrive. The kit's SkeletonList ran the full page width with shorter rows and smaller art.
 */
export function EntryRowsSkeleton({ rows = 8 }: { rows?: number }) {
  const { t } = useTranslation('common');
  // As tall as the rows that replace it, so the list does not jump when they load.
  const rowHeight = useRowHeight(ENTRY_ROW_HEIGHT, ENTRY_ROW_SPACING);
  return (
    <div role="status" aria-busy="true" className="-mx-2 flex max-w-4xl flex-col" data-testid="entry-rows-skeleton">
      <span className="sr-only">{t('loading')}</span>
      <div className="flex h-9 items-end px-2 pb-2" aria-hidden>
        <Skeleton className="h-4 w-32" />
      </div>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-2" style={{ height: rowHeight }} aria-hidden>
          <Skeleton className="size-10 shrink-0 rounded-md" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className="h-3.5 w-2/5" />
            <Skeleton className="h-3 w-3/5 opacity-70" />
          </div>
          <Skeleton className="hidden h-3 w-24 shrink-0 opacity-70 sm:block" />
        </div>
      ))}
    </div>
  );
}
