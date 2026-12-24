import { CalendarClock, History, Link2, Lock, Play, RotateCcw, Settings } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { itemKey, type Channel, type EpgProgram, type SourceKind } from '@/api/types';
import { ensureUnlocked } from '@/features/parental/gate';
import { usePlayerStore } from '@/features/player';
import { ProgramActionsView, ScheduleMarkView, dayHeading, useProgramActionsShared } from '@/features/recording';
import { timeLeftText } from '@/lib/timeLeft';
import { Button, Dialog, EmptyState, ErrorState, LivePill, ProgressBar, Skeleton, buttonClass, cn, errorDescription, toast } from '@/ui';

import { useChannelPrograms } from '../hooks/useChannelPrograms';
import { useDisplayPrefs } from '../hooks/useDisplayPrefs';
import { useShortEpgEnabled } from '../hooks/useShortEpg';
import { archivePath, canBrowseArchive } from '../lib/archive';
import { displayChannelName, plainChannelName } from '../lib/channelName';
import { canCatchUp, floorTo, formatClock, HOUR, isValidProgram, localDayKey, localDayStart, MINUTE, minutesLeft, ms, programProgress, programWhen, shiftPrograms } from '../lib/epgTime';
import { playCatchup } from '../lib/playback';

/** How far back the sheet goes: an evening. The channel's own page has the days before. */
const BACK = 6 * HOUR;
const AHEAD = 24 * HOUR;

export interface ProgramsSheetProps {
  /** Null keeps it closed. */
  channel: Channel | null;
  kind: SourceKind | undefined;
  locked: boolean;
  now: number;
  /** Where the guide opens on this channel. */
  guideHref: string;
  /** Where the way back from the channel's catch-up page leads. */
  from: string;
  onClose(): void;
  onWatch(channel: Channel): void;
  onMapGuide(channel: Channel): void;
}

/** What has been on a channel this evening, what is on, and what comes: to watch, to record, to be reminded of. */
export function ProgramsSheet({ channel, onClose, ...rest }: ProgramsSheetProps) {
  const { t } = useTranslation('live');
  const { stripCountryPrefix: strip } = useDisplayPrefs();
  // The list stays up while the sheet closes.
  const [shown, setShown] = useState(channel);
  if (channel && channel !== shown) setShown(channel);
  return (
    <Dialog
      open={channel !== null}
      onClose={onClose}
      title={t('programsOn', { channel: shown ? plainChannelName(shown.name, strip) : '' })}
      size="md"
      testId="programs-sheet"
      bodyClassName="px-0 pb-4"
    >
      {shown && <Programs key={itemKey(shown.ref)} channel={shown} strip={strip} onClose={onClose} {...rest} />}
    </Dialog>
  );
}

function Programs({ channel, kind, locked, now, strip, guideHref, from: backTo, onClose, onWatch, onMapGuide }: Omit<ProgramsSheetProps, 'channel'> & { channel: Channel; strip: boolean }) {
  const { t, i18n } = useTranslation('live');
  const { epgOffsetMinutes } = useDisplayPrefs();
  const offset = epgOffsetMinutes * MINUTE;
  const archive = canBrowseArchive(channel, kind);
  // Steps of a quarter of an hour, so the questions to the guide stay the same between renders.
  const anchor = floorTo(now, 15 * MINUTE);
  const guide = useChannelPrograms(locked ? undefined : channel, kind, anchor - (archive ? BACK : 0) - offset, anchor + AHEAD - offset, {
    enabled: useShortEpgEnabled(kind),
    guideNow: now - offset,
  });
  const programs = useMemo(
    () =>
      shiftPrograms(guide.programs, epgOffsetMinutes)
        .filter(isValidProgram)
        // What is over is of use only where it can still be watched.
        .filter((p) => ms(p.end) > now || canCatchUp(p, channel, kind, now)),
    [guide.programs, epgOffsetMinutes, channel, kind, now],
  );
  const shared = useProgramActionsShared();
  const name = displayChannelName(channel.name, strip);
  const playing = usePlayerStore((s) => (s.source?.ref && itemKey(s.source.ref) === itemKey(channel.ref) ? (s.source.isLive ? 'live' : (s.source.catchupProgramStart ?? '')) : null));

  // It opens on what is on, under the programme before it.
  const list = useRef<HTMLUListElement>(null);
  const placed = useRef(false);
  useLayoutEffect(() => {
    const rows = [...(list.current?.querySelectorAll<HTMLElement>('[data-when]') ?? [])];
    const at = rows.findIndex((row) => row.dataset['when'] !== 'past');
    const box = list.current?.parentElement;
    if (placed.current || at < 0 || !box) return;
    placed.current = true;
    // By offsets: the sheet is still growing into place, and a rectangle would be of that moment's size.
    const row = rows[Math.max(0, at - 1)]!;
    box.scrollTop = row.offsetTop - (row.offsetParent === box ? 0 : box.offsetTop);
    // The sheet took the focus itself while the guide was on its way: the main button has it from here.
    const sheet = box.closest<HTMLElement>('[role="dialog"]');
    if (sheet && document.activeElement === sheet) sheet.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true });
  }, [programs.length]);

  const watch = (p: EpgProgram, from?: number) => {
    if (!kind) return;
    onClose();
    playCatchup(channel, kind, p, undefined, name, from).catch((err: unknown) => toast({ title: t('catchupFailed'), description: errorDescription(err), variant: 'error' }));
  };

  if (locked) {
    return (
      <EmptyState
        icon={<Lock size={24} />}
        title={t('lockedGuide')}
        action={
          <Button
            variant="primary"
            onClick={() => void ensureUnlocked([{ ref: channel.ref, categoryId: channel.categoryId, title: plainChannelName(channel.name, strip) }])}
            data-testid="programs-unlock"
          >
            {t('unlock')}
          </Button>
        }
      />
    );
  }
  if (guide.error && programs.length === 0) return <ErrorState error={guide.error} title={t('ribbonFailed')} onRetry={guide.refetch} />;
  if (guide.isLoading && programs.length === 0) {
    return (
      <div role="status" aria-busy="true" aria-label={t('loadingGuide')} className="grid gap-4 px-(--dialog-gutter)">
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i} className="flex items-center gap-4">
            <Skeleton className="h-3.5 w-14 shrink-0" />
            <span className="grid flex-1 gap-2">
              <Skeleton className="h-3.5 w-2/5" />
              <Skeleton className="h-3 w-4/5 opacity-70" />
            </span>
          </span>
        ))}
      </div>
    );
  }
  if (programs.length === 0) {
    return (
      <EmptyState
        icon={<CalendarClock size={24} />}
        title={t('noGuideShort')}
        description={t('noGuideHint')}
        action={
          <>
            <Button variant="primary" icon={<Link2 aria-hidden size={16} />} onClick={() => onMapGuide(channel)} data-testid="programs-map">
              {t('mapEpg')}
            </Button>
            <Link to="/settings/epg" className={buttonClass('ghost')}>
              <Settings aria-hidden size={16} />
              {t('epgSettings')}
            </Link>
          </>
        }
      />
    );
  }

  return (
    <>
      <ul ref={list} className="grid px-[calc(var(--dialog-gutter)-0.75rem)]">
        {programs.map((p, i) => {
          const at = ms(p.start);
          const when = programWhen(p, now);
          const before = programs[i - 1];
          const newDay = before ? localDayKey(ms(before.start)) !== localDayKey(at) : localDayKey(at) !== localDayKey(now);
          const again = canCatchUp(p, channel, kind, now);
          const plays = playing === 'live' ? when === 'now' : playing !== null && playing === p.start;
          const heading = newDay ? dayHeading(localDayStart(at), now, i18n.language) : undefined;
          return (
            <li key={`${p.start}|${p.title}`} className="contents">
              {heading && (
                <h3 className="px-3 pt-4 pb-1.5 text-body-sm font-semibold text-fg-muted first-letter:uppercase">
                  {[heading.label, heading.date].filter(Boolean).join(' · ')}
                </h3>
              )}
              <div
                data-when={when}
                aria-current={plays ? 'true' : undefined}
                className={cn(
                  'group/next relative grid grid-cols-[4.25rem_minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-2 rounded-lg px-3 py-2.5',
                  // On a phone the words of what can be watched get the row, and its buttons a line under them.
                  when !== 'future' && 'max-sm:grid-cols-[4.25rem_minmax(0,1fr)]',
                  when === 'now' ? 'bg-active' : 'hover:bg-hover',
                )}
              >
                <span className={cn('self-start text-body-sm leading-5.5 tabular', when === 'now' ? 'text-fg' : 'text-fg-muted')}>{formatClock(at, i18n.language)}</span>
                <span className={cn('grid min-w-0 gap-0.5', when === 'now' && 'sm:col-span-2')}>
                  <span className="flex min-w-0 items-center gap-2">
                    <span dir="auto" title={p.title} className="line-clamp-1 text-match-parent text-ui leading-5.5 font-semibold text-fg max-sm:line-clamp-2">
                      {p.title}
                    </span>
                    {plays && <LivePill size="sm" dot="still" label={t('player:nowPlaying')} className="shrink-0" />}
                    <ScheduleMarkView index={shared.index} channelRef={channel.ref} program={p} />
                  </span>
                  {p.description && (
                    <span dir="auto" className="line-clamp-2 text-match-parent text-body-sm text-fg-muted">
                      {p.description}
                    </span>
                  )}
                  {when === 'now' && (
                    <span className="mt-1.5 flex items-center gap-3">
                      <ProgressBar value={programProgress(p, now)} max={1} decorative className="max-w-44 flex-1" />
                      <span className="text-caption text-fg-muted tabular">{timeLeftText(minutesLeft(p, now), t, i18n.language)}</span>
                    </span>
                  )}
                </span>
                <span
                  className={cn(
                    'flex shrink-0 flex-wrap items-center gap-1.5',
                    when === 'past' && 'max-sm:col-start-2',
                    // What is on has the most to choose from: on a line of its own, under the words.
                    when === 'now' && 'col-span-2 col-start-2',
                    when === 'future' && '[@media(hover:hover)]:opacity-0 group-focus-within/next:opacity-100 group-hover/next:opacity-100',
                  )}
                >
                  {when === 'past' && again && (
                    <Button size="sm" icon={<Play aria-hidden size={14} className="fill-current" />} aria-label={`${t('watch')}: ${p.title}`} onClick={() => watch(p)} data-testid="programs-watch">
                      {t('watch')}
                    </Button>
                  )}
                  {when === 'now' && playing !== 'live' && (
                    <Button
                      size="sm"
                      variant="primary"
                      data-autofocus=""
                      icon={<Play aria-hidden size={14} className="fill-current" />}
                      onClick={() => {
                        onClose();
                        onWatch(channel);
                      }}
                      data-testid="programs-live"
                    >
                      {t('watchLive')}
                    </Button>
                  )}
                  {when === 'now' && again && (
                    <Button size="sm" icon={<RotateCcw aria-hidden size={14} />} onClick={() => watch(p, 0)} data-testid="programs-restart">
                      {t('startOver')}
                    </Button>
                  )}
                  {when !== 'past' && <ProgramActionsView variant="icons" channelRef={channel.ref} channelName={name} program={p} now={now} shared={shared} />}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex flex-wrap gap-1.5 px-[calc(var(--dialog-gutter)-1.125rem)]">
        {archive && (
          <Link to={archivePath(channel.ref)} state={{ from: backTo }} className={buttonClass('ghost')} data-testid="programs-archive">
            <History aria-hidden size={16} />
            {t('browseArchive')}
          </Link>
        )}
        <Link to={guideHref} className={buttonClass('ghost')}>
          <CalendarClock aria-hidden size={16} />
          {t('openGuide')}
        </Link>
        {programs.some((p) => p.fromProvider) && (
          <span className="ms-auto self-center px-4.5 text-caption text-fg-subtle" data-testid="programs-from-provider">
            {t('fromProvider')}
          </span>
        )}
      </div>
    </>
  );
}
