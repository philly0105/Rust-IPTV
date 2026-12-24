import { useCallback, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '../cn';
import { formatTime, positionReadout, pressKeepsFocus, SEEK_STEP, SEEK_STEP_LARGE } from '../format';
import type { TimeRange } from '../media';

export interface SeekBarProps {
  /** Window start (0 for VOD, seekable start for live DVR). */
  min: number;
  max: number;
  value: number;
  buffered: TimeRange[];
  /** Live streams mark the live edge at `max`. */
  live?: boolean;
  /** Seconds behind the live edge that still read as "Live" (see `LIVE_EDGE_SLACK`). */
  edgeSlack?: number;
  /** The track lies on the top edge of its box (the bottom strip), with the room to aim under it. */
  edge?: boolean;
  /** `step`: an arrow or Page key, one of a run the store coalesces (`pendingSeek`). */
  onSeek(seconds: number, step?: boolean): void;
  className?: string;
}

/** Half the width of the widest preview label ("1:02:03"), in px. */
const TIP_HALF = 36;

/** Centre of the preview label: under the pointer, but never past either end of the bar. */
export function clampTip(x: number, width: number): number {
  if (width <= TIP_HALF * 2) return width / 2;
  return Math.min(width - TIP_HALF, Math.max(TIP_HALF, x));
}

export interface ScrubOptions {
  min: number;
  max: number;
  value: number;
  /** The part that can be gone to, where it is less than the bar shows (a live rewind window). Default: all of it. */
  from?: number | undefined;
  to?: number | undefined;
  /** `step`: an arrow or Page key, one of a run the store coalesces (`pendingSeek`). */
  onSeek(seconds: number, step?: boolean): void;
}

/**
 * The pointer and the keys of a seek bar, whatever it looks like: a press previews the place it
 * holds, and letting go is one seek. Spread `props` on the slider; its box is the timeline.
 */
export function useScrub({ min, max, value, from = min, to = max, onSeek }: ScrubOptions) {
  const { t } = useTranslation('player');
  const trackRef = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const [hover, setHover] = useState<{ x: number; time: number } | null>(null);
  const span = Math.max(0.001, max - min);
  const shown = preview ?? value;
  const pct = (v: number): number => Math.min(100, Math.max(0, ((v - min) / span) * 100));
  const within = (v: number): number => Math.min(to, Math.max(from, v));

  const timeAt = useCallback(
    (clientX: number): { time: number; x: number } => {
      const rect = trackRef.current?.getBoundingClientRect();
      if (!rect || rect.width === 0) return { time: min, x: 0 };
      const x = Math.min(rect.width, Math.max(0, clientX - rect.left));
      return { time: min + (x / rect.width) * span, x };
    },
    [min, span],
  );

  const onPointerDown = (e: PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const at = timeAt(e.clientX);
    // Touch has no hover: the press itself shows the preview time.
    setHover(at);
    setPreview(within(at.time));
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>): void => {
    const at = timeAt(e.clientX);
    setHover(at);
    if (preview !== null) setPreview(within(at.time));
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>): void => {
    if (preview === null) return;
    e.currentTarget.releasePointerCapture(e.pointerId);
    const target = within(timeAt(e.clientX).time);
    setPreview(null);
    if (e.pointerType === 'touch') setHover(null);
    if (Number.isFinite(target)) onSeek(target);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const step = e.shiftKey ? SEEK_STEP_LARGE : SEEK_STEP;
    let next: number | null = null;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = value - step;
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = value + step;
    else if (e.key === 'PageDown') next = value - 60;
    else if (e.key === 'PageUp') next = value + 60;
    else if (e.key === 'Home') next = from;
    else if (e.key === 'End') next = to;
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    onSeek(within(next), e.key !== 'Home' && e.key !== 'End');
  };

  return {
    /** The place shown: the one held, else where playback is. */
    shown,
    span,
    pct,
    hover,
    scrubbing: preview !== null,
    /** Where the label over the pointer goes: inside the bar, so its ends never clip at the player's edge. */
    labelLeft: hover ? clampTip(hover.x, trackRef.current?.getBoundingClientRect().width ?? 0) : 0,
    props: {
      ref: trackRef,
      role: 'slider',
      tabIndex: 0,
      'aria-label': t('seek'),
      'aria-valuemin': Math.floor(min),
      'aria-valuemax': Math.floor(max),
      'aria-valuenow': Math.floor(shown),
      'data-scrubbing': preview !== null ? '' : undefined,
      // A press does not take the focus with it: Up and Down after it are the volume, not ten seconds more.
      onMouseDown: pressKeepsFocus,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel: () => setPreview(null),
      onPointerLeave: () => setHover(null),
      onKeyDown,
    },
  } as const;
}

/**
 * The labels over the bar. The time under the pointer is what the user reads while aiming, so it
 * is body size (PV-18), on paper as in the full window; how far back it reaches is a quiet plate.
 */
const SEEK_LABEL = 'pointer-events-none absolute bottom-7 rounded-control px-2.5 py-1 font-numeric text-body-sm font-semibold tabular-nums pointer-coarse:bottom-10';

/**
 * The seek bar (PL-BAR-HIERARCHY): a 4 px track that thickens under the pointer, the buffered
 * ranges, a lighter fill up to the time under the pointer with that time over it, the accent
 * played fill and a round thumb that shows on hover, focus and while scrubbing. Scrubbing previews
 * locally and commits one seek on release. Under a coarse pointer the hit area grows to 36 px
 * around the same track and the thumb to 16 px (PL-TOUCH-ERGONOMICS).
 */
export function SeekBar({ min, max, value, buffered, live, edgeSlack, edge = false, onSeek, className }: SeekBarProps) {
  const { t } = useTranslation('player');
  const { shown, span, pct, hover, scrubbing, labelLeft, props } = useScrub({ min, max, value, onSeek });
  return (
    <div
      {...props}
      aria-valuetext={positionReadout(t, { position: shown, duration: max, liveEnd: live ? max : undefined, edgeSlack })}
      // A finger gets the 44 px floor: the row is 34 px tall and the hit area reaches 10 px up over
      // the picture (not down, where the buttons are), so the bar and the row keep their size.
      className={cn(
        'group/seek relative flex cursor-pointer touch-none select-none',
        edge
          ? 'h-3.5 items-start'
          : 'h-6 items-center pointer-coarse:h-9 pointer-coarse:before:absolute pointer-coarse:before:inset-x-0 pointer-coarse:before:top-[calc(100%-44rem/15)] pointer-coarse:before:bottom-0',
        className,
      )}
    >
      <div
        className={cn(
          'relative w-full overflow-hidden bg-white/25 group-hover/seek:h-1.5 group-focus-visible/seek:h-1.5 group-data-[scrubbing]/seek:h-1.5 motion-safe:transition-[height] motion-safe:duration-(--duration-fast)',
          edge ? 'h-0.5' : 'h-1 rounded-full',
        )}
      >
        {live && buffered.length === 0 && (
          // Live rewind without buffered ranges (mpv's cache): everything up to the edge is cached.
          <div
            data-testid="rewind-cached"
            className="absolute inset-y-0 bg-white/30"
            style={{ left: `${pct(shown)}%`, width: `${Math.max(0, 100 - pct(shown))}%` }}
          />
        )}
        {buffered.map((r) => (
          <div
            key={`${r.start}-${r.end}`}
            className="absolute inset-y-0 bg-white/30"
            style={{ left: `${pct(r.start)}%`, width: `${Math.max(0, pct(r.end) - pct(r.start))}%` }}
          />
        ))}
        {/* Up to the time under the pointer, a step lighter than the buffered part, so the aimed span reads. */}
        {hover && !scrubbing && (
          <div aria-hidden data-testid="seek-hover-fill" className="absolute inset-y-0 left-0 bg-white/45" style={{ width: `${pct(hover.time)}%` }} />
        )}
        <div className="absolute inset-y-0 left-0 bg-accent-mark" style={{ width: `${pct(shown)}%` }} />
      </div>
      {/* The thumb: on hover, focus and while scrubbing. */}
      <div
        aria-hidden
        data-testid="seek-thumb"
        className={cn(
          'pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 scale-0 rounded-full bg-accent-mark shadow-[0_0_0_3px_rgb(0_0_0/0.25)] group-hover/seek:scale-100 group-focus-visible/seek:scale-100 group-data-[scrubbing]/seek:scale-100 motion-safe:transition-transform motion-safe:duration-(--duration-fast) pointer-coarse:size-4',
          edge ? 'top-[0.1875rem]' : 'top-1/2',
        )}
        style={{ left: `${pct(shown)}%` }}
      />
      {live && (
        <>
          <div aria-hidden className={cn('pointer-events-none absolute right-0 size-2 -translate-y-1/2 rounded-full bg-live', edge ? 'top-[0.1875rem]' : 'top-1/2')} />
          {/* How far back the rewind window reaches, at its start (shown with the thumb). */}
          <div
            aria-hidden
            data-testid="rewind-depth"
            className={cn(SEEK_LABEL, 'cine-plate left-0 text-fg-muted opacity-0 group-hover/seek:opacity-100 group-focus-visible/seek:opacity-100 motion-safe:transition-opacity')}
            style={{ opacity: hover && hover.x < 64 ? 0 : undefined }}
          >
            -{formatTime(span)}
          </div>
        </>
      )}
      {hover && (
        <div
          aria-hidden
          data-testid="seek-preview"
          data-mpv-overlay=""
          data-mpv-seek-preview=""
          className={cn(SEEK_LABEL, 'paper -translate-x-1/2')}
          style={{ left: labelLeft }}
        >
          {live ? `-${formatTime(Math.max(0, max - hover.time))}` : formatTime(hover.time)}
        </div>
      )}
    </div>
  );
}
