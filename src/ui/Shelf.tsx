import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { IconButton } from './Button';
import { motionOff } from './motion';

/**
 * Where a step along a shelf ends: whole cards on, most of what shows, so the last card seen is still
 * there and the first one stands where the first one stood. `at` counts from the shelf's start.
 */
export function shelfStep(at: number, dir: 1 | -1, shown: number, pitch: number): number {
  if (!(pitch > 0)) return Math.max(0, at + dir * shown * 0.8);
  const cards = Math.max(1, Math.floor((shown * 0.8) / pitch));
  return Math.max(0, (Math.round(at / pitch) + dir * cards) * pitch);
}

/** Steps along a shelf. Its cards are the track's children, all as wide as the first. */
export function stepShelf(track: HTMLElement, dir: 1 | -1): void {
  const [first, second] = track.children as unknown as HTMLElement[];
  const pitch = first && second ? Math.abs(second.offsetLeft - first.offsetLeft) : 0;
  const to = shelfStep(Math.abs(track.scrollLeft), dir, track.clientWidth, pitch);
  // RTL scrollers count down from 0.
  const rtl = getComputedStyle(track).direction === 'rtl';
  track.scrollTo({ left: rtl ? -to : to, behavior: motionOff() ? 'auto' : 'smooth' });
}

export interface ShelfArrowsProps {
  /** Whether there is more before the first card shown, and after the last. */
  back: boolean;
  next: boolean;
  onStep(dir: 1 | -1): void;
  /** The shelf keeps its own Tab stop and arrow keys: these are for the mouse alone. */
  mouseOnly?: boolean;
}

/**
 * The two arrows in a shelf's heading row, always in the same place, so a hand can stay there and
 * step through a long row. None when everything fits, and none for a finger, which swipes.
 */
export function ShelfArrows({ back, next, onStep, mouseOnly }: ShelfArrowsProps) {
  const { t } = useTranslation('common');
  if (!back && !next) return null;
  const tab = mouseOnly ? -1 : undefined;
  return (
    // The arrow keys walk the cards themselves, so they pass these by (shell/arrowFlow.ts).
    <span data-arrow-skip="" className="flex items-center gap-1.5 pointer-coarse:hidden">
      <IconButton
        size="sm"
        label={t('shelfBack')}
        icon={<ChevronLeft aria-hidden size={18} strokeWidth={2.5} className="rtl:rotate-180" />}
        disabled={!back}
        tabIndex={tab}
        onClick={() => onStep(-1)}
        className="bg-hover shadow-none hover:bg-active"
      />
      <IconButton
        size="sm"
        label={t('shelfNext')}
        icon={<ChevronRight aria-hidden size={18} strokeWidth={2.5} className="rtl:rotate-180" />}
        disabled={!next}
        tabIndex={tab}
        onClick={() => onStep(1)}
        className="bg-hover shadow-none hover:bg-active"
      />
    </span>
  );
}
