import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';

import type { SeriesItem, Source, VodItem } from '@/api/types';
import { plainChannelName } from '@/lib/channelName';

import { useSettings } from '../../hooks/queries';
import { sectionlessCategoryName } from '../../lib/categoryName';
import { effectiveMinRating } from '../../lib/paging';
import { useTitleLinks } from '../../lib/titleLinks';
import { CatalogRail } from '../CatalogRail';
import { PosterCard, myListTarget } from '../PosterCard';

export interface MoreInCategoryProps {
  item: VodItem | SeriesItem;
  kind: 'movie' | 'series';
  source: Source;
  categoryName: string | undefined;
  /** What the page scrolls with: the row waits until it is near the view. */
  rootRef: RefObject<HTMLElement | null>;
}

/** "More in Netflix": the title's own group, newest first, without the title. From the local catalog. */
export function MoreInCategory({ item, kind, source, categoryName, rootRef }: MoreInCategoryProps) {
  const { t } = useTranslation('vod');
  const links = useTitleLinks();
  const settings = useSettings();
  const { categoryId } = item;
  if (!categoryId) return null;
  return (
    <CatalogRail
      title={categoryName ? t('moreInCategory', { category: plainChannelName(sectionlessCategoryName(categoryName, kind), false) }) : t('moreFromSource', { source: source.name })}
      seeAll={{ to: `/s/${encodeURIComponent(source.id)}/${kind === 'movie' ? 'movies' : 'series'}/c/${encodeURIComponent(categoryId)}` }}
      input={{
        sourceKind: source.kind,
        kind,
        sourceId: source.id,
        categoryId,
        sort: 'added',
        dir: 'desc',
        search: '',
        minRating: effectiveMinRating(settings.vodMinRating, new URLSearchParams()),
        ...(settings.vodHideWatched ? { hideWatched: true } : {}),
      }}
      rootRef={rootRef}
      exclude={item.ref}
      card={(rel, i, rail, watched) => (
        <PosterCard
          index={i}
          tabIndex={rail.tabIndex}
          title={rel.titleBase || rel.title}
          fullTitle={rel.title}
          href={links.detailHref(rel.ref) ?? '#'}
          posterUrl={rel.posterUrl}
          year={rel.year}
          rating={rel.rating}
          watched={watched}
          myList={myListTarget(rel)}
          prefetch={{ ref: rel.ref, sourceKind: source.kind, posterUrl: rel.posterUrl, backdropUrl: rel.backdropUrl }}
        />
      )}
    />
  );
}
