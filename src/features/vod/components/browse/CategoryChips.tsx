import { Lock } from 'lucide-react';
import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import type { Category } from '@/api/types';
import { ChannelName } from '@/features/live/components/ChannelLogo';
import { intlLocale } from '@/lib/intl';
import { ChipRow, Skeleton, chipClass, cn } from '@/ui';
import { chipFadePx } from '@/ui/ChipRow';

import { sectionlessCategoryName } from '../../lib/categoryName';
import { ALL_CATEGORIES, type VodKind } from '../../lib/paging';

/** As many categories as a row of chips can be looked through; the list of them has them all. */
export const CHIPS_MAX = 24;

export interface CategoryChipsProps {
  kind: VodKind;
  categories: readonly Category[];
  loading: boolean;
  /** Titles in all of them, on the first chip. */
  total: number | undefined;
  /** The category on show; undefined on the section's own page, which shows them all. */
  current: string | undefined;
  /** The page is about some of them only (a service's): none is the one on show. */
  partly?: boolean | undefined;
  locked(id: string): boolean;
  hrefFor(id: string): string;
  /** History state for the grid a chip opens. */
  state: unknown;
  /** From one category to another: Back still leads out of them. */
  replace: boolean;
}

/** All titles, then the provider's categories, in one row that scrolls sideways. A locked one says so. */
export const CategoryChips = memo(function CategoryChips({ kind, categories, loading, total, current, partly = false, locked, hrefFor, state, replace }: CategoryChipsProps) {
  const { t, i18n } = useTranslation('vod');
  const row = useRef<HTMLDivElement>(null);
  // The one on show has its chip wherever it is in the list.
  const chips = useMemo(() => {
    const first = categories.slice(0, CHIPS_MAX);
    const chosen = categories.slice(CHIPS_MAX).find((c) => c.id === current);
    return chosen ? [...first, chosen] : first;
  }, [categories, current]);
  // It is in view, on arrival and when it was chosen elsewhere. Only the row moves. It starts at the
  // chip for all of them, so where that one is on at first nothing is measured while the page mounts.
  const arrived = useRef(false);
  useLayoutEffect(() => {
    const atStart = current === undefined || (current === ALL_CATEGORIES && !arrived.current);
    arrived.current = true;
    const list = row.current;
    const chip = atStart ? null : list?.querySelector<HTMLElement>('[aria-current]');
    if (!list || !chip) return;
    const edge = chipFadePx(list);
    const l = list.getBoundingClientRect();
    const c = chip.getBoundingClientRect();
    if (c.left < l.left + edge) list.scrollLeft -= l.left + edge - c.left;
    else if (c.right > l.right - edge) list.scrollLeft += c.right - l.right + edge;
  }, [current, chips.length]);
  const all = current === undefined ? !partly : current === ALL_CATEGORIES;
  return (
    <ChipRow ref={row} role="group" aria-label={t('categories')} wrapperClassName="flex-1" data-testid="vod-category-chips">
      <Link
        to={hrefFor(ALL_CATEGORIES)}
        state={state}
        replace={replace}
        aria-current={all ? (current ? 'page' : 'true') : undefined}
        className={chipClass(all)}
        data-testid="vod-chip-all"
      >
        {kind === 'movie' ? t('allMovies') : t('allSeries')}
        {total !== undefined && total > 0 && <span className="shrink-0 text-body-sm font-medium text-fg-subtle tabular">{new Intl.NumberFormat(intlLocale(i18n.language)).format(total)}</span>}
      </Link>
      {loading
        ? ['w-22', 'w-16', 'w-26', 'w-20', 'w-18'].map((width, i) => <Skeleton key={i} className={cn('mx-4 h-4 shrink-0 rounded-full', width)} />)
        : chips.map((c) => {
            const on = c.id === current;
            const shut = locked(c.id);
            return (
              <Link
                key={c.id}
                to={hrefFor(c.id)}
                state={state}
                replace={replace}
                title={c.name}
                aria-current={on ? 'page' : undefined}
                className={chipClass(on, 'max-w-60')}
                data-testid="vod-category-chip"
              >
                {shut && <Lock aria-hidden size={14} className="shrink-0" />}
                {/* "EN | ACTION" as group names read: the name, its language's tag after it, quiet. */}
                <ChannelName name={sectionlessCategoryName(c.name, kind)} className="min-w-0 truncate" />
                {shut && <span className="sr-only">, {t('locked')}</span>}
              </Link>
            );
          })}
    </ChipRow>
  );
});
