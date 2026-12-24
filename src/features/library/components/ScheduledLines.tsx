import { Bell, Play, Square, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { invalidate } from '@/api/query';
import { rpc } from '@/api/transport';
import type { Recording, RecordingFile, RecordingStatus, Reminder } from '@/api/types';
import { useDisplayPrefs } from '@/features/live/hooks/useDisplayPrefs';
import { plainChannelName } from '@/lib/channelName';
import { IconButton, LivePill, ProgressBar } from '@/ui';
import { cn } from '@/ui/cn';

import {
  StopRecordingDialog,
  clockDuration,
  clockRange,
  clockTime,
  elapsedSeconds,
  errorDescription,
  recordingFraction,
  recordingStartedAt,
  stoppedEarly,
  useCancelPending,
  useRecordingProgress,
  useScheduleActions,
  useToast,
  type UpcomingEntry,
} from '../deps';
import { useClock } from '../hooks/useClock';
import { usePlayRecording } from '../hooks/useRecordingFiles';
import { formatBytes } from '../lib/format';
import { k } from '../lib/keys';
import { recordingNote } from '../lib/recordingNote';
import { ChannelShot } from './ChannelShot';
import { Facts } from './Facts';
import { recordedAt } from './RecordingLine';
import { LineButton, SavedLine } from './SavedLine';

/** Minutes a recording runs before and after its programme. */
export type Padding = { before: number; after: number };

/** What the programme is called, or the channel recorded without one, and the channel beside it. */
function useNames(item: Recording | Reminder): { name: string; channel: string | undefined } {
  const { stripCountryPrefix } = useDisplayPrefs();
  const channel = plainChannelName(item.channelName, stripCountryPrefix);
  return item.title ? { name: item.title, channel } : { name: channel, channel: undefined };
}

/** A recording that is being written: how long it runs, what it takes on disk, and Stop. */
export function RecordingNowLine({ recording: r }: { recording: Recording }) {
  const { t, i18n } = useTranslation('library');
  const lang = i18n.language;
  const now = useClock(1000);
  const live = useRecordingProgress((s) => s.byId[r.id]);
  const stopping = useCancelPending(r.id);
  const [confirm, setConfirm] = useState(false);
  const { name, channel } = useNames(r);
  const reconnecting = r.errorCode === 'reconnecting';
  return (
    <>
      <SavedLine
        testId="recording-now-row"
        entryKey={`n-${r.id}`}
        contentType="live"
        data-recording-id={r.id}
        name={name}
        picture={<ChannelShot name={r.channelName} channel={r.ref} />}
        facts={[channel, t('scheduledUntil', { time: clockTime(Date.parse(r.end) + r.paddingAfterMinutes * 60_000, lang) })]}
        foot={
          <span className="tabular mt-1 flex min-w-0 items-center gap-2.5 text-caption text-fg-muted">
            {/* From when it began writing, in step with the clock beside it. On a phone what is wrong needs its room. */}
            <ProgressBar
              value={recordingFraction(r, now) * 100}
              size="xs"
              tone="fg"
              className={cn('w-28 shrink-0 max-sm:w-12', reconnecting && 'max-sm:hidden')}
              label={t('scheduledProgressFor', { title: name })}
            />
            <span className="min-w-0 truncate">
              <LivePill size="sm" dot="still" label={<span data-testid="recording-rec">{t('scheduledRec')}</span>} />{' '}
              <Facts
                parts={[
                  clockDuration(elapsedSeconds(r, now)),
                  reconnecting && <span className="text-warning">{t('scheduledReconnecting')}</span>,
                  formatBytes(live?.bytes ?? r.bytes, lang),
                ]}
              />
            </span>
          </span>
        }
        action={
          <LineButton
            tabbable
            icon={<Square size={12} aria-hidden className="fill-current text-live" />}
            loading={stopping}
            aria-label={t('scheduledStop', { title: name })}
            onClick={() => setConfirm(true)}
            data-testid="recording-stop"
          >
            {t('scheduledStopShort')}
          </LineButton>
        }
      />
      <StopRecordingDialog recording={confirm ? r : null} onClose={() => setConfirm(false)} />
    </>
  );
}

/** A reminder or a recording to come. `padding`: the one the section's heading says for all. */
export function UpcomingLine({ entry, padding }: { entry: UpcomingEntry; padding: Padding | undefined }) {
  const { t, i18n } = useTranslation('library');
  const { toast } = useToast();
  const actions = useScheduleActions();
  const isReminder = entry.type === 'reminder';
  const item: Reminder | Recording = isReminder ? entry.reminder : entry.recording;
  const { name, channel } = useNames(item);
  const own =
    entry.type === 'recording' && entry.recording.kind === 'programme' ? { before: entry.recording.paddingBeforeMinutes, after: entry.recording.paddingAfterMinutes } : undefined;
  const ownPadding = own && (own.before > 0 || own.after > 0) && (own.before !== padding?.before || own.after !== padding?.after) ? own : undefined;
  const cancelling = useCancelPending(isReminder ? undefined : entry.recording.id);
  const [removing, setRemoving] = useState(false);
  const busy = cancelling || removing;

  // One press cancels, so the toast has an Undo that puts the recording or the reminder back for the
  // same programme. The core applies the padding from Settings again.
  const undoFailed = (e: unknown) => toast({ variant: 'error', title: t('undoFailed'), description: errorDescription(e) });
  const cancel = async () => {
    if (entry.type === 'recording') {
      const r = entry.recording;
      const again = r.kind === 'programme' && r.status === 'scheduled' && r.title;
      await actions.cancelRecording(
        r,
        again
          ? {
              undo: {
                label: t('undo'),
                onClick: () => {
                  void actions.record({ ref: r.ref, channelName: r.channelName, program: { title: r.title ?? name, start: r.start, end: r.end } }).catch(undoFailed);
                },
              },
            }
          : undefined,
      );
      return;
    }
    const reminder = entry.reminder;
    setRemoving(true);
    try {
      await rpc('reminders.remove', { id: reminder.id });
      toast({
        title: t('scheduledReminderRemoved', { title: name }),
        action: {
          label: t('undo'),
          onClick: () => {
            rpc('reminders.add', { ref: reminder.ref, channelName: reminder.channelName, title: reminder.title, start: reminder.start, end: reminder.end })
              .then(() => invalidate('reminders.'))
              .catch(undoFailed);
          },
        },
      });
      // Stays pending until the refreshed list drops the line.
      await invalidate('reminders.');
    } catch (e) {
      toast({ variant: 'error', title: t('scheduledCancelFailed'), description: errorDescription(e) });
      setRemoving(false);
      void invalidate('reminders.');
    }
  };

  return (
    <SavedLine
      testId="upcoming-row"
      entryKey={`u-${entry.type}:${entry.id}`}
      contentType="live"
      data-kind={entry.type}
      name={name}
      picture={<ChannelShot name={item.channelName} channel={item.ref} />}
      // The time first: a long channel name would push it out of the line.
      facts={[<span className="tabular text-fg">{clockRange(Date.parse(item.start), Date.parse(item.end), i18n.language)}</span>, channel]}
      foot={
        <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-caption text-fg-muted">
          {isReminder ? (
            <Bell size={12} aria-hidden className="shrink-0 fill-current" data-testid="upcoming-reminder-mark" />
          ) : (
            <span aria-hidden className="mx-0.5 size-2 shrink-0 rounded-full bg-live-dot" data-testid="upcoming-record-mark" />
          )}
          <span className="min-w-0 truncate">
            <Facts parts={[t(isReminder ? 'scheduledKindReminder' : 'scheduledKindWillRecord'), ownPadding && t('scheduledPadding', ownPadding)]} />
          </span>
        </span>
      }
      action={
        <LineButton
          tabbable
          icon={<X size={16} aria-hidden />}
          loading={busy}
          aria-label={t(isReminder ? 'scheduledCancelReminder' : 'scheduledCancelRecording', { title: name })}
          onClick={() => void cancel()}
          data-testid="upcoming-cancel"
        >
          {t('common:cancel')}
        </LineButton>
      }
    />
  );
}

/** What stands out of the quiet "Completed". */
const STATUS_TONE: Partial<Record<RecordingStatus, string>> = { failed: 'text-danger', missed: 'text-warning' };

/** A recording that is over: how it went and, when its file is there (`file`, its first part), Play. */
export function FinishedLine({ recording: r, file }: { recording: Recording; file: RecordingFile | undefined }) {
  const { t, i18n } = useTranslation('library');
  const { toast } = useToast();
  const playRecording = usePlayRecording();
  const lang = i18n.language;
  const [removing, setRemoving] = useState(false);
  const { name, channel } = useNames(r);
  const early = stoppedEarly(r);
  const note = recordingNote(r, t);
  // A series picks up its next airing by itself; a one-off has nothing to try again.
  const seriesNext = r.ruleId && (r.status === 'failed' || r.status === 'missed');

  const remove = async () => {
    setRemoving(true);
    try {
      await rpc('recordings.remove', { id: r.id });
      // Stays pending until the refreshed list drops the line.
      await invalidate('recordings.');
    } catch (e) {
      toast({ variant: 'error', title: t('scheduledRemoveFailed'), description: errorDescription(e) });
      setRemoving(false);
      void invalidate('recordings.');
    }
  };
  const play = file && (() => void playRecording(file));

  return (
    <SavedLine
      testId="finished-row"
      entryKey={`f-${r.id}`}
      contentType="live"
      data-status={r.status}
      name={name}
      picture={<ChannelShot name={r.channelName} channel={r.ref} />}
      // When the recording itself began: a programme joined part-way starts after the programme does.
      facts={[channel, recordedAt(recordingStartedAt(r), lang)]}
      foot={
        <span className="tabular mt-0.5 grid min-w-0 text-caption text-fg-muted">
          <span className="truncate">
            <Facts
              parts={[
                <span className={cn('font-medium', early ? 'text-warning' : STATUS_TONE[r.status])} data-status={early ? 'stoppedEarly' : r.status}>
                  {early ? t('recStatusStoppedEarly') : t(k('recStatus', r.status))}
                </span>,
                r.bytes > 0 && formatBytes(r.bytes, lang),
              ]}
            />
          </span>
          {/* Why, and what helps: a sentence or two, which need their lines. */}
          {(note || seriesNext) && (
            <span className="text-pretty" title={r.error}>
              {note && <span>{note}</span>} {seriesNext && <span>{t('scheduledSeriesNext')}</span>}
            </span>
          )}
        </span>
      }
      openLabel={play && t('recPlay', { name })}
      onOpen={play}
      action={
        play ? (
          <>
            {/* On a phone the words need its room, and a press on them plays too. */}
            <LineButton tabbable icon={<Play size={14} aria-hidden className="fill-current" />} aria-label={t('recPlay', { name })} className="max-sm:hidden" onClick={play} data-testid="finished-play">
              {t('playOffline')}
            </LineButton>
            {/* X, not a bin: the line leaves this list and its files stay in My videos. */}
            <IconButton
              size="sm"
              label={t('scheduledRemove', { title: name })}
              tooltip={t('scheduledRemoveTip')}
              icon={<X size={16} aria-hidden />}
              loading={removing}
              onClick={() => void remove()}
              data-testid="finished-remove"
            />
          </>
        ) : (
          <LineButton tabbable icon={<Trash2 size={16} aria-hidden />} aria-label={t('scheduledRemove', { title: name })} loading={removing} onClick={() => void remove()} data-testid="finished-remove">
            {t('actionRemove')}
          </LineButton>
        )
      }
    />
  );
}
