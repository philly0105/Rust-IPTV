/**
 * One channel row of the guide grid (L2-perf-ui-1): memoised, so a scroll frame, a cursor move or
 * a chosen programme re-renders only the rows whose props changed. Cells are plain elements:
 * the schedule index and every label come from the page, so a cell subscribes to nothing.
 *
 * Cells are laid out from the fixed origin of the native horizontal track. A horizontal gesture
 * scrolls the track itself, so the rows' props and cell positions stay still.
 */

import { AudioLines, History, Play } from 'lucide-react';
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react';

import type { Channel, EpgProgram, SourceKind } from '@/api/types';
import { cn, gateImage, Skeleton, useImageChain } from '@/ui';
import { markFor, ScheduleMarkView, type ScheduleIndex } from '@/features/recording';

import { ChannelLogo, ChannelName } from '../components/ChannelLogo';
import { useLongPress } from '../hooks/useLongPress';
import { displayChannelName, isSeparatorName, plainChannelName, separatorLabel, splitPlaceTag } from '../lib/channelName';
import { CELL_TEXT_MIN_PX, MINUTE, canCatchUp, formatRange, hasUsableArchive, layoutBlocks, ms, programWhen } from '../lib/epgTime';
import { inlineStart } from '../lib/rtl';
import { genreOf, type Genre } from './genre';
import type { GuideHydrator, HydrationTicket } from './hydration';
import { programmeChunks, sameProgrammeChunk, type ProgrammeChunk } from './programmeChunks';
import type { GuideRenderWindow } from './renderWindow';

export { CELL_TEXT_MIN_PX, cellTextPadPx } from '../lib/epgTime';

/**
 * Now, in px from the rows' origin: a CSS variable set only on an airing cell's aired part and on
 * the box of its words. Keeping it off the canvas avoids invalidating inherited styles across every
 * programme tile.
 */
export const GRID_NOW_VAR = '--grid-now';

/** Advance only the mounted clock markers; memoised rows and all their other styles stay put. */
export function updateGuideClock(root: ParentNode, nowPosition: number): void {
  const value = `${nowPosition}px`;
  for (const marker of root.querySelectorAll<HTMLElement>('[data-guide-clock]')) {
    if (marker.style.getPropertyValue(GRID_NOW_VAR) !== value) marker.style.setProperty(GRID_NOW_VAR, value);
  }
}

/**
 * The scroller attribute that makes the pinned channel column native-sticky. It is present only
 * while the grid moves horizontally (and while a press that may start such a move is held).
 */
export const GUIDE_MOVING_ATTR = 'data-guide-moving';

/** Between a cell and the next one, in px (0.25rem). */
export const CELL_GAP_PX = 4;
/** Beside the words of a cell, both sides together, in px (0.75rem each). */
export const CELL_PAD_PX = 24;

/**
 * Keep the titles at and beside the viewport edge native-sticky. The next and previous
 * programmes are primed before they cross the edge, so one wheel step needs no JS position
 * update. Offscreen titles remain ordinary text; making all of them sticky was costly.
 * Cached cell positions are used only to switch this small set when the edge changes.
 *
 * It also places the pinned cells (each row's channel cell and the ruler's corner). Every
 * sticky box is a composited layer of its own, and while it is one, everything painted after
 * it that overlaps the scroller becomes another layer; layerization then ran on every frame
 * of a vertical scroll for one moving sticky box per row that never moved. At rest a pin is
 * an ordinary relatively positioned box offset by the horizontal scroll position, which only
 * an instant jump changes (written here before paint). The page switches the pins to native
 * sticky (`GUIDE_MOVING_ATTR` on the scroller) before any horizontal motion it can see coming
 * and drops back once the motion has settled; both placements put the cell at the same spot.
 */
export function createStickyTitleManager() {
  /**
   * `turn`: the words of a programme on now start at the now line while more than this many px of it
   * are left (see `wordsBox`). `pad`: what of the title's box is not text.
   */
  type Cell = { el: HTMLElement; left: number; width: number; pad: number; gap: number; turn: number | null };
  type Row = { cells: Cell[]; sticky: Cell[]; capped: Cell | null };
  const pins = new Set<HTMLElement>();
  let moving = false;
  let pinX = 0;
  let clock = 0;
  const place = (el: HTMLElement) => {
    const value = moving ? '' : `${pinX}px`;
    if (el.style.insetInlineStart !== value) el.style.insetInlineStart = value;
  };
  // A wheel notch may cross a nearby programme boundary before the next frame runs.
  const primePx = 160;
  // A narrower cell cannot show a useful title at the clipped viewport edge.
  // Sticky positioning on hundreds of such cells makes WebKit's scroll paint costly.
  const minStickyWidth = 64;
  const rows = new Map<HTMLElement, Row>();
  // A sticky title cannot pass its cell's end, so with only a sliver of the cell left it slid
  // back under the channel column and lost its first letters ("nside the NBA"). At rest the
  // cut title is narrowed to the part of its cell that shows (its own truncation adds the
  // ellipsis) and hidden when that is too narrow to read, which leaves a plain block. Its picture
  // goes first (data-tight). While moving, the title is left alone (no style write per frame).
  // A ruler label carries the range of starts the time tag covers (data-cover-from/-to); stuck
  // at the edge it starts at the scroll position, so it is hidden there by that range, and
  // shown otherwise even where its slot line would be covered (its data-covered class).
  const setCap = (cell: Cell, scroll: number) => {
    const { el, left, width, pad, gap, turn } = cell;
    const to = left + width - gap;
    const from = turn !== null && left + width - clock > turn ? Math.max(left, clock) : left;
    const full = to - from;
    const room = Math.floor(to - Math.max(from, scroll));
    const max = `${Math.max(0, room)}px`;
    const { coverFrom, coverTo, thumb } = el.dataset;
    const ruler = coverTo !== undefined;
    const covered = ruler && scroll > Number(coverFrom) && scroll < Number(coverTo);
    const visibility = covered || room - pad < Math.min(CELL_TEXT_MIN_PX, full - pad) ? 'hidden' : ruler && el.dataset.covered !== undefined ? 'visible' : '';
    if (el.style.maxWidth !== max) el.style.maxWidth = max;
    if (el.style.visibility !== visibility) el.style.visibility = visibility;
    const tight = thumb !== undefined && room < Number(thumb);
    if ((el.dataset.tight !== undefined) !== tight) {
      if (tight) el.dataset.tight = '';
      else delete el.dataset.tight;
    }
  };
  const clearCap = ({ el }: Cell) => {
    if (el.style.maxWidth) el.style.maxWidth = '';
    if (el.style.visibility) el.style.visibility = '';
    if (el.dataset.tight !== undefined) delete el.dataset.tight;
  };
  const updateRow = (row: Row, scroll: number) => {
    // Programme cells are in time order and do not overlap. Find the first one whose
    // end reaches the visible edge, then prime its immediate neighbours too.
    let lo = 0;
    let hi = row.cells.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const cell = row.cells[mid]!;
      if (cell.left + cell.width <= scroll) lo = mid + 1;
      else hi = mid;
    }
    const covering = lo < row.cells.length && row.cells[lo]!.left <= scroll;
    const edge = covering ? row.cells[lo]! : null;
    const cap = moving ? null : edge;
    if (row.capped && row.capped !== cap) clearCap(row.capped);
    if (cap) setCap(cap, scroll);
    row.capped = cap;
    // At rest only the title the edge cuts sticks: the page turns motion on (and with it the
    // neighbours) before a sideways move it can see coming, so a primed title would only be
    // one more composited layer for every frame of a vertical scroll.
    const next = !moving ? (edge ? [edge] : []) : row.cells
      .slice(Math.max(0, lo - 1), Math.min(row.cells.length, lo + 2))
      .filter((cell) => {
        // A neighbouring programme can live in another time group. Prime it as far
        // as its own width, while short offscreen cells keep only a wheel-step margin.
        const reach = Math.max(primePx, cell.width);
        return covering || (cell.left <= scroll + reach && cell.left + cell.width >= scroll - reach);
      });
    if (row.sticky.length === next.length && row.sticky.every((cell, i) => cell === next[i])) return;
    for (const cell of row.sticky) if (!next.includes(cell)) cell.el.classList.remove('sticky');
    for (const cell of next) if (!row.sticky.includes(cell)) cell.el.classList.add('sticky');
    row.sticky = next;
  };
  return {
    register(row: HTMLElement, scroll: number) {
      const cells = Array.from(row.querySelectorAll<HTMLElement>('[data-pad-left]'), (el): Cell => {
        const ruler = el.dataset.coverTo !== undefined;
        return {
          el,
          left: Number(el.dataset.padLeft),
          width: Number(el.dataset.padWidth),
          pad: ruler ? 2 : CELL_PAD_PX,
          gap: ruler ? 0 : CELL_GAP_PX,
          turn: el.dataset.turn === undefined ? null : Number(el.dataset.turn),
        };
      }).filter((cell) => cell.width >= minStickyWidth);
      if (cells.length === 0) return () => {};
      const entry: Row = { cells, sticky: [], capped: null };
      rows.set(row, entry);
      updateRow(entry, scroll);
      return () => {
        // Only the current registration owns its titles; a re-registration replaces it.
        if (rows.get(row) !== entry) return;
        rows.delete(row);
        for (const cell of entry.sticky) cell.el.classList.remove('sticky');
        if (entry.capped) clearCap(entry.capped);
      };
    },
    update(scroll: number) {
      for (const row of rows.values()) updateRow(row, scroll);
      if (!moving && scroll !== pinX) {
        pinX = scroll;
        for (const el of pins) place(el);
      }
    },
    /** The clock has moved on: `now` in px from the origin, with the track at `scroll`. */
    setClock(now: number, scroll: number) {
      if (now === clock) return;
      clock = now;
      for (const row of rows.values()) updateRow(row, scroll);
    },
    /** Places a pinned cell at the current scroll position until it unmounts. */
    pin(el: HTMLElement) {
      pins.add(el);
      place(el);
      return () => {
        pins.delete(el);
      };
    },
    /** Sticky pins while moving; offset pins at `scroll` once the motion has settled. */
    setMoving(next: boolean, scroll: number) {
      if (next === moving && (next || scroll === pinX)) return;
      moving = next;
      pinX = scroll;
      for (const el of pins) place(el);
      for (const row of rows.values()) updateRow(row, scroll);
    },
    get moving() {
      return moving;
    },
  };
}

/** The row's UI strings are translated once by the page. */
export interface GuideRowLabels {
  onNow: string;
  archive: string;
  /** "playing", after a name in the text for screen readers. */
  playingNow: string;
  /** "Playing", under the name of the channel that plays. */
  playing: string;
  noGuideShort: string;
  playChannel(name: string): string;
}

/** What a row does with its cells; one stable object for every row. */
export interface GuideRowHandlers {
  play(channel: Channel): void;
  /**
   * A press on a programme, or on the band of a channel with no guide (`program` undefined).
   * `again`: it was the chosen one before this press.
   */
  press(row: number, channel: Channel, program: EpgProgram | undefined, again: boolean): void;
  /** The keyboard came to a programme, or to the cell of a channel with none. */
  focusCell(row: number, channel: Channel, program: EpgProgram | undefined): void;
  menu(channel: Channel, x: number, y: number, program?: EpgProgram): void;
  /** Tracks the few programme titles that should stick at the visible edge. */
  trackTitles(row: HTMLElement): () => void;
  /** Keeps the channel cell at the visible edge (see `createStickyTitleManager`). */
  pin?(cell: HTMLElement): () => void;
  /** The pointer goes down on a cell, before its click: what the click shows can be fetched ahead. */
  aim(channel: Channel, program: EpgProgram): void;
  /** The pointer is over a cell (undefined: it left the row): the quick action follows it. */
  hover(row: number, channel: Channel, program: EpgProgram | undefined, cell?: HTMLElement): void;
  /** Populates far-offscreen time groups without one large synchronous DOM insertion. */
  hydration?: GuideHydrator;
}

export interface GuideRowProps {
  index: number;
  /** px from the top of the grid content (the header included). */
  top: number;
  height: number;
  channel: Channel | undefined;
  /** Display-time programmes; undefined while loading, [] when the guide has none. */
  programs: EpgProgram[] | undefined;
  /**
   * The time the cells are laid out from. Native scrolling does not change this prop.
   */
  origin: number;
  /** Only mount programme cells close to this visible-time window. */
  renderWindow?: GuideRenderWindow;
  now: number;
  pxPerMin: number;
  channelCol: number;
  /** The channel's logo, in px. */
  logoSize: number;
  compact: boolean;
  rtl: boolean;
  kind: SourceKind | undefined;
  highlighted: boolean;
  /** The channel playing in the app (LG-01): its channel cell says so. */
  playing: boolean;
  /** Start of the programme playing on this channel, if it is in the guide. */
  playingProgramStart?: string;
  /** The genre the guide is filtered to: cells of other genres step back (CB-GUIDE-GENRE). */
  genreFilter: Genre | null;
  /** Each genre's name in the UI language: a cell's accessible name ends with its genre. */
  genreNames: Record<Genre, string>;
  labels: GuideRowLabels;
  /**
   * The keyboard cursor, when it is on this row: the start of the programme it is on, or '' when
   * it is on none (the channel cell takes it). null when the cursor is on another row.
   */
  cursorStart: string | null;
  /**
   * What the page's top is about, when it is on this row: the start of the programme, or '' for the
   * channel itself. null when it is on another row.
   */
  chosenStart: string | null;
  lang: string;
  stripCountryPrefix: boolean;
  schedule: ScheduleIndex;
  handlers: GuideRowHandlers;
}

export const GuideRow = memo(function GuideRow({
  index,
  top,
  height,
  channel: ch,
  programs,
  origin,
  renderWindow,
  now,
  pxPerMin,
  channelCol,
  logoSize,
  compact,
  rtl,
  kind,
  highlighted,
  playing,
  playingProgramStart,
  genreFilter,
  genreNames,
  labels,
  cursorStart,
  chosenStart,
  lang,
  stripCountryPrefix,
  schedule,
  handlers,
}: GuideRowProps) {
  // LG-04: touch has no right click; a long press on the channel cell opens the same menu.
  // A provider's heading row ("#### SKY SPORTS ####") is no channel: a quiet caption with no
  // programmes, no play and no menu, as Live TV's list draws it.
  const heading = !!ch && isSeparatorName(ch.name);
  const longPress = useLongPress((x, y) => {
    if (ch && !heading) handlers.menu(ch, x, y);
  });
  // And on a programme: the same menu with that programme, as a right click on the cell gives.
  const cellPress = useLongPress((x, y) => {
    if (!ch) return;
    const cell = document.elementFromPoint(x, y)?.closest<HTMLElement>('button[data-start]');
    handlers.menu(ch, x, y, cell ? programs?.find((p) => p.start === cell.dataset.start) : undefined);
  });
  const chName = displayChannelName(ch?.name, stripCountryPrefix);
  // Screen readers hear the cleaned name ("ESPN HD (US)"); the tooltip keeps the provider's.
  const srName = plainChannelName(ch?.name, stripCountryPrefix);
  // Catch-up remains in the accessible name and tooltip.
  const archive = !!ch && hasUsableArchive(ch, kind);
  const channelKey = ch ? `${ch.ref.sourceId}|${ch.ref.contentType}|${ch.ref.itemId}` : null;
  const bandChosen = useRef(false);

  // Cells sit at their true times, from the row's first programme (or the origin, if later): one
  // that began before the window is clipped by the track, and its text sticks at the visible edge.
  const { from, chunks } = useMemo(() => {
    let from = origin;
    for (const p of programs ?? []) {
      const s = ms(p.start);
      if (s < from) from = s;
    }
    const blocks = programs?.length ? layoutBlocks(programs, from, Infinity, pxPerMin, now) : [];
    return { from, chunks: programmeChunks(blocks) };
  }, [programs, origin, pxPerMin, now]);
  /** px from the origin to `from` (0 or less): where the row's cell layer starts. */
  const base = ((from - origin) / MINUTE) * pxPerMin;
  const layer = `${base}px`;
  const renderLeft = renderWindow ? (renderWindow[0] - origin) / MINUTE * pxPerMin : Number.NEGATIVE_INFINITY;
  const renderRight = renderWindow ? (renderWindow[1] - origin) / MINUTE * pxPerMin : Number.POSITIVE_INFINITY;
  const headerRef = useRef<HTMLDivElement>(null);
  const pin = handlers.pin;
  useLayoutEffect(() => (pin && headerRef.current ? pin(headerRef.current) : undefined), [pin]);
  const noGuide = !!programs && programs.length === 0;
  return (
    <div
      role="row"
      aria-rowindex={index + 2}
      // A fixed-size clipped box keeps its layout to itself like layout containment did, without
      // being a stacking context: the rows' sticky titles and channel cells then paint after all
      // of the rows' cells, which the compositor keeps in one layer instead of one per row and
      // title. The clip margin keeps a cell's focus ring as it was drawn.
      className="absolute start-0 flex"
      style={{ top, height, width: 'var(--grid-total-width)', contain: 'size style', overflow: 'clip', overflowClipMargin: '4px' }}
      // Right click anywhere on the row (its channel cell or a programme): the channel's menu.
      onContextMenu={(e: MouseEvent) => {
        if (!ch) return;
        e.preventDefault();
        if (heading) return;
        // Keep the programme under the pointer when the context menu is opened from a cell. The
        // row itself still opens the channel menu, while a programme can resolve its archive URL.
        const cell = e.target instanceof Element ? e.target.closest<HTMLButtonElement>('button[data-start]') : null;
        const program = cell ? programs?.find((p) => p.start === cell.dataset.start) : undefined;
        handlers.menu(ch, e.clientX, e.clientY, program);
      }}
    >
      <div
        ref={headerRef}
        role="rowheader"
        // Pinned at the visible edge: an offset box at rest, native sticky while moving. Solid, with
        // the page's margin inside it, so the programmes pass under it.
        className="relative start-0 z-10 bg-deep room-wash select-none [-webkit-touch-callout:none] in-data-[guide-moving]:sticky"
        style={{ width: channelCol }}
        {...longPress}
      >
        {ch && heading ? (
          // A heading's caption may run on past the column over its empty track.
          <span data-testid="guide-separator" dir="auto" className="flex h-full items-end ps-(--page-gutter) pb-2 text-ui font-semibold whitespace-nowrap text-fg-muted">
            {separatorLabel(ch.name)}
          </span>
        ) : ch ? (
          <button
            type="button"
            data-channel-row={index}
            data-highlighted={highlighted ? '' : undefined}
            tabIndex={cursorStart !== null && noGuide ? 0 : -1}
            onClick={() => handlers.play(ch)}
            onFocus={() => {
              if (noGuide) handlers.focusCell(index, ch, undefined);
            }}
            title={archive ? `${labels.playChannel(chName)}\n${labels.archive}` : labels.playChannel(chName)}
            aria-current={playing ? 'true' : undefined}
            data-playing={playing ? '' : undefined}
            data-compact={compact ? '' : undefined}
            className={cn(
              'group/channel relative flex size-full items-center gap-3 ps-(--page-gutter) text-start focus-visible:-outline-offset-4',
              compact ? 'pe-2' : 'pe-3',
              // The row a search hit or a typed number moved to, marked for a moment.
              highlighted && 'bg-active',
            )}
          >
            <span className="relative flex min-w-0 shrink-0">
              <ChannelLogo
                src={ch.logoUrl}
                name={chName}
                size={logoSize}
                sourceId={ch.ref.sourceId}
                {...(compact
                  ? {
                      // Phones show the logo alone; the name is the button's label and tooltip. A
                      // channel with no logo shows its name instead: three "ES" monograms could not
                      // tell ESPN HD, ESPNU HD and ESPNews apart.
                      fallback: (
                        <span aria-hidden dir="auto" data-testid="guide-compact-name" className="line-clamp-3 w-14 text-2xs leading-tight font-medium break-words text-fg">
                          {splitPlaceTag(chName).name}
                        </span>
                      ),
                    }
                  : {})}
              />
              {/* What a press does, on the logo, once the pointer is on the cell. */}
              <span
                aria-hidden
                className="absolute inset-0 grid place-items-center rounded-md on-white opacity-0 group-hover/channel:opacity-100 group-focus-visible/channel:opacity-100 motion-safe:transition-opacity motion-safe:duration-(--duration-fast)"
              >
                <Play size={18} className="fill-current" />
              </span>
            </span>
            {compact ? (
              <span className="sr-only">{playing ? `${srName}, ${labels.playingNow}` : srName}</span>
            ) : (
              <span className="min-w-0 flex-1">
                {/* Named as Live TV's list names it: the country tag after the name, quiet, so a
                    narrow column cuts the tag, not what tells ESPN2 from ESPNU. Two lines: the row
                    has room for them, and an event channel's matchup comes after its number. */}
                <ChannelName
                  name={ch.name}
                  strip={stripCountryPrefix}
                  twoLines
                  srName={srName}
                  className="block text-ui leading-[1.1875rem] font-semibold text-match-parent text-fg underline-offset-[0.2em] group-hover/channel:underline"
                />
                <span className="block truncate text-caption leading-5 text-fg-subtle tabular" data-testid={playing ? 'guide-playing-mark' : undefined}>
                  {playing ? labels.playing : (ch.number ?? '')}
                </span>
              </span>
            )}
            {archive ? (
              <span className="sr-only" data-testid="guide-archive-mark">
                , {labels.archive}
              </span>
            ) : null}
          </button>
        ) : (
          <div className="flex h-full items-center gap-3 ps-(--page-gutter) pe-3">
            <Skeleton className="size-10 shrink-0 rounded-md" />
            {compact ? null : <Skeleton className="h-3.5 flex-1" />}
          </div>
        )}
      </div>
      {/* Clips the cells outside the window without becoming a scroll container, so the cell text
          still sticks to the grid's own scroll. */}
      <div role="gridcell" className="relative overflow-x-clip" style={{ width: 'var(--grid-track-width)' }}>
        {heading ? null : programs === undefined ? (
          // Guide data still on its way: a cell-shaped skeleton, like the channel column's, so a row
          // that waits after a fast fling does not read as an empty guide (L4-live-3).
          <div data-testid="row-guide-pending" className="absolute inset-x-0 inset-y-0.75 flex items-center rounded-md bg-fg/5" aria-hidden>
            <span className="sticky flex w-44 max-w-[60%] flex-col gap-2 px-3" style={{ insetInlineStart: channelCol }}>
              <Skeleton className="h-3" />
              <Skeleton className="h-2.5 w-3/5 opacity-70" />
            </span>
          </div>
        ) : programs.length === 0 ? (
          // One flat, quiet band: a wall of dashed boxes read as a broken guide (LG-10). A press
          // chooses the channel; the keyboard has its channel cell for that.
          <button
            type="button"
            tabIndex={-1}
            data-testid="no-guide-band"
            data-chosen={chosenStart !== null ? '' : undefined}
            onPointerDown={() => {
              bandChosen.current = chosenStart !== null;
            }}
            onClick={(e) => {
              if (ch) handlers.press(index, ch, undefined, e.detail === 0 ? chosenStart !== null : bandChosen.current);
            }}
            className={cn('absolute inset-x-0 inset-y-0.75 flex items-center overflow-clip rounded-md text-start', chosenStart !== null ? 'on-pale' : 'bg-fg/5 text-fg-muted hover:bg-fg/12')}
          >
            {/* Sticks just past the channel column, so a grid scrolled to now still shows it, and runs
                across the now line as the words of a cell do. */}
            <span
              data-testid="no-guide-label"
              className={cn('sticky z-[3] px-3 text-ui font-medium', chosenStart === null && cn(LINE_BREAK, '[--cell:color-mix(in_srgb,var(--color-fg)_5%,var(--color-deep))]'))}
              style={{ insetInlineStart: channelCol }}
            >
              {labels.noGuideShort}
            </span>
          </button>
        ) : (
          <div
            data-testid="cell-layer"
            className="absolute inset-y-0 select-none [-webkit-touch-callout:none]"
            style={rtl ? { right: layer } : { left: layer }}
            onMouseLeave={() => {
              if (ch) handlers.hover(index, ch, undefined);
            }}
            {...cellPress}
          >
            {chunks.filter((chunk) => {
              const left = base + chunk.left;
              const right = left + chunk.width;
              return left < renderRight && right > renderLeft;
            }).map((chunk) => (
              <GuideProgrammeChunk
                key={`${channelKey}:${chunk.key}`}
                chunk={chunk}
                base={base}
                index={index}
                height={height}
                channelCol={channelCol}
                channel={ch}
                kind={kind}
                now={now}
                lang={lang}
                genreFilter={genreFilter}
                genreNames={genreNames}
                labels={labels}
                playingProgramStart={chunk.blocks.some((b) => b.program.start === playingProgramStart) ? playingProgramStart : undefined}
                cursorStart={chunk.blocks.some((b) => b.program.start === cursorStart) ? cursorStart : null}
                chosenStart={chunk.blocks.some((b) => b.program.start === chosenStart) ? chosenStart : null}
                rtl={rtl}
                schedule={schedule}
                handlers={handlers}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}, sameRow);

/**
 * GuideRow's memo test. The page's clock ticks every 30 s; a tick re-renders the row (layout and
 * every cell's labels, LV-8) only when it moves one of its programmes between past, now and
 * future, or in or out of the catch-up window. Every other prop compares by identity.
 */
function sameRow(prev: GuideRowProps, next: GuideRowProps): boolean {
  for (const k of Object.keys(next) as (keyof GuideRowProps)[]) {
    if (k !== 'now' && prev[k] !== next[k]) return false;
  }
  if (prev.now === next.now) return true;
  const ch = next.channel;
  for (const p of next.programs ?? []) {
    if (programWhen(p, prev.now) !== programWhen(p, next.now)) return false;
    if (ch && canCatchUp(p, ch, next.kind, prev.now) !== canCatchUp(p, ch, next.kind, next.now)) return false;
  }
  return true;
}

type ProgrammeChunkProps = Pick<GuideRowProps,
  'index' | 'height' | 'channelCol' | 'channel' | 'kind' | 'now' | 'lang' | 'genreFilter' | 'genreNames' |
  'labels' | 'playingProgramStart' | 'cursorStart' | 'chosenStart' | 'rtl' | 'schedule' | 'handlers'> & {
  chunk: ProgrammeChunk;
  base: number;
};

/** Words need this much of a programme on now after the line, in rows, to start there. */
const WORDS_ROWS = 1.6;
/** A programme's picture shows in a cell with this much room, in rows. */
export const THUMB_ROWS = 3.6;
/** Letters with an edge in the colour of what they stand on (`--cell`), which hides the now line behind them. */
const LINE_BREAK =
  '[text-shadow:.125rem_0_.0625rem_var(--cell),-.125rem_0_.0625rem_var(--cell),0_.125rem_.125rem_var(--cell),0_-.125rem_.125rem_var(--cell),0_0_.25rem_var(--cell)]';
/** Under this width, in px, no text fits: a clean narrow block rather than a lone ellipsis. */
const TINY_PX = 40;

/**
 * Where the words of a programme on now start, as a style: at the now line while more than `turn` px
 * of it are left, and at its own start once it is nearly over, when no title would fit after the line.
 * The clock alone moves it (`updateGuideClock`). `left` and `right` are the programme's edges in px
 * from the origin.
 */
function wordsBox(left: number, right: number, turn: number): CSSProperties {
  const now = `var(${GRID_NOW_VAR}, 0px)`;
  return { insetInlineStart: `clamp(0px, calc((${right - turn}px - ${now}) * 1000), calc(${now} - ${left}px))` };
}

/** A programme's picture before its title. Gone when it does not load, and where its cell gets short of room. */
const CellThumb = memo(function CellThumb({ src, sourceId, until }: { src: string; sourceId: string | undefined; until: number | undefined }) {
  const image = useImageChain([src], sourceId, 76);
  const url = image.url;
  const gate = useCallback((el: HTMLImageElement | null) => (el && url ? gateImage(el, url) : undefined), [url]);
  const [loaded, setLoaded] = useState<string>();
  if (!url) return null;
  // On a programme on now the room gets less by the minute: the clock closes the picture's box.
  const room = until === undefined ? undefined : `calc((${until}px - var(${GRID_NOW_VAR}, 0px)) * 1000)`;
  return (
    <span
      aria-hidden
      data-testid="cell-thumb"
      className="me-3 block aspect-video w-19 shrink-0 overflow-hidden rounded-xs bg-hover in-data-tight:hidden"
      style={room ? { width: `clamp(0px, ${room}, 4.75rem)`, marginInlineEnd: `clamp(0px, ${room}, 0.75rem)` } : undefined}
    >
      <img
        key={url}
        ref={gate}
        alt=""
        loading="lazy"
        decoding="async"
        fetchPriority="low"
        referrerPolicy="no-referrer"
        draggable={false}
        onError={image.onError}
        onLoad={() => setLoaded(url)}
        className={cn('size-full object-cover motion-safe:transition-opacity motion-safe:duration-(--duration-base)', loaded !== url && 'opacity-0')}
      />
    </span>
  );
});

/** Buffer edges mount independently; the overlapping hours do not rebuild their cell trees. */
const GuideProgrammeChunk = memo(function GuideProgrammeChunk({
  chunk, base, index, height, channelCol, channel: ch, kind, now, lang, genreFilter, genreNames, labels,
  playingProgramStart, cursorStart, chosenStart, rtl, schedule, handlers,
}: ProgrammeChunkProps) {
  const { onNow, playingNow } = labels;
  const ref = useRef<HTMLDivElement>(null);
  const hydration = handlers.hydration;
  const left = base + chunk.left;
  const right = left + chunk.width;
  const [ready, setReady] = useState(() => !hydration || cursorStart !== null || hydration.isVisible({ left, right, row: index }));
  // A keyboard target must exist in this commit: the page's focus effect runs before a
  // child-only ready update could make it visible, and would otherwise remain pending.
  const renderReady = ready || cursorStart !== null || !hydration;
  const granted = useRef<HydrationTicket | null>(null);
  useLayoutEffect(() => {
    if (ready) return;
    if (!hydration || cursorStart !== null) {
      setReady(true);
      return;
    }
    const ticket = hydration.enqueue({ left, right, row: index }, (grant) => {
      granted.current = grant;
      setReady(true);
    });
    return () => {
      // The granted group releases the global budget only after its DOM has committed.
      if (granted.current !== ticket) ticket.cancel();
    };
  }, [ready, hydration, cursorStart, left, right, index]);
  useLayoutEffect(() => () => granted.current?.cancel(), []);
  useLayoutEffect(() => {
    if (!renderReady || !ref.current) return;
    const unregister = handlers.trackTitles(ref.current);
    granted.current?.committed();
    granted.current = null;
    return unregister;
  });
  /** The programme that was the chosen one as the press began: the press itself moves the focus, which chooses. */
  const pressed = useRef<string | null>(null);
  return (
    <div
      ref={ref}
      data-programme-chunk={chunk.key}
      className="absolute"
      // Reserve the entire group's bounds before its cells hydrate; the row's clip keeps later
      // insertions from changing the track's overflow. Exactly the group's size and no paint
      // or layout containment: either made the group a stacking context, so each sticky title
      // split the row's cells into separate composited layers, and the group's clip had to
      // overhang its neighbours by the focus ring's width, which made them overlap too.
      style={{ ...inlineStart(chunk.left, rtl), width: chunk.width, top: 0, bottom: 0, contain: 'size style' }}
    >
      {renderReady && chunk.blocks.map((b) => {
        const p = b.program;
        const catchupOk = ch ? canCatchUp(p, ch, kind, now) : false;
        const range = formatRange(p, lang);
        const genre = genreOf(p.category);
        const chosen = p.start === chosenStart;
        // Filtered to a genre: the others step back to a faint box with quiet text.
        const muted = !!genreFilter && genre !== genreFilter && !chosen;
        const isPlaying = p.start === playingProgramStart;
        const airing = b.when === 'now';
        const past = b.when === 'past';
        const start = base + b.left;
        const end = start + b.width;
        // While it is on, its words have what is left of it (`wordsBox`).
        const turn = airing ? WORDS_ROWS * height : undefined;
        const rest = airing ? (b.width * (ms(p.end) - now)) / (ms(p.end) - ms(p.start)) : b.width;
        const thumb = !past && !muted && p.icon && rest > THUMB_ROWS * height ? THUMB_ROWS * height : undefined;
        const words = b.width < TINY_PX ? null : (
          // Only titles near the visible edge receive the sticky class. The browser moves those
          // titles with native scrolling, and the cell clips them at its end. A sticky title paints
          // above every cell (z-index), so the cells between two titles do not need a composited
          // layer of their own.
          <span
            data-testid="cell-text"
            className="flex w-max max-w-full items-center px-3 [&.sticky]:z-[1]"
            style={{ insetInlineStart: channelCol }}
            data-pad-left={start}
            data-pad-width={b.width}
            data-turn={turn}
            data-thumb={thumb}
          >
            {thumb !== undefined ? <CellThumb src={p.icon!} sourceId={ch?.ref.sourceId} until={airing ? end - thumb : undefined} /> : null}
            <span className="min-w-0">
              <span className={cn('flex items-center gap-1.5 text-ui leading-5', past || muted ? 'font-medium' : 'font-semibold')}>
                {/* What plays from the archive; the channel's own cell says so when it plays live. */}
                {past && isPlaying ? <AudioLines aria-hidden size={14} className="shrink-0" /> : past && catchupOk ? <History aria-hidden size={14} className="shrink-0" /> : null}
                {/* recording: */}
                <ScheduleMarkView index={schedule} channelRef={ch?.ref} program={p} />
                <span dir="auto" className="truncate text-match-parent">
                  {p.title}
                </span>
              </span>
              {/* The times, and the guide's own word for the kind of programme where it fits whole:
                  what wraps is cut off with its line. */}
              <span className={cn('flex h-5 flex-wrap gap-x-1.5 overflow-hidden text-caption leading-5 tabular', past || muted ? 'text-fg-subtle' : 'text-fg-muted')}>
                <span className="max-w-full truncate">{range}</span>
                {p.category ? (
                  // The dot belongs to the line, the word reads its own way.
                  <span className="flex max-w-full before:me-1.5 before:content-['·']">
                    <span dir="auto" className="truncate">
                      {p.category}
                    </span>
                  </span>
                ) : null}
              </span>
            </span>
          </span>
        );
        return (
          <button
            key={p.start}
            type="button"
            data-cell-row={index}
            data-start={p.start}
            data-when={b.when}
            data-chosen={chosen ? '' : undefined}
            data-playing={isPlaying ? '' : undefined}
            aria-current={isPlaying ? 'true' : undefined}
            tabIndex={cursorStart === p.start ? 0 : -1}
            // The genre too: the filter dims cells, which a screen reader does not see.
            aria-label={`${p.title}, ${range}${airing ? `, ${onNow}` : ''}${isPlaying ? `, ${playingNow}` : ''}${genre ? `, ${genreNames[genre]}` : ''}`}
            // The full title on hover: a narrow or clipped cell truncates it (L3-visual-12).
            title={p.title}
            onPointerDown={() => {
              pressed.current = chosenStart;
              if (ch) handlers.aim(ch, p);
            }}
            onClick={(e) => {
              // The keyboard's press has no pointer before it (`detail` 0).
              if (ch) handlers.press(index, ch, p, (e.detail === 0 ? chosenStart : pressed.current) === p.start);
            }}
            onFocus={() => {
              if (ch) handlers.focusCell(index, ch, p);
            }}
            onMouseEnter={(e) => {
              if (ch) handlers.hover(index, ch, p, e.currentTarget);
            }}
            data-genre={genre ?? undefined}
            className={cn(
              // Clip shifted labels at the programme boundary without creating a scroll container.
              'absolute inset-y-0.75 flex items-center overflow-clip rounded-md text-start focus-visible:shadow-none focus-visible:-outline-offset-3 focus-visible:outline-fg',
              'motion-safe:transition-[background-color,scale] motion-safe:duration-(--duration-fast) motion-safe:active:scale-[0.985]',
              // What is on now is the lightest and what is over the faintest; the one the page's top
              // is about is the pale one. `data-over`: the pointer is on its quick action.
              chosen
                ? 'on-pale'
                : cn(
                    'hover:bg-fg/26 data-over:bg-fg/26',
                    muted ? 'bg-fg/4 text-fg-subtle' : airing ? 'bg-fg/17' : past ? 'bg-fg/5 text-fg-muted' : 'bg-fg/9',
                  ),
            )}
            style={{ ...inlineStart(b.left - chunk.left, rtl), width: Math.max(2, b.width - CELL_GAP_PX) }}
          >
            {/* The aired part of the airing programme, a shade apart, so the time left reads
                without the ruler. The clock moves it. */}
            {airing && !muted ? (
              <span
                aria-hidden
                data-testid="cell-elapsed"
                data-guide-clock=""
                className="absolute inset-y-0 start-0 bg-fg/8"
                style={{ width: `max(0px, calc(var(${GRID_NOW_VAR}, 0px) - ${start}px))` }}
              />
            ) : null}
            {words && turn !== undefined ? (
              // Over the now line, which stops short of the letters where they cross it.
              <span
                data-testid="cell-words"
                data-guide-clock=""
                className={cn(
                  'absolute inset-y-0 end-0 z-[3] flex items-center',
                  !chosen && cn(LINE_BREAK, muted ? '[--cell:color-mix(in_srgb,var(--color-fg)_4%,var(--color-deep))]' : '[--cell:color-mix(in_srgb,var(--color-fg)_23%,var(--color-deep))]'),
                )}
                style={wordsBox(start, end, turn)}
              >
                {words}
              </span>
            ) : (
              words
            )}
          </button>
        );
      })}
    </div>
  );
}, sameChunk);

function sameChunk(prev: ProgrammeChunkProps, next: ProgrammeChunkProps): boolean {
  for (const key of Object.keys(next) as (keyof ProgrammeChunkProps)[]) {
    if (key !== 'chunk' && key !== 'now' && key !== 'schedule' && prev[key] !== next[key]) return false;
  }
  if (!sameProgrammeChunk(prev.chunk, next.chunk)) return false;
  for (const { program } of next.chunk.blocks) {
    if (prev.now !== next.now && next.channel &&
      canCatchUp(program, next.channel, next.kind, prev.now) !== canCatchUp(program, next.channel, next.kind, next.now)) return false;
    if (prev.schedule !== next.schedule) {
      const before = markFor(prev.schedule, prev.channel?.ref, program);
      const after = markFor(next.schedule, next.channel?.ref, program);
      if (before.reminder !== after.reminder || before.recording !== after.recording) return false;
    }
  }
  return true;
}
