import { Clapperboard, UserRound } from 'lucide-react';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useNavigationType, useParams } from 'react-router';

import { useRpcQuery } from '@/api/query';
import { itemKey, type ItemRef, type SeriesItem, type TmdbBrief, type TmdbPerson, type VodItem } from '@/api/types';
import { intlLocale } from '@/lib/intl';
import { leaveUp } from '@/shell/arrowFlow';
import { Hero } from '@/shell/Hero';
import { useHeaderTitleAnchor } from '@/shell/store';
import { Billing, EmptyState, Facts, SectionHeader, Skeleton, SkeletonGrid, VirtualGrid, buttonClass, type VirtualItemState } from '@/ui';

import { GridPoster } from '../components/browse/GridCells';
import { Story } from '../components/detail/Story';
import { titleOf, useOpenTitles } from '../components/OpenTitle';
import { GridMyListProvider } from '../components/PosterCard';
import { TmdbAttribution } from '../components/TmdbAttribution';
import { TmdbErrorState } from '../components/TmdbErrorState';
import { useResumeLookup, useSettings, useSource } from '../hooks/queries';
import { useEscapeBack, useGoBack } from '../hooks/useBackKey';
import { useCatalogMatches } from '../hooks/useCatalogMatches';
import { useCoverWidth } from '../hooks/useCoverWidth';
import { usePageHeader } from '../hooks/usePageHeader';
import { usePageScroller, usePageScrollMemory } from '../hooks/usePageScroller';
import { recallSpot, rememberSpot } from '../hooks/useScrollMemory';
import { useVodLocks } from '../hooks/useVodLocks';
import { useWall } from '../hooks/useWall';
import { useWatchedKeys } from '../hooks/useWatched';
import { detailHref } from '../lib/search';

type Title = VodItem | SeriesItem;

const NO_BRIEFS: TmdbBrief[] = [];

function formatDate(iso: string | undefined, locale?: string): string | undefined {
  if (!iso) return undefined;
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(intlLocale(locale), { year: 'numeric', month: 'long', day: 'numeric' });
}

/**
 * Someone from a title's cast, as TMDB knows them: their picture, when and where they were born, their
 * life, and those of their titles that this source has, each opening its own page.
 */
export function ActorPage() {
  const { t } = useTranslation('vod');
  const { sourceId = '', personId = '' } = useParams();
  const { page, scroller } = usePageScroller();
  const settings = useSettings();
  const id = Number(personId);
  const valid = Number.isInteger(id) && id > 0;
  const person = useRpcQuery('tmdb.person', { personId: id }, { enabled: settings.tmdb.enabled && valid, staleTime: Infinity });
  const known = settings.tmdb.enabled && valid && !person.isError ? person.data : undefined;
  const pending = settings.tmdb.enabled && valid && !person.isError && person.data === undefined;

  // The person's name once it is known; before that "Cast", the row the page was opened from.
  const pageTitle = known ? known.name : t('cast');
  // Back to the title they were opened from, or Movies when the app opens here.
  const goBack = useGoBack(`/s/${encodeURIComponent(sourceId)}/movies`);
  useEscapeBack(true, goBack);
  usePageHeader({ title: pageTitle, bare: !!known || pending, back: { onClick: goBack } }, [pageTitle, known, pending, t]);

  let body;
  if (!settings.tmdb.enabled) {
    body = (
      <EmptyState
        icon={<UserRound size={28} />}
        title={t('tmdbOffTitle')}
        description={t('tmdbOffHint')}
        action={
          <Link to="/settings/metadata" className={buttonClass('primary', 'md')}>
            {t('openMetadataSettings')}
          </Link>
        }
      />
    );
  } else if (person.isError) {
    body = <TmdbErrorState error={person.error} onRetry={() => void person.refetch()} />;
  } else if (!known && !pending) {
    body = <EmptyState icon={<UserRound size={28} />} title={t('personNotFound')} />;
  }

  return (
    // The posters share one subscription to My List.
    <GridMyListProvider>
      <div ref={page} className="relative isolate flex min-w-0 flex-1 flex-col pb-14" data-testid="vod-actor">
        {/* The hero's name is the heading once it is there. */}
        {!known && <h1 className="sr-only">{pageTitle}</h1>}
        {known ? (
          <>
            <PersonHero key={known.id} person={known} />
            <KnownFor key={`${sourceId}|${known.id}`} person={known} sourceId={sourceId} scroller={scroller} />
            <TmdbAttribution className="px-(--page-gutter)" />
          </>
        ) : pending ? (
          <PersonSkeleton />
        ) : (
          <div className="px-(--page-gutter)">{body}</div>
        )}
      </div>
    </GridMyListProvider>
  );
}

function PersonHero({ person }: { person: TmdbPerson }) {
  const { t, i18n } = useTranslation('vod');
  const name = useHeaderTitleAnchor();
  const born = formatDate(person.birthday, i18n.language);
  const life = [born && t('bornOn', { date: born }), person.placeOfBirth && t('bornIn', { place: person.placeOfBirth })].filter(Boolean).join(', ');
  return (
    <Hero size="browse" art={{ id: String(person.id), name: person.name, poster: person.profileUrl }} aria-labelledby="vod-actor-name">
      <Billing ref={name} id="vod-actor-name" text={person.name} />
      <Facts items={[life]} />
      {person.biography ? <Story text={person.biography} lines="line-clamp-4" letters={280} /> : <p className="text-ui text-fg-muted">{t('noBiography')}</p>}
    </Hero>
  );
}

function PersonSkeleton() {
  const { t } = useTranslation('vod');
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">{t('loading')}</span>
      <Hero size="browse" art={null} aria-hidden>
        <Skeleton className="h-13 w-[min(24rem,70vw)] rounded-lg" />
        <Skeleton className="h-4 w-[min(17rem,55vw)]" />
        <Skeleton className="h-4 w-[min(35rem,85vw)]" />
        <Skeleton className="h-4 w-[min(31rem,75vw)]" />
      </Hero>
    </div>
  );
}

/** The titles TMDB has them in, as far as this source has them too. */
function KnownFor({ person, sourceId, scroller }: { person: TmdbPerson; sourceId: string; scroller: ReturnType<typeof usePageScroller>['scroller'] }) {
  const { t, i18n } = useTranslation('vod');
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const settings = useSettings();
  const coverWidth = useCoverWidth(settings.coverSize);
  const briefs = person.knownFor ?? NO_BRIEFS;
  const movieBriefs = useMemo(() => briefs.filter((b) => b.mediaType === 'movie'), [briefs]);
  const tvBriefs = useMemo(() => briefs.filter((b) => b.mediaType === 'tv'), [briefs]);
  const source = useSource(sourceId || undefined);
  const sourceKind = source.data?.kind;
  // A Stalker portal's titles are not in the local catalog: nothing could match, so nothing is asked.
  const lookups = !source.isPending && sourceKind !== 'stalker';
  const movies = useCatalogMatches(movieBriefs, sourceId || undefined, 'movie', lookups);
  const shows = useCatalogMatches(tvBriefs, sourceId || undefined, 'series', lookups);
  const pending = source.isPending || movies.pending || shows.pending;
  // The newest first, films and shows together, as TMDB has them.
  const titles = useMemo<Title[]>(() => [...movies.items, ...shows.items].sort((a, b) => (b.year ?? 0) - (a.year ?? 0)), [movies.items, shows.items]);
  const watched = useWatchedKeys(titles);
  const movieLocks = useVodLocks(sourceId, 'movie');
  const showLocks = useVodLocks(sourceId, 'series');
  const resume = useResumeLookup(!!sourceId, (ref) => ref.sourceId === sourceId, sourceId);

  const shown = !pending && titles.length > 0;
  usePageScrollMemory(scroller, pathname, !pending);
  // Back from a title: the cursor goes to the one that was opened.
  const returning = useNavigationType() !== 'PUSH';
  const remember = (index: number) => rememberSpot(pathname, { scrollTop: scroller.current?.scrollTop ?? 0, index });
  const openTitle = (ref: ItemRef, index: number) => {
    const href = detailHref(ref);
    if (!href) return;
    remember(index);
    void navigate(href);
  };
  const wall = useWall({ sourceKind, resume, itemAt: (i) => titles[i], openTitle, shown });
  const open = useOpenTitles<Title>({ title: titleOf, sourceKind: () => sourceKind, onOpen: (_item, _e, index) => remember(index), menu: wall.openMenu });
  const { focused } = wall;
  const render = useCallback(
    (item: Title, _index: number, { active }: VirtualItemState) =>
      sourceKind ? (
        <GridPoster
          item={item}
          sourceKind={sourceKind}
          active={active}
          gridFocused={active && focused}
          resume={resume}
          watched={watched.has(itemKey(item.ref))}
          locked={(item.ref.contentType === 'movie' ? movieLocks : showLocks).itemLocked(item)}
          quietLanguage={undefined}
        />
      ) : null,
    [sourceKind, focused, resume, watched, movieLocks, showLocks],
  );
  return (
    <section aria-labelledby="vod-known-for" className="relative flex flex-col gap-3 px-(--page-gutter) pt-3 pb-10">
      <SectionHeader id="vod-known-for" title={t('knownFor')} count={shown ? new Intl.NumberFormat(intlLocale(i18n.language)).format(titles.length) : undefined} />
      {pending ? (
        <SkeletonGrid count={6} minColumnWidth={coverWidth} captionHeight={0} />
      ) : !shown ? (
        <EmptyState size="inline" icon={<Clapperboard size={20} />} title={briefs.length > 0 ? t('knownForNoneHere') : t('noKnownFor')} />
      ) : (
        <div {...wall.box} className="pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]">
          <VirtualGrid<Title>
            items={titles}
            getKey={(item) => itemKey(item.ref)}
            render={render}
            open={open}
            minColumnWidth={coverWidth}
            aspect="poster"
            postersFillCells
            captionHeight={0}
            scroll="page"
            onLeaveTop={leaveUp}
            label={t('knownFor')}
            testId="vod-known-for-grid"
            initialActiveIndex={returning ? recallSpot(pathname)?.index : undefined}
            onSelect={(item, index) => openTitle(item.ref, index)}
          />
        </div>
      )}
      {wall.menu}
    </section>
  );
}
