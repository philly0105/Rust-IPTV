import { Circle } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { EpgProgram, ItemRef, Recording } from '@/api/types';
import { intlLocale, numberFormat } from '@/lib/intl';
import { Button, Dialog, RadioGroup, type RadioGroupOption } from '@/ui';

import { useRecordingCapabilities, useRuleActions, useRuleIndex, useScheduleActions } from '../hooks';
import { canHaveRule, ruleFor } from '../lib/rules';
import { CHANNEL_DURATIONS, clockTime, programOptions } from '../lib/schedule';
import { RemoveRuleDialog } from './SeriesDialogs';
import { StopRecordingDialog } from './StopRecordingDialog';

/** What a recording is asked for: a channel, and the programme it was asked about. */
export interface RecordTarget {
  ref: ItemRef;
  /** The name the app shows for the channel. */
  channelName: string;
  /** At the times the app shows; none without a guide. */
  program?: EpgProgram | undefined;
}

type Choice = 'programme' | 'series' | `${number}`;

const MINUTES: Intl.NumberFormatOptions = { style: 'unit', unit: 'minute', unitDisplay: 'long' };
const HOURS: Intl.NumberFormatOptions = { style: 'unit', unit: 'hour', unitDisplay: 'long' };

/** Every way to record a channel: the programme, all of its airings, or the channel for a while. */
export function RecordDialog({ target, now, onClose }: { target: RecordTarget | null; now: number; onClose(): void }) {
  const { t } = useTranslation('live');
  // The words stay up while the dialog closes.
  const [shown, setShown] = useState(target);
  if (target && target !== shown) setShown(target);
  return (
    <Dialog open={target !== null} onClose={onClose} title={t('recordProgramme', { title: shown?.channelName ?? '' })} size="sm" testId="record-dialog">
      {shown && <RecordChoices key={`${shown.ref.itemId} ${shown.program?.start ?? ''}`} target={shown} now={now} onClose={onClose} />}
    </Dialog>
  );
}

function RecordChoices({ target, now, onClose }: { target: RecordTarget; now: number; onClose(): void }) {
  const { t, i18n } = useTranslation(['live', 'guide']);
  const locale = intlLocale(i18n.language);
  const { record } = useScheduleActions();
  const { addRule } = useRuleActions();
  const rules = useRuleIndex();
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const { ref, channelName, program } = target;
  const whole = !!program && programOptions(program, now).record;
  const rule = program && ruleFor(rules, ref, program.title);
  // Rules match the XMLTV guide only: one made from the provider's own guide would never record.
  const series = !!program && !rule && !program.fromProvider && canHaveRule(ref, program.title);
  const [choice, setChoice] = useState<Choice>(whole ? 'programme' : '60');
  const length = (m: number) => (m < 60 ? numberFormat(locale, MINUTES).format(m) : numberFormat(locale, HOURS).format(m / 60));
  const options: RadioGroupOption<Choice>[] = [
    ...(whole ? [{ value: 'programme' as const, label: <Name>{program.title}</Name>, description: t('library:scheduledUntil', { time: clockTime(Date.parse(program.end), i18n.language) }) }] : []),
    ...(series ? [{ value: 'series' as const, label: t('recordEveryAiring'), description: t('guide:seriesConfirmBody') }] : []),
    ...CHANNEL_DURATIONS.map((m) => ({ value: `${m}` as Choice, label: length(m) })),
  ];
  const go = async () => {
    if (busy) return;
    setBusy(true);
    const ok =
      choice === 'series' && program
        ? await addRule({ ref, channelName, title: program.title })
        : await record(choice === 'programme' && program ? { ref, channelName, program } : { ref, channelName, durationMinutes: Number(choice) });
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <>
      <RadioGroup<Choice> label={t('recordMenu')} value={choice} options={options} onValueChange={setChoice} className="-mx-1.5" />
      {rule && (
        <Button size="sm" variant="ghost" className="mt-3" onClick={() => setRemoving(true)}>
          {t('guide:removeRuleFor', { title: rule.title })}
        </Button>
      )}
      <div className="mt-6 flex flex-wrap justify-end gap-2.5">
        <Button variant="ghost" onClick={onClose}>
          {t('cancel')}
        </Button>
        <Button variant="primary" icon={<Circle aria-hidden size={16} className="fill-live text-live" />} loading={busy} onClick={() => void go()} data-testid="record-go">
          {t('record')}
        </Button>
      </div>
      <RemoveRuleDialog rule={removing ? (rule ?? null) : null} onClose={() => setRemoving(false)} />
    </>
  );
}

function Name({ children }: { children: ReactNode }) {
  return (
    <span dir="auto" className="text-match-parent [overflow-wrap:anywhere]">
      {children}
    </span>
  );
}

export interface RecordDialogs {
  /** Asks what of the channel to record. */
  ask(target: RecordTarget): void;
  /** Stops a recording, once that is confirmed, or cancels one that has not started. */
  stop(recording: Recording): void;
  /** To be drawn once by the page. */
  dialogs: ReactNode;
}

/** A page's recording dialogs. They hold what they were opened for, so the menu that opened them can go. */
export function useRecordDialogs(now: number): RecordDialogs {
  const { cancelRecording } = useScheduleActions();
  const [asked, setAsked] = useState<RecordTarget | null>(null);
  const [stopping, setStopping] = useState<Recording | null>(null);
  // Mounted when first used, and kept for their way out.
  const [used, setUsed] = useState(false);
  return {
    ask(target) {
      setUsed(true);
      setAsked(target);
    },
    stop(recording) {
      if (recording.status !== 'recording') {
        void cancelRecording(recording);
        return;
      }
      // One that is writing now cannot be taken up again: that asks first.
      setUsed(true);
      setStopping(recording);
    },
    dialogs: used && (
      <>
        <RecordDialog target={asked} now={now} onClose={() => setAsked(null)} />
        <StopRecordingDialog recording={stopping} onClose={() => setStopping(null)} />
      </>
    ),
  };
}

/** Whether recording can be offered at all: a server without mpv cannot. */
export function useCanRecord(): boolean {
  return useRecordingCapabilities().data?.supported === true;
}
