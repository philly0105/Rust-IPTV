import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import type { Download, Episode, PlaybackPosition } from '@/api/types';
import { intlLocale } from '@/lib/intl';
import { timeLeftText } from '@/lib/timeLeft';

import { useFormatRuntime } from '../../hooks/useFormatRuntime';
import { episodeCode, isResumable, isWatched, progressFraction } from '../../lib/format';

/** What the shelf and the list of a season's episodes are given alike. */
export interface EpisodesProps {
  episodes: readonly Episode[];
  positions: ReadonlyMap<string, PlaybackPosition>;
  downloads: ReadonlyMap<string, Download>;
  playingEpisodeId?: string | undefined;
  /** The episode the hero's Play or Resume starts: marked "Up next" while nothing plays (vod-detail-06). */
  nextEpisodeId?: string | undefined;
  onPlay: (ep: Episode) => void;
  /** Opens the episode's menu: at the pointer, or under its button. */
  onMenu: (ep: Episode, at: { x: number; y: number }) => void;
}

/** A finished download of the episode whose file is on disk: a press plays it instead of streaming (VL-offline-play). */
export function offlineDownload(d: Download | undefined): Download | undefined {
  return d?.status === 'completed' && d.fileAvailable !== false ? d : undefined;
}

/** Where an episode's finished download is: on its own page of My Videos. */
export const downloadedHref = (f: Pick<EpisodeFacts, 'download'>): string => (f.download ? `/my-videos/${f.download.id}` : '/my-videos');

/** An episode as its card or its row says it. */
export interface EpisodeFacts {
  code: string;
  /** "3. Low Water"; the title alone where that is only the number again ("Episode 3"). */
  name: string;
  watched: boolean;
  playing: boolean;
  upNext: boolean;
  resumable: boolean;
  /** 0 to 1. */
  fraction: number;
  /** How it stands, in words: playing, 12 minutes left, up next. Nothing for one not begun, or watched (its tick says that). */
  state: string | undefined;
  runtime: string | undefined;
  /** When the provider added it. Left out where a whole season came on one day, which tells the episodes apart no better. */
  date: string | undefined;
  /** Its download, unless that was cancelled. */
  download: Download | undefined;
  /** What the button that plays it is called. */
  label: string;
}

/** The facts of a season's episodes, worked out for one at a time. */
export function useEpisodeFacts({
  episodes,
  positions,
  downloads,
  playingEpisodeId,
  nextEpisodeId,
}: Omit<EpisodesProps, 'onPlay' | 'onMenu'>): (ep: Episode) => EpisodeFacts {
  const { t, i18n } = useTranslation('vod');
  const formatRuntime = useFormatRuntime();
  const days = useMemo(() => {
    const format = new Intl.DateTimeFormat(intlLocale(i18n.language), { dateStyle: 'medium' });
    const out = new Map<string, string>();
    for (const ep of episodes) {
      const added = ep.added ? new Date(ep.added) : undefined;
      if (added && !Number.isNaN(added.getTime())) out.set(ep.id, format.format(added));
    }
    return new Set(out.values()).size > 1 ? out : new Map<string, string>();
  }, [episodes, i18n.language]);
  return (ep) => {
    const pos = positions.get(ep.id);
    const code = episodeCode(ep.season, ep.episode);
    const watched = isWatched(pos);
    const playing = ep.id === playingEpisodeId;
    const upNext = !playingEpisodeId && ep.id === nextEpisodeId;
    const resumable = isResumable(pos);
    const fraction = progressFraction(pos);
    const seconds = ep.durationSeconds ?? pos?.durationSeconds;
    // Against the length the player measured, as the bar and the hero's Resume are; the provider's is often off.
    const whole = pos?.durationSeconds || seconds;
    const left = resumable && pos && whole ? timeLeftText((whole - pos.positionSeconds) / 60, t, i18n.language) : undefined;
    const percent = !playing && resumable ? t('percentWatched', { percent: Math.round(fraction * 100) }) : undefined;
    const download = downloads.get(ep.id);
    const plain = ep.title === t('episodeNumber', { number: ep.episode });
    return {
      code,
      name: plain || ep.episode <= 0 ? ep.title : `${ep.episode}. ${ep.title}`,
      watched,
      playing,
      upNext,
      resumable,
      fraction,
      state: playing ? t('nowPlaying') : resumable ? (left ?? percent) : upNext ? t('upNext') : undefined,
      runtime: formatRuntime(seconds),
      date: days.get(ep.id),
      download: download?.status === 'canceled' ? undefined : download,
      label: [
        `${t(resumable ? 'resume' : 'play')} ${code} ${ep.title}`,
        upNext && t('upNext'),
        watched && t('watched'),
        percent,
        offlineDownload(download) && t('downloaded'),
      ]
        .filter(Boolean)
        .join(', '),
    };
  };
}
