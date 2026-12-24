import { RotateCw, TriangleAlert } from 'lucide-react';
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { itemKey, type SeriesItem, type SourceKind, type VodItem } from '@/api/types';
import { buttonClass } from '@/ui';

import { usePageOpen } from '../../hooks/pageGate';
import { usePrefetchOnRest, type PrefetchTarget } from '../../hooks/prefetch';
import { resumeKey, useVodPage } from '../../hooks/queries';
import type { VodLocks } from '../../hooks/useVodLocks';
import { useWatchedKeys } from '../../hooks/useWatched';
import { itemLanguage } from '../../lib/language';
import { pageOf, type GridQueryInput } from '../../lib/paging';
import { detailHref } from '../../lib/search';
import { PosterCard, PosterCardSkeleton, myListTarget } from '../PosterCard';

/**
 * A cell whose page failed to load (a later page timing out on a slow portal). It sits inside a listbox
 * option, so it holds no button of its own: a press on the cell or Enter on it tries again through the
 * grid's onSelect.
 */
function GridCellError() {
  const { t } = useTranslation('vod');
  return (
    <div
      className="flex min-w-0 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg bg-surface-2 p-3 text-center ring-1 ring-edge hover:ring-fg-subtle"
      style={{ aspectRatio: 2 / 3 }}
      data-testid="vod-grid-cell-error"
    >
      <TriangleAlert aria-hidden size={20} className="text-warning" />
      <p className="text-body-sm text-fg-muted">{t('pageLoadFailed')}</p>
      <span className={buttonClass('secondary', 'sm')}>
        <RotateCw aria-hidden size={14} />
        {t('common:retry')}
      </span>
    </div>
  );
}

export interface GridCellProps {
  input: GridQueryInput;
  index: number;
  pageSize: number;
  active: boolean;
  /** The listbox has focus, so `active` is a live keyboard cursor. */
  gridFocused: boolean;
  resume: Map<string, number>;
  locks: VodLocks;
  /** The category's own language: its posters leave out what every one of them would say. */
  quietLanguage: string | undefined;
}

/**
 * One cell of a grid that pages: it subscribes to the page that contains `index`, so only pages near
 * the view stay loaded. Memoised on stable props: a scroll renders only the cells it mounts, not every
 * cell on screen, and a page's arrival only that page's cells.
 */
export const GridCell = memo(function GridCell({ input, index, pageSize, active, gridFocused, resume, locks, quietLanguage }: GridCellProps) {
  const page = pageOf(index, pageSize);
  const q = useVodPage(input, page, usePageOpen(page));
  const item = q.data?.items[index - page * pageSize];
  // One lookup per loaded page, shared by its cells.
  const watched = useWatchedKeys(q.data?.items);
  if (!item) return q.isError && !q.isFetching ? <GridCellError /> : <PosterCardSkeleton />;
  return (
    <GridPoster
      item={item}
      sourceKind={input.sourceKind}
      active={active}
      gridFocused={gridFocused}
      resume={resume}
      watched={watched.has(itemKey(item.ref))}
      locked={locks.itemLocked(item)}
      quietLanguage={quietLanguage}
    />
  );
});

export interface GridPosterProps {
  item: VodItem | SeriesItem;
  sourceKind: SourceKind;
  active: boolean;
  gridFocused: boolean;
  resume: Map<string, number>;
  watched: boolean;
  locked: boolean;
  quietLanguage: string | undefined;
}

/** A title of a grid, once it is known. */
export const GridPoster = memo(function GridPoster({ item, sourceKind, active, gridFocused, resume, watched, locked, quietLanguage }: GridPosterProps) {
  const prefetch = useMemo<PrefetchTarget>(() => ({ ref: item.ref, sourceKind, posterUrl: item.posterUrl, backdropUrl: item.backdropUrl }), [item, sourceKind]);
  const myList = useMemo(() => myListTarget(item), [item]);
  const language = useMemo(() => {
    const lang = itemLanguage(item.title, item.categoryName);
    return lang?.code === quietLanguage ? undefined : lang;
  }, [item, quietLanguage]);
  // The keyboard's cursor moves aria-activedescendant, not focus, so one that rests on a poster warms
  // its page the way a resting pointer does.
  usePrefetchOnRest(active && gridFocused ? prefetch : null);
  return (
    <PosterCard
      interactive={false}
      active={active}
      title={item.titleBase || item.title}
      fullTitle={item.title}
      href={detailHref(item.ref) ?? '#'}
      posterUrl={item.posterUrl}
      year={item.year}
      rating={item.rating}
      progress={watched ? undefined : resume.get(resumeKey(item.ref))}
      watched={watched}
      language={language}
      myList={myList}
      prefetch={prefetch}
      locked={locked}
    />
  );
});
