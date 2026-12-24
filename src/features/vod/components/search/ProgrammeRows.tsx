import { Bell, CircleDot, Play, Square } from 'lucide-react';
import { memo, useCallback, useId, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';

import { itemKey, type GuideSearchHit, type Recording, type Source, type SourceKind } from '@/api/types';
import { guideHitLink } from '@/features/live/guide/programmeSearch';
import { useNow } from '@/features/live/hooks/useNow';
import { plainChannelName } from '@/features/live/lib/channelName';
import { useProgramActionsShared, type ProgramActionsShared } from '@/features/recording/components/ProgramActions';
import { StopRecordingDialog } from '@/features/recording/components/StopRecordingDialog';
import { useCancelPending } from '@/features/recording/hooks';
import { airTimeText, clockTime, dayHeading, markFor, programOptions } from '@/features/recording/lib/schedule';
import { intlLocale, numberFormat } from '@/lib/intl';
import { timeLeftText } from '@/lib/timeLeft';
import { joinList } from '@/shell/dashboard/cards';
import { Shot } from '@/shell/Ident';
import { Button, LivePill, ROW, ROW_ACTIONS, ROW_GRID, ROW_HIT, ROW_LINE, ROW_PICTURE, ROW_TEXT, ROW_TITLE, TOUCH_TARGET, cn, useScaledPx } from '@/ui';

import { programmesByDay, type ProgrammeRow } from '../../lib/searchAnswer';

/** Where the buttons leave a row's words little room, what is on where and when wraps rather than losing its end. */
const LINE = cn(ROW_LINE, '@max-[36rem]/row:line-clamp-2 @max-[36rem]/row:whitespace-normal');

/** Other channels a row names before "Show all". */
const ALSO_SHOWN = 4;

/** Stands for the words a translated sentence sets apart ("{{now}} on {{channel}}"): in no provider's text. */
const APART = '\uE000';

/**
 * The rows whose channels were all shown, per history entry (`location.key`), so Back from the
 * guide to a channel that sat behind "Show all" finds its link again and focus can land on it.
 */
const openedRows = new Map<string, ReadonlySet<string>>();

/** What every programme row reads, made once for a list. */
export interface ProgrammeKit {
  now: number;
  schedule: ProgramActionsShared;
  sourceKind(id: string): SourceKind | undefined;
  /** The channel as it is said in a line of text: "ESPN HD (US)". */
  channel(hit: GuideSearchHit): string;
  /** The name of its source, where several are searched. */
  source(hit: GuideSearchHit): string | undefined;
  /** Both. */
  channelIn(hit: GuideSearchHit): string;
  /** The guide, at the programme. */
  open(hit: GuideSearchHit): void;
  watch(hit: GuideSearchHit): void;
  /** Stopping what records now cannot be undone: it asks first. */
  stop(recording: Recording): void;
}

export interface ProgrammeKitOptions {
  sources: readonly Source[];
  showSource: boolean;
  /** `settings.stripCountryPrefix`. */
  strip: boolean;
  onWatch: (hit: GuideSearchHit) => void;
}

/** The kit, and the dialog its rows open: render `dialog` once beside them. */
export function useProgrammeKit({ sources, showSource, strip, onWatch }: ProgrammeKitOptions): { kit: ProgrammeKit; dialog: ReactNode } {
  const navigate = useNavigate();
  const now = useNow();
  const schedule = useProgramActionsShared();
  const [stopping, setStopping] = useState<Recording | null>(null);
  // Mounted with the first question, and kept for the dialog's closing animation.
  const [asked, setAsked] = useState(false);
  const byId = useMemo(() => new Map(sources.map((s) => [s.id, s])), [sources]);
  const kit = useMemo<ProgrammeKit>(() => {
    const channel = (hit: GuideSearchHit) => plainChannelName(hit.channelName, strip);
    const source = (hit: GuideSearchHit) => (showSource ? byId.get(hit.ref.sourceId)?.name : undefined);
    return {
      now,
      schedule,
      sourceKind: (id) => byId.get(id)?.kind,
      channel,
      source,
      channelIn: (hit) => [channel(hit), source(hit)].filter(Boolean).join(' · '),
      open: (hit) => {
        const link = guideHitLink(hit);
        void navigate(link.to, { state: link.state });
      },
      watch: onWatch,
      stop: (recording) => {
        setAsked(true);
        setStopping(recording);
      },
    };
  }, [now, schedule, byId, showSource, strip, navigate, onWatch]);
  return { kit, dialog: asked ? <StopRecordingDialog recording={stopping} onClose={() => setStopping(null)} /> : null };
}

export const isAiring = (row: Pick<ProgrammeRow, 'at' | 'end'>, now: number) => row.at <= now && now < row.end;

/**
 * What can be done with a programme: watched while it is on, else recorded or remembered. In a row the
 * buttons are small, and a narrow one keeps a single button, the one that is switched on before any
 * other. On the answer's card (`place="card"`) Watch is the white one.
 */
export function ProgrammeButtons({ hit, kit, place = 'row' }: { hit: GuideSearchHit; kit: ProgrammeKit; place?: 'row' | 'card' }) {
  const { t, i18n } = useTranslation('live');
  const { index, canRecord, actions } = kit.schedule;
  const { ref, program } = hit;
  const { reminder, recording } = markFor(index, ref, program);
  const cancelling = useCancelPending(recording?.id);
  const [busy, setBusy] = useState<'record' | 'remind' | null>(null);
  const may = programOptions(program, kit.now);
  const target = { ref, channelName: hit.channelName, program };
  // The words a button shows come first in its name, then what it is about.
  const about = (action: string) => `${action}: ${joinList([program.title, kit.channel(hit)], i18n.language)}`;
  const inRow = place === 'row';
  const size = inRow ? 'sm' : 'md';
  const icon = inRow ? 14 : 18;
  const run = (which: 'record' | 'remind', work: () => Promise<unknown>) => {
    setBusy(which);
    void work().finally(() => setBusy(null));
  };
  const watchSay = t(inRow ? 'watch' : 'watchLive');
  const recordSay = t(recording ? (recording.status === 'recording' ? 'stopRecording' : 'cancelRecording') : 'record');
  const remindSay = t(reminder ? 'reminderOn' : 'remindMe');
  const watch = may.record && !may.remind && (
    <Button
      key="watch"
      size={inRow ? 'sm' : 'lg'}
      variant={inRow ? 'secondary' : 'primary'}
      icon={<Play aria-hidden size={icon} className="fill-current" />}
      aria-label={about(watchSay)}
      disabled={!kit.sourceKind(ref.sourceId)}
      onClick={() => kit.watch(hit)}
      data-grid-index={inRow ? undefined : 0}
      data-testid="programme-watch"
    >
      {watchSay}
    </Button>
  );
  const record = ((may.record && canRecord === true) || recording) && (
    <Button
      key="record"
      size={size}
      aria-pressed={!!recording}
      loading={busy === 'record' || cancelling}
      icon={recording?.status === 'recording' ? <Square aria-hidden size={icon} className="fill-current" /> : <CircleDot aria-hidden size={icon} className="text-live" />}
      aria-label={about(recordSay)}
      onClick={() => {
        if (recording?.status === 'recording') kit.stop(recording);
        else run('record', () => (recording ? actions.cancelRecording(recording) : actions.record(target)));
      }}
      data-testid="programme-record"
    >
      {recordSay}
    </Button>
  );
  const remind = (may.remind || reminder) && (
    <Button
      key="remind"
      size={size}
      aria-pressed={!!reminder}
      loading={busy === 'remind'}
      icon={<Bell aria-hidden size={icon} className={reminder ? 'fill-current' : undefined} />}
      aria-label={about(remindSay)}
      onClick={() => run('remind', () => actions.toggleReminder(target, reminder))}
      data-testid="programme-remind"
    >
      {remindSay}
    </Button>
  );
  if (!inRow) return [watch, record, remind];
  const lead = watch || (recording && record) || (reminder && remind) || record || remind;
  return [watch, record, remind].map(
    (button) =>
      button && (
        <span key={button.key} className={cn('contents', button !== lead && '@max-[36rem]/row:hidden')}>
          {button}
        </span>
      ),
  );
}

/** "On now on BBC One, 33m left", or "BBC One, today at 8:45 PM". */
export function ProgrammeLine({ row, kit, solo }: { row: ProgrammeRow; kit: ProgrammeKit; /** All of one channel, which the heading names. */ solo?: boolean }) {
  const { t, i18n } = useTranslation(['vod', 'guide', 'common']);
  const { language } = i18n;
  const others = row.also.length > 0 ? ` +${numberFormat(intlLocale(language)).format(row.also.length)}` : '';
  const channel = `${kit.channel(row.hit)}${others}`;
  if (isAiring(row, kit.now)) {
    const left = timeLeftText((row.end - kit.now) / 60_000, t, language);
    const [before = '', after = ''] = (solo ? joinList([APART, left], language) : t('onNowOn', { now: APART, channel, left })).split(APART);
    return (
      <>
        {before}
        <LivePill dot="still" label={t('guide:airingNow')} className="text-[length:inherit]" />
        {after}
      </>
    );
  }
  const when = airTimeText(row.at, kit.now, t, language);
  if (solo) return <span className="inline-block first-letter:uppercase">{when}</span>;
  const [where = '', after = ''] = joinList([channel, APART], language).split(APART);
  return (
    <>
      {/* A narrow row gives each its own line, so a long channel cannot push the time out. */}
      <span className="@max-[36rem]/row:block @max-[36rem]/row:truncate">{where}</span>
      {when}
      {after}
    </>
  );
}

function RowPicture({ hit }: { hit: GuideSearchHit }) {
  // `ROW_PICTURE`'s 7.5rem on the 15 px root.
  const width = useScaledPx(112);
  return <Shot still={hit.program.icon} name={hit.channelName} logo={hit.logoUrl} number={hit.channelNumber} sourceId={hit.ref.sourceId} width={width} className={ROW_PICTURE} />;
}

/** One programme: a press opens the guide at it, the buttons after it do what can be done with it. */
export const ProgrammeRowItem = memo(function ProgrammeRowItem({ row, kit, solo }: { row: ProgrammeRow; kit: ProgrammeKit; solo?: boolean }) {
  const { hit } = row;
  return (
    <li className={cn(ROW, '@container/row')} data-testid="search-programme">
      <button type="button" data-grid-index={row.index} title={row.also.length > 0 ? [hit, ...row.also.map((a) => a.hit)].map(kit.channelIn).join('\n') : undefined} onClick={() => kit.open(hit)} className={ROW_HIT}>
        <RowPicture hit={hit} />
        <span className={ROW_TEXT}>
          <span dir="auto" className={ROW_TITLE}>
            {hit.program.title}
          </span>
          <span className={LINE} data-testid="search-programme-line">
            <ProgrammeLine row={row} kit={kit} solo={solo} />
          </span>
        </span>
      </button>
      <span className={ROW_ACTIONS}>
        <ProgrammeButtons hit={hit} kit={kit} />
      </span>
    </li>
  );
});

/**
 * Every programme that matches, in the order they air, under a heading per day. A show on several
 * channels at once is one row; each of the others is a link of its own under it.
 */
export const ProgrammeDays = memo(function ProgrammeDays({ rows, kit }: { rows: readonly ProgrammeRow[]; kit: ProgrammeKit }) {
  const { t, i18n } = useTranslation(['vod', 'guide', 'common']);
  const { language } = i18n;
  const listId = useId();
  const days = useMemo(() => programmesByDay(rows), [rows]);
  const fmt = useMemo(() => numberFormat(intlLocale(language)), [language]);
  const entry = useLocation().key;
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => openedRows.get(entry) ?? new Set());
  const toggle = useCallback(
    (key: string) =>
      setOpened((prev) => {
        const next = new Set(prev);
        if (!next.delete(key)) next.add(key);
        openedRows.set(entry, next);
        return next;
      }),
    [entry],
  );
  return (
    <div className="flex flex-col gap-6" data-testid="search-programmes">
      {days.map(({ day, rows: airings }) => {
        const heading = dayHeading(day, kit.now, language);
        const headingId = `${listId}-${day}`;
        return (
          <section key={day}>
            <h2 id={headingId} className="mb-2 flex items-baseline gap-2.5 text-title-sm text-fg" data-testid="search-programme-day">
              <span className="first-letter:uppercase">{heading.label}</span>
              {heading.date ? <span className="text-body-sm font-normal tracking-normal text-fg-subtle">{heading.date}</span> : null}
            </h2>
            <ul aria-labelledby={headingId} className={ROW_GRID}>
              {airings.map((row) => {
                const { hit, also } = row;
                const airing = isAiring(row, kit.now);
                const all = opened.has(row.key);
                return (
                  <li key={row.key} className="min-w-0" data-testid="search-programme">
                    <div className={cn(ROW, '@container/row')}>
                      <button type="button" data-grid-index={row.index} onClick={() => kit.open(hit)} className={ROW_HIT}>
                        <RowPicture hit={hit} />
                        <span className={ROW_TEXT}>
                          <span dir="auto" className={ROW_TITLE}>
                            {hit.program.title}
                          </span>
                          <span className={cn(LINE, 'tabular')}>
                            {airing ? (
                              <LivePill dot="still" label={t('guide:airingNow')} className="text-[length:inherit]" />
                            ) : (
                              <span className="font-medium text-fg" data-testid="search-programme-time">
                                {clockTime(row.at, language)}
                              </span>
                            )}
                            <span aria-hidden> · </span>
                            {airing ? (
                              <>
                                {timeLeftText((row.end - kit.now) / 60_000, t, language)}
                                <span aria-hidden> · </span>
                              </>
                            ) : null}
                            <span dir="auto" data-testid="search-programme-channel">
                              {kit.channel(hit)}
                              {/* A narrow line keeps the channel whole. */}
                              {kit.source(hit) && <span className="@max-[36rem]/row:hidden"> · {kit.source(hit)}</span>}
                            </span>
                          </span>
                        </span>
                      </button>
                      <span className={ROW_ACTIONS}>
                        <ProgrammeButtons hit={hit} kit={kit} />
                      </span>
                    </div>
                    {also.length > 0 && (
                      // Under the row's words, whose edge the links' own padding is taken back to. As pills, for a
                      // finger, they need the row's whole width on a phone.
                      <div
                        role="group"
                        aria-label={hit.program.title}
                        className="-mt-1 mb-1.5 flex flex-wrap items-center gap-x-1 gap-y-0.5 ps-33.5 pe-3 text-caption text-fg-subtle max-sm:ps-25.5 pointer-coarse:mt-0 pointer-coarse:gap-1.5 pointer-coarse:ps-36 pointer-coarse:max-sm:ps-2"
                        data-testid="search-programme-also"
                      >
                        {(all ? also : also.slice(0, ALSO_SHOWN)).map((a) => (
                          <button
                            key={itemKey(a.hit.ref)}
                            type="button"
                            data-grid-index={a.index}
                            onClick={() => kit.open(a.hit)}
                            dir="auto"
                            className={cn(
                              'inline-flex h-7 max-w-full items-center rounded-control px-2.5 font-medium text-fg-muted hover:bg-active hover:text-fg active:bg-pressed pointer-coarse:pill-dark pointer-coarse:px-3.5 pointer-coarse:text-fg',
                              TOUCH_TARGET,
                            )}
                          >
                            {/* From another source than the row's own, it says so. */}
                            <span className="truncate">{a.hit.ref.sourceId === hit.ref.sourceId ? kit.channel(a.hit) : kit.channelIn(a.hit)}</span>
                          </button>
                        ))}
                        {also.length > ALSO_SHOWN && (
                          <button
                            type="button"
                            aria-expanded={all}
                            onClick={() => toggle(row.key)}
                            className={cn('inline-flex h-7 items-center rounded-control px-2.5 font-semibold text-fg hover:bg-active active:bg-pressed', TOUCH_TARGET)}
                          >
                            {/* Every channel counts, the row's own too, as in the palette. */}
                            {all ? t('showLess') : `${t('showAll')} (${fmt.format(also.length + 1)})`}
                          </button>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
});
