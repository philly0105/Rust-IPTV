/** One downloaded episode on the page of its show, or one programme on that of its channel. */

import { FolderOpen, Play, RotateCcw, Trash2 } from 'lucide-react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { isDesktop } from '@/api/transport';
import type { Download } from '@/api/types';
import { timeLeftText } from '@/lib/timeLeft';
import { cn } from '@/ui/cn';
import { ROW_PICTURE } from '@/ui/rows';

import { IconButton } from '../deps';
import { formatBytes, formatClock } from '../lib/format';
import { episodeCode, resumePoint, type EpisodeEntry } from '../lib/myvideos';
import { LineButton, PlayMark, SavedLine } from './SavedLine';

export type EpisodeAction = 'play' | 'redownload' | 'reveal' | 'remove';

/** What a press on the row does. */
export const mainAction = (ep: EpisodeEntry): EpisodeAction => (ep.missing ? 'redownload' : 'play');

export interface EpisodeRowProps {
  episode: EpisodeEntry;
  /** This is what plays. */
  playing: boolean;
  busy: boolean;
  /** The row is the list's tab stop: its buttons join the Tab order after it. */
  tabbable: boolean;
  onAction: (a: EpisodeAction, d: Download) => void;
}

/** A press plays it, from where it was left; one whose file is gone is fetched again with its button. */
export const EpisodeRow = memo(function EpisodeRow({ episode: ep, playing, busy, tabbable, onAction }: EpisodeRowProps) {
  const { t, i18n } = useTranslation('library');
  const lang = i18n.language;
  const d = ep.download;
  const code = episodeCode(ep);
  const name = ep.name || d.subtitle || code || d.title;
  const length = d.durationSeconds;
  const at = ep.missing ? undefined : resumePoint(d, length);
  const tab = tabbable ? 0 : -1;
  return (
    <SavedLine
      testId="episode-row"
      entryKey={`ep-${d.id}`}
      contentType="series"
      data-missing={ep.missing || undefined}
      name={name}
      picture={<EpisodeTile number={ep.episode} playable={!ep.missing} />}
      facts={[playing && <span className="font-semibold text-pale">{t('nowPlaying')}</span>, name !== code && code, !ep.missing && formatBytes(d.totalBytes ?? d.bytesDownloaded, lang)]}
      progress={at !== undefined && length ? at / length : undefined}
      left={at === undefined ? undefined : length ? timeLeftText((length - at) / 60, t, lang) : t('stoppedAt', { time: formatClock(at) })}
      foot={ep.missing && <span className="mt-0.5 truncate text-caption text-warning">{t('fileMissing')}</span>}
      current={playing}
      busy={busy}
      tabbable={tabbable}
      openLabel={ep.missing ? undefined : t('episodePlayAria', { title: name })}
      onOpen={ep.missing ? undefined : () => onAction('play', d)}
      action={
        <>
          {ep.missing ? (
            <LineButton icon={<RotateCcw aria-hidden size={16} />} aria-label={t('episodeRedownloadAria', { title: name })} loading={busy} tabbable={tabbable} data-action="redownload" onClick={() => onAction('redownload', d)}>
              {t('redownload')}
            </LineButton>
          ) : (
            isDesktop && (
              <IconButton
                size="sm"
                label={t('episodeRevealAria', { title: name })}
                tooltip={t('episodeReveal')}
                icon={<FolderOpen aria-hidden size={18} />}
                disabled={busy}
                tabIndex={tab}
                data-action="reveal"
                onClick={() => onAction('reveal', d)}
              />
            )
          )}
          <IconButton
            size="sm"
            label={t('episodeRemoveAria', { title: name })}
            tooltip={t('episodeRemove')}
            icon={<Trash2 aria-hidden size={18} />}
            disabled={busy}
            tabIndex={tab}
            data-action="remove"
            onClick={() => onAction('remove', d)}
          />
        </>
      }
    />
  );
});

/** A download keeps no still of an episode, so its number stands there. */
function EpisodeTile({ number, playable }: { number: number | undefined; playable: boolean }) {
  return (
    <span aria-hidden className={cn(ROW_PICTURE, 'grid place-items-center bg-surface-2 text-title font-bold tabular text-fg-subtle')}>
      {number ?? <Play size={20} />}
      {playable && <PlayMark />}
    </span>
  );
}
