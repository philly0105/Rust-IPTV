import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useRpcQuery } from '@/api/query';
import { rpc } from '@/api/transport';
import type { ItemRef, SourceKind } from '@/api/types';
import { playFromShell } from '@/shell/playFromShell';
import { errorDescription, useToast } from '@/ui';

import { episodeSubtitle, isResumable } from '../lib/format';
import { episodeOrder, mergeMovieDetail, mergeSeriesDetail, resumeTarget, type DetailModel } from '../lib/merge';
import { movieDetailQuery, seriesDetailQuery } from './queries';
import { playItemArgs, type PlayTarget } from './usePlayTitle';

/**
 * Plays a title from wherever it is shown, as Play on its own page would, and in the whole window: a
 * film from where it was left, a series from the episode that is next. The press asks for the seasons
 * only when the hover before it has not (`usePrefetchIntent`).
 */
export function useStartTitle(): (target: PlayTarget, opts?: { fromStart?: boolean }) => Promise<void> {
  const { t } = useTranslation('vod');
  const { toast } = useToast();
  const qc = useQueryClient();
  return useCallback(
    async (target, opts = {}) => {
      try {
        if (target.ref.contentType !== 'series') {
          await playFromShell(playItemArgs(target, opts));
          return;
        }
        const query = seriesDetailQuery(target.sourceKind, target.ref);
        const [answer, positions] = await Promise.all([qc.fetchQuery(query), rpc('positions.forSeries', { ref: target.ref })]);
        const start = resumeTarget(episodeOrder('item' in answer ? answer.seasons : []), positions);
        if (!start) throw new Error(t('noEpisodesTitle'));
        const { episode } = start;
        const subtitle = episodeSubtitle(episode.season, episode.episode, episode.title, target.title);
        await playFromShell(playItemArgs(target, { ...opts, episodeId: episode.id, subtitle }));
      } catch (err) {
        toast({ title: t('playFailed'), description: errorDescription(err), variant: 'error' });
      }
    },
    [qc, t, toast],
  );
}

export interface TitleAtHand {
  /** The title's details, as far as something has asked for them already; this never does. */
  model: DetailModel | undefined;
  seasonCount: number;
  /** Where Play would start. */
  start: { resume: boolean; season?: number; episode?: number; minutesLeft?: number } | undefined;
}

/**
 * What the app already holds about a title: its details from an earlier look or a hover's prefetch, and
 * the saved position. No request of its own goes to the provider. For a channel it asks for nothing.
 */
export function useTitleAtHand(ref: ItemRef, sourceKind: SourceKind | undefined): TitleAtHand {
  const isMovie = ref.contentType === 'movie';
  const movie = useQuery({ ...movieDetailQuery(sourceKind, ref), enabled: false });
  const series = useQuery({ ...seriesDetailQuery(sourceKind, ref), enabled: false });
  const position = useRpcQuery('positions.get', { ref }, { enabled: isMovie });
  const positions = useRpcQuery('positions.forSeries', { ref }, { enabled: ref.contentType === 'series' });
  return useMemo(() => {
    const left = (p: { positionSeconds: number; durationSeconds?: number } | null | undefined) =>
      p?.durationSeconds ? Math.max(1, Math.round((p.durationSeconds - p.positionSeconds) / 60)) : undefined;
    if (isMovie) {
      const at = position.data;
      const resume = !!at && isResumable(at);
      const minutesLeft = resume ? left(at) : undefined;
      return {
        model: movie.data ? mergeMovieDetail(movie.data) : undefined,
        seasonCount: 0,
        start: { resume, ...(minutesLeft ? { minutesLeft } : {}) },
      };
    }
    const seasons = series.data?.seasons ?? [];
    const next = positions.data ? resumeTarget(episodeOrder(seasons), positions.data) : undefined;
    // Until its episodes are known, the place saved last still says that the series goes on, and for how long.
    const last = next ? undefined : [...(positions.data ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    const place = next?.resume ? positions.data?.find((p) => p.episodeId === next.episode.id) : isResumable(last) ? last : undefined;
    const minutesLeft = left(place);
    return {
      model: series.data ? mergeSeriesDetail(series.data) : undefined,
      seasonCount: seasons.filter((s) => s.number > 0).length,
      start: next
        ? { resume: next.resume, season: next.episode.season, episode: next.episode.episode, ...(minutesLeft ? { minutesLeft } : {}) }
        : place && { resume: true, ...(minutesLeft ? { minutesLeft } : {}) },
    };
  }, [isMovie, movie.data, series.data, position.data, positions.data]);
}
