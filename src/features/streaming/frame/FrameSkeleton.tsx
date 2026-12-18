/**
 * The page area while a look loads for the first time: a bar, a banner and two rows of cards in
 * dim greys on black. Its colours are fixed, not the look's tokens: the look's CSS is what is
 * still on its way, and the app's own navy would flash between two black screens.
 *
 * The cards take the look's shapes once they are known: the first row is the Continue row (the
 * look's `continueCard`), the second a title row (its `card`). A look loaded earlier on this device
 * left its shapes behind, so a reload draws them before its chunk is back; a look never seen draws
 * posters. Card widths are the kit's own row widths, so the rows do not change height when the
 * real ones replace them.
 */

import type { CSSProperties } from 'react';

import type { ServiceId } from '@/api/types';
import { cn, useScaledPx } from '@/ui';

import type { ServiceLayout } from '../kit';

/** The two card shapes of a look. */
export type SkeletonCards = Pick<ServiceLayout, 'card' | 'continueCard'>;

type CardShape = ServiceLayout['card'];

/**
 * Card widths at 100 % scale in CSS px, desktop then phone: the kit's row widths. A test holds
 * them equal to the kit's, which this chunk does not import (it would pull the content parts in).
 */
export const SKELETON_CARD_WIDTHS: Record<CardShape, { wide: number; phone: number }> = {
  poster: { wide: 168, phone: 112 },
  landscape: { wide: 296, phone: 216 },
};
/** The kit's gap between cards at 100 % scale. */
export const SKELETON_CARD_GAP = 12;

const SHAPES_KEY = 'tsrust.streaming.cards.';

function isShape(value: string | undefined): value is CardShape {
  return value === 'poster' || value === 'landscape';
}

/** The card shapes a look left on this device, or null. */
export function readCardShapes(id: ServiceId): SkeletonCards | null {
  try {
    const [card, continueCard] = (localStorage.getItem(SHAPES_KEY + id) ?? '').split(',');
    return isShape(card) && isShape(continueCard) ? { card, continueCard } : null;
  } catch {
    return null;
  }
}

/** Keeps a loaded look's card shapes for the next cold start. */
export function rememberCardShapes(id: ServiceId, cards: SkeletonCards): void {
  try {
    const value = `${cards.card},${cards.continueCard}`;
    if (localStorage.getItem(SHAPES_KEY + id) !== value) localStorage.setItem(SHAPES_KEY + id, value);
  } catch {
    // Storage off or full: the next cold start draws posters.
  }
}

function Block({ className, style }: { className: string; style?: CSSProperties }) {
  return <div className={cn('rounded-md bg-[#161616] motion-safe:animate-pulse', className)} style={style} />;
}

function CardRow({ shape, phone }: { shape: CardShape; phone: boolean }) {
  const widths = SKELETON_CARD_WIDTHS[shape];
  const width = useScaledPx(phone ? widths.phone : widths.wide, true);
  const gap = useScaledPx(SKELETON_CARD_GAP, true);
  return (
    <div className="flex flex-col gap-3" data-skeleton-row={shape}>
      <Block className="h-4 w-44" />
      <div className="flex overflow-hidden" style={{ gap }}>
        {Array.from({ length: 8 }, (_, i) => (
          <Block key={i} className={cn('shrink-0', shape === 'landscape' ? 'aspect-video' : 'aspect-[2/3]')} style={{ width }} />
        ))}
      </div>
    </div>
  );
}

export interface FrameSkeletonProps {
  label: string;
  phone: boolean;
  /** The look's card shapes; posters when left out or null. */
  cards?: SkeletonCards | null;
}

export function FrameSkeleton({ label, phone, cards }: FrameSkeletonProps) {
  const rows: CardShape[] = [cards?.continueCard ?? 'poster', cards?.card ?? 'poster'];
  return (
    <div role="status" aria-label={label} aria-busy="true" data-streaming-skeleton="" className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#000000]">
      <div aria-hidden className="flex h-[calc(60rem/15)] shrink-0 items-center gap-6 px-(--page-gutter)">
        <Block className="h-5 w-24" />
        {!phone && (
          <>
            <Block className="h-3.5 w-14" />
            <Block className="h-3.5 w-14" />
            <Block className="h-3.5 w-14" />
          </>
        )}
        <div className="flex-1" />
        <Block className="h-8 w-8 rounded-full" />
      </div>
      <div aria-hidden className="flex min-h-0 flex-1 flex-col gap-8 px-(--page-gutter) pb-6">
        <Block className="aspect-[16/9] max-h-[52vh] w-full rounded-lg sm:aspect-[21/9]" />
        {rows.map((shape, row) => (
          <CardRow key={row} shape={shape} phone={phone} />
        ))}
      </div>
    </div>
  );
}
