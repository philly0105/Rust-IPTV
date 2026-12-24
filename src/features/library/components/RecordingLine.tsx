import { Play, Trash2 } from 'lucide-react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import type { RecordingFile } from '@/api/types';
import { useDisplayPrefs } from '@/features/live/hooks/useDisplayPrefs';
import { plainChannelName } from '@/lib/channelName';
import { dateTimeFormat, intlLocale } from '@/lib/intl';
import { LivePill } from '@/ui';

import { useRecordings } from '../deps';
import { formatBytes, formatDuration } from '../lib/format';
import { recordingName } from '../lib/myvideos';
import { ChannelShot } from './ChannelShot';
import { Facts } from './Facts';
import { LineButton, SavedLine } from './SavedLine';

const DATE_THIS_YEAR: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
const DATE_OTHER_YEAR: Intl.DateTimeFormatOptions = { ...DATE_THIS_YEAR, year: 'numeric' };

/** "Nov 16, 4:12 PM": the year only when it is not this one. */
export function recordedAt(at: number, lang: string): string {
  if (!Number.isFinite(at)) return '';
  const sameYear = new Date(at).getFullYear() === new Date().getFullYear();
  return dateTimeFormat(intlLocale(lang), sameYear ? DATE_THIS_YEAR : DATE_OTHER_YEAR).format(at);
}

export interface RecordingLineProps {
  file: RecordingFile;
  tabbable: boolean;
  onPlay: (f: RecordingFile) => void;
  onRemove: (f: RecordingFile) => void;
  onMenu: (f: RecordingFile, pos: { x: number; y: number }) => void;
}

/**
 * A recording's file on a line: the programme, its channel and when it was, and Play, which a press on
 * the line does too. One whose file is gone says so, and can only be taken off the list.
 */
export const RecordingLine = memo(function RecordingLine({ file: f, tabbable, onPlay, onRemove, onMenu }: RecordingLineProps) {
  const { t, i18n } = useTranslation('library');
  const lang = i18n.language;
  const { stripCountryPrefix } = useDisplayPrefs();
  const recordings = useRecordings().data;
  const channel = f.recordingId ? recordings?.find((r) => r.id === f.recordingId)?.ref : undefined;
  const name = recordingName(f, stripCountryPrefix);
  const there = f.fileAvailable;
  return (
    <SavedLine
      testId="recording-file"
      entryKey={`r-${f.id}`}
      contentType="live"
      data-available={there}
      name={name}
      picture={<ChannelShot name={f.channelName ?? name} channel={channel} />}
      facts={[f.title && f.channelName && plainChannelName(f.channelName, stripCountryPrefix), recordedAt(Date.parse(f.date), lang), f.part && t('recPart', { n: f.part })]}
      foot={
        <span className="tabular mt-0.5 truncate text-caption text-fg-muted">
          <Facts
            parts={[
              // The same mark as what records now on the Scheduled page.
              f.status === 'recording' && <LivePill size="sm" dot="still" label={t('scheduledNow')} />,
              !there && (
                <span className="text-warning" data-testid="recording-missing">
                  {t('fileMissing')}
                </span>
              ),
              !!f.durationSeconds && formatDuration(f.durationSeconds, { locale: lang, t: (key, vars) => i18n.t(`vod:${key}`, vars) }),
              there && formatBytes(f.sizeBytes, lang),
            ]}
          />
        </span>
      }
      openLabel={there ? t('recPlay', { name }) : undefined}
      onOpen={there ? () => onPlay(f) : undefined}
      tabbable={tabbable}
      onMenu={there ? (pos) => onMenu(f, pos) : undefined}
      action={
        there ? (
          // On a phone the words need its room, and a press on them plays too.
          <LineButton icon={<Play size={14} aria-hidden className="fill-current" />} aria-label={t('recPlay', { name })} tabbable={tabbable} className="max-sm:hidden" data-action="play" onClick={() => onPlay(f)} data-testid="recording-play">
            {t('playOffline')}
          </LineButton>
        ) : (
          <LineButton icon={<Trash2 size={16} aria-hidden />} aria-label={t('scheduledRemove', { title: name })} tabbable={tabbable} data-action="remove" onClick={() => onRemove(f)} data-testid="recording-remove">
            {t('actionRemove')}
          </LineButton>
        )
      }
    />
  );
});
