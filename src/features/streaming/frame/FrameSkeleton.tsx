/**
 * The page area while a look loads for the first time: a bar over a banner and two rows of cards
 * in dim greys on black. Its colours are fixed, not the look's tokens: the look's CSS is what is
 * still on its way, and the app's own navy would flash between two black screens.
 *
 * The cards take the look's shapes once they are known: the first row is the Continue row (the
 * look's `continueCard`), the second a title row (its `card`). A look loaded earlier on this device
 * left its shapes behind (with its caption mode, gutter and banner height), so a reload draws them before its
 * chunk is back; a look never seen draws posters with captions on the app's page gutter.
 *
 * The geometry is the kit's: card widths and gap are the rows' own, each row has the kit's heading
 * line, heading gap, caption room and `--svc-row-space` after it, the banner is the kit's height
 * and runs under the bar as most looks' do, and everything sits on the look's gutter. So when the
 * look arrives the rows land where the skeleton drew them.
 */

import { X } from 'lucide-react';
import type { CSSProperties } from 'react';

import type { ServiceId } from '@/api/types';
import { cn, useScaledPx } from '@/ui';

import type { ServiceLayout } from '../kit';

/** What the skeleton knows of a look: its card shapes, and from a visit on this device, its caption mode and gutter. */
export type SkeletonCards = Pick<ServiceLayout, 'card' | 'continueCard'> & {
  caption?: ServiceLayout['caption'];
  /** The look's `--svc-gutter` as it declared it (`clamp(1rem, 4vw, 3.75rem)`). */
  gutter?: string;
  /** The look's `--svc-hero-height` as it declared it. */
  hero?: string;
};

type CardShape = ServiceLayout['card'];
type Caption = ServiceLayout['caption'];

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

/**
 * The kit's row rhythm (content.css), copied for the same reason: the heading line, the room from
 * the heading to the cards, the caption under a card that has one, the room after each row, and the
 * banner's height.
 */
export const SKELETON_ROW = {
  heading: 'calc(25rem / 15)',
  headingGap: '0.375rem',
  caption: 'calc(45rem / 15)',
  space: 'var(--svc-row-space, clamp(1.75rem, 1.25rem + 1vw, 2.5rem))',
  hero: 'var(--svc-hero-height, clamp(24rem, 52vw, min(44rem, 82vh)))',
} as const;

const SHAPES_KEY = 'tsrust.streaming.cards.';

function isShape(value: unknown): value is CardShape {
  return value === 'poster' || value === 'landscape';
}
function isCaption(value: unknown): value is Caption {
  return value === 'always' || value === 'hover' || value === 'none';
}
/** A length as a look writes it: lengths, numbers and the math functions, nothing else. */
function isLength(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 80 && /^[\d\s.,()+\-*/%a-z]+$/.test(value) && !/url|expression|var/i.test(value);
}

/** The shapes a look left on this device, or null. Reads the older `card,continueCard` form too. */
export function readCardShapes(id: ServiceId): SkeletonCards | null {
  try {
    const raw = localStorage.getItem(SHAPES_KEY + id) ?? '';
    if (raw.startsWith('{')) {
      const v = JSON.parse(raw) as Record<string, unknown>;
      if (!isShape(v.card) || !isShape(v.continueCard)) return null;
      const out: SkeletonCards = { card: v.card, continueCard: v.continueCard };
      if (isCaption(v.caption)) out.caption = v.caption;
      if (isLength(v.gutter)) out.gutter = v.gutter;
      if (isLength(v.hero)) out.hero = v.hero;
      return out;
    }
    const [card, continueCard] = raw.split(',');
    return isShape(card) && isShape(continueCard) ? { card, continueCard } : null;
  } catch {
    return null;
  }
}

/**
 * The look's gutter and banner height as declared on the document, once its stylesheet is in. A
 * look that keeps the kit's gutter has the app's page gutter there, already resolved for this
 * width, which is not worth keeping: the skeleton follows the page gutter by itself.
 */
function lookLengths(): Pick<SkeletonCards, 'gutter' | 'hero'> {
  const out: Pick<SkeletonCards, 'gutter' | 'hero'> = {};
  try {
    const css = getComputedStyle(document.documentElement);
    const gutter = css.getPropertyValue('--svc-gutter').trim();
    if (gutter !== css.getPropertyValue('--page-gutter').trim() && isLength(gutter)) out.gutter = gutter;
    const hero = css.getPropertyValue('--svc-hero-height').trim();
    if (isLength(hero)) out.hero = hero;
  } catch {
    // No styles to read: the skeleton keeps the kit's lengths.
  }
  return out;
}

/** Keeps a loaded look's shapes, caption mode and gutter for the next cold start. */
export function rememberCardShapes(id: ServiceId, layout: Pick<ServiceLayout, 'card' | 'continueCard'> & Partial<Pick<ServiceLayout, 'caption'>>): void {
  try {
    const kept: SkeletonCards = { card: layout.card, continueCard: layout.continueCard, ...lookLengths() };
    if (layout.caption) kept.caption = layout.caption;
    const value = JSON.stringify(kept);
    if (localStorage.getItem(SHAPES_KEY + id) !== value) localStorage.setItem(SHAPES_KEY + id, value);
  } catch {
    // Storage off or full: the next cold start draws posters.
  }
}

function Block({ className, style }: { className: string; style?: CSSProperties }) {
  return <div className={cn('rounded-md bg-[#161616] motion-safe:animate-pulse', className)} style={style} />;
}

function CardRow({ shape, caption, phone }: { shape: CardShape; caption: Caption; phone: boolean }) {
  const widths = SKELETON_CARD_WIDTHS[shape];
  const width = useScaledPx(phone ? widths.phone : widths.wide, true);
  const gap = useScaledPx(SKELETON_CARD_GAP, true);
  const captioned = caption !== 'none';
  return (
    <div className="flex flex-col" style={{ gap: SKELETON_ROW.headingGap, marginBlockEnd: SKELETON_ROW.space }} data-skeleton-row={shape} data-caption={caption}>
      <div className="flex items-center" style={{ height: SKELETON_ROW.heading }}>
        <Block className="h-4 w-44" />
      </div>
      <div className="flex overflow-hidden" style={{ gap }}>
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="flex shrink-0 flex-col" style={{ width }}>
            <Block className={shape === 'landscape' ? 'aspect-video' : 'aspect-[2/3]'} />
            {captioned && (
              <div className="flex flex-col justify-center gap-1.5" style={{ height: SKELETON_ROW.caption }}>
                <Block className="h-3 w-4/5" />
                <Block className="h-2.5 w-2/5" />
              </div>
            )}
          </div>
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
  /**
   * Leaves the takeover. The window is already the service's while its look loads (the rail is
   * gone), so a slow or stalled look must still show a way out, in the place the bar's Exit takes.
   */
  exit?: { label: string; onClick(): void };
}

export function FrameSkeleton({ label, phone, cards, exit }: FrameSkeletonProps) {
  const rows: CardShape[] = [cards?.continueCard ?? 'poster', cards?.card ?? 'poster'];
  const caption: Caption = cards?.caption ?? 'always';
  // The look's own gutter when this device has seen it, else the kit's default (the app's page gutter).
  const style = {
    '--skeleton-gutter': cards?.gutter ?? 'var(--svc-gutter, var(--page-gutter))',
    '--skeleton-hero': cards?.hero ?? SKELETON_ROW.hero,
  } as CSSProperties;
  return (
    <div data-streaming-skeleton="" className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[#000000]" style={style}>
      <div role="status" aria-label={label} aria-busy="true" className="flex min-h-0 flex-1 flex-col">
        <div aria-hidden data-skeleton-bar="" className="absolute inset-x-0 top-0 z-1 flex h-[calc(60rem/15)] items-center gap-6 px-(--skeleton-gutter)">
          <Block className="h-5 w-24 bg-[#262626]" />
          {!phone && (
            <>
              <Block className="h-3.5 w-14 bg-[#262626]" />
              <Block className="h-3.5 w-14 bg-[#262626]" />
              <Block className="h-3.5 w-14 bg-[#262626]" />
            </>
          )}
          <div className="flex-1" />
          {/* The real Exit stands here when there is one. */}
          {!exit && <Block className="h-8 w-8 rounded-full bg-[#262626]" />}
        </div>
        <div aria-hidden className="flex min-h-0 flex-1 flex-col">
          <Block className="w-full shrink-0 rounded-none bg-[#0d0d0d]" style={{ height: 'var(--skeleton-hero)' }} />
          <div className="px-(--skeleton-gutter)">
            {rows.map((shape, row) => (
              <CardRow key={row} shape={shape} caption={caption} phone={phone} />
            ))}
          </div>
        </div>
      </div>
      {exit && (
        // Outside the busy status, so it is announced as a control and not as part of the loading
        // message. Fixed greys on black like the rest of the skeleton; the ring is the focus token.
        <div className="absolute inset-x-0 top-0 z-2 flex h-[calc(60rem/15)] items-center justify-end px-(--skeleton-gutter) pointer-events-none">
          <button
            type="button"
            data-skeleton-exit=""
            onClick={exit.onClick}
            aria-label={exit.label}
            title={exit.label}
            className="pointer-events-auto inline-flex size-[calc(36rem/15)] items-center justify-center rounded-full text-[#f5f5f5] outline-offset-2 hover:bg-[#262626] focus-visible:outline-2 focus-visible:outline-focus active:bg-[#333333] pointer-coarse:size-[calc(44rem/15)]"
          >
            <X aria-hidden size={20} />
          </button>
        </div>
      )}
    </div>
  );
}
