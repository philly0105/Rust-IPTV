import { Ellipsis, Info, Play } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { itemKey, type SeriesItem, type SourceKind, type VodItem } from '@/api/types';
import { MyListButton } from '@/features/mylist/components/MyListButton';
import { listSeparator } from '@/lib/intl';
import { Hero, HeroActions, HeroText, type HeroArt } from '@/shell/Hero';
import { buttonMenuAnchor } from '@/shell/dashboard/cards';
import { useIsPlaying } from '@/shell/playing';
import { useHeaderTitleAnchor } from '@/shell/store';
import { Billing, Button, Facts, IconButton, Skeleton, buttonClass } from '@/ui';

import { usePrefetchIntent, type PrefetchTarget } from '../../hooks/prefetch';
import { useFormatRuntime } from '../../hooks/useFormatRuntime';
import { useStartTitle, useTitleAtHand } from '../../hooks/useStartTitle';
import { formatRating } from '../../lib/format';
import { playLabel } from '../../lib/playLabel';
import { detailHref } from '../../lib/search';
import { myListTarget } from '../PosterCard';
import { RatingFact } from '../RatingFact';

export interface BrowseHeroProps {
  item: VodItem | SeriesItem;
  sourceKind: SourceKind | undefined;
  /** The streaming service it is from, where the app knows. */
  service?: string | undefined;
  /** The poster's own menu, for the last button. */
  onMenu(pos: { x: number; y: number }): void;
}

/**
 * The top of Movies and Series: one title worth a look (useLead), with Play first. What it says of the
 * title is what the app holds already; the provider is asked when they turn to its details.
 */
export function BrowseHero({ item, sourceKind, service, onMenu }: BrowseHeroProps) {
  const { t, i18n } = useTranslation('vod');
  const { ref } = item;
  const title = item.titleBase || item.title;
  const { model, seasonCount, start } = useTitleAtHand(ref, sourceKind);
  const playing = useIsPlaying(ref);
  const play = useStartTitle();
  const runtime = useFormatRuntime();
  const wide = item.backdropUrl ?? model?.backdropUrl;
  const poster = item.posterUrl ?? model?.posterUrl;
  const plot = item.plot ?? model?.plot;
  const rating = formatRating(item.rating ?? model?.rating, i18n.language);
  const genres = item.genres?.length ? item.genres : (model?.genres ?? []);
  const target = useMemo<PrefetchTarget | null>(
    () => (sourceKind ? { ref, sourceKind, posterUrl: poster, backdropUrl: wide } : null),
    [ref, sourceKind, poster, wide],
  );
  const intent = usePrefetchIntent(target);
  // A phone's bar says Movies or Shows once this has scrolled away.
  const name = useHeaderTitleAnchor();
  const art: HeroArt = { id: itemKey(ref), name: title, wide, poster, sourceId: ref.sourceId };
  const go = () =>
    sourceKind &&
    void play({ ref, sourceKind, title: item.title, ...(poster ? { posterUrl: poster } : {}), ...(item.categoryId ? { categoryId: item.categoryId } : {}) });
  return (
    <Hero size="browse" art={art} playing={playing} data-testid="vod-lead">
      <Billing ref={name} as="h2" text={title} scale={0.86} />
      {plot && <HeroText className="[@media(max-height:820px)]:hidden">{plot}</HeroText>}
      <Facts
        items={[
          item.year ?? model?.year,
          ref.contentType === 'movie' ? runtime((item as VodItem).durationSeconds ?? model?.durationSeconds) : seasonCount > 0 && t('seasonCount', { count: seasonCount }),
          rating && <RatingFact key="rating" rating={rating} />,
          genres.length > 0 && (
            <span key="genres" dir="auto">
              {genres.slice(0, 2).join(listSeparator(i18n.language))}
            </span>
          ),
          service && <bdi key="service">{service}</bdi>,
        ]}
      />
      <HeroActions>
        <Button variant="primary" size="lg" icon={<Play aria-hidden size={18} className="fill-current" />} disabled={!sourceKind} onClick={go} data-testid="vod-lead-play">
          {playLabel(start, t, i18n.language)}
        </Button>
        <MyListButton variant="button" size="lg" {...myListTarget(item)} />
        <Link to={detailHref(ref) ?? '#'} className={buttonClass('ghost', 'lg')} {...intent} data-testid="vod-lead-details">
          <Info aria-hidden size={18} />
          {t('shell:details')}
        </Link>
        <IconButton
          variant="secondary"
          size="lg"
          label={t('shell:moreActionsFor', { title })}
          tooltip={t('common:moreActions')}
          icon={<Ellipsis aria-hidden size={20} />}
          aria-haspopup="menu"
          onClick={(e) => onMenu(buttonMenuAnchor(e.currentTarget))}
          data-testid="vod-lead-more"
        />
      </HeroActions>
    </Hero>
  );
}

/** The hero's place while the page does not know yet which title goes there. */
export function BrowseHeroSkeleton() {
  return (
    <Hero size="browse" art={null} aria-hidden data-testid="vod-lead-skeleton">
      <Skeleton className="h-11 w-[min(20rem,62vw)] rounded-lg" />
      <Skeleton className="h-4 w-[min(17rem,55vw)]" />
      <span className="mt-2 flex gap-2.5">
        <Skeleton className="h-13 w-28 rounded-control" />
        <Skeleton className="h-13 w-40 rounded-control" />
      </span>
    </Hero>
  );
}
