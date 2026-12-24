import { CalendarX2, History, Lock, Play, RotateCcw, SearchX } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useParams } from 'react-router';

import { invalidate, useRpcQuery } from '@/api/query';
import { rpc } from '@/api/transport';
import { itemKey, sameRef, type Channel, type EpgProgram, type ItemRef, type SourceKind } from '@/api/types';
import { downloadToastId } from '@/features/library/lib/queue';
import { ensureUnlocked } from '@/features/parental/gate';
import { usePlayerStore } from '@/features/player';
import { ProgramActionsView, useProgramActionsShared } from '@/features/recording';
import { timeLeftText } from '@/lib/timeLeft';
import { useShellHeader } from '@/shell';
import { Hero, HeroActions } from '@/shell/Hero';
import { useIsPlaying } from '@/shell/playing';
import { Tools } from '@/shell/Tools';
import { Billing, Button, EmptyState, ErrorState, Facts, Skeleton, Tabs, errorDescription, useToast } from '@/ui';

import { useArchiveDay } from '../hooks/useArchiveDay';
import { useDisplayPrefs } from '../hooks/useDisplayPrefs';
import { useNow } from '../hooks/useNow';
import { useParentalLocksState } from '../hooks/useParentalLocks';
import { useShortEpgEnabled } from '../hooks/useShortEpg';
import { archiveDayCount, archiveDays, archiveHourSlots, archiveProgramState, canBrowseArchive, dayRange, dayStart, programsInDay, type ArchiveProgramState } from '../lib/archive';
import { displayChannelName, plainChannelName } from '../lib/channelName';
import { formatClock, formatDay, HOUR, minutesLeft, ms } from '../lib/epgTime';
import { canDownloadCatchup, catchupDownloadArgs, playCatchup, playChannel } from '../lib/playback';
import { ArchiveRow } from '../page/ArchiveRow';
import { LiveHeroSkeleton, WORDS_AT_ONCE } from '../page/LiveHero';

function isChannel(item: { ref: ItemRef } | undefined): item is Channel {
  return !!item && item.ref.contentType === 'live' && 'isRadio' in item && 'name' in item;
}

/** A channel's catch-up: its days, and what was on each of them, to watch again. */
export function ArchivePage() {
  const { t } = useTranslation('live');
  const { sourceId = '', channelId = '' } = useParams();
  const ref = useMemo<ItemRef>(() => ({ sourceId, contentType: 'live', itemId: channelId }), [sourceId, channelId]);
  const item = useRpcQuery('catalog.item', { ref }, { enabled: !!sourceId && !!channelId });
  const source = useRpcQuery('sources.get', { id: sourceId }, { enabled: !!sourceId });
  const prefs = useDisplayPrefs();
  const channel = isChannel(item.data) ? item.data : undefined;
  const kind = source.data?.kind;
  const plain = channel ? plainChannelName(channel.name, prefs.stripCountryPrefix) : '';
  const browsable = !!channel && !!kind && canBrowseArchive(channel, kind);
  const { locks, pending: locksPending } = useParentalLocksState(sourceId || undefined, 'live');
  const locked = locks.channelLocked(channel);
  const pending = item.isPending || source.isPending || (browsable && locksPending);

  const title = plain || t('archiveTitle');
  const reach = browsable ? t('archiveDays', { count: archiveDayCount(channel) }) : '';
  const subtitle = [reach, source.data?.name ?? ''].filter(Boolean).join(' · ') || undefined;
  const back = useArchiveBack(sourceId);
  const hasTop = pending || (browsable && !locked);
  useShellHeader({ title, subtitle, back, bare: hasTop }, [title, subtitle, back, hasTop]);

  let body;
  if (pending) {
    body = (
      <>
        <LiveHeroSkeleton />
        <RowsSkeleton />
      </>
    );
  } else if (item.error?.code === 'not_found' || (item.data && !channel)) {
    body = <EmptyState icon={<SearchX size={24} />} title={t('archiveNotFound')} description={t('archiveNotFoundHint')} />;
  } else if (item.error || source.error) {
    body = <ErrorState error={item.error ?? source.error} onRetry={() => void Promise.all([item.refetch(), source.refetch()])} />;
  } else if (browsable && locked) {
    body = (
      <EmptyState
        icon={<Lock size={24} />}
        title={t('lockedGuide')}
        action={
          <Button variant="primary" onClick={() => void ensureUnlocked([{ ref, categoryId: channel.categoryId, title: plain }])}>
            {t('unlock')}
          </Button>
        }
      />
    );
  } else if (browsable) {
    body = <ArchiveBrowser channel={channel} kind={kind} plain={plain} sourceName={source.data?.name} reach={reach} />;
  } else {
    body = <EmptyState icon={<CalendarX2 size={24} />} title={t('archiveUnsupported')} description={t('archiveUnsupportedHint')} />;
  }

  return (
    <div className="relative isolate flex flex-col pb-16" data-testid="archive-page">
      <h1 className="sr-only">{plain ? t('archiveOf', { name: plain }) : t('archiveTitle')}</h1>
      {body}
    </div>
  );
}

/**
 * Back, in the bar: to the page that opened the archive, when the app did (`from`): the guide at the
 * time and row it showed, since the guide keeps them in its URL, or Live TV. Opened by a link or a
 * reload, it leads to Live TV.
 */
function useArchiveBack(sourceId: string): { label: string; onClick(): void } {
  const { t } = useTranslation('live');
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: unknown } | null)?.from;
  const opened = typeof from === 'string' && from.startsWith('/') ? from : undefined;
  return useMemo(
    () => ({
      label: opened?.startsWith('/epg') ? t('guide') : t('liveTv'),
      // History back, so the page comes back as it was left (its scroll, its focus).
      onClick: () => void (opened ? navigate(-1) : navigate(`/s/${encodeURIComponent(sourceId)}/live`)),
    }),
    [opened, sourceId, navigate, t],
  );
}

function RowsSkeleton() {
  const { t } = useTranslation('live');
  return (
    <div role="status" aria-busy="true" aria-label={t('archiveLoading')} className="grid gap-5 px-(--page-gutter) pt-7">
      {Array.from({ length: 6 }, (_, i) => (
        <span key={i} className="flex items-center gap-5">
          <Skeleton className="aspect-video w-34 shrink-0 rounded-lg max-sm:w-26" />
          <span className="grid flex-1 gap-2.5">
            <Skeleton className="h-4 w-[min(16rem,60%)]" />
            <Skeleton className="h-3.5 w-[min(9rem,40%)] opacity-70" />
          </span>
        </span>
      ))}
    </div>
  );
}

function ArchiveBrowser({ channel, kind, plain, sourceName, reach }: { channel: Channel; kind: SourceKind; plain: string; sourceName: string | undefined; reach: string }) {
  const { t, i18n } = useTranslation(['live', 'vod']);
  const { toast } = useToast();
  const navigate = useNavigate();
  const { stripCountryPrefix, epgOffsetMinutes: offsetMinutes } = useDisplayPrefs();
  const name = displayChannelName(channel.name, stripCountryPrefix);
  const now = useNow(30_000);
  const shortEpg = useShortEpgEnabled(kind);
  const count = archiveDayCount(channel);
  // What the player holds decides the day and the mark, also for a catch-up started in another view.
  // The advertised archive window can be shorter than the programmes the provider lets us play.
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
  const programs = slotted ? slots : listed;
  // The latest first, as the days are: what is on now, or the evening of a day before, needs no
  // scrolling to. What is still to come follows in its own order.
  const { shown, later } = useMemo(() => {
    const all = programs.map((program) => ({ program, state: archiveProgramState(program, channel, kind, now) }));
    return { shown: all.filter((p) => p.state !== 'future').reverse(), later: all.filter((p) => p.state === 'future') };
  }, [programs, channel, kind, now]);
  const rows = [...shown, ...later];
  const fromProvider = programs.some((p) => p.fromProvider);

  const dayLabel = (d: number, i: number) => (i === 0 ? t('archiveToday') : i === 1 ? t('archiveYesterday') : formatDay(d, i18n.language));
  const dayItems = useMemo(() => days.map((d, i) => ({ id: String(i), label: <span className="tabular">{dayLabel(d, i)}</span> })), [days, i18n.language]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- the rows are one Tab stop, which the arrow keys move -----------------------
  const list = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState(-1);
  const playingIndex = playingStartMs ? rows.findIndex((r) => ms(r.program.start) === playingStartMs) : -1;
  const current = cursor >= 0 && cursor < rows.length ? cursor : Math.max(0, playingIndex);
  useEffect(() => setCursor(-1), [day, query.data, playingStart]);
  const onListKey = (e: KeyboardEvent<HTMLElement>) => {
    const to = e.key === 'ArrowDown' ? current + 1 : e.key === 'ArrowUp' ? current - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : -1;
    // Past either end the arrow keys are the page's.
    if (to < 0 || to >= rows.length || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    setCursor(to);
    const row = list.current?.querySelectorAll<HTMLElement>('[data-state]')[to];
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest' });
  };

  // ---- what can be done ------------------------------------------------------------
  const watchLive = (title?: string) =>
    void playChannel(channel, kind, title, name).catch((err: unknown) => toast({ title: t('playFailed', { name }), description: errorDescription(err), variant: 'error' }));
  const watchFrom = (p: EpgProgram) =>
    void playCatchup(channel, kind, p, now, name).catch((err: unknown) => toast({ title: t('catchupFailed'), description: errorDescription(err), variant: 'error' }));
  const play = (p: EpgProgram, state: ArchiveProgramState) => {
    if (state === 'live') watchLive(p.title);
    else if (state === 'playable' || state === 'airing') watchFrom(p);
  };
  // FW-ARCHIVE-DOWNLOAD-UNBOUNDED: only archive links that end by themselves can be saved.
  const downloadable = canDownloadCatchup(channel, kind);
  // Queues a finished programme as a download; My Videos lists it under the channel.
  const download = (p: EpgProgram) => {
    const at = ms(p.start);
    const subtitle = `${p.title} · ${formatDay(at, i18n.language)} ${formatClock(at, i18n.language)}`;
    catchupDownloadArgs(channel, kind, p, { now, displayName: name, subtitle, notFileMessage: t('vod:downloadNotFile') })
      .then(async (args) => {
        if (!args) return;
        const queued = await rpc('downloads.start', args);
        void invalidate('downloads.');
        toast({
          // The download's own id: its Downloaded (or failed) toast replaces this one in place.
          id: downloadToastId(queued.id),
          title: t('vod:downloadQueued'),
          description: `${name}  ${p.title}`,
          variant: 'success',
          action: { label: t('vod:openDownloads'), onClick: () => void navigate('/downloads') },
        });
      })
      .catch((err: unknown) => toast({ title: t('vod:downloadFailed'), description: errorDescription(err), variant: 'error' }));
  };
  const recording = useProgramActionsShared();

  // ---- the channel at the top --------------------------------------------------------
  const playing = useIsPlaying(channel.ref);
  // Today's list says what is on; on another day's the hero keeps what today's said.
  const onNow = selected === 0 ? rows.find((r) => r.state === 'airing' || r.state === 'live') : undefined;
  const lastOn = useRef(onNow);
  if (selected === 0) lastOn.current = onNow;
  const airing = lastOn.current && ms(lastOn.current.program.end) > now && !slotted ? lastOn.current : undefined;
  const watching = playingStart ? playerSource?.subtitle || rows[playingIndex]?.program.title : undefined;
  const line = watching
    ? t('archiveWatching', { title: watching })
    : airing && t('idleNowOn', { title: airing.program.title, left: timeLeftText(minutesLeft(airing.program, now), t, i18n.language) });

  const panelPrefix = 'archive-day';
  const row = ({ program, state }: (typeof rows)[number], i: number) => (
    <ArchiveRow
      key={program.start}
      program={program}
      state={state}
      channel={channel}
      slot={slotted}
      playing={!!playingStartMs && playingStartMs === ms(program.start)}
      tabIndex={i === current ? 0 : -1}
      onFocus={() => setCursor(i)}
      onPlay={() => play(program, state)}
      onDownload={state === 'playable' && downloadable ? () => download(program) : undefined}
      actions={
        !slotted && (state === 'future' || state === 'airing' || state === 'live') ? (
          <ProgramActionsView variant="icons" channelRef={channel.ref} channelName={name} program={program} now={now} shared={recording} />
        ) : undefined
      }
    />
  );

  return (
    <>
      <Hero
        className={WORDS_AT_ONCE}
        size="live"
        art={{
          id: itemKey(channel.ref),
          name: channel.name,
          wide: (watching ? rows[playingIndex]?.program.icon : undefined) ?? airing?.program.icon,
          logo: channel.logoUrl,
          number: channel.number,
          sourceId: channel.ref.sourceId,
          live: true,
          pending: selected === 0 && query.isPending,
        }}
        playing={playing}
      >
        <Billing as="p" text={plain} />
        <Facts
          items={[
            <span key="reach" className="inline-flex items-center gap-2 text-fg">
              <History aria-hidden size={16} />
              {reach}
            </span>,
            sourceName && (
              <span key="source" dir="auto">
                {sourceName}
              </span>
            ),
          ]}
        />
        {/* Its line is kept while the day's programmes are read, so the buttons stay where they are. */}
        <p dir="auto" className="-mt-1.5 -mb-1 min-h-6 truncate text-match-parent text-ui leading-6 text-fg-muted" title={line || undefined} data-testid="archive-airing">
          {line}
        </p>
        <HeroActions>
          <Button variant="primary" size="lg" icon={<Play aria-hidden size={18} className="fill-current" />} onClick={() => watchLive(airing?.program.title)} data-testid="archive-live">
            {watching ? t('backToLive') : t('watchLive')}
          </Button>
          {!watching && airing?.state === 'airing' && (
            <Button size="lg" icon={<RotateCcw aria-hidden size={18} />} onClick={() => watchFrom(airing.program)}>
              {t('startOver')}
            </Button>
          )}
        </HeroActions>
      </Hero>

      <Tools className="mt-2" data-testid="archive-days">
        <Tabs
          items={dayItems}
          value={String(selected)}
          onChange={(id) => setSelectedDay(days[Number(id)] ?? days[0] ?? now)}
          label={t('archiveDayPicker')}
          panelIdPrefix={panelPrefix}
          className="min-w-0 flex-1"
        />
      </Tools>

      {/* Held at the top, the days stay there over a short day too. */}
      <section
        role="tabpanel"
        id={`${panelPrefix}-${selected}`}
        aria-labelledby={`${panelPrefix}-tab-${selected}`}
        className="min-w-0 [[data-stuck]~&]:min-h-[calc(100dvh-10rem)]"
        data-testid="archive-panel"
      >
        {query.isPending ? (
          <RowsSkeleton />
        ) : query.error ? (
          <ErrorState error={query.error} title={t('archiveFailed')} onRetry={() => void query.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState icon={<CalendarX2 size={24} />} title={t('archiveEmptyDay')} description={t('archiveEmptyDayHint')} />
        ) : (
          <div ref={list} onKeyDown={onListKey} data-skip-target="" className="px-[calc(var(--page-gutter)-0.5rem)] pt-4">
            {(fromProvider || slotted) && (
              <p className="px-2 pb-2.5 text-body-sm text-fg-muted" data-testid={slotted ? 'archive-slots-note' : undefined}>
                {t(slotted ? 'archiveSlotsNote' : 'archiveFromProvider')}
              </p>
            )}
            <div data-testid="archive-programs">
              {shown.length > 0 && (
                <ul aria-label={t('archivePrograms', { day: dayLabel(day, selected) })} className="grid gap-1">
                  {shown.map(row)}
                </ul>
              )}
              {later.length > 0 && (
                <>
                  <h2 id="archive-later" className="px-2 pt-9 pb-3 text-title">
                    {t('upNext')}
                  </h2>
                  <ul aria-labelledby="archive-later" className="grid gap-1">
                    {later.map((r, i) => row(r, shown.length + i))}
                  </ul>
                </>
              )}
            </div>
          </div>
        )}
      </section>
    </>
  );
}
