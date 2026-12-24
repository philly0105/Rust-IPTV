import { memo, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { useUiScale } from '@/ui';

import { MINUTE } from '../lib/epgTime';
import { inlineStart } from '../lib/rtl';
import { GRID_SLOT_MIN, rulerLabelCoverRange } from './layout';

/** The time ruler over the grid: the channel column's corner and a label per 30-minute slot. */
export const GuideRuler = memo(function GuideRuler({
  height,
  slots,
  labels,
  start,
  channelCol,
  trackWidth,
  slotPx,
  corner: cornerText,
  nowLabel,
  nowX,
  rtl,
  trackTitles,
  pin,
}: {
  height: number;
  slots: readonly number[];
  labels: readonly string[];
  start: number;
  channelCol: number;
  trackWidth: number;
  /** Px per 30-minute slot at the zoom step. */
  slotPx: number;
  /** Whose channels these are, over their column, when there are several sources to tell apart. */
  corner?: string | undefined;
  /** The current time, when now is in the window: the now line's head in the ruler (LG-18). */
  nowLabel?: string | undefined;
  /** px from the track's inline start to now. */
  nowX: number;
  rtl: boolean;
  /** The row handlers' sticky-title tracking: only the labels at the visible edge stick. */
  trackTitles(row: HTMLElement): () => void;
  /** The row handlers' pin: the corner stays over the channel column. */
  pin(cell: HTMLElement): () => void;
}) {
  const { t } = useTranslation('live');
  const scale = useUiScale();
  const ruler = useRef<HTMLDivElement>(null);
  const corner = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => (corner.current ? pin(corner.current) : undefined), [pin]);
  // Re-registered as the time tag moves, so the tracker re-checks the edge label against it.
  useLayoutEffect(() => (ruler.current ? trackTitles(ruler.current) : undefined), [trackTitles, slots, start, slotPx, channelCol, nowLabel, nowX, scale]);
  return (
    <div ref={ruler} role="row" className="sticky top-0 z-20 bg-deep room-wash" style={{ height, width: channelCol + trackWidth }}>
      {nowLabel ? (
        // The head of the now line. Over the slot labels (it covers the one it lands on), under the
        // sticky corner (z-10) when the track is scrolled past now.
        <span
          aria-hidden
          data-testid="epg-now-pill"
          className="pointer-events-none absolute top-1 z-[6] -translate-x-1/2 rounded-control on-white px-2.5 text-caption leading-[1.625rem] font-semibold whitespace-nowrap tabular rtl:translate-x-1/2"
          style={inlineStart(channelCol + nowX, rtl)}
        >
          {nowLabel}
        </span>
      ) : null}
      <div
        ref={corner}
        role="columnheader"
        className="relative start-0 z-10 flex h-full items-center bg-deep room-wash ps-(--page-gutter) pe-3 text-caption text-fg-subtle in-data-[guide-moving]:sticky"
        style={{ width: channelCol }}
      >
        <span className="sr-only">{t('channels')}</span>
        {cornerText ? (
          <span dir="auto" title={cornerText} className="min-w-0 truncate max-sm:sr-only">
            {cornerText}
          </span>
        ) : null}
      </div>
      {/* Slot keys keep nearby ruler labels stable as the visible time changes. */}
      {slots.map((slot, i) => {
        // The time tag stands on the ruler: a label it would cover, even in part, steps aside.
        const slotX = ((slot - start) / (GRID_SLOT_MIN * MINUTE)) * slotPx;
        const cover = nowLabel ? rulerLabelCoverRange(nowX, nowLabel, labels[i] ?? '', scale) : null;
        const covered = !!cover && slotX > cover[0] && slotX < cover[1];
        return (
          <div role="columnheader" key={slot} data-slot={slot} className="absolute top-0 flex h-full items-center text-body-sm text-fg-muted tabular" style={{ ...inlineStart(channelCol + slotX, rtl), width: slotPx }}>
            {/* Sticky past the channel column: the slot the window starts in keeps its time in
                view while the column covers its start, so the left of the grid is never unlabelled.
                Only the labels at the visible edge get the sticky class (trackTitles), and they
                paint over the slots (z-index), so the ruler is a few layers rather than one per
                slot. The class and the inline visibility are the tracker's (it hides an edge label
                with no room, or one the tag covers where it sticks), so covered is an attribute
                with a static class: an inline visibility of '' falls back to it. */}
            <span
              className="ps-0.5 whitespace-nowrap data-covered:invisible [&.sticky]:z-[1]"
              style={{ insetInlineStart: channelCol }}
              data-testid="ruler-label"
              data-covered={covered || undefined}
              data-cover-from={cover?.[0]}
              data-cover-to={cover?.[1]}
              data-pad-left={slotX}
              data-pad-width={slotPx}
            >
              {labels[i]}
            </span>
          </div>
        );
      })}
    </div>
  );
});
