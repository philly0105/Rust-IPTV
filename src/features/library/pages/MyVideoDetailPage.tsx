/**
 * /my-videos/:id: a downloaded movie, or a show with its downloaded episodes. The page looks as the same
 * title does in Movies or Shows, and all of it works without a connection: the file plays, and can be
 * shown in its folder, saved to the device in hand or removed.
 */

import { Download as DownloadIcon, FolderOpen, HardDriveDownload, Library, RotateCcw, SearchX, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useParams } from 'react-router';

import { useRpcQuery } from '@/api/query';
import { isDesktop } from '@/api/transport';
import { sameRef, type Download, type ItemRef } from '@/api/types';
import { archivePath } from '@/features/live/lib/archive';
import { intlLocale } from '@/lib/intl';
import { timeLeftText } from '@/lib/timeLeft';
import { HeroPlay } from '@/shell/Hero';
import { openPlayer } from '@/shell/playFromShell';
import { buttonClass } from '@/ui/Button';

import { ConfirmDialog, PageTitle, SectionHeading, SourceBadge } from '../components/bits';
import { EpisodeRow, mainAction, type EpisodeAction } from '../components/EpisodeRow';
import { LINE_COLUMN } from '../components/SavedLine';
import { VirtualRows } from '../components/VirtualRows';
import {
  AboutSection,
  Button,
  EmptyState,
  ErrorState,
  Page,
  TitleHero,
  TitleHeroSkeleton,
  Toggle,
  useDetailPageHeader,
  useEscapeBack,
  useFocusOnOpen,
  useFormatRuntime,
  usePageScroller,
  usePageScrollMemory,
  usePlayerStore,
  useShortcut,
  useWatchState,
  type DetailModel,
} from '../deps';
import { useDownloadActions } from '../hooks/useDownloadActions';
import { useMyVideos, useSourcesById } from '../hooks/useLibraryData';
import { useLineHeights } from '../hooks/useLineHeights';
import { usePlayVideo } from '../hooks/usePlayVideo';
import { formatBytes, formatClock } from '../lib/format';
import { buildLibrary, entryDownloads, entrySize, entryTargetId, episodeCode, findEntry, groupBySeason, playTarget, resumePoint, type EpisodeEntry, type LibraryEntry } from '../lib/myvideos';
import type { DownloadStart } from '../lib/playDownload';

type EpisodeListRow = { kind: 'header'; key: string; season?: number; count: number } | { kind: 'item'; key: string; episode: EpisodeEntry };

function episodeRows(entry: LibraryEntry | undefined): EpisodeListRow[] {
  if (entry?.kind !== 'series') return [];
  return groupBySeason(entry.episodes).flatMap((g): EpisodeListRow[] => [
    { kind: 'header', key: `season-${g.season ?? 'x'}`, count: g.episodes.length, ...(g.season !== undefined ? { season: g.season } : {}) },
    ...g.episodes.map((episode) => ({ kind: 'item' as const, key: `ep-${episode.download.id}`, episode })),
  ]);
}

/** What the page takes from the title's own row in the catalogue, which the download does not keep. */
interface CatalogueRow {
  year?: number;
  rating?: number;
  genres?: string[];
  plot?: string;
  backdropUrl?: string;
  durationSeconds?: number;
}

function heroModel(entry: LibraryEntry, row: CatalogueRow = {}): DetailModel {
  const { year, rating, plot, backdropUrl, genres = [] } = row;
  return {
    title: entry.title,
    mediaType: entry.kind === 'series' ? 'tv' : 'movie',
    genres,
    backdrops: [],
    cast: [],
    similar: [],
    enriched: false,
    ...(entry.posterUrl ? { posterUrl: entry.posterUrl } : {}),
    ...(backdropUrl ? { backdropUrl } : {}),
    ...(year ? { year } : {}),
    ...(rating ? { rating } : {}),
    ...(plot ? { plot } : {}),
  };
}

/** The title in the app while its source is there: its page in Movies or Shows, or for programmes the channel's archive. */
function catalogueHref({ sourceId, contentType, itemId }: ItemRef): string {
  if (contentType !== 'movie' && contentType !== 'series') return archivePath({ sourceId, itemId });
  return `/s/${encodeURIComponent(sourceId)}/${contentType}/${encodeURIComponent(itemId)}`;
}

/** The player has this very file, not the same title as a stream. */
function plays(d: Download): boolean {
  const { source } = usePlayerStore.getState();
  return source?.kind === 'file' && !!source.ref && sameRef(source.ref, d.ref) && (source.episodeId ?? null) === (d.episodeId ?? null);
}

const NO_REF: ItemRef = { sourceId: '', contentType: 'movie', itemId: '' };

export function MyVideoDetailPage() {
  const { t, i18n } = useTranslation('library');
  const lang = i18n.language;
  const { id: idParam } = useParams();
  const id = Number(idParam);
  const navigate = useNavigate();
  const location = useLocation();
  const { page, scroller } = usePageScroller();
  // Opened from My videos, Back steps back to it: same chip and search (?filter, ?q).
  // Opened from anywhere else (a link, a reload), Back goes to the library.
  const fromLibrary = (location.state as { back?: unknown } | null)?.back;
  const back = typeof fromLibrary === 'string' && fromLibrary.startsWith('/my-videos') ? fromLibrary : '/my-videos';
  const goBack = useCallback(() => {
    if (typeof fromLibrary === 'string') navigate(-1);
    else navigate(back);
  }, [back, fromLibrary, navigate]);
  const query = useMyVideos();
  const { byId: sources } = useSourcesById();
  const { pending, perform, redownload } = useDownloadActions();
  const playVideo = usePlayVideo();
  const formatRuntime = useFormatRuntime();
  const height = useLineHeights();

  const library = useMemo(() => buildLibrary(query.data ?? []), [query.data]);
  const entry = useMemo(() => (Number.isFinite(id) ? findEntry(library, id) : undefined), [library, id]);
  const rows = useMemo(() => episodeRows(entry), [entry]);
  const ref = entry && (entry.kind === 'movie' ? entry.download : entry.latest).ref;
  const source = ref && sources.get(ref.sourceId);
  const inCatalogue = !!source && source.kind !== 'stalker' && (ref?.contentType === 'movie' || ref?.contentType === 'series');
  // Kept in the app, so nothing is asked of the provider. A Stalker portal's movies and shows are not.
  const row = useRpcQuery('catalog.item', { ref: ref ?? NO_REF }, { enabled: inCatalogue, staleTime: 10 * 60_000 }).data as CatalogueRow | undefined;

  const [starting, setStarting] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<Download | null>(null);
  // In a browser the file is on the server, where nothing else can delete it later (no Show in
  // folder there), so removing it from the library frees the space by default.
  const [deleteFile, setDeleteFile] = useState(!isDesktop);
  const removedEntry = useRef(false);
  // The title plays: this copy, or the provider's. A channel on air is not one of its programmes.
  const watch = useWatchState(ref ?? NO_REF);
  const onAir = usePlayerStore((s) => !!s.source?.isLive);
  const watching = watch.active && !onAir;

  // The URL names one download. Removing that episode from a series must not
  // strand the page: it follows the series to another of its episodes. An
  // entry that vanished because its last file was removed returns to the library.
  const entryKey = useRef<string | undefined>(undefined);
  if (entry) entryKey.current = entry.key;
  useEffect(() => {
    if (!query.data || entry) return;
    const same = entryKey.current ? library.find((e) => e.key === entryKey.current) : undefined;
    if (same) navigate(`/my-videos/${entryTargetId(same)}`, { replace: true, state: location.state });
    else if (removedEntry.current) navigate(back, { replace: true });
  }, [back, entry, library, location.state, navigate, query.data]);

  const play = useCallback(
    async (d: Download, from?: DownloadStart) => {
      setStarting(true);
      await playVideo(d, from);
      setStarting(false);
    },
    [playVideo],
  );
  const askToRemove = (d: Download) => {
    setDeleteFile(!isDesktop);
    setRemoveTarget(d);
  };

  const onEpisodeAction = useCallback(
    (a: EpisodeAction, d: Download) => {
      if (a === 'remove') askToRemove(d);
      else if (a !== 'play') void perform(a, d);
      // Playing already: the picture takes the window.
      else if (plays(d)) void openPlayer();
      else void play(d);
    },
    [perform, play],
  );

  const confirmRemove = async () => {
    if (!removeTarget) return;
    const target = removeTarget;
    const lastOne = entry?.kind === 'movie' || (entry?.kind === 'series' && entry.episodes.length === 1);
    if (lastOne) removedEntry.current = true;
    const ok = await perform('remove', target, { deleteFile: deleteFile && target.fileAvailable !== false });
    if (!ok) removedEntry.current = false;
    if (ok && plays(target)) usePlayerStore.getState().stop();
    setRemoveTarget(null);
  };

  const myVideos = t('myVideosTitle');
  const pageTitle = entry?.title ?? myVideos;
  // The picture is the page's own top, and so is the place it holds until the title is known.
  const bare = !!entry || query.isLoading;
  useDetailPageHeader({ title: pageTitle, bare, back: { onClick: goBack } }, [pageTitle, bare]);
  useEscapeBack(true, goBack);
  useShortcut('backspace', goBack, { description: t('backToLibrary'), area: myVideos });
  usePageScrollMemory(scroller, location.pathname, !!entry);
  const mainButton = useRef<HTMLButtonElement>(null);
  useFocusOnOpen(!!entry, () => mainButton.current);

  if (!entry || !ref) {
    let body;
    if (query.isLoading) body = <TitleHeroSkeleton />;
    else if (query.isError) body = <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
    else
      body = (
        <EmptyState
          icon={<SearchX size={28} aria-hidden />}
          title={t('detailNotFoundTitle')}
          description={t('detailNotFoundBody')}
          action={
            <div className="flex gap-2">
              <Link to="/my-videos" className={buttonClass('primary', 'md')}>
                {t('backToLibrary')}
              </Link>
              <Link to="/downloads" className={buttonClass('secondary', 'md')}>
                {t('openQueue')}
              </Link>
            </div>
          }
        />
      );
    return (
      <div className="relative isolate flex min-w-0 flex-1 flex-col *:last:flex-1">
        <PageTitle>{pageTitle}</PageTitle>
        {body}
      </div>
    );
  }

  const movie = entry.kind === 'movie' ? entry.download : undefined;
  const series = entry.kind === 'series' ? entry : undefined;
  const downloads = entryDownloads(entry);
  // A show opened from My videos starts where its line there says; from a link to one download, that one.
  const next = playTarget(entry, fromLibrary === undefined ? id : undefined);
  const nextEpisode = series?.episodes.find((e) => e.download === next);
  const on = (watching && series?.episodes.find((e) => e.download.episodeId === watch.episodeId)) || nextEpisode;
  const length = next?.durationSeconds ?? (movie && row?.durationSeconds);
  const at = next && resumePoint(next, length);
  const resumeLabel = at === undefined ? undefined : length ? [t('rowResume'), timeLeftText((length - at) / 60, t, lang)].join(' · ') : t('resumeFrom', { time: formatClock(at) });

  const size = entrySize(entry);
  const completed = new Date(entry.completedAt);
  const completedText = Number.isFinite(completed.getTime()) ? new Intl.DateTimeFormat(intlLocale(lang), { dateStyle: 'medium' }).format(completed) : '';
  const fileName = movie && (movie.fileName ?? movie.filePath?.split(/[\\/]/).pop());
  const missing = movie ? entry.kind === 'movie' && entry.missing : (series?.missingCount ?? 0) > 0;

  return (
    <div ref={page} className="relative isolate flex min-w-0 flex-1 flex-col" data-testid="my-video">
      <TitleHero
        model={heroModel(entry, row)}
        itemRef={ref}
        playing={watching}
        length={series ? t('episodeCount', { count: series.episodes.length }) : formatRuntime(length)}
        facts={[
          // The page of the title in the catalogue looks the same: this says that it is the copy on disk.
          next && (
            <span key="downloaded" className="inline-flex items-center gap-1.5">
              <HardDriveDownload aria-hidden size={14} />
              {t('vod:downloaded')}
            </span>
          ),
        ]}
        line={on && ([episodeCode(on), on.name].filter(Boolean).join(' · ') || undefined)}
        notice={
          missing && (
            <>
              <strong className="block font-semibold text-fg">{series ? t('episodesMissingTitle', { count: series.missingCount }) : t('fileMissingTitle')}</strong>
              {t('fileMissingBody')}
            </>
          )
        }
      >
        {next ? (
          <HeroPlay
            ref={mainButton}
            playing={watch.openable && !onAir}
            loading={starting}
            onPlay={() => void play(next, { resumeSeconds: at ?? 0 })}
            aria-describedby={on ? 'vod-detail-title vod-detail-line' : 'vod-detail-title'}
            data-testid="play-offline"
          >
            {resumeLabel ?? t('playOffline')}
          </HeroPlay>
        ) : (
          <Button
            ref={mainButton}
            variant="primary"
            size="lg"
            icon={<RotateCcw aria-hidden size={18} />}
            loading={downloads.some((d) => pending.has(d.id))}
            onClick={() => void redownload(downloads, entry.title)}
          >
            {t('redownload')}
          </Button>
        )}
        {next && resumeLabel && !watching && (
          <Button size="lg" icon={<RotateCcw aria-hidden size={18} />} onClick={() => void play(next, { fromStart: true })}>
            {t('startOver')}
          </Button>
        )}
        {next && movie && isDesktop && (
          <Button size="lg" icon={<FolderOpen aria-hidden size={18} />} onClick={() => void perform('reveal', movie)}>
            {t('actionReveal')}
          </Button>
        )}
        {/* In a browser the file is on the server: this copies it to the device in hand. */}
        {next && movie && !isDesktop && (
          <a href={`/api/files/${movie.id}`} download={movie.fileName ?? ''} className={buttonClass('secondary', 'lg')} data-testid="save-offline">
            <DownloadIcon aria-hidden size={18} />
            {t('saveToDevice')}
          </a>
        )}
        {movie && (
          <Button size="lg" icon={<Trash2 aria-hidden size={18} />} aria-label={t('removeFromLibrary')} onClick={() => askToRemove(movie)} data-testid="remove-offline">
            {t('actionRemove')}
          </Button>
        )}
      </TitleHero>

      <Page width="wide" className="flex flex-col gap-10 pt-6 max-sm:gap-7 max-sm:pt-3">
        {series && (
          <VirtualRows
            rows={rows}
            label={t('downloadedEpisodes')}
            rowHeight={(r) => height(r.kind === 'item' ? 'line' : r === rows[0] ? 'first' : 'heading')}
            columnWidth={LINE_COLUMN}
            isFocusable={(r) => r.kind === 'item'}
            testId="episode-list"
            // The rows' padding hangs over the page's edge, so the words line up with it.
            className="-mx-2 w-auto"
            renderRow={(r, info) =>
              r.kind === 'header' ? (
                <SectionHeading title={r.season !== undefined ? t('seasonN', { season: r.season }) : t(rows[0] === r ? 'downloadedEpisodes' : 'otherEpisodes')} count={r.count} />
              ) : (
                <EpisodeRow
                  episode={r.episode}
                  playing={watching && watch.episodeId === r.episode.download.episodeId}
                  busy={pending.has(r.episode.download.id)}
                  tabbable={info.tabStop}
                  onAction={onEpisodeAction}
                />
              )
            }
            onRowKeyDown={(r, e) => {
              if (r.kind !== 'item' || e.altKey || e.ctrlKey || e.metaKey || (e.key !== 'Enter' && e.key !== 'Delete')) return;
              e.preventDefault();
              onEpisodeAction(e.key === 'Delete' ? 'remove' : mainAction(r.episode), r.episode.download);
            }}
          />
        )}
        <AboutSection
          facts={[
            { label: t('aboutSource'), value: <SourceBadge source={source} className="text-body-sm text-fg" /> },
            { label: t('aboutSize'), value: size > 0 && formatBytes(size, lang) },
            { label: t('aboutDownloaded'), value: completedText },
            { label: t('aboutFile'), value: fileName && <span className="font-mono text-caption break-all">{fileName}</span> },
          ]}
          action={
            source && (
              <Link to={catalogueHref(ref)} className={buttonClass('ghost', 'sm')} data-testid="myvideo-catalogue-link">
                <Library size={16} aria-hidden />
                {t('openInCatalogue', { source: source.name })}
              </Link>
            )
          }
        />
      </Page>

      <ConfirmDialog
        open={removeTarget !== null}
        onClose={() => setRemoveTarget(null)}
        busy={removeTarget ? pending.has(removeTarget.id) : false}
        danger={deleteFile}
        title={t('removeLibraryTitle')}
        description={t(deleteFile ? 'removeLibraryDeleteBody' : 'removeLibraryKeepBody', { title: removeTarget?.subtitle ?? removeTarget?.title ?? '' })}
        confirmLabel={deleteFile ? t('removeAndDelete') : t('removeFromLibrary')}
        onConfirm={() => void confirmRemove()}
      >
        {removeTarget && removeTarget.fileAvailable !== false && (
          <Toggle checked={deleteFile} onChange={setDeleteFile} label={t('alsoDeleteFile')} description={t(isDesktop ? 'alsoDeleteFileHint' : 'alsoDeleteFileHintServer')} />
        )}
      </ConfirmDialog>
    </div>
  );
}
