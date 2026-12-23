import { AudioLines, CalendarX2, Download, History, Play, Radio, SearchX } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useParams } from 'react-router';

import { invalidate, useRpcQuery } from '@/api/query';
import { rpc } from '@/api/transport';
import { sameRef, type Channel, type EpgProgram, type ItemRef, type SourceKind } from '@/api/types';
import { downloadToastId } from '@/features/library/lib/queue';
import { PlayerStage, usePlayerStore } from '@/features/player';
import { plainChannelName } from '@/lib/channelName';
import { useShell } from '@/shell';
import { BackButton, Button, buttonClass, cn, EmptyState, ErrorState, IconButton, LivePill, Page, Skeleton, Tabs, useToast, errorDescription } from '@/ui';

import { useArchiveDay } from '../hooks/useArchiveDay';
import { useDisplayPrefs } from '../hooks/useDisplayPrefs';
import { useNow } from '../hooks/useNow';
import { useShortEpgEnabled } from '../hooks/useShortEpg';
import {
  archiveDayCount,
  archiveDays,
  archiveHourSlots,
  archiveProgramState,
  canBrowseArchive,
  dayRange,
  dayStart,
  initialProgramIndex,
  programsInDay,
  type ArchiveProgramState,
} from '../lib/archive';
import { displayChannelName } from '../lib/channelName';
import { formatClock, formatDay, formatRange, HOUR, minutesLeft, ms } from '../lib/epgTime';
import { canDownloadCatchup, catchupDownloadArgs, playCatchup, playChannel } from '../lib/playback';
import { ChannelLogo } from './ChannelLogo';

function isChannel(item: { ref: ItemRef } | undefined): item is Channel {
  return !!item && item.ref.contentType === 'live' && 'isRadio' in item && 'name' in item;
}

/** Catch-up archive of one channel: a day picker and that day's programmes. */
export function ArchivePage() {
  const { t } = useTranslation('live');
  const { sourceId = '', channelId = '' } = useParams();
  const ref = useMemo<ItemRef>(() => ({ sourceId, contentType: 'live', itemId: channelId }), [sourceId, channelId]);
  const item = useRpcQuery('catalog.item', { ref }, { enabled: !!sourceId && !!channelId });
  const source = useRpcQuery('sources.get', { id: sourceId }, { enabled: !!sourceId });
  const prefs = useDisplayPrefs();
  const channel = isChannel(item.data) ? item.data : undefined;
  const kind = source.data?.kind;
  const name = channel ? displayChannelName(channel.name, prefs.stripCountryPrefix) : '';

  const shell = useShell();
  // The channel's name is the title (the content does not repeat it), as the guide and Live TV name
  // it ("ESPN HD (US)", not the provider's "US| ESPN HD"); the archive's reach and the source are
  // the subtitle.
  const title = (channel && plainChannelName(channel.name, prefs.stripCountryPrefix)) || t('archiveTitle');
  const browsable = !!channel && !!kind && canBrowseArchive(channel, kind);
  const subtitle = [browsable ? t('archiveDays', { count: archiveDayCount(channel) }) : '', source.data?.name ?? ''].filter(Boolean).join(' · ') || undefined;
  useLayoutEffect(() => {
    shell.setHeader({ title, subtitle });
  }, [shell, title, subtitle]);

  const back = useArchiveBack(sourceId);
  // Navigation to the page it came from (Live TV unless the guide opened it), not "Back to live"
  // (which returns a catch-up to the stream), LG-08.
  const backLink = (
    <Link
      to={back.to}
      onClick={(e) => {
        if (!back.goBack || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        back.goBack();
      }}
      className={buttonClass('secondary', 'md')}
    >
      {back.label}
    </Link>
  );

  let body;
  if (item.isPending || source.isPending) {
    body = <ArchiveSkeleton />;
  } else if (item.error?.code === 'not_found' || (item.data && !channel)) {
    body = <EmptyState icon={<SearchX size={28} />} title={t('archiveNotFound')} description={t('archiveNotFoundHint')} action={backLink} />;
  } else if (item.error || source.error) {
    body = <ErrorState error={item.error ?? source.error} onRetry={() => void Promise.all([item.refetch(), source.refetch()])} action={backLink} />;
  } else if (browsable) {
    body = <ArchiveBrowser channel={channel} kind={kind} name={name} offsetMinutes={prefs.epgOffsetMinutes} back={back} />;
  } else {
    body = <EmptyState icon={<CalendarX2 size={28} />} title={t('archiveUnsupported')} description={t('archiveUnsupportedHint')} action={backLink} />;
  }

  return (
    // Fills the shell's main area: the player, the channel header and the day tabs stay put while
    // the programme list scrolls inside. Side by side from lg, stacked below.
    <Page width="wide" className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 pt-4 pb-0 lg:flex-row lg:gap-8" data-testid="archive-page">
      <h1 className="sr-only">{name ? t('archiveOf', { name }) : t('archiveTitle')}</h1>
      {body}
    </Page>
  );
}

/** Where the archive was opened from, when the app navigated here (`archiveState`). */
interface ArchiveBack {
  to: string;
  label: string;
  /** History back, when the app opened the archive. */
  goBack?(): void;
}

/**
 * Back to the page that opened the archive: the guide (at the time and row it showed, since the
 * guide keeps them in its URL) or Live TV. Opened by a link or a reload, it leads to Live TV.
 */
function useArchiveBack(sourceId: string): ArchiveBack {
  const { t } = useTranslation('live');
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: unknown } | null)?.from;
  if (typeof from !== 'string' || !from.startsWith('/')) return { to: `/s/${encodeURIComponent(sourceId)}/live`, label: t('liveTv') };
  return {
    to: from,
    label: from.startsWith('/epg') ? t('guide') : t('liveTv'),
    // History back, so the page comes back as it was left (its scroll, its focus).
    goBack: () => void navigate(-1),
  };
}

function ArchiveSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true">
      <Skeleton className="h-12 w-72" />
      <div className="flex gap-2">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-9 w-24" />
        ))}
      </div>
      {Array.from({ length: 6 }, (_, i) => (
        <Skeleton key={i} className="h-14 w-full" />
      ))}
    </div>
  );
}

interface BrowserProps {
  channel: Channel;
  kind: SourceKind;
  name: string;
  offsetMinutes: number;
  back: ArchiveBack;
}

function ArchiveBrowser({ channel, kind, name, offsetMinutes, back }: BrowserProps) {
  const { t, i18n } = useTranslation('live');
  const { toast } = useToast();
  const navigate = useNavigate();
  const now = useNow(30_000);
  const shortEpg = useShortEpgEnabled(kind);
  const count = archiveDayCount(channel);
  // The player is the source of truth when Expand opens this page from catch-up. The advertised
  // archive window can be shorter than the programmes the provider actually lets us play.
  const playerSource = usePlayerStore((st) => st.source);
  const playingStart = playerSource && !playerSource.isLive && sameRef(playerSource.ref, channel.ref) ? playerSource.catchupProgramStart : undefined;
  const playingStartMs = ms(playingStart);
  const playingDay = playingStartMs > 0 ? dayStart(playingStartMs) : undefined;
  // Day boundaries follow the clock but only change at midnight.
  const todayKey = new Date(now).toDateString();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const days = useMemo(() => {
    const available = archiveDays(now, count);
    if (playingDay !== undefined && !available.includes(playingDay) && playingDay < available[available.length - 1]!) available.push(playingDay);
    return available;
  }, [todayKey, count, playingDay]);
  const [selectedDay, setSelectedDay] = useState(() => playingDay ?? days[0] ?? now);
  // Follow a newly started archive programme, but leave a manually selected tab alone until
  // playback changes. Use the day, not its index, so midnight cannot retarget a selected tab.
  useEffect(() => {
    setSelectedDay(playingDay ?? days[0] ?? now);
  }, [playingStart, playingDay, days, channel.ref.sourceId, channel.ref.itemId]); // eslint-disable-line react-hooks/exhaustive-deps
  const selected = Math.max(0, days.indexOf(selectedDay));
  const day = days[selected] ?? days[0] ?? now;
  const { start, end } = dayRange(day);

  const query = useArchiveDay({ ref: channel.ref, kind, start, end, offsetMinutes, isToday: selected === 0, shortEpg });
  // The provider can still play a programme its XMLTV data omits. Keep that programme in the
  // selected day's list using the metadata already attached to the player, without another API call.
  const playingProgram = useMemo<EpgProgram | undefined>(() => {
    if (!playingStartMs || !playerSource?.subtitle || !playerSource.durationSeconds || !Number.isFinite(playerSource.durationSeconds)) return undefined;
    return {
      channelId: channel.ref.itemId,
      start: new Date(playingStartMs).toISOString(),
      end: new Date(playingStartMs + playerSource.durationSeconds * 1000).toISOString(),
      title: playerSource.subtitle,
    };
  }, [playingStartMs, playerSource?.subtitle, playerSource?.durationSeconds, channel.ref.itemId]);
  const listed = useMemo(() => {
    const rows = query.data ?? [];
    if (day !== playingDay || !playingProgram || rows.some((p) => ms(p.start) === playingStartMs)) return rows;
    return programsInDay([...rows, playingProgram], start, end);
  }, [query.data, day, playingDay, playingProgram, playingStartMs, start, end]);
  // No guide at all for the day: hourly slots across the archive window, so a channel that
  // advertises catch-up can still be rewound to a time.
  const slotted = !!query.data && listed.length === 0;
  const slots = useMemo(
    () => (slotted ? archiveHourSlots(start, end, now, channel, (s) => t('archiveSlotTitle', { time: formatClock(s, i18n.language) })) : []),
    // `now` moves every 30 s; the slots only change when a new hour starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [slotted, start, end, Math.floor(now / HOUR), channel, t, i18n.language],
  );
  const programs = useMemo(() => (slotted ? slots : listed), [slotted, slots, listed]);
  const states = useMemo(() => programs.map((p) => archiveProgramState(p, channel, kind, now)), [programs, channel, kind, now]);
  const fromProvider = programs.some((p) => p.fromProvider);

  const dayLabel = (d: number, i: number) => (i === 0 ? t('archiveToday') : i === 1 ? t('archiveYesterday') : formatDay(d, i18n.language));

  // ---- day tabs (the kit's: arrows, Home and End choose) -------------------------
  const dayItems = useMemo(() => days.map((d, i) => ({ id: String(i), label: <span className="tabular-nums">{dayLabel(d, i)}</span> })), [days, i18n.language]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- programme list (roving focus) ---------------------------------------------
  const rowRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [active, setActive] = useState(-1);
  const playingIndex = playingStartMs ? programs.findIndex((p) => ms(p.start) === playingStartMs) : -1;
  const initial = playingIndex >= 0 ? playingIndex : initialProgramIndex(states);
  const current = active >= 0 && active < programs.length ? active : initial;
  // A new day starts at its airing or latest playable programme.
  useEffect(() => {
    setActive(-1);
  }, [day, query.data, playingStart]);
  // Opens on the airing (or latest playable) programme by scrolling the list alone. scrollIntoView
  // scrolled every ancestor too, which pushed the channel header and day tabs out of view.
  const panelRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const box = panelRef.current;
    const row = initial >= 0 ? rowRefs.current[initial] : null;
    if (!box || !row) return;
    const b = box.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    box.scrollTop = Math.max(0, box.scrollTop + r.top - b.top - (b.height - r.height) / 2);
  }, [initial, query.data]);

  const moveRow = (i: number) => {
    const next = Math.max(0, Math.min(programs.length - 1, i));
    setActive(next);
    rowRefs.current[next]?.focus();
  };
  const onListKey = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.key === 'ArrowDown') moveRow(current + 1);
    else if (e.key === 'ArrowUp') moveRow(current - 1);
    else if (e.key === 'Home') moveRow(0);
    else if (e.key === 'End') moveRow(programs.length - 1);
    else return;
    e.preventDefault();
  };

  // The player owns the selection, including a catch-up started from another guide view.
  const play = (p: EpgProgram, state: ArchiveProgramState) => {
    if (state === 'live') {
      playChannel(channel, kind, p.title, name).catch((err: unknown) =>
        toast({ title: t('playFailed', { name }), description: errorDescription(err), variant: 'error' }),
      );
      return;
    }
    if (state !== 'playable' && state !== 'airing') return;
    playCatchup(channel, kind, p, now, name).catch((err: unknown) => {
      toast({ title: t('catchupFailed'), description: errorDescription(err), variant: 'error' });
    });
  };
  // FW-ARCHIVE-DOWNLOAD-UNBOUNDED: only archive links that end by themselves can be saved.
  const downloadable = canDownloadCatchup(channel, kind);

  // Queues a finished programme as a download; My Videos lists it under the channel.
  const download = (p: EpgProgram) => {
    const at = ms(p.start);
    const subtitle = `${p.title} · ${formatDay(at, i18n.language)} ${formatClock(at, i18n.language)}`;
    catchupDownloadArgs(channel, kind, p, { now, displayName: name, subtitle, notFileMessage: t('downloadNotFile', { ns: 'vod' }) })
      .then(async (args) => {
        if (!args) return;
        const queued = await rpc('downloads.start', args);
        void invalidate('downloads.');
        toast({
          // The download's own id: its Downloaded (or failed) toast replaces this one in place.
          id: downloadToastId(queued.id),
          title: t('downloadQueued', { ns: 'vod' }),
          description: `${name}  ${p.title}`,
          variant: 'success',
          action: { label: t('openDownloads', { ns: 'vod' }), onClick: () => void navigate('/downloads') },
        });
      })
      .catch((err: unknown) =>
        toast({ title: t('downloadFailed', { ns: 'vod' }), description: errorDescription(err), variant: 'error' }),
      );
  };

  const watchLive = () =>
    playChannel(channel, kind, undefined, name).catch((err: unknown) =>
      toast({ title: t('playFailed', { name }), description: errorDescription(err), variant: 'error' }),
    );

  const panelPrefix = 'archive-day';
  const panelId = `${panelPrefix}-${selected}`;
  // The programme under the player: the one the list's cursor is on (the airing or latest
  // playable one until the user moves), with what a press on its row does.
  const shownProgram = current >= 0 ? programs[current] : undefined;
  const shownState = current >= 0 ? (states[current] ?? 'future') : 'future';
  // What airs now, beside the logo (today only).
  const airing = selected === 0 ? programs.find((_, i) => states[i] === 'airing' || states[i] === 'live') : undefined;
  const watchingTitle = playingStart ? (playerSource?.subtitle || programs[playingIndex]?.title) : undefined;

  return (
    <>
      <div className="@container/archive flex shrink-0 flex-col gap-4 lg:sticky lg:top-(--top-bar) lg:w-[min(46%,44rem)] lg:self-start">
        <div className="flex flex-wrap items-center gap-3">
          <BackButton to={back.to} label={back.label} onClick={back.goBack} />
        </div>
        {/* The header names the channel and the archive's reach; here, its logo, what airs now and
            Watch live. A narrow column (a phone, the sticky column of a 1024 px window) puts Watch
            live on a line of its own. While a catch-up of the channel plays, the player's bar has
            Watch live (in Fill window and fullscreen too): one button, not two (v-player-11). */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <ChannelLogo src={channel.logoUrl} name={name} size={56} sourceId={channel.ref.sourceId} />
          {/* From lg the details under the player describe the cursor's programme: while that is the
              airing one, this line would say it twice, so it steps aside (keeping its room). */}
          <p
            dir="auto"
            className={cn('min-w-0 flex-1 truncate text-body-sm text-fg-muted', !watchingTitle && airing && shownProgram === airing && 'lg:invisible')}
            data-testid="archive-airing"
          >
            {watchingTitle ? t('archiveWatching', { title: watchingTitle }) : airing ? t('idleNowOn', { title: airing.title, left: t('minutesLeft', { count: minutesLeft(airing, now) }) }) : null}
          </p>
          {!playingStart && (
            <Button variant="secondary" icon={<Radio className="size-4" />} onClick={() => void watchLive()} className="shrink-0 @max-[24rem]/archive:w-full">
              {t('watchLive')}
            </Button>
          )}
        </div>
        {/* LG-09: catch-up plays here, in a full player, not in the corner mini player. */}
        {/* Below lg the stage stacks above the list: until something plays it would only say
            "Nothing playing" and push the programmes half a phone screen down, so it waits. */}
        <div
          className={cn('relative aspect-video max-h-[50vh] w-full overflow-hidden rounded-xl bg-black shadow-2 ring-1 ring-edge', !playerSource && 'max-lg:hidden')}
          data-testid="archive-stage"
        >
          <PlayerStage className="h-full w-full">
            {/* The idle stage's look on Live with nothing to resume: a slate glow, the mark in a ring, a line and a hint. */}
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[radial-gradient(120%_90%_at_50%_18%,hsl(220_20%_18%/0.85),transparent_68%)] px-6 text-center" data-testid="archive-stage-idle">
              <span aria-hidden className="inline-flex size-14 items-center justify-center rounded-full bg-on-glass/8 text-on-glass-muted ring-1 ring-on-glass/10">
                <History size={24} />
              </span>
              <p className="text-body font-medium text-on-glass">{t('stageIdle')}</p>
              <p className="text-caption text-on-glass-muted">{t('archiveStageIdle')}</p>
            </div>
          </PlayerStage>
        </div>
        {shownProgram ? (
          <ProgramDetails
            program={shownProgram}
            state={shownState}
            playing={!!playingStartMs && playingStartMs === ms(shownProgram.start)}
            onPlay={() => play(shownProgram, shownState)}
            onDownload={shownState === 'playable' && downloadable ? () => download(shownProgram) : undefined}
          />
        ) : null}
      </div>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 lg:max-w-3xl">
        <div data-testid="archive-days" className="shrink-0">
          <Tabs
            items={dayItems}
            value={String(selected)}
            onChange={(id) => setSelectedDay(days[Number(id)] ?? days[0] ?? now)}
            label={t('archiveDayPicker')}
            panelIdPrefix={panelPrefix}
          />
        </div>

        <section
          ref={panelRef}
          role="tabpanel"
          id={panelId}
          aria-labelledby={`${panelPrefix}-tab-${selected}`}
          data-testid="archive-panel"
          // A short fade under the tabs, so a row scrolling up never ends sliced at a hard edge.
          className="-mx-1 flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain px-1 pt-2 pb-8 [mask-image:linear-gradient(to_bottom,transparent,#000_12px)]"
        >
          {query.isPending ? (
            <div className="flex flex-col gap-1" aria-busy="true">
              <span className="sr-only">{t('archiveLoading')}</span>
              {Array.from({ length: 6 }, (_, i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          ) : query.error ? (
            <ErrorState size="inline" error={query.error} title={t('archiveFailed')} onRetry={() => void query.refetch()} />
          ) : programs.length === 0 ? (
            <EmptyState size="inline" icon={<CalendarX2 size={24} />} title={t('archiveEmptyDay')} description={t('archiveEmptyDayHint')} />
          ) : (
            <>
              {fromProvider ? <p className="px-3 text-caption text-fg-subtle">{t('archiveFromProvider')}</p> : null}
              {slotted ? (
                <p className="px-3 text-caption text-fg-subtle" data-testid="archive-slots-note">
                  {t('archiveSlotsNote')}
                </p>
              ) : null}
              <ul aria-label={t('archivePrograms', { day: dayLabel(day, selected) })} onKeyDown={onListKey} className="flex flex-col gap-0.5" data-testid="archive-programs">
                {programs.map((p, i) => (
                  <ProgramRow
                    key={`${p.start}-${i}`}
                    program={p}
                    state={states[i] ?? 'future'}
                    playing={!!playingStartMs && playingStartMs === ms(p.start)}
                    tabIndex={i === current ? 0 : -1}
                    buttonRef={(el) => {
                      rowRefs.current[i] = el;
                    }}
                    onFocus={() => setActive(i)}
                    onPlay={() => play(p, states[i] ?? 'future')}
                    onDownload={states[i] === 'playable' && downloadable ? () => download(p) : undefined}
                  />
                ))}
              </ul>
            </>
          )}
        </section>
      </div>
    </>
  );
}

interface RowProps {
  program: EpgProgram;
  state: ArchiveProgramState;
  /** This programme's catch-up is what the player holds (LG-09). */
  playing: boolean;
  tabIndex: number;
  buttonRef(el: HTMLButtonElement | null): void;
  onFocus(): void;
  onPlay(): void;
  /** Finished programmes whose archive link ends by itself: queue it as a download. */
  onDownload?: () => void;
}

/**
 * A row's action and Download, revealed on hover and while the row has focus: they float over the
 * row's end in a small raised pill (ChannelRow's row actions), so the programme's text keeps the
 * row's whole width at rest. On touch, where nothing hovers, they sit in the row's flow.
 */
const ROW_ACTIONS =
  'absolute inset-y-0 end-2 my-auto flex h-fit items-center gap-0.5 rounded-lg border border-edge bg-surface-2 p-0.5 opacity-0 shadow-2 group-hover/row:opacity-100 group-focus-within/row:opacity-100 pointer-coarse:static pointer-coarse:me-1 pointer-coarse:border-transparent pointer-coarse:bg-transparent pointer-coarse:p-0 pointer-coarse:opacity-100 pointer-coarse:shadow-none';

/** What a press on a programme's row does, by its state; null for one that cannot play. */
function useRowAction(state: ArchiveProgramState): { icon: ReactNode; label: string } | null {
  const { t } = useTranslation('live');
  return state === 'playable'
    ? { icon: <Play className="size-3.5" />, label: t('watchCatchup') }
    : state === 'airing'
      ? { icon: <History className="size-3.5" />, label: t('archiveWatchFromStart') }
      : state === 'live'
        ? { icon: <Radio className="size-3.5" />, label: t('watchLive') }
        : null;
}

function ProgramRow({ program, state, playing, tabIndex, buttonRef, onFocus, onPlay, onDownload }: RowProps) {
  const { t, i18n } = useTranslation('live');
  const disabled = state === 'future' || state === 'expired';
  const dimmed = disabled && !playing;
  const action = useRowAction(state);
  // The time column already says when a future programme starts: only expiry needs a note.
  const note = state === 'expired' && !playing ? t('archiveExpired') : null;
  const onNow = state === 'airing' || state === 'live';
  // The airing row always shows its action, in its own flow; the others float theirs on hover.
  const floating = (action && !playing && !onNow) || onDownload;

  return (
    <li className={cn('group/row relative flex items-center gap-1 rounded-md', playing || onNow ? 'on-pale' : '')}>
      <button
        ref={buttonRef}
        type="button"
        tabIndex={tabIndex}
        aria-disabled={disabled || undefined}
        aria-current={playing ? 'true' : undefined}
        onFocus={onFocus}
        onClick={disabled ? undefined : onPlay}
        data-state={state}
        data-playing={playing ? '' : undefined}
        className={cn(
          // A phone stacks it (time and action on top, the programme below); from sm it is one line.
          'flex w-full min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 rounded-md px-3 py-2.5 text-start outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset sm:flex-nowrap motion-safe:transition-colors',
          dimmed ? 'cursor-default text-fg-subtle' : cn('text-fg', !disabled && !(playing || onNow) && 'hover:bg-hover'),
        )}
      >
        <span className={cn('order-1 shrink-0 font-numeric text-sm whitespace-nowrap tabular-nums sm:w-32', dimmed ? 'text-fg-subtle' : 'text-fg-muted')}>
          {formatRange(program, i18n.language)}
        </span>
        <span className="order-3 min-w-0 basis-full sm:order-2 sm:basis-0 sm:flex-1">
          <span className="flex items-center gap-2">
            <span dir="auto" className={cn('truncate text-body-sm', dimmed ? '' : 'font-medium')}>
              {program.title}
            </span>
            {onNow ? <LivePill size="sm" dot="still" /> : null}
            {playing ? (
              <span className="inline-flex shrink-0 items-center gap-1 text-caption text-accent" data-testid="archive-playing">
                <AudioLines size={12} aria-hidden />
                {t('playingNow')}
              </span>
            ) : null}
          </span>
          {program.description ? (
            // A programme that cannot play steps back as a whole: its description is no brighter than its title.
            <span dir="auto" className={cn('mt-0.5 line-clamp-2 text-caption', dimmed ? 'text-fg-subtle' : 'text-fg-muted')} data-testid="archive-description">
              {program.description}
            </span>
          ) : null}
          {note ? <span className="mt-0.5 block text-caption">{note}</span> : null}
        </span>
        {action && onNow && !playing ? (
          // What a press does, as a quiet button shape, always on the airing row.
          <span aria-hidden className="order-2 ms-auto inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-surface-3 px-2.5 text-caption font-medium text-fg sm:order-3">
            {action.icon}
            <span>{action.label}</span>
          </span>
        ) : null}
      </button>
      {floating ? (
        <span className={ROW_ACTIONS} data-testid="archive-row-actions">
          {action && !playing && !onNow ? (
            // What a press does, for the pointer: the row's own button is the control (and its name).
            <span
              aria-hidden
              onClick={onPlay}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-caption font-medium text-fg hover:bg-hover"
            >
              {action.icon}
              {/* A phone's row keeps the time and the action on one line: the icon says it there. */}
              <span className="max-sm:hidden">{action.label}</span>
            </span>
          ) : null}
          {onDownload ? (
            <IconButton
              size="sm"
              label={t('downloadCatchup', { title: program.title })}
              icon={<Download aria-hidden className="size-4" />}
              tabIndex={tabIndex}
              onClick={onDownload}
              className="shrink-0 hover:bg-hover"
              data-testid="archive-download"
            />
          ) : null}
        </span>
      ) : null}
    </li>
  );
}

/**
 * The programme the list's cursor is on, under the player beside the list (lg up): its time,
 * title, three lines of description and what can be done with it, so the column under the player
 * says what a press will play. The stacked layout leaves it out, as the list follows right under.
 */
function ProgramDetails({
  program,
  state,
  playing,
  onPlay,
  onDownload,
}: {
  program: EpgProgram;
  state: ArchiveProgramState;
  playing: boolean;
  onPlay(): void;
  onDownload?: () => void;
}) {
  const { t, i18n } = useTranslation('live');
  const action = useRowAction(state);
  const at = ms(program.start);
  const onNow = state === 'airing' || state === 'live';
  return (
    <section aria-label={program.title} className="hidden flex-col gap-2 lg:flex" data-testid="archive-details">
      <p className="flex items-center gap-2 text-caption text-fg-muted">
        {onNow ? <LivePill size="sm" dot="still" /> : null}
        <span className="tabular-nums">
          {formatDay(at, i18n.language)} {formatRange(program, i18n.language)}
        </span>
        {playing ? <span className="text-accent">{t('playingNow')}</span> : state === 'expired' ? <span>{t('archiveExpired')}</span> : null}
      </p>
      <h2 dir="auto" className="text-title-sm text-fg">
        {program.title}
      </h2>
      {program.description ? (
        <p dir="auto" className="line-clamp-3 text-body-sm text-fg-muted">
          {program.description}
        </p>
      ) : null}
      {action || onDownload ? (
        <div className="mt-1 flex flex-wrap items-center gap-2">
          {action && !playing ? (
            <Button variant="primary" icon={action.icon} onClick={onPlay} data-testid="archive-details-play">
              {action.label}
            </Button>
          ) : null}
          {onDownload ? (
            <Button variant="secondary" icon={<Download className="size-4" />} onClick={onDownload} data-testid="archive-details-download">
              {t('download', { ns: 'vod' })}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
