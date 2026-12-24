import { Maximize2, Play, RotateCcw, SkipBack } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useLocation, useNavigationType, useParams } from 'react-router';

import { categoriesArgs } from '@/api/bootPrefetch';
import { useRpcQuery } from '@/api/query';
import { sameRef, type Episode, type ItemRef } from '@/api/types';
import { resumePoint } from '@/features/library/lib/myvideos';
import { playDownload } from '@/features/library/lib/playDownload';
import { captureWatched } from '@/features/library/lib/watchedUndo';
import { MyListButton } from '@/features/mylist/components/MyListButton';
import { useLockMenuItems } from '@/features/parental/lockMenu';
import { usePlayerStore } from '@/features/player';
import { intlLocale, listSeparator } from '@/lib/intl';
import { timeLeftText } from '@/lib/timeLeft';
import { openPlayer } from '@/shell/playFromShell';
import { Button, Page, TEXT_LINK, errorDescription, useToast, type MenuItem } from '@/ui';

import { AboutSection } from '../components/detail/AboutSection';
import { MoreMenu, TrailerButton, TrailerSlot, useFavoriteItem, useWatchedItem } from '../components/detail/actions';
import { CastRow } from '../components/detail/CastRow';
import { ClosedTitle, isClosed } from '../components/detail/ClosedTitle';
import { offlineDownload } from '../components/detail/episodeFacts';
import { Episodes } from '../components/detail/Episodes';
import { MoreInCategory } from '../components/detail/MoreInCategory';
import { useOpenGate } from '../components/detail/ParentalLocked';
import { TitleHero, WatchedFact } from '../components/detail/TitleHero';
import { TmdbPromo } from '../components/detail/TmdbPromo';
import { TrailerDialog } from '../components/detail/TrailerDialog';
import { NextEpisodeCard, UpNextCard } from '../components/detail/UpNext';
import { useFocusOnOpen } from '../components/detail/useFocusOnOpen';
import { SimilarSection } from '../components/SimilarSection';
import { TmdbAttribution } from '../components/TmdbAttribution';
import { useDetailEscapeBack, useGoBack } from '../hooks/useBackKey';
import { usePageHeader } from '../hooks/usePageHeader';
import { usePageScroller, usePageScrollMemory } from '../hooks/usePageScroller';
import { useItemDownloads, usePlayback, type PlayTarget } from '../hooks/usePlayback';
import {
  useIsFavorite,
  useSeriesDetail,
  useSetWatched,
  useSettings,
  useSource,
  useTmdbKeyMissing,
  useTmdbSimilar,
  useTmdbTv,
  useTwinProbe,
} from '../hooks/queries';
import { recallSeason, rememberSeason } from '../hooks/useScrollMemory';
import { useWatchState } from '../hooks/useWatchState';
import { sectionlessCategoryName } from '../lib/categoryName';
import { startEpisodeQueue } from '../lib/episodeQueue';
import { cleanEpisodeTitle, episodeCode, episodeSubtitle, isWatched, offlineResumeSeconds } from '../lib/format';
import { itemLanguage, languageName } from '../lib/language';
import { episodeOrder, mergeSeasonEpisodes, mergeSeriesDetail, nextEpisode, previousEpisode, resumeTarget, sortSeasons, youtubeKey } from '../lib/merge';
import { seriesWatchedTargets, seriesWatchedWrite, watchedToastId, watchedUndoAll } from '../lib/seriesWatched';
import { serviceOfCategory } from '../lib/service';
import { useTitleLinks } from '../lib/titleLinks';

/** One series: its picture and the episode that is next, all of its episodes, more like it, who is in it and what else is known. */
export function SeriesDetailPage() {
  const { t, i18n } = useTranslation('vod');
  const { sourceId = '', itemId = '' } = useParams();
  const links = useTitleLinks();
  const ref = useMemo<ItemRef>(() => ({ sourceId, contentType: 'series', itemId }), [sourceId, itemId]);
  const { page, scroller } = usePageScroller();
  const settings = useSettings();
  const tmdbOn = settings.tmdb.enabled;
  const source = useSource(sourceId);
  const detail = useSeriesDetail(source.data, ref);
  // A failed lookup may be a movie id on the series route (cold link): look it up as a movie.
  const probeTwin = detail.isError && detail.error.code !== 'auth' && !!source.data;
  const twin = useTwinProbe(source.data, ref, probeTwin);
  const keyMissing = useTmdbKeyMissing(settings);
  const item = detail.data?.item;
  // An Xtream series opened from a list shows that list's catalog row until the provider answers
  // (VOD-DETAIL-PLACEHOLDER): the hero at once; Play and the episodes come with the seasons.
  const placeholder = detail.isPlaceholderData;
  // C2: in Ask mode a locked series shows nothing until the PIN is entered. Stalker titles are not
  // in the local catalog, so the core learns their group only from the details: wait for them.
  const stalkerSource = source.data?.kind === 'stalker';
  const lockCategoryId = stalkerSource ? item?.categoryId : undefined;
  const gate = useOpenGate(ref, {
    categoryId: lockCategoryId,
    waitForCategory: source.isPending || (stalkerSource && detail.isPending),
  });
  // After the provider's answer, which may bring the tmdbId: a lookup from the row would be a second one.
  const tmdb = useTmdbTv(placeholder ? undefined : item, tmdbOn);
  // A disabled query still returns what it cached while TMDB was on: merge it only while TMDB is on.
  const model = useMemo(
    () => (detail.data ? mergeSeriesDetail(detail.data, tmdbOn ? tmdb.data : undefined, i18n.language) : undefined),
    [detail.data, tmdb.data, tmdbOn, i18n.language],
  );
  const similarFallback = useTmdbSimilar('tv', model?.tmdbId, tmdbOn && !!model && !placeholder && model.similar.length === 0 && !tmdb.isPending);
  const similar = model && model.similar.length > 0 ? model.similar : (similarFallback.data ?? []);

  // Panels often name episodes "Show - S01E02 - Title"; the list already shows the code, so keep only the title.
  // A title that is only the show and the code ("Show S01E02") names no episode: those rows read
  // "Episode 2", not the show's name down the whole list (vod-detail-04).
  const seasons = useMemo(() => {
    const show = detail.data?.item.title;
    const base = detail.data?.item.titleBase?.trim().toLowerCase();
    const name = (e: Episode) => {
      const clean = cleanEpisodeTitle(e.title, show, e.season, e.episode);
      return clean && clean.toLowerCase() !== base ? clean : t('episodeNumber', { number: e.episode });
    };
    return sortSeasons(detail.data?.seasons ?? []).map((s) => ({ ...s, episodes: s.episodes.map((e) => ({ ...e, title: name(e) })) }));
  }, [detail.data?.seasons, detail.data?.item.title, detail.data?.item.titleBase, t]);
  const order = useMemo(() => episodeOrder(seasons), [seasons]);
  const positionsQ = useRpcQuery('positions.forSeries', { ref }, { staleTime: 5_000 });
  const positionList = useMemo(() => positionsQ.data ?? [], [positionsQ.data]);
  const positions = useMemo(() => new Map(positionList.filter((p) => p.episodeId).map((p) => [p.episodeId!, p])), [positionList]);
  const setWatched = useSetWatched();
  const { toast } = useToast();
  const allEpisodeIds = useMemo(() => order.map((e) => e.id), [order]);
  // Watched as a whole: the item-level row (no episode id), as `positions.watchedContains` reads it.
  // The marks below keep it and the episode rows in step (lib/seriesWatched, L1-vod-1).
  const seriesWatched = positionList.some((p) => !p.episodeId && p.watched === true);
  const toggleEpisodeWatched = async (ep: Episode) => {
    const next = !isWatched(positions.get(ep.id));
    // L1-vod-1: the last unwatched episode also marks the series; unmarking one clears it.
    const write = seriesWatchedWrite(allEpisodeIds, positionList, { episodeIds: [ep.id], watched: next });
    const targets = seriesWatchedTargets(ref, write);
    // The rows about to change, so Undo can put them back; without them the toast has no Undo.
    const before = await Promise.all(targets.map((x) => captureWatched(x))).catch(() => undefined);
    const name = episodeCode(ep.season, ep.episode);
    setWatched.mutate(
      { ref, episodeIds: write.episodeIds, series: write.series, watched: next },
      {
        onSuccess: () =>
          toast({
            // One toast per series: marking episode after episode replaces it (L1-vod-14).
            id: watchedToastId(ref),
            title: t(next ? 'namedMarkedWatched' : 'namedMarkedUnwatched', { name }),
            variant: 'success',
            ...(before
              ? {
                  action: watchedUndoAll(targets, before, {
                    label: t('undo', { ns: 'library' }),
                    onFailed: () => toast({ title: t('undoFailed', { ns: 'library' }), variant: 'error' }),
                  }),
                }
              : {}),
          }),
        onError: (err) => toast({ title: t('watchedFailed'), description: errorDescription(err), variant: 'error' }),
      },
    );
  };
  const start = resumeTarget(order, positionList);

  const watch = useWatchState(ref);
  const seasonKey = `${sourceId}|${itemId}`;
  // L1-vod-11: a season you picked is kept for Back and Forward (back from an actor or a similar
  // title). A fresh visit opens on the season Play/Resume points at, so the two never disagree.
  const navigationType = useNavigationType();
  const recalled = () => (navigationType === 'POP' ? recallSeason(seasonKey) : undefined);
  const [season, setSeasonState] = useState<number | undefined>(recalled);
  const setSeason = (n: number) => {
    rememberSeason(seasonKey, n);
    setSeasonState(n);
  };
  // Another series in the same page instance (similar titles): start from its own pick.
  useEffect(() => setSeasonState(recalled()), [seasonKey]);
  const playingSeason = order.find((e) => e.id === watch.episodeId)?.season;
  // A remembered pick that the provider no longer lists falls back to the default choice.
  const pickedSeason = season !== undefined && seasons.some((x) => x.number === season) ? season : undefined;
  const selectedSeason = pickedSeason ?? playingSeason ?? start?.episode.season ?? seasons[0]?.number;
  // Follow the playing episode into its season (autoplay crossing a season boundary).
  useEffect(() => {
    const s = order.find((e) => e.id === watch.episodeId)?.season;
    if (s !== undefined) setSeasonState(s);
  }, [watch.episodeId, order]);

  const seasonObj = seasons.find((s) => s.number === selectedSeason);
  const tmdbSeason = useRpcQuery(
    'tmdb.season',
    { tmdbId: model?.tmdbId ?? 0, season: selectedSeason ?? 0 },
    { enabled: tmdbOn && !!model?.tmdbId && selectedSeason !== undefined && selectedSeason > 0, staleTime: Infinity },
  );
  const episodes = useMemo(
    () => (seasonObj ? mergeSeasonEpisodes(seasonObj, tmdbOn ? tmdbSeason.data : undefined) : []),
    [seasonObj, tmdbSeason.data, tmdbOn],
  );

  const [trailerOpen, setTrailerOpen] = useState(false);
  const name = model?.titleBase ?? model?.title;
  const target = useMemo<PlayTarget | undefined>(
    () =>
      item && source.data ? { ref, sourceKind: source.data.kind, title: name ?? item.title, posterUrl: model?.posterUrl, categoryId: item.categoryId } : undefined,
    [item, source.data, ref, name, model?.posterUrl],
  );
  const playback = usePlayback(target);
  const downloads = useItemDownloads(ref, playback.canDownload);
  // Back, the header's or Escape: where you came from, or the series landing. What plays goes on.
  const seriesHref = links.sectionHref('series', sourceId);
  useDetailEscapeBack(true, seriesHref);
  const goBack = useGoBack(seriesHref);
  const { pathname } = useLocation();
  usePageScrollMemory(scroller, pathname, !!model && !!item && !placeholder);
  // L2-vod-9: opened from a grid or a rail, focus lands on Play (or Resume), or on the title when
  // nothing plays; so it waits for the seasons, which decide which.
  const playRef = useRef<HTMLButtonElement>(null);
  useFocusOnOpen(
    gate.state === 'open' && !!model && !!item && !placeholder,
    () => playRef.current ?? page.current?.querySelector<HTMLElement>('#vod-detail-title'),
  );

  // Until the title is known (or while it is locked), the page (sr-only h1) and the window read the section name.
  const pageTitle = (gate.state === 'open' ? name : undefined) ?? t('series');
  usePageHeader({ title: pageTitle, bare: true, back: { onClick: goBack } }, [pageTitle, t]);
  const categories = useRpcQuery('catalog.categories', categoriesArgs(sourceId, 'series'), { enabled: !!sourceId && !!item, staleTime: 5 * 60_000 });
  // L1-visual-6: favorites, My List and the player keep the base title; the year is the subtitle only
  // (My List saves what a poster card saves, myListTarget).
  const snapshot = {
    title: name ?? '',
    posterUrl: model?.posterUrl,
    contentType: 'series' as const,
    ...(model?.year ? { subtitle: String(model.year) } : {}),
  };

  // Playing an episode hands the player the rest of the season (and the next one), so it auto-advances anywhere.
  const playEpisode = (ep: Episode, { fromStart = false }: { fromStart?: boolean } = {}) => {
    // Playing already, it needs no new connection: the picture takes the window.
    if (watch.active && watch.episodeId === ep.id && !fromStart) return void openPlayer();
    const opts = { episodeId: ep.id, subtitle: episodeSubtitle(ep.season, ep.episode, ep.title, snapshot.title), fromStart };
    // VL-offline-play, per episode: a finished download whose file is on disk plays from the file
    // (offline, and past a provider's connection limit); the episodes after it still queue as streams.
    // It resumes at the episode's saved position, the one the Resume label and the row show.
    const file = offlineDownload(downloads.get(ep.id));
    const started = file
      ? playDownload(
          file,
          fromStart ? { fromStart: true } : { resumeSeconds: offlineResumeSeconds(positions.get(ep.id), resumePoint(file, ep.durationSeconds)) ?? 0 },
        ).catch((err: unknown) => {
          toast({ title: t('playFailed'), description: errorDescription(err), variant: 'error' });
          throw err;
        })
      : playback.play(opts);
    void started
      .then(() => {
        if (!target) return;
        const ctx: Parameters<typeof startEpisodeQueue>[0] = { ref, sourceKind: target.sourceKind, title: target.title, order, positions };
        if (target.posterUrl) ctx.posterUrl = target.posterUrl;
        return startEpisodeQueue(ctx, ep.id);
      })
      .catch(() => undefined);
  };
  const downloadEpisode = (ep: Episode) =>
    void playback.download({ episodeId: ep.id, subtitle: episodeSubtitle(ep.season, ep.episode, ep.title), extension: ep.containerExtension });

  const next = nextEpisode(seasons, watch.episodeId);
  const previous = previousEpisode(seasons, watch.episodeId);
  const [dismissedFor, setDismissedFor] = useState<string | undefined>(undefined);
  // When the player's queue already holds the next episode, the player shows its own Up next card.
  const queuedNext = usePlayerStore((s) => !!next && (s.queue ?? []).some((q) => q.episodeId === next.id && sameRef(q.ref, ref)));
  const showNextCard = watch.ended && !!next && !queuedNext && dismissedFor !== watch.episodeId;

  const favoriteItem = useFavoriteItem(ref, snapshot, useIsFavorite(ref));
  const seriesWrite = seriesWatchedWrite(allEpisodeIds, positionList, { watched: !seriesWatched });
  // C4: the series as a whole, which ticks its poster; marking it marks every episode too, so it
  // waits for the seasons (from the list row alone it would write the series row only).
  const watchedItem = useWatchedItem({
    itemRef: ref,
    episodeIds: seriesWrite.episodeIds,
    series: seriesWrite.series,
    name: name ?? '',
    watched: seriesWatched,
    disabled: placeholder,
    labels: { mark: t('markSeriesWatched'), unmark: t('markSeriesUnwatched') },
  });
  const lockItems = useLockMenuItems(model ? { sourceId, contentType: 'series', kind: 'item', targetId: itemId, name: name ?? '' } : null, { categoryId: item?.categoryId });

  if (twin.data) return <Navigate replace to={links.detailHref(twin.data) ?? '/'} />;
  const closed = { gate, source, detail, probing: probeTwin && twin.isPending };
  if (isClosed(closed, !!item) || !model || !item) {
    return <ClosedTitle {...closed} itemRef={ref} title={name} categoryId={lockCategoryId} heading={pageTitle} backHref={seriesHref} testId="vod-series-detail" />;
  }

  const trailer = youtubeKey(model.trailerKey ?? model.trailerUrl);
  const seasonWatched = episodes.length > 0 && episodes.every((e) => isWatched(positions.get(e.id)));
  const seasonWrite = seriesWatchedWrite(allEpisodeIds, positionList, { episodeIds: episodes.map((e) => e.id), watched: !seasonWatched });
  const seasonName = selectedSeason !== undefined && selectedSeason <= 0 ? t('specials') : t('seasonNumber', { number: selectedSeason });
  // Queues the season's episodes that have no download yet (or only a failed, cancelled or missing one).
  const downloadSeason = () => {
    const todo = episodes.filter((ep) => {
      const d = downloads.get(ep.id);
      return !d || d.status === 'failed' || d.status === 'canceled' || (d.status === 'completed' && d.fileAvailable === false);
    });
    void playback.downloadSeason(
      todo.map((ep) => ({ episodeId: ep.id, subtitle: episodeSubtitle(ep.season, ep.episode, ep.title), extension: ep.containerExtension })),
      seasonName,
    );
  };

  const playing = watch.active ? order.find((e) => e.id === watch.episodeId) : undefined;
  const on = playing ?? start?.episode;
  const startPos = start ? positions.get(start.episode.id) : undefined;
  const startDuration = startPos?.durationSeconds ?? start?.episode.durationSeconds;
  const resumes = !!start?.resume && !!startPos;
  const resumeLabel = resumes && startDuration ? [t('resume'), timeLeftText((startDuration - startPos.positionSeconds) / 60, t, i18n.language)].join(' · ') : t('resume');
  const first = order[0];
  // In words, not as "S01E02" (w-walkthrough-09); with one season, or for a special, the episode's number alone.
  const playFirst = first && (seasons.length <= 1 || first.season <= 0 ? t('playEpisodeNumber', { episode: first.episode }) : t('playEpisode', { season: first.season, episode: first.episode }));
  const more: MenuItem[] = [
    favoriteItem,
    watchedItem,
    ...(first && start && first.id !== start.episode.id ? [{ id: 'play-first', label: playFirst, icon: <Play aria-hidden size={16} />, onSelect: () => playEpisode(first) }] : []),
    ...(watch.active && previous
      ? [{ id: 'previous', label: t('previousEpisode'), icon: <SkipBack aria-hidden size={16} className="rtl:rotate-180" />, onSelect: () => playEpisode(previous) }]
      : []),
    ...(lockItems.length > 0 ? [{ id: 'sep-lock', type: 'separator' as const }, ...lockItems] : []),
  ];

  const categoryName = item.categoryName || categories.data?.find((c) => c.id === item.categoryId)?.name;
  const categoryHref = item.categoryId ? `/s/${encodeURIComponent(sourceId)}/series/c/${encodeURIComponent(item.categoryId)}` : undefined;
  const language = itemLanguage(item.title, item.categoryName);
  const added = item.added ? new Date(item.added) : undefined;
  const regular = seasons.filter((s) => s.number > 0).length;

  return (
    <div ref={page} className="relative isolate flex min-w-0 flex-1 flex-col" data-testid="vod-series-detail">
      <TitleHero
        model={model}
        itemRef={ref}
        playing={watch.active}
        length={regular > 0 ? t('seasonCount', { count: regular }) : undefined}
        service={serviceOfCategory(categoryName, 'series')}
        facts={[model.status && <span key="status">{model.status}</span>, seriesWatched && <WatchedFact key="watched" />]}
        line={on && `${episodeCode(on.season, on.episode)} · ${on.title}`}
        pending={placeholder}
        aside={
          showNextCard && next ? (
            <NextEpisodeCard
              key={watch.episodeId}
              next={next}
              autoplay={settings.playerAutoplayNextEpisode}
              onPlay={() => playEpisode(next)}
              onDismiss={() => setDismissedFor(watch.episodeId)}
            />
          ) : watch.active && next && settings.playerUpNextRail ? (
            <UpNextCard next={next} onPlay={() => playEpisode(next)} />
          ) : undefined
        }
      >
        {(placeholder || start || watch.active) && (
          <Button
            ref={playRef}
            size="lg"
            variant="primary"
            icon={watch.active ? <Maximize2 aria-hidden size={18} /> : <Play aria-hidden size={18} className="fill-current" />}
            aria-describedby={on ? 'vod-detail-title vod-detail-line' : 'vod-detail-title'}
            // Which episode Play starts depends on the seasons: it holds its place until they come.
            disabled={!start && !watch.active}
            onClick={() => (watch.active ? void openPlayer() : start && playEpisode(start.episode))}
            data-testid="vod-play"
          >
            {watch.active ? t('player:windowFill') : resumes ? resumeLabel : t('play')}
          </Button>
        )}
        {resumes && !watch.active && (
          <Button
            size="lg"
            icon={<RotateCcw aria-hidden size={18} />}
            aria-label={t('startOverEpisode', { code: episodeCode(start.episode.season, start.episode.episode) })}
            onClick={() => playEpisode(start.episode, { fromStart: true })}
            data-testid="vod-start-over"
          >
            {t('startOver')}
          </Button>
        )}
        {trailer ? <TrailerButton onClick={() => setTrailerOpen(true)} /> : placeholder || (tmdbOn && tmdb.isLoading) ? <TrailerSlot /> : null}
        <MyListButton itemRef={ref} snapshot={snapshot} variant="button" size="lg" />
        <MoreMenu title={name ?? ''} items={more} />
      </TitleHero>

      <Page width="wide" className="flex flex-col gap-10 pt-10 max-sm:gap-7 max-sm:pt-4">
        <Episodes
          seasons={seasons}
          season={selectedSeason}
          onSeason={setSeason}
          episodes={episodes}
          loading={placeholder}
          retry={detail.data?.providerDetailsUnavailable ? { busy: detail.isFetching, run: () => void detail.refetch() } : undefined}
          positions={positions}
          downloads={downloads}
          playingEpisodeId={watch.current ? watch.episodeId : undefined}
          nextEpisodeId={start?.episode.id}
          onPlay={playEpisode}
          canDownload={playback.canDownload}
          pendingDownload={playback.pendingDownload}
          onDownload={downloadEpisode}
          onDownloadSeason={downloadSeason}
          pendingSeason={playback.pendingSeason}
          onToggleWatched={(ep) => void toggleEpisodeWatched(ep)}
          seasonWatched={{
            itemRef: ref,
            episodeIds: seasonWrite.episodeIds,
            series: seasonWrite.series,
            name: seasonName,
            watched: seasonWatched,
            labels: { mark: t('markSeasonWatched'), unmark: t('markSeasonUnwatched') },
          }}
        />
        {tmdbOn && (
          <SimilarSection
            items={similar}
            loading={tmdb.isPending || similarFallback.isFetching}
            sourceId={sourceId}
            kind="series"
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
        {source.data && <MoreInCategory item={item} kind="series" source={source.data} categoryName={categoryName} rootRef={scroller} />}
        <div className="grid gap-x-12 gap-y-10 min-[73.75rem]:grid-cols-[1.5fr_1fr] min-[73.75rem]:has-[>:only-child]:grid-cols-1">
          {model.cast.length > 0 && <CastRow cast={model.cast} sourceId={sourceId} links={tmdbOn} />}
          <AboutSection
            facts={[
              { label: t('createdBy'), value: model.director },
              { label: t('detailGenres'), value: model.genres.join(listSeparator(i18n.language)) },
              { label: t('seasons'), value: seasons.length > 0 ? String(seasons.length) : undefined },
              { label: t('detailLanguage'), value: language ? languageName(language, i18n.language, (g) => t(`languageGroup_${g}`)) : undefined },
              {
                label: t('detailCategory'),
                value: categoryName && categoryHref && (
                  <Link to={categoryHref} className={TEXT_LINK}>
                    {sectionlessCategoryName(categoryName, 'series')}
                  </Link>
                ),
              },
              { label: t('detailSource'), value: source.data?.name ?? sourceId },
              {
                label: t('detailAdded'),
                value: added && !Number.isNaN(added.getTime()) ? new Intl.DateTimeFormat(intlLocale(i18n.language), { dateStyle: 'medium' }).format(added) : undefined,
              },
            ]}
          />
        </div>
        {/* Last, after the episodes and what the provider has: an offer, not something in the way. */}
        {!tmdbOn && <TmdbPromo />}
        {tmdbOn && !keyMissing && (model.enriched || similar.length > 0) && <TmdbAttribution />}
      </Page>

      {trailer && <TrailerDialog open={trailerOpen} onClose={() => setTrailerOpen(false)} youtubeKey={trailer} title={name ?? ''} />}
    </div>
  );
}
