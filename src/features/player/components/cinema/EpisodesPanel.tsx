import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useRpcQuery } from '@/api/query';
import type { Episode, ItemRef, PlaybackPosition, SourceKind } from '@/api/types';
import { detailPath } from '@/features/library/lib/open';
import { seriesDetailQuery } from '@/features/vod/hooks/queries';
import { useFormatRuntime } from '@/features/vod/hooks/useFormatRuntime';
import { queuedSeries, startEpisodeQueue, type EpisodeQueueContext } from '@/features/vod/lib/episodeQueue';
import { episodeCode, episodeSubtitle, isResumable, isWatched, progressFraction } from '@/features/vod/lib/format';
import { episodeOrder } from '@/features/vod/lib/merge';
import { listSeparator } from '@/lib/intl';
import { ChipRow } from '@/ui/ChipRow';
import { chipClass, ProgressBar, WatchedChip } from '@/ui/Misc';
import { Poster } from '@/ui/Poster';
import { useScaledPx } from '@/ui/scale';
import { errorDescription } from '@/ui/States';
import { toast } from '@/ui/Toast';

import { cn } from '../../cn';
import { closePanel } from '../../panel';
import { knownSourceKind, playItem, setPaused, usePlayerStore } from '../../store';
import { PageLink, PanelNote, PanelShelf } from './panelParts';

/** A card's width at 100 %. */
const CARD = 214;

/**
 * The series that plays, with all its episodes: from the queue the player follows, else from the
 * series page's last visit. Asking the provider for it is left to that page.
 */
function useSeries(ref: ItemRef, kind: SourceKind | undefined): EpisodeQueueContext | undefined {
  const queued = usePlayerStore((s) => (s.queue.length > 0 ? queuedSeries(ref) : undefined));
  const title = usePlayerStore((s) => s.source?.title);
  const posterUrl = usePlayerStore((s) => s.source?.posterUrl);
  const { data: detail } = useQuery({ ...seriesDetailQuery(kind, ref), enabled: false });
  return useMemo(() => {
    if (queued) return queued;
    const order = episodeOrder(detail?.seasons ?? []);
    if (!kind || !title || order.length === 0) return undefined;
    return { ref, sourceKind: kind, title, order, ...(posterUrl ? { posterUrl } : {}) };
  }, [queued, detail, kind, title, posterUrl, ref]);
}

/** Every episode of the series that plays, a season at a time. A pick plays it and closes the panel. */
export function EpisodesPanel() {
  const ref = usePlayerStore((s) => (s.source?.ref?.contentType === 'series' ? s.source.ref : undefined));
  return ref ? <Episodes key={`${ref.sourceId}|${ref.itemId}`} seriesRef={ref} /> : null;
}

function Episodes({ seriesRef }: { seriesRef: ItemRef }) {
  const { t } = useTranslation('player');
  const { t: tv } = useTranslation('vod');
  const kind = knownSourceKind(seriesRef.sourceId);
  const series = useSeries(seriesRef, kind);
  const playing = usePlayerStore((s) => s.source?.episodeId);
  const saved = useRpcQuery('positions.forSeries', { ref: seriesRef }, { staleTime: 5_000 });
  const positions = useMemo(() => new Map((saved.data ?? []).flatMap((p) => (p.episodeId ? [[p.episodeId, p] as const] : []))), [saved.data]);
  const seasons = useMemo(() => [...new Set(series?.order.map((e) => e.season))], [series]);
  const playingSeason = series?.order.find((e) => e.id === playing)?.season;
  const [picked, setPicked] = useState<number>();
  const season = picked ?? playingSeason ?? seasons[0];
  const path = detailPath(seriesRef);
  if (!series) {
    return (
      <PanelNote>
        <p>{t('episodesOnPage')}</p>
        {path && <PageLink to={path}>{tv('openDetails')}</PageLink>}
      </PanelNote>
    );
  }

  const play = (ep: Episode): void => {
    closePanel();
    if (ep.id === playing) return setPaused(false);
    const poster = series.posterUrl;
    // The size it plays at stays: this is a step inside the player, as next and previous are.
    void playItem({
      ref: seriesRef,
      title: series.title,
      subtitle: episodeSubtitle(ep.season, ep.episode, ep.title, series.title),
      isLive: false,
      sourceKind: series.sourceKind,
      episodeId: ep.id,
      ...(poster ? { posterUrl: poster } : {}),
    }).then(
      // A queue that runs already follows the player to the new episode by itself.
      () => (queuedSeries(seriesRef) ? undefined : startEpisodeQueue(series, ep.id)),
      (err: unknown) => toast({ title: tv('playFailed'), description: errorDescription(err), variant: 'error' }),
    );
  };

  return (
    <>
      {seasons.length > 1 && (
        <ChipRow role="group" aria-label={tv('seasons')} wrapperClassName="mx-(--cine-side) mb-1.5 shrink-0" data-testid="panel-seasons">
          {seasons.map((n) => (
            <button key={n} type="button" aria-pressed={n === season} onClick={() => setPicked(n)} className={chipClass(n === season)}>
              {n <= 0 ? tv('specials') : tv('seasonNumber', { number: n })}
            </button>
          ))}
        </ChipRow>
      )}
      <PanelShelf label={tv('episodes')} opensOn={`${season}`} data-testid="panel-episodes">
        {series.order
          .filter((e) => e.season === season)
          .map((e) => (
            <EpisodeCard key={e.id} episode={e} position={positions.get(e.id)} playing={e.id === playing} onPlay={() => play(e)} />
          ))}
      </PanelShelf>
    </>
  );
}

function EpisodeCard({ episode, position, playing, onPlay }: { episode: Episode; position: PlaybackPosition | undefined; playing: boolean; onPlay(): void }) {
  const { t, i18n } = useTranslation('vod');
  const width = useScaledPx(CARD);
  const runtime = useFormatRuntime()(episode.durationSeconds ?? position?.durationSeconds);
  const code = episodeCode(episode.season, episode.episode);
  const watched = isWatched(position);
  const fraction = !playing && isResumable(position) ? progressFraction(position) : 0;
  const sep = listSeparator(i18n.language);
  const facts = [code, playing ? t('nowPlaying') : runtime].filter(Boolean).join(sep);
  return (
    <div role="listitem" data-panel-at={playing ? '' : undefined} className="w-57 shrink-0">
      <button
        type="button"
        onClick={onPlay}
        aria-current={playing ? 'true' : undefined}
        data-panel-start={playing ? '' : undefined}
        aria-label={[`${t('play')} ${code} ${episode.title}`, playing && t('nowPlaying'), watched && t('watched'), fraction > 0 && t('percentWatched', { percent: Math.round(fraction * 100) })].filter(Boolean).join(sep)}
        className="group/ep block w-full rounded-lg text-start"
      >
        <span className={cn('relative mb-2 block rounded-lg', playing ? 'cine-card-on' : 'group-hover/ep:halo')}>
          <Poster src={episode.posterUrl} sourceId={episode.seriesRef.sourceId} alt="" label={episode.title.trim() || code} aspect="wide" rounded="lg" width={width} />
          {watched ? (
            <WatchedChip className="pointer-events-none absolute end-2 top-2" />
          ) : (
            fraction > 0 && (
              <span className="pointer-events-none absolute inset-x-3 bottom-2.5 block">
                <ProgressBar value={fraction} max={1} size="xs" tone="glass" decorative />
              </span>
            )
          )}
        </span>
        <span dir="auto" title={episode.title} className="line-clamp-1 text-ui leading-6 font-semibold text-fg text-match-parent">
          {episode.title}
        </span>
        <span className="block text-sm leading-5 text-fg-muted tabular">{facts}</span>
      </button>
    </div>
  );
}
