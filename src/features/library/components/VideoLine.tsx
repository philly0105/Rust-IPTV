import { Play, RotateCcw } from 'lucide-react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import type { Download } from '@/api/types';
import { timeLeftText } from '@/lib/timeLeft';

import { Poster, useScaledPx } from '../deps';
import { formatBytes, formatClock } from '../lib/format';
import { entrySize, episodeCode, hasMissing, playTarget, resumePoint, type LibraryEntry } from '../lib/myvideos';
import { LINE_POSTER, LineButton, SavedLine } from './SavedLine';

/** LINE_POSTER's width on the 15 px root. */
const POSTER_PX = 45;

export interface VideoLineProps {
  entry: LibraryEntry;
  busy: boolean;
  tabbable: boolean;
  /** Its page, and what that page needs to lead back here. */
  to: string;
  state: unknown;
  onPlay: (d: Download) => void;
  onRedownload: (e: LibraryEntry) => void;
}

/**
 * A downloaded movie, or a show with its downloaded episodes, on a line: how far it was watched, and one
 * button that goes on with it, or fetches again what is gone. A press on the line leads to its page.
 */
export const VideoLine = memo(function VideoLine({ entry, busy, tabbable, to, state, onPlay, onRedownload }: VideoLineProps) {
  const { t, i18n } = useTranslation('library');
  const lang = i18n.language;
  const width = useScaledPx(POSTER_PX);
  const series = entry.kind === 'series';
  const next = playTarget(entry);
  const code = series && next ? episodeCode(entry.episodes.find((e) => e.download === next)!) : '';
  const at = next && resumePoint(next, next.durationSeconds);
  const length = next?.durationSeconds;
  const left = at === undefined ? undefined : length ? timeLeftText(Math.max(1, Math.round((length - at) / 60)), t, lang) : t('stoppedAt', { time: formatClock(at) });
  const missing = hasMissing(entry);
  const size = entrySize(entry);
  return (
    <SavedLine
      testId="video-line"
      entryKey={entry.key}
      contentType={series ? 'series' : 'movie'}
      data-missing={!next || undefined}
      name={entry.title}
      picture={
        <span className={LINE_POSTER}>
          <Poster src={entry.posterUrl} sourceId={(series ? entry.latest : entry.download).ref.sourceId} alt="" label={entry.title} aspect="poster" rounded="sm" width={width} />
        </span>
      }
      facts={[t(series ? 'series' : 'movie'), series && t('episodeCount', { count: entry.episodes.length }), !!size && formatBytes(size, lang)]}
      progress={at !== undefined && length ? at / length : undefined}
      left={at !== undefined ? [code, left].filter(Boolean).join(' · ') : undefined}
      foot={
        missing && (
          <span className="mt-0.5 truncate text-caption text-warning" data-testid="video-missing">
            {series ? t('episodesMissingTitle', { count: entry.missingCount }) : t('fileMissing')}
          </span>
        )
      }
      to={to}
      linkState={state}
      tabbable={tabbable}
      action={
        next ? (
          <LineButton icon={<Play size={14} aria-hidden className="fill-current" />} aria-label={at !== undefined ? t('continueTitle', { title: entry.title, time: formatClock(at) }) : t('playTitle', { title: code ? `${entry.title}, ${code}` : entry.title })} disabled={busy} tabbable={tabbable} data-action="play" onClick={() => onPlay(next)}>
            {at !== undefined ? t('rowResume') : code ? t('playEpisode', { code }) : t('playOffline')}
          </LineButton>
        ) : (
          <LineButton icon={<RotateCcw size={16} aria-hidden />} aria-label={t('episodeRedownloadAria', { title: entry.title })} loading={busy} tabbable={tabbable} data-action="redownload" onClick={() => onRedownload(entry)}>
            {t('redownload')}
          </LineButton>
        )
      }
    />
  );
});
