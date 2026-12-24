import { useQueryClient } from '@tanstack/react-query';
import { Layers, Maximize2, Play, RotateCcw } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router';

import { categoriesArgs } from '@/api/bootPrefetch';
import { useRpcQuery } from '@/api/query';
import type { ItemRef, VodItem } from '@/api/types';
import { resumePoint } from '@/features/library/lib/myvideos';
import { playDownload } from '@/features/library/lib/playDownload';
import { MyListButton } from '@/features/mylist/components/MyListButton';
import { useLockMenuItems } from '@/features/parental/lockMenu';
import { intlLocale, listSeparator } from '@/lib/intl';
import { timeLeftText } from '@/lib/timeLeft';
import { openPlayer } from '@/shell/playFromShell';
import { Button, Page, TEXT_LINK, errorDescription, useToast, type MenuItem } from '@/ui';

import { AboutSection } from '../components/detail/AboutSection';
import { MoreMenu, TrailerButton, TrailerSlot, useDownloadItem, useFavoriteItem, useWatchedItem } from '../components/detail/actions';
import { CastRow } from '../components/detail/CastRow';
import { ClosedTitle, isClosed } from '../components/detail/ClosedTitle';
import { MoreInCategory } from '../components/detail/MoreInCategory';
import { OtherSourcesDialog } from '../components/detail/OtherSourcesDialog';
import { useOpenGate } from '../components/detail/ParentalLocked';
import { DownloadFact, TitleHero, WatchedFact } from '../components/detail/TitleHero';
import { TmdbPromo } from '../components/detail/TmdbPromo';
import { TrailerDialog } from '../components/detail/TrailerDialog';
import { useFocusOnOpen } from '../components/detail/useFocusOnOpen';
import { SimilarSection } from '../components/SimilarSection';
import { TmdbAttribution } from '../components/TmdbAttribution';
import { useDetailEscapeBack, useGoBack } from '../hooks/useBackKey';
import { useFormatRuntime } from '../hooks/useFormatRuntime';
import { usePageHeader } from '../hooks/usePageHeader';
import { usePageScroller, usePageScrollMemory } from '../hooks/usePageScroller';
import { useItemDownloads, usePlayback, type PlayTarget } from '../hooks/usePlayback';
import {
  useIsFavorite,
  useMovieDetail,
  useSettings,
  useSource,
  useSourceMap,
  useTmdbKeyMissing,
  useTmdbMovie,
  useTmdbSimilar,
  useTwinProbe,
} from '../hooks/queries';
import { useSourcePin } from '../hooks/useSourcePin';
import { useWatchState } from '../hooks/useWatchState';
import { sectionlessCategoryName } from '../lib/categoryName';
import { formatClock, isResumable, isWatched, offlineResumeSeconds } from '../lib/format';
import { itemLanguage, languageName } from '../lib/language';
import { mergeMovieDetail, youtubeKey } from '../lib/merge';
import { isCachedStalkerSeries } from '../lib/search';
import { serviceOfCategory } from '../lib/service';
import { useTitleLinks } from '../lib/titleLinks';

/** One film: its picture and what can be done, more like it, who is in it and what else is known. */
export function MovieDetailPage() {
  const { t, i18n } = useTranslation('vod');
  const { toast } = useToast();
  const formatRuntime = useFormatRuntime();
  const navigate = useNavigate();
  const { sourceId = '', itemId = '' } = useParams();
  const links = useTitleLinks();
  const { page, scroller } = usePageScroller();
  const ref = useMemo<ItemRef>(() => ({ sourceId, contentType: 'movie', itemId }), [sourceId, itemId]);
  const settings = useSettings();
  const tmdbOn = settings.tmdb.enabled;
  const source = useSource(sourceId);
  const sources = useSourceMap();
  const qc = useQueryClient();
  // A Stalker VOD-as-series row belongs on the series page (seasons and episodes come from stalker.seriesDetail).
  const seriesTwin = useMemo(() => {
    if (source.data?.kind !== 'stalker') return false;
    const cached = ['stalker.movies', 'stalker.search'].flatMap((cmd) => qc.getQueriesData({ queryKey: [cmd] }).map(([, data]) => data));
    return isCachedStalkerSeries(cached, sourceId, itemId);
  }, [qc, source.data?.kind, sourceId, itemId]);
  const detail = useMovieDetail(seriesTwin ? undefined : source.data, ref);
  // A failed lookup may be a series id on the movie route (cold link, Stalker VOD-as-series): look it up as a series.
  const probeTwin = detail.isError && detail.error.code !== 'auth' && !!source.data;
  const twin = useTwinProbe(source.data, ref, probeTwin);
  const keyMissing = useTmdbKeyMissing(settings);
  const item = detail.data?.item;
  // An Xtream title opened from a list shows that list's catalog row until the provider answers
  // (VOD-DETAIL-PLACEHOLDER): the hero and Play at once, the rest of the details after.
  const placeholder = detail.isPlaceholderData;
  // C2: in Ask mode a locked movie shows nothing until the PIN is entered. Stalker titles are not
  // in the local catalog, so the core learns their group only from the details: wait for them.
  const stalkerSource = source.data?.kind === 'stalker';
  const lockCategoryId = stalkerSource ? item?.categoryId : undefined;
  const gate = useOpenGate(ref, {
    categoryId: lockCategoryId,
    waitForCategory: source.isPending || (stalkerSource && detail.isPending),
  });
  // After the provider's answer, which may bring the tmdbId: a lookup from the row would be a second one.
  const tmdb = useTmdbMovie(placeholder ? undefined : item, tmdbOn);
  // A disabled query still returns what it cached while TMDB was on: merge it only while TMDB is on.
  const model = useMemo(
    () => (detail.data ? mergeMovieDetail(detail.data, tmdbOn ? tmdb.data : undefined) : undefined),
    [detail.data, tmdb.data, tmdbOn],
  );
  const similarFallback = useTmdbSimilar('movie', model?.tmdbId, tmdbOn && !!model && !placeholder && model.similar.length === 0 && !tmdb.isPending);
  const similar = model && model.similar.length > 0 ? model.similar : (similarFallback.data ?? []);

  const position = useRpcQuery('positions.get', { ref }, { staleTime: 5_000 });
  const watched = isWatched(position.data);
  // Stalker VOD is paged live from the portal, not stored in the local catalog, so the core's
  // same-title lookup has nothing to match (it answers not_found); no "other sources" there.
  const inLocalCatalog = !!source.data && source.data.kind !== 'stalker';
  const sameTitle = useRpcQuery('catalog.sameTitle', { ref }, { enabled: !!item && inLocalCatalog, staleTime: 5 * 60_000 });
  const others = useMemo(() => (sameTitle.data ?? []).filter((o) => o.ref.sourceId !== sourceId || o.ref.itemId !== itemId), [sameTitle.data, sourceId, itemId]);
  const { pin, setPin, pinnedOther } = useSourcePin(item, others);

  const [trailerOpen, setTrailerOpen] = useState(false);
  const [othersOpen, setOthersOpen] = useState(false);

  const name = model?.titleBase ?? model?.title;
  const ownTarget = useMemo<PlayTarget | undefined>(
    () =>
      item && source.data ? { ref, sourceKind: source.data.kind, title: name ?? item.title, posterUrl: model?.posterUrl, categoryId: item.categoryId } : undefined,
    [item, source.data, ref, name, model?.posterUrl],
  );
  const targetFor = (copy: VodItem): PlayTarget | undefined => {
    const kind = sources.get(copy.ref.sourceId)?.kind;
    return kind ? { ref: copy.ref, sourceKind: kind, title: name ?? copy.title, posterUrl: model?.posterUrl ?? copy.posterUrl } : undefined;
  };
  const pinnedTarget = pinnedOther ? targetFor(pinnedOther) : undefined;
  const playback = usePlayback(ownTarget);
  const download = useItemDownloads(ref, playback.canDownload).get('');

  const ownWatch = useWatchState(ref);
  const pinnedWatch = useWatchState(pinnedOther?.ref ?? ref);
  const watching = ownWatch.active || (!!pinnedOther && pinnedWatch.active);
  // Back, the header's or Escape: where you came from, or the movies landing. What plays goes on.
  const moviesHref = links.sectionHref('movie', sourceId);
  useDetailEscapeBack(true, moviesHref);
  const goBack = useGoBack(moviesHref);
  const { pathname } = useLocation();
  usePageScrollMemory(scroller, pathname, !!model && !!item && !placeholder);
  // L2-vod-9: opened from a grid or a rail, focus lands on Play (or Resume).
  const playRef = useRef<HTMLButtonElement>(null);
  useFocusOnOpen(gate.state === 'open' && !!model && !!item, () => playRef.current);

  // Until the title is known (or while it is locked), the page (sr-only h1) and the window read the section name.
  const pageTitle = (gate.state === 'open' ? name : undefined) ?? t('movies');
  usePageHeader({ title: pageTitle, bare: true, back: { onClick: goBack } }, [pageTitle, t]);
  const categories = useRpcQuery('catalog.categories', categoriesArgs(sourceId, 'movie'), { enabled: !!sourceId && !!item, staleTime: 5 * 60_000 });

  // L1-visual-6: favorites, My List and the player keep the base title; the year is the subtitle only
  // (My List saves what a poster card saves, myListTarget).
  const snapshot = {
    title: name ?? '',
    posterUrl: model?.posterUrl,
    contentType: 'movie' as const,
    ...(model?.year ? { subtitle: String(model.year) } : {}),
  };
  const favoriteItem = useFavoriteItem(ref, snapshot, useIsFavorite(ref));
  const watchedItem = useWatchedItem({ itemRef: ref, watched });
  const downloadItem = useDownloadItem();
  const lockItems = useLockMenuItems(model ? { sourceId, contentType: 'movie', kind: 'item', targetId: itemId, name: name ?? '' } : null, { categoryId: item?.categoryId });

  if (seriesTwin) return <Navigate replace to={links.detailHref({ sourceId, contentType: 'series', itemId }) ?? '/'} />;
  if (twin.data) return <Navigate replace to={links.detailHref(twin.data) ?? '/'} />;
  const closed = { gate, source, detail, probing: probeTwin && twin.isPending };
  if (isClosed(closed, !!item) || !model || !item) {
    return <ClosedTitle {...closed} itemRef={ref} title={name} categoryId={lockCategoryId} heading={pageTitle} backHref={moviesHref} testId="vod-movie-detail" />;
  }

  const trailer = youtubeKey(model.trailerKey ?? model.trailerUrl);
  const sourceName = source.data?.name ?? sourceId;
  // VL-offline-play: a finished download whose file is on disk plays from the file, so Play works
  // offline and past a provider's connection limit. It resumes where the title's saved position
  // says (what the button shows; streaming never moves the download's own spot), and from the
  // download's own spot only when the title has no saved row.
  const offline = download?.status === 'completed' && download.fileAvailable !== false ? download : undefined;
  const offlineResume = offline ? offlineResumeSeconds(position.data, resumePoint(offline, item.durationSeconds)) : undefined;
  // Where Play resumes, if it does: the file's start point offline, else the stream's saved spot
  // (not for a copy pinned from another source, which has a position of its own).
  const resumeAt = offline ? offlineResume : isResumable(position.data) && position.data && !pinnedTarget ? position.data.positionSeconds : undefined;
  const duration = position.data?.durationSeconds ?? item.durationSeconds;
  const resumeLabel =
    resumeAt === undefined
      ? undefined
      : duration
        ? [t('resume'), timeLeftText((duration - resumeAt) / 60, t, i18n.language)].join(' · ')
        : t('resumeAt', { time: formatClock(resumeAt) });

  const stream = (fromStart = false) => void playback.play(pinnedTarget ? { target: pinnedTarget, fromStart } : { fromStart });
  const play = (fromStart = false) => {
    if (!offline) return stream(fromStart);
    playDownload(offline, fromStart ? { fromStart: true } : { resumeSeconds: offlineResume ?? 0 }).catch((err: unknown) =>
      toast({ title: t('playFailed'), description: errorDescription(err), variant: 'error' }),
    );
  };
  const playCopy = (copy: VodItem) => {
    setOthersOpen(false);
    const tgt = targetFor(copy);
    if (!tgt) return;
    void playback.play({ target: tgt });
    const href = links.detailHref(copy.ref);
    if (href && (copy.ref.sourceId !== sourceId || copy.ref.itemId !== itemId)) navigate(href);
  };

  const more: MenuItem[] = [
    favoriteItem,
    watchedItem,
    ...(playback.canDownload
      ? [
          downloadItem({
            download,
            pending: playback.pendingDownload === '',
            onStart: () => void playback.download({ extension: item.containerExtension }),
            href: offline ? `/my-videos/${offline.id}` : '/my-videos',
          }),
        ]
      : []),
    // Offline, the stream is still one choice away (a newer copy, a file that will not play).
    ...(offline ? [{ id: 'stream', label: t('streamInstead'), icon: <Play aria-hidden size={16} />, onSelect: () => stream() }] : []),
    ...(others.length > 0
      ? [{ id: 'other-sources', label: t('otherSourcesCount', { count: others.length }), icon: <Layers aria-hidden size={16} />, onSelect: () => setOthersOpen(true) }]
      : []),
    ...(lockItems.length > 0 ? [{ id: 'sep-lock', type: 'separator' as const }, ...lockItems] : []),
  ];

  const categoryName = item.categoryName || categories.data?.find((c) => c.id === item.categoryId)?.name;
  const categoryHref = item.categoryId ? `/s/${encodeURIComponent(sourceId)}/movies/c/${encodeURIComponent(item.categoryId)}` : undefined;
  const added = item.added ? new Date(item.added) : undefined;
  const language = itemLanguage(item.title, item.categoryName);
  const runtime = formatRuntime(model.durationSeconds);

  return (
    <div ref={page} className="relative isolate flex min-w-0 flex-1 flex-col" data-testid="vod-movie-detail">
      <TitleHero
        model={model}
        itemRef={ref}
        playing={watching}
        length={runtime}
        service={serviceOfCategory(categoryName, 'movie')}
        facts={[
          watched && <WatchedFact key="watched" />,
          download && <DownloadFact key="download" download={download} href={offline ? `/my-videos/${offline.id}` : '/my-videos'} />,
        ]}
        // Play takes the finished download when its file is there (VL-offline-play), and says so.
        note={offline ? t('playsDownloaded') : pinnedOther ? t('playsFrom', { source: sources.get(pinnedOther.ref.sourceId)?.name ?? '' }) : undefined}
        notice={detail.data?.providerDetailsUnavailable ? t('providerDetailsUnavailable') : undefined}
        pending={placeholder}
      >
        <Button
          ref={playRef}
          size="lg"
          variant="primary"
          icon={watching ? <Maximize2 aria-hidden size={18} /> : <Play aria-hidden size={18} className="fill-current" />}
          aria-describedby="vod-detail-title"
          // Playing already, it needs no new connection: the picture takes the window.
          onClick={() => (watching ? void openPlayer() : play())}
          data-testid="vod-play"
        >
          {watching ? t('player:windowFill') : (resumeLabel ?? t('play'))}
        </Button>
        {resumeLabel && !watching && (
          <Button size="lg" icon={<RotateCcw aria-hidden size={18} />} onClick={() => play(true)} data-testid="vod-start-over">
            {t('startOver')}
          </Button>
        )}
        {trailer ? <TrailerButton onClick={() => setTrailerOpen(true)} /> : placeholder || (tmdbOn && tmdb.isLoading) ? <TrailerSlot /> : null}
        <MyListButton itemRef={ref} snapshot={snapshot} variant="button" size="lg" />
        <MoreMenu title={name ?? ''} items={more} />
      </TitleHero>

      <Page width="wide" className="flex flex-col gap-10 pt-10 max-sm:gap-7 max-sm:pt-4">
        {tmdbOn && (
          <SimilarSection
            items={similar}
            loading={tmdb.isPending || similarFallback.isFetching}
            sourceId={sourceId}
            kind="movie"
            sourceKind={source.data?.kind}
            error={tmdb.isError || similarFallback.isError ? (tmdb.error ?? similarFallback.error) : undefined}
            onRetry={() => {
              void tmdb.refetch();
              void similarFallback.refetch();
            }}
            keyMissing={keyMissing}
            rootRef={scroller}
          />
        )}
        {source.data && <MoreInCategory item={item} kind="movie" source={source.data} categoryName={categoryName} rootRef={scroller} />}
        <div className="grid gap-x-12 gap-y-10 min-[73.75rem]:grid-cols-[1.5fr_1fr] min-[73.75rem]:has-[>:only-child]:grid-cols-1">
          {model.cast.length > 0 && <CastRow cast={model.cast} sourceId={sourceId} links={tmdbOn} />}
          <AboutSection
            facts={[
              { label: t('director'), value: model.director },
              { label: t('detailGenres'), value: model.genres.join(listSeparator(i18n.language)) },
              { label: t('detailRuntime'), value: runtime },
              { label: t('detailLanguage'), value: language ? languageName(language, i18n.language, (g) => t(`languageGroup_${g}`)) : undefined },
              {
                label: t('detailCategory'),
                value: categoryName && categoryHref && (
                  <Link to={categoryHref} className={TEXT_LINK}>
                    {sectionlessCategoryName(categoryName, 'movie')}
                  </Link>
                ),
              },
              { label: t('detailSource'), value: sourceName },
              {
                label: t('otherSourcesTitle'),
                value: others.length > 0 && (
                  <button type="button" onClick={() => setOthersOpen(true)} className={TEXT_LINK} data-testid="vod-other-sources">
                    {[...new Set(others.map((o) => sources.get(o.ref.sourceId)?.name ?? o.ref.sourceId))].join(listSeparator(i18n.language))}
                  </button>
                ),
              },
              {
                label: t('detailAdded'),
                value: added && !Number.isNaN(added.getTime()) ? new Intl.DateTimeFormat(intlLocale(i18n.language), { dateStyle: 'medium' }).format(added) : undefined,
              },
              { label: t('detailFormat'), value: item.containerExtension?.toUpperCase() },
            ]}
          />
        </div>
        {/* Last, after what the provider has: an offer, not something in the way of the title. */}
        {!tmdbOn && <TmdbPromo />}
        {tmdbOn && !keyMissing && (model.enriched || similar.length > 0) && <TmdbAttribution />}
      </Page>

      {trailer && <TrailerDialog open={trailerOpen} onClose={() => setTrailerOpen(false)} youtubeKey={trailer} title={name ?? ''} />}
      {others.length > 0 && (
        <OtherSourcesDialog
          open={othersOpen}
          onClose={() => setOthersOpen(false)}
          current={item}
          currentSourceName={sourceName}
          others={others}
          sources={sources}
          pin={pin}
          onPin={setPin}
          onPlay={playCopy}
        />
      )}
    </div>
  );
}
