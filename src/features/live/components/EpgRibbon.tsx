import { CalendarClock, ChartGantt, ChevronDown, CircleAlert, History, LayoutList, Link2, Lock, Radio, RotateCcw, Undo2 } from 'lucide-react';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useShallow } from 'zustand/react/shallow';

import { invalidate, useRpcQuery } from '@/api/query';
import { rpc } from '@/api/transport';
import { sameRef, type Channel, type EpgProgram, type ItemRef, type PlayerSource, type SourceKind } from '@/api/types';
import { usePlayerStore } from '@/features/player';
import { isPendingZap, type PlayerState } from '@/features/player/store';

// The gate module itself, not the parental barrel (which pulls in the settings section and dialogs).
import { ensureUnlocked } from '@/features/parental/gate';
import { Button, cn, IconButton, LivePill, SegmentedControl, Skeleton, TEXT_LINK, TOUCH_TARGET, Tooltip, useImageChain, useListVirtualizer, useRowHeight, useToast, errorDescription } from '@/ui';
import { useChannelPrograms } from '../hooks/useChannelPrograms';
import { useParentalLocksState } from '../hooks/useParentalLocks';
import { useShortEpgEnabled } from '../hooks/useShortEpg';
import { useDisplayPrefs } from '../hooks/useDisplayPrefs';
import { useNow } from '../hooks/useNow';
import { displayChannelName, plainChannelName } from '../lib/channelName';
import { mergePrograms } from '../lib/epgMerge';
import {
  HOUR,
  MINUTE,
  canCatchUp,
  cellTextMaxPx,
  floorTo,
  formatClock,
  formatDay,
  formatRange,
  layoutBlocks,
  localDayKey,
  localHourTicks,
  lookbackMs,
  minutesLeft,
  ms,
  nowRestLeft,
  programProgress,
  programWhen,
  shiftPrograms,
  type Block,
} from '../lib/epgTime';
import { playCatchup } from '../lib/playback';
import { markFromProvider } from '../lib/shortEpg';
import { inlineStart, scrollLeftFor, scrollStart, timeStep, useIsRtl } from '../lib/rtl';
// recording:
import { RibbonActions, ScheduleMark, ScheduleMarkView, useScheduleIndex, type ScheduleIndex } from '@/features/recording';
import { listSeparator } from '@/lib/intl';
import { ChannelLogo, ChannelName } from './ChannelLogo';
import { UpNext } from './UpNext';

export const RIBBON_PX_PER_MIN = 4;
/**
 * A timeline block shows its title and time only with this much of it in view (v-live-14):
 * narrower, both truncate to a letter and an ellipsis, which reads as noise. The block keeps its
 * tooltip and accessible name.
 */
const CELL_TEXT_SHOWN_PX = 56;
/**
 * An hour label ("10:00 PM" at 11 px) and the now line's dot, in px: the timeline keeps this much
 * before now when it rests, so the dot never sits under the label at the edge.
 */
export const RIBBON_NOW_LEAD_PX = 60;
const AHEAD = 12 * HOUR;
/** A list view row's slot at 100 %. */
const LIST_ROW = 52;
/** The slot's breathing room around its two lines (text-sm over text-xs, 36 px), which compact density tightens. */
const LIST_ROW_SPACING = 16;
const EMPTY_REF: ItemRef = { sourceId: '', contentType: 'live', itemId: '' };

type Mode = 'timeline' | 'list';
/**
 * The body keeps one height per view whatever it shows (programmes, loading, no guide, locked,
 * an error, no channel yet), so the video above never resizes on a zap or a source switch.
 */
const BODY_HEIGHT: Record<Mode, string> = { timeline: 'h-[104px]', list: 'h-56' };
/** The compact ribbon's body: one height for both views (the list shows two whole rows of 52 px at 100 %). */
const COMPACT_BODY_HEIGHT = 'h-[104px]';

export interface EpgRibbonProps {
  channel?: Channel;
  sourceKind?: SourceKind;
  /** true when the live stream of `channel` is what is playing (not a catch-up) */
  watchingLive: boolean;
  /** true when a catch-up of `channel` is what is playing: the live button then reads "Back to live" */
  watchingArchive?: boolean;
  onPlayLive(channel: Channel): void;
  /**
   * The idle stage above already offers `channel` (its Resume or Play button): the ribbon leaves
   * its own Watch live out, so the column has one way to start it.
   */
  stageOffersChannel?: boolean;
  onMapEpg(channel: Channel): void;
  guideHref?: string;
  /**
   * The page header has its own labelled TV guide button from md up (Live): the ribbon's guide
   * link is then for phones only. A channel list's header has none, so there it stays at every width.
   */
  guideInHeader?: boolean;
  /**
   * The player's item as it concerns `channel` (`ribbonPlayback`), when the page hands it over
   * with the channel, in the same background render (Live): a zap then re-renders the ribbon once,
   * for the new channel, instead of also when the stream changes under the old one. Without it the
   * ribbon follows the player itself.
   */
  playback?: RibbonPlayback;
  /**
   * The stage column's full ribbon (Live and custom lists, LG-02): from md up the header is a
   * Now card (the channel, programme art, a progress bar, three lines of description) and Up next
   * fills the column under the timeline. Below md the ribbon folds to one line until it is opened
   * (LG-17).
   */
  details?: boolean;
  /**
   * The stage column stacked over the list (a portrait tablet): the Now card without its
   * description, the timeline (or two rows of the list) and no Up next, so the ribbon is always
   * whole under the full-width picture instead of a strip cut through its text.
   */
  compact?: boolean;
}

/** What the ribbon reads from the player, for `channel`: primitives, compared one by one. */
export interface RibbonPlayback {
  /** `channel` is what plays (live or its catch-up). */
  channelPlaying: boolean;
  isLive: boolean;
  url: string | undefined;
  /** The catch-up programme playing, whatever channel it is on (a new one clears the ribbon's pick). */
  anyCatchupStart: string | undefined;
  /** `channel`'s catch-up playing: its programme's start, and the player's title, subtitle and length for it. */
  catchupStart: string | undefined;
  title: string | undefined;
  subtitle: string | undefined;
  durationSeconds: number | undefined;
}

export function ribbonPlayback(src: PlayerSource | undefined, channel: Channel | undefined): RibbonPlayback {
  const channelPlaying = !!channel && !!src?.ref && sameRef(src.ref, channel.ref);
  const archive = channelPlaying && src && !src.isLive ? src : undefined;
  return {
    channelPlaying,
    isLive: !!src?.isLive,
    url: src?.url,
    anyCatchupStart: src?.catchupProgramStart,
    catchupStart: archive?.catchupProgramStart,
    title: archive?.title,
    subtitle: archive?.subtitle,
    durationSeconds: archive?.durationSeconds,
  };
}

/**
 * The player's item as the ribbon shows it. Not the item itself: its other changes (a new
 * programme title, the rename of a channel) re-rendered the ribbon, every button of its header
 * and its programme actions. A zap's placeholder (the next channel's name over the picture still
 * playing) counts as the item it holds: that picture is still the channel the ribbon shows, and
 * the ribbon moves to the new channel once it is tuned (LivePage follows the settled item), so a
 * zap re-rendered it for the placeholder only to say nothing plays here.
 */
function useRibbonPlayback(channel: Channel | undefined, follow: boolean): RibbonPlayback {
  const settled = useRef<PlayerSource | undefined>(undefined);
  return usePlayerStore(
    useShallow((s: PlayerState) => {
      if (!follow) return NOT_FOLLOWED;
      const src = isPendingZap(s.source) ? settled.current : (settled.current = s.source);
      return ribbonPlayback(src, channel);
    }),
  );
}

const NOT_FOLLOWED: RibbonPlayback = ribbonPlayback(undefined, undefined);

/** After the pointer leaves the timeline, the header waits this long before it goes back (LG-06). */
export const RIBBON_PREVIEW_LINGER_MS = 300;

export function EpgRibbon(props: EpgRibbonProps) {
  const { t, i18n } = useTranslation('live');
  const { toast } = useToast();
  const now = useNow(30_000);
  const settings = useRpcQuery('settings.get', undefined);
  const [localMode, setLocalMode] = useState<Mode | null>(null);
  const mode: Mode = localMode ?? settings.data?.epgViewMode ?? 'timeline';
  const { channel, sourceKind } = props;
  const followed = useRibbonPlayback(channel, props.playback === undefined);
  const playback = props.playback ?? followed;
  const { channelPlaying, catchupStart } = playback;
  // Keep the guide on the programme being watched without re-rendering it for every video frame.
  // Only catch-up reads it: live TV ran the ribbon again every 5 s for nothing.
  const positionSeconds = usePlayerStore((s) =>
    catchupStart ? Math.floor(Math.max(0, Number.isFinite(s.positionSeconds) ? s.positionSeconds : 0) / 5) * 5 : 0,
  );
  const catchupStartMs = catchupStart ? ms(catchupStart) : NaN;
  const watchingCatchup = Number.isFinite(catchupStartMs);
  const playbackAt = watchingCatchup ? catchupStartMs + positionSeconds * 1000 : undefined;

  // Stable window: recomputed every 15 minutes so the query key does not churn.
  const anchor = floorTo(now, 15 * MINUTE);
  const from = watchingCatchup ? Math.min(anchor - lookbackMs(channel), floorTo(catchupStartMs, 15 * MINUTE) - HOUR) : anchor - lookbackMs(channel);
  const to = anchor + AHEAD;
  const prefs = useDisplayPrefs();
  // `[from, to)` is display time; programmes show `epgOffsetMinutes` later than the guide says,
  // so the guide is asked for the window that lands there once shifted (as the /epg grid does).
  const offsetMs = prefs.epgOffsetMinutes * MINUTE;
  // XMLTV for every kind; a Stalker portal's own guide on top (see useChannelPrograms).
  // guide: Xtream channels without an airing XMLTV programme fall back to the provider's short guide.
  const shortEpgOn = useShortEpgEnabled(sourceKind);
  const programs = useChannelPrograms(channel, sourceKind, from - offsetMs, to - offsetMs, { enabled: shortEpgOn, guideNow: now - offsetMs });
  // XMLTV often starts only a day ago. Fetch the full table for the one Xtream channel currently
  // playing catch-up, so its earlier programme and neighbours can appear in the mini guide.
  const archiveTable = useRpcQuery('catchup.table', { ref: channel?.ref ?? EMPTY_REF }, {
    enabled: watchingCatchup && sourceKind === 'xtream', staleTime: 20 * MINUTE,
  });
  const list = useMemo(() => {
    const table = archiveTable.data?.filter((p) => ms(p.end) > from - offsetMs && ms(p.start) < to - offsetMs);
    const merged = table?.length ? mergePrograms(markFromProvider(table), programs.programs) : programs.programs;
    const shifted = shiftPrograms(merged, prefs.epgOffsetMinutes);
    if (!watchingCatchup || !catchupStart || shifted.some((p) => p.start === catchupStart)) return shifted;
    // The selected programme can precede both guides, or the provider can still be answering.
    // The player already knows its title and duration, so the card need not show a live show.
    const duration = playback.durationSeconds;
    const fallback: EpgProgram = {
      channelId: channel?.ref.itemId ?? '', title: playback.subtitle ?? playback.title ?? channel?.name ?? '',
      start: catchupStart,
      end: new Date(catchupStartMs + (duration && Number.isFinite(duration) && duration > 0 ? duration : 30 * 60) * 1000).toISOString(),
    };
    return mergePrograms([fallback], shifted);
  }, [archiveTable.data, programs.programs, prefs.epgOffsetMinutes, from, to, offsetMs, watchingCatchup, catchupStart, catchupStartMs, channel?.ref.itemId, channel?.name, playback.subtitle, playback.title, playback.durationSeconds]);
  const channelName = displayChannelName(channel?.name, prefs.stripCountryPrefix);
  // For screen readers and plain text: the name as the rows draw it, "ESPN HD (US)" (w-a11y-03).
  const plainName = plainChannelName(channel?.name, prefs.stripCountryPrefix);
  const current = useMemo(() => list.find((p) => programWhen(p, now) === 'now'), [list, now]);
  const catchupProgram = playbackAt === undefined ? undefined : list.find((p) => programWhen(p, playbackAt) === 'now') ?? list.find((p) => p.start === catchupStart);
  const playingProgramStart = watchingCatchup ? catchupProgram?.start : channelPlaying && playback.isLive ? current?.start : undefined;
  // LG-06: the pointer previews (the header follows a hovered block and goes back once the pointer
  // leaves the timeline); a click, Enter or keyboard focus picks (the header stays on it, the
  // block is ringed, and "Back to now" returns). A zap clears both.
  const [hovered, setHovered] = useState<EpgProgram | undefined>(undefined);
  const [pinned, setPinned] = useState<EpgProgram | undefined>(undefined);
  const lingerTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    window.clearTimeout(lingerTimer.current);
    setHovered(undefined);
    setPinned(undefined);
  }, [channel?.ref.itemId, playback.url, playback.anyCatchupStart]);
  useEffect(() => () => window.clearTimeout(lingerTimer.current), []);
  const preview = useCallback((p: EpgProgram | undefined) => {
    window.clearTimeout(lingerTimer.current);
    if (p) setHovered(p);
    else lingerTimer.current = window.setTimeout(() => setHovered(undefined), RIBBON_PREVIEW_LINGER_MS);
  }, []);
  const pick = useCallback((p: EpgProgram | undefined) => {
    window.clearTimeout(lingerTimer.current);
    setHovered(undefined);
    setPinned(p);
  }, []);
  // Ask mode: a locked channel's programmes stay back until the PIN, like its stream.
  const { locks, pending: locksPending } = useParentalLocksState(channel?.ref.sourceId, channel?.ref.contentType === 'radio' ? 'radio' : 'live');
  const locked = locks.channelLocked(channel);
  /** Locked, or the lock state is still loading: no programme title shows. */
  const held = locked || locksPending;
  const chosen = pinned && !(current && samePrograms(pinned, current)) ? pinned : undefined;
  // In a gap in the guide the card rests on what comes next, marked as such, rather than on the
  // channel's name over an empty card that read as a guide that failed to load (v-live-06).
  const upcoming = useMemo(() => (current || catchupProgram ? undefined : list.find((p) => programWhen(p, now) === 'future')), [current, catchupProgram, list, now]);
  const restingProgram = catchupProgram ?? current ?? upcoming;
  const shown = held ? undefined : (hovered ?? chosen ?? restingProgram);
  const awayFromRest = !!shown && !!restingProgram && !samePrograms(shown, restingProgram);
  // LG-17: below md the ribbon is one line until it is opened, so a phone keeps room for the list.
  const [phoneOpen, setPhoneOpen] = useState(false);
  // Where the timeline's view ends while it rests on now: Up next starts after it, so the column
  // never lists a programme twice (the timeline above already shows the next hour or two).
  const [timelineEnd, setTimelineEnd] = useState<number | undefined>(undefined);

  const setMode = async (m: Mode) => {
    setLocalMode(m);
    try {
      await rpc('settings.update', { patch: { epgViewMode: m } });
      await invalidate('settings.');
    } catch {
      // keep the local choice; persistence is best effort
    }
  };

  // Stable (an event handler that reads the latest render): it depended on `props`, a new object
  // on every parent render, so each Live render re-rendered every memoized timeline block. A local
  // ref, not guide/useStable: importing that shared module here moved it into another chunk, and
  // Search then loaded the player's controls (pnpm size:check).
  const activateLatest = useRef<(p: EpgProgram) => Promise<void>>(async () => undefined);
  const activate = useCallback((p: EpgProgram) => activateLatest.current(p), []);
  activateLatest.current = async (p: EpgProgram) => {
    if (!channel) return;
    const when = programWhen(p, now);
    if (when === 'now' && !props.watchingLive) {
      props.onPlayLive(channel);
      return;
    }
    if (when !== 'future' && canCatchUp(p, channel, sourceKind, now) && (when === 'past' || props.watchingLive)) {
      try {
        await playCatchup(channel, sourceKind!, p, undefined, channelName);
      } catch (err) {
        toast({ title: t('catchupFailed'), description: errorDescription(err), variant: 'error' });
      }
      return;
    }
    pick(p);
  };

  const liveLabel = props.watchingArchive ? t('backToLive') : t('watchLive');
  // With nothing of this channel playing, the button names the channel it starts: something else
  // plays, and the ribbon follows the list's cursor.
  const liveName = props.watchingArchive || !plainName ? liveLabel : [liveLabel, plainName].join(listSeparator(i18n.language));
  const details = !!props.details;
  const compact = details && !!props.compact;
  const shownWhen = shown ? programWhen(shown, now) : undefined;
  const titleLine = shown ? (
    <p dir="auto" title={shown.title} className={cn('truncate text-match-parent text-sm font-semibold', shown === upcoming ? 'text-fg-muted' : 'text-fg', details && 'md:text-title-sm')}>
      {shown.title}
    </p>
  ) : null;
  const showingCatchup = !!shown && !!catchupProgram && samePrograms(shown, catchupProgram);
  const shownTime = showingCatchup ? playbackAt! : now;
  const shownHasProgress = showingCatchup || shownWhen === 'now';
  const shownIsLive = shownWhen === 'now' && !showingCatchup;
  const header = (
    // Below 480 px (the Now card: below 26rem of stage column, as on a tablet) the programme
    // lines take the full width and the buttons wrap under them, so the time range and title are
    // not cut to "01:45 AM – 0…" beside five buttons (L2-live-15).
    <div
      className={cn('flex min-w-0 flex-wrap items-start gap-x-3 gap-y-1 px-4 pt-3 pb-2', details && !phoneOpen && 'max-md:hidden')}
      data-testid="ribbon-header"
      // LG-06: a hovered block stays in the header while the pointer is on its way to these buttons
      // (it went back 300 ms after the pointer left the timeline, so Record acted on the airing
      // programme), and a press here picks it, so a menu opened from here keeps it too.
      onPointerEnter={() => window.clearTimeout(lingerTimer.current)}
      onPointerLeave={() => {
        if (hovered) preview(undefined);
      }}
      onPointerDownCapture={() => {
        if (hovered) pick(hovered);
      }}
    >
      {/* Three lines tall with or without a programme (time, title, description), so a zap never
          moves what is under it. The Now card (details, md up) keeps its own fixed height: its four
          lines (channel, title, time, progress), or the channel's name alone without a guide. The
          four lines come to 78 px, inside the 78.75 px minimum: a 1 px larger gap above the times
          made the card taller with a guide than without, and moved the timeline on a zap. */}
      <div className={cn('flex min-h-[3.25rem] min-w-0 flex-1 gap-3', details ? '@max-[26rem]/now:basis-full md:min-h-[5.25rem]' : 'max-[480px]:basis-full')}>
        {details && shown?.icon ? <ProgrammeArt src={shown.icon} sourceId={channel?.ref.sourceId} /> : null}
        {/* A container: the meta line drops what does not fit by the pane's own width, not the window's. */}
        <div className="@container/ribbon flex min-w-0 flex-1 flex-col justify-center">
          {shown ? (
            <>
              {details && channel ? (
                // The card names its channel: with nothing playing it describes the channel the
                // idle stage above offers (the last watched, or the list's cursor once used).
                <p className="mb-0.5 flex min-w-0 items-center gap-1.5 text-caption text-fg-muted" data-testid="ribbon-channel">
                  <ChannelLogo src={channel.logoUrl} name={channelName} size={20} sourceId={channel.ref.sourceId} />
                  {channel.number !== undefined ? <span className="shrink-0 font-numeric tabular-nums">{channel.number}</span> : null}
                  <ChannelName name={channel.name} strip={prefs.stripCountryPrefix} title={channel.name} className="min-w-0 truncate text-match-parent" />
                </p>
              ) : null}
              {/* The Now card reads eyebrow, title, then the details, as the hero and the detail pages
                  do: the channel line, the programme, then LIVE with its times over the progress.
                  The phone's one-line ribbon (no details) keeps the times first. */}
              {details ? titleLine : null}
              {/* Clipped, never overflowing, and numbers are never cut: a narrow pane says "27m" for
                  "27 min left" and leaves the category out (it used to read "2.. N"). The Now card
                  makes room for them first (the art goes, then the buttons wrap). */}
              <p className={cn('flex min-w-0 items-center gap-2 overflow-hidden text-fg-muted', details ? 'text-caption md:mt-0.5' : 'text-xs')}>
                {shownIsLive ? <LivePill size="sm" dot="none" /> : null}
                {showingCatchup ? <span className="shrink-0 text-accent" data-testid="ribbon-playing">{t('playingNow')}</span> : null}
                {shown === upcoming ? <span className="shrink-0" data-testid="ribbon-up-next">{t('upNext')}</span> : null}
                <span className="shrink-0 whitespace-nowrap tabular-nums" data-testid="ribbon-time">
                  {shownWhen !== 'now' && localDayKey(ms(shown.start)) !== localDayKey(now) ? `${formatDay(ms(shown.start), i18n.language)} ` : ''}
                  {formatRange(shown, i18n.language)}
                </span>
                {shownHasProgress ? (
                  <span className="shrink-0 whitespace-nowrap" data-testid="ribbon-remaining" title={t('minutesLeft', { count: minutesLeft(shown, shownTime) })}>
                    <span className="@[22rem]/ribbon:hidden">{t('minutesLeftShort', { count: minutesLeft(shown, shownTime) })}</span>
                    <span className="hidden @[22rem]/ribbon:inline">{t('minutesLeft', { count: minutesLeft(shown, shownTime) })}</span>
                  </span>
                ) : null}
                {/* The category is the first thing to go: in a narrow pane it would be no more than "Ne…". */}
                {shown.category ? (
                  <span className="hidden min-w-0 truncate text-fg-subtle @[30rem]/ribbon:block" data-testid="ribbon-category">
                    {shown.category}
                  </span>
                ) : null}
                {/* guide: the provider's short guide, not XMLTV. */}
                {shown.fromProvider ? (
                  <span className="min-w-0 truncate whitespace-nowrap text-fg-subtle" data-testid="ribbon-from-provider">
                    {t('fromProvider')}
                  </span>
                ) : null}
                {awayFromRest ? (
                  // LG-06: a preview returns to what the player is showing, or to the airing show.
                  <button type="button" onClick={() => pick(undefined)} className={cn(TEXT_LINK, 'ms-auto inline-flex shrink-0 items-center gap-1 text-xs')} data-testid="ribbon-back-to-now">
                    <Undo2 className="size-3" aria-hidden />
                    {watchingCatchup ? t('goToPlaying', { ns: 'guide', defaultValue: 'Go to playing' }) : t('guideBackToNow')}
                  </button>
                ) : null}
              </p>
              {details ? null : titleLine}
              {details ? (
                // The playing programme uses video time; an airing preview uses wall time.
                <span aria-hidden className={cn('relative my-1.5 hidden h-[3px] w-full overflow-hidden rounded-full bg-surface-3 md:block', !shownHasProgress && 'md:invisible')}>
                  <span className="absolute inset-y-0 start-0 rounded-full bg-accent-mark" style={{ width: `${shownHasProgress ? programProgress(shown, shownTime) * 100 : 0}%` }} />
                </span>
              ) : null}
              {shown.description && !details ? (
                <p dir="auto" className="line-clamp-1 text-match-parent text-xs text-fg-muted" data-testid="ribbon-description">
                  {shown.description}
                </p>
              ) : null}
            </>
          ) : (
            // Without a guide (or while it loads) the channel's name heads the card, drawn as the
            // stage above and the list draw it.
            <p className="text-sm font-semibold text-fg" data-testid="ribbon-channel-name">
              {channelName ? (
                <ChannelName name={channel?.name} strip={prefs.stripCountryPrefix} className="block truncate text-match-parent" />
              ) : (
                <span dir="auto" className="block truncate text-match-parent">
                  {t('guide')}
                </span>
              )}
            </p>
          )}
        </div>
      </div>
      <div className={cn('flex shrink-0 items-center gap-1', details ? '@max-[26rem]/now:ms-auto' : 'max-[480px]:ms-auto')}>
        {/* recording: */}
        {channel ? <RibbonActions channel={channel} channelName={channelName} program={shown} now={now} /> : null}
        {channel && !props.watchingLive && !props.stageOffersChannel ? (
          // Icon-only below 1440 px, where the pane is too narrow for the label and the programme line together.
          // "Back to live" only means something while this channel's catch-up plays; otherwise it starts the stream.
          <Tooltip content={liveName} describe={false}>
            <Button
              size="sm"
              variant="secondary"
              icon={<Radio className="size-3.5" />}
              aria-label={liveName}
              data-testid="ribbon-back-to-live"
              onClick={() => props.onPlayLive(channel)}
            >
              <span className="hidden min-[1440px]:inline">{liveLabel}</span>
            </Button>
          </Tooltip>
        ) : null}
        {/* On touch the track is 44 px tall, and its two icon segments would be 30 x 40 slivers;
            a minimum width keeps them square-ish. */}
        <SegmentedControl<Mode>
          size="sm"
          label={t('guideView')}
          value={mode}
          onChange={(m) => void setMode(m)}
          itemClassName="pointer-coarse:min-w-[calc(40rem/15)]"
          options={[
            // The glyphs alone read poorly as "timeline" and "list": a wide card names them too.
            { value: 'timeline', label: t('timelineView'), content: <SegmentContent icon={<ChartGantt aria-hidden className="size-4" />} label={t('timelineView')} /> },
            { value: 'list', label: t('listView'), content: <SegmentContent icon={<LayoutList aria-hidden className="size-4" />} label={t('listView')} /> },
          ]}
        />
        {props.guideHref ? (
          <Tooltip content={t('openGuide')} describe={false}>
            <Link
              to={props.guideHref}
              aria-label={t('openGuide')}
              // The icon buttons' 44 px touch square, so the row reads 44 px across on a touch screen.
              // From md Live's header has a labelled TV guide button a little above: one is enough.
              className={cn(
                'inline-flex size-8 items-center justify-center rounded-md text-fg-muted hover:bg-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-focus',
                props.guideInHeader && 'md:hidden',
                TOUCH_TARGET,
                'pointer-coarse:min-w-[calc(44rem/15)]',
              )}
            >
              <CalendarClock className="size-4" />
            </Link>
          </Tooltip>
        ) : null}
        {details ? (
          <IconButton
            size="sm"
            label={t('hideRibbon')}
            aria-expanded
            icon={<ChevronDown className="size-4 rotate-180" />}
            onClick={() => setPhoneOpen(false)}
            className="md:hidden"
          />
        ) : null}
      </div>
      {/* The Now card's description spans the card under the art, the title and the buttons, so a
          narrow stage column does not wrap it a few words to a line beside them. Three lines are
          kept from md up whether or not there is one, so a zap never moves what is under it. */}
      {details && !compact ? (
        <p
          dir="auto"
          className="line-clamp-1 basis-full text-match-parent text-xs text-fg-muted md:line-clamp-3 md:min-h-[3.75rem] md:text-body-sm"
          data-testid={shown?.description ? 'ribbon-description' : undefined}
        >
          {shown?.description}
        </p>
      ) : null}
    </div>
  );
  // LG-17: a phone's folded ribbon, one line: what is on, the time left, and a hairline of progress.
  const phoneLine =
    details && !phoneOpen ? (
      <div className="relative flex min-h-11 items-center gap-2 ps-4 pe-2 md:hidden" data-testid="ribbon-phone-line">
        {shownIsLive ? <LivePill size="sm" dot="none" /> : null}
        {showingCatchup ? <span className="shrink-0 text-caption text-accent">{t('playingNow')}</span> : null}
        <p dir="auto" className="min-w-0 flex-1 truncate text-match-parent text-body-sm font-medium text-fg">
          {shown?.title ?? (plainName || t('guide'))}
        </p>
        {shown && shownHasProgress ? (
          <span className="shrink-0 text-caption tabular-nums text-fg-muted">{t('minutesLeftShort', { count: minutesLeft(shown, shownTime) })}</span>
        ) : null}
        <IconButton size="sm" label={t('showRibbon')} aria-expanded={false} icon={<ChevronDown className="size-4" />} onClick={() => setPhoneOpen(true)} />
        {shown && shownHasProgress ? (
          <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 bg-surface-3">
            <span className="block h-full bg-accent-mark" style={{ width: `${programProgress(shown, shownTime) * 100}%` }} />
          </span>
        ) : null}
      </div>
    ) : null;

  // The loading rows stand in for the list view's, at its row height.
  const listRow = useRowHeight(LIST_ROW, LIST_ROW_SPACING);
  let body;
  if (!channel) {
    // Also what shows for a moment after a source switch, before the list reports its first row.
    body = <RibbonNote icon={<CalendarClock className="size-4" />} text={t('ribbonPickChannel')} />;
  } else if (locked) {
    body = (
      <RibbonNote icon={<Lock className="size-4" />} testId="ribbon-locked" text={t('lockedGuide')}>
        <Button
          size="sm"
          variant="secondary"
          icon={<Lock className="size-3.5" />}
          onClick={() => void ensureUnlocked([{ ref: channel.ref, categoryId: channel.categoryId, title: plainName }])}
        >
          {t('unlock')}
        </Button>
      </RibbonNote>
    );
  } else if (programs.error && list.length === 0) {
    body = (
      <RibbonNote
        icon={<CircleAlert className="size-4 text-danger" />}
        role="alert"
        text={t('ribbonFailed')}
        detail={programs.error instanceof Error ? programs.error.message : undefined}
      >
        <Button size="sm" variant="secondary" icon={<RotateCcw className="size-3.5" />} onClick={() => void programs.refetch()}>
          {t('retry')}
        </Button>
      </RibbonNote>
    );
  } else if (locksPending || (programs.isLoading && list.length === 0)) {
    // Shaped like what lands: programme blocks for the timeline, rows for the list. It also stands
    // in while the lock state loads, since the channel may turn out to be locked.
    body =
      mode === 'list' ? (
        <div className="flex flex-col" aria-busy="true" aria-label={t('loadingGuide')}>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex items-center gap-3 px-4" style={{ height: listRow }}>
              <Skeleton className="h-3 w-24 shrink-0" />
              <Skeleton className="h-3 flex-1" />
            </div>
          ))}
        </div>
      ) : (
        <div className="flex gap-1 overflow-hidden px-4 pt-5 pb-2" aria-busy="true" aria-label={t('loadingGuide')}>
          {[160, 220, 120, 260, 180, 200].map((w, i) => (
            <div key={i} className="shrink-0" style={{ width: w }}>
              <Skeleton className="h-[77px]" />
            </div>
          ))}
        </div>
      );
  } else if (list.length === 0) {
    // One line: the channel's name is the heading just above, so this says only what is missing and how to fix it.
    body = (
      <RibbonNote icon={<CalendarClock className="size-4" />} testId="ribbon-no-guide" text={t('noGuideShort')} title={t('noGuideHint')}>
        <Button size="sm" variant="secondary" icon={<Link2 className="size-3.5" />} onClick={() => props.onMapEpg(channel)}>
          {t('mapEpg')}
        </Button>
        <Link
          to="/settings/epg"
          className="inline-flex h-8 shrink-0 items-center rounded-md px-2 text-sm whitespace-nowrap text-accent hover:underline focus-visible:outline-2 focus-visible:outline-focus"
        >
          {t('epgSettings')}
        </Link>
      </RibbonNote>
    );
  } else if (mode === 'timeline') {
    body = (
      <Timeline
        programs={list}
        from={from}
        to={to}
        now={now}
        channel={channel}
        kind={sourceKind}
        playingProgramStart={playingProgramStart}
        playbackAt={playbackAt}
        watchingLive={props.watchingLive}
        // A phone's folded ribbon keeps the timeline mounted but hidden (no width), where its scroll
        // to now does nothing: unfolding scrolls it again, or it showed the start of its range.
        resetKey={`${channel.ref.itemId}${details && phoneOpen ? ':open' : ''}`}
        onActivate={activate}
        onFocusProgram={pick}
        onPreview={preview}
        pinned={chosen}
        onRestEnd={details ? setTimelineEnd : undefined}
      />
    );
  } else {
    body = <ProgramList programs={list} now={now} channel={channel} kind={sourceKind} watchingLive={props.watchingLive} playingProgramStart={playingProgramStart} onActivate={activate} onFocusProgram={pick} />;
  }

  // The list view already lists every programme, so Up next comes with the timeline only.
  // The compact ribbon leaves it out: the List view lists them.
  const showUpNext = details && !compact && mode === 'timeline' && !!channel && !held && list.length > 0;
  // In a gap the Now card already shows what comes next: Up next starts after it, as after the
  // timeline (a gap past the timeline's end listed its "Off Air" twice).
  const upNextAfter = upcoming ? Math.max(timelineEnd ?? 0, ms(upcoming.end)) : timelineEnd;
  return (
    <section
      aria-label={t('guide')}
      data-testid="epg-ribbon"
      // The Now card lays itself out by the stage column's width (`now`), not the window's.
      className={cn('flex min-h-0 shrink-0 flex-col border-t border-divider bg-surface', details && '@container/now', details && !compact && 'md:flex-1')}
    >
      {phoneLine}
      {header}
      <div className={cn(compact ? COMPACT_BODY_HEIGHT : BODY_HEIGHT[mode], 'overflow-hidden', details && !phoneOpen && 'max-md:hidden')} data-testid="ribbon-body">
        {body}
      </div>
      {showUpNext ? <UpNext programs={list} now={now} guideTime={playbackAt} after={upNextAfter} channel={channel} channelName={channelName} shown={shown} onSelect={pick} /> : null}
    </section>
  );
}

/** A view segment's glyph, with its name beside it once the Now card is wide enough to spare it. */
function SegmentContent({ icon, label }: { icon: ReactNode; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {icon}
      <span className="hidden @[48rem]/now:inline">{label}</span>
    </span>
  );
}

/** Same programme: the guide can answer the same airing as two objects. */
function samePrograms(a: EpgProgram, b: EpgProgram): boolean {
  return a.start === b.start && a.title === b.title;
}

/**
 * The programme's own picture in the Now card, when the guide has one (XMLTV `<icon>`): through
 * the image cache, and gone when it fails, never a placeholder.
 */
function ProgrammeArt({ src, sourceId }: { src: string; sourceId?: string }) {
  const image = useImageChain([src], sourceId, 128);
  if (!image.url) return null;
  return (
    <img
      key={image.url}
      src={image.url}
      alt=""
      loading="lazy"
      decoding="async"
      onError={image.onError}
      data-testid="ribbon-art"
      // Only where the card has room for it beside the text and the buttons (36rem of stage column):
      // at 1280 px it left the time and title a few letters, and a tablet's column none.
      className="hidden aspect-video w-32 shrink-0 self-center rounded-md bg-surface-3 object-cover ring-1 ring-edge md:@[36rem]/now:block"
    />
  );
}

/** A one-line ribbon state (no channel, no guide, locked, failed): icon, text, then its actions. */
function RibbonNote({
  icon,
  text,
  detail,
  title,
  testId,
  role,
  children,
}: {
  icon: ReactNode;
  text: string;
  /** What happened, after the text (an error's message). */
  detail?: string;
  /** The longer explanation, on hover. */
  title?: string;
  testId?: string;
  role?: 'alert';
  children?: ReactNode;
}) {
  return (
    <div role={role} data-testid={testId} className="flex h-full min-w-0 items-center gap-3 px-4">
      <span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center rounded-full border border-divider bg-surface-2 text-fg-muted">
        {icon}
      </span>
      <p className="min-w-0 truncate text-sm text-fg-muted" title={title ?? (detail ? `${text}
${detail}` : text)}>
        {text}
        {detail ? <span className="ms-2 text-fg-subtle">{detail}</span> : null}
      </p>
      {children ? <div className="flex shrink-0 items-center gap-1">{children}</div> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------

interface ViewProps {
  programs: EpgProgram[];
  now: number;
  channel: Channel;
  kind?: SourceKind;
  /** The channel's live stream is playing, so activating the airing programme restarts it from its start. */
  watchingLive: boolean;
  playingProgramStart?: string;
  playbackAt?: number;
  onActivate(p: EpgProgram): void;
  onFocusProgram(p: EpgProgram | undefined): void;
}

function Timeline(
  props: ViewProps & {
    from: number;
    to: number;
    resetKey: string;
    /** The pointer is over a block (undefined: it left the timeline): the header previews it. */
    onPreview(p: EpgProgram | undefined): void;
    /** The block the header was set to by a click or a key: it is ringed. */
    pinned?: EpgProgram;
    /** Told the time the view ends at each time it settles on now (Up next starts there). */
    onRestEnd?(time: number): void;
  },
) {
  const { t, i18n } = useTranslation('live');
  const { programs, from, to, now, channel, kind, onRestEnd, playbackAt } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const rtl = useIsRtl();
  // `view.left` is the distance from the track's inline start (time `from`), in both directions.
  const [view, setView] = useState({ left: 0, width: 1200 });
  // One subscription to reminders and recordings for every block, as the guide's rows have:
  // a ScheduleMark per block added two query observers each.
  const schedule = useScheduleIndex();
  const blocks = useMemo(() => layoutBlocks(programs, from, to, RIBBON_PX_PER_MIN, now), [programs, from, to, now]);
  const width = ((to - from) / MINUTE) * RIBBON_PX_PER_MIN;
  const nowX = ((now - from) / MINUTE) * RIBBON_PX_PER_MIN;

  const scrollToTime = useCallback(
    (time: number, smooth: boolean) => {
      const el = scroller.current;
      if (!el) return;
      const w = el.clientWidth || 1200;
      // Rest on the local half hour around the playing position (or now for live TV).
      const left = nowRestLeft(time, from, RIBBON_PX_PER_MIN, w, RIBBON_NOW_LEAD_PX);
      const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      el.scrollTo({ left: scrollLeftFor(left, rtl), behavior: smooth && !reduced ? 'smooth' : 'auto' });
      setView({ left, width: w });
      onRestEnd?.(from + ((left + w) / RIBBON_PX_PER_MIN) * MINUTE);
    },
    [rtl, from, onRestEnd],
  );
  const scrollToNow = useCallback((smooth: boolean) => scrollToTime(now, smooth), [now, scrollToTime]);
  const scrollToPlaying = useCallback((smooth: boolean) => scrollToTime(playbackAt ?? now, smooth), [playbackAt, now, scrollToTime]);

  useLayoutEffect(() => {
    scrollToPlaying(false);
  }, [props.resetKey, programs.length > 0, rtl, props.playingProgramStart]); // eslint-disable-line react-hooks/exhaustive-deps

  const onScroll = () => {
    const el = scroller.current;
    if (el) setView({ left: scrollStart(el, rtl), width: el.clientWidth || 1200 });
  };

  // Window the blocks: only those near the viewport are in the DOM.
  const pad = 600;
  const visible = blocks.filter((b) => b.left + b.width >= view.left - pad && b.left <= view.left + view.width + pad);
  // Local hours (a +5:30 or +5:45 viewer gets :00 ticks too); the day shows where the local date changes.
  const ticks = useMemo(() => localHourTicks(from, to), [from, to]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const btns = [...(scroller.current?.querySelectorAll<HTMLButtonElement>('button[data-start]') ?? [])];
    // No programme blocks in the window: leave the keys to the browser so the focused scroller scrolls natively.
    if (btns.length === 0) return;
    const i = btns.indexOf(document.activeElement as HTMLButtonElement);
    let target: HTMLButtonElement | undefined;
    // Arrow keys follow the screen, so in RTL ArrowLeft moves later in time.
    const step = timeStep(e.key, rtl);
    if (step > 0) target = btns[Math.min(btns.length - 1, i + 1)];
    else if (step < 0) target = btns[Math.max(0, i - 1)];
    else if (e.key === 'Home') {
      scrollToNow(true);
      target = btns.find((b) => b.dataset.when === 'now');
    } else return;
    e.preventDefault();
    target?.focus();
    target?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  };

  const playingIndex = blocks.findIndex((b) => b.program.start === props.playingProgramStart);
  const nowIndex = blocks.findIndex((b) => b.when === 'now');
  const tabStop = blocks[playingIndex >= 0 ? playingIndex : nowIndex >= 0 ? nowIndex : 0];
  // The tab-stop block can be windowed out (or there are no blocks at all); the
  // scroller then takes the tab stop itself so keyboard users can still reach and
  // scroll it (axe scrollable-region-focusable).
  const scrollerTabbable = !tabStop || !visible.includes(tabStop);

  return (
    <div className="relative h-full">
      <div
        ref={scroller}
        onScroll={onScroll}
        onKeyDown={onKeyDown}
        onPointerLeave={() => props.onPreview(undefined)}
        tabIndex={scrollerTabbable ? 0 : undefined}
        data-testid="ribbon-timeline"
        className="relative h-full overflow-x-auto overflow-y-hidden pb-2 outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset"
        role="group"
        aria-label={t('timelineView')}
      >
        <div style={{ width, height: '100%', position: 'relative', minHeight: 92 }}>
          {/* First: the hour labels and the opaque airing block paint over it, so it never strikes
              through a title, a time or a tick label (L3-visual-3). It shows above and below the
              block, and the block carries its stub at the foot. */}
          <div aria-hidden data-testid="ribbon-now-line" className="pointer-events-none absolute top-3 bottom-1 w-0.5 bg-live" style={inlineStart(nowX - 1, rtl)}>
            <span className="absolute -top-1 -start-[3px] size-2 rounded-full bg-live" />
          </div>
          {ticks.map((tt, i) => {
            const x = ((tt - from) / MINUTE) * RIBBON_PX_PER_MIN;
            const midnight = localDayKey(tt) !== localDayKey(i > 0 ? ticks[i - 1]! : from);
            return (
              <div key={tt} className="absolute top-0 bottom-0" style={inlineStart(x, rtl)}>
                {/* On the ribbon's own surface, so the now line passes behind the label, not through it.
                    One the scroll has cut at the edge ("M" of "5:00 PM") steps aside. */}
                <span
                  className={cn(
                    'absolute top-0 start-0.5 rounded-xs bg-surface px-0.5 text-caption whitespace-nowrap text-fg-subtle tabular-nums',
                    x < view.left && 'invisible',
                  )}
                  data-testid="ribbon-hour-label"
                >
                  {midnight ? formatDay(tt, i18n.language) : formatClock(tt, i18n.language)}
                </span>
                <span className={`absolute top-4 bottom-0 w-px ${midnight ? 'bg-border' : 'bg-divider'}`} />
              </div>
            );
          })}
          {visible.map((b) => (
            <TimelineBlock
              key={`${b.program.start}|${b.program.title}`}
              block={b}
              textMax={cellTextMaxPx(view.left, b.left, b.width)}
              bare={Math.min(b.left + b.width, view.left + view.width) - Math.max(b.left, view.left) < CELL_TEXT_SHOWN_PX}
              now={now}
              channel={channel}
              kind={kind}
              watchingLive={props.watchingLive}
              playing={b.program.start === props.playingProgramStart}
              rtl={rtl}
              tabbable={b === tabStop}
              pinned={!!props.pinned && props.pinned.start === b.program.start && props.pinned.title === b.program.title}
              schedule={schedule}
              onActivate={props.onActivate}
              onFocusProgram={props.onFocusProgram}
              onPreview={props.onPreview}
            />
          ))}
        </div>
      </div>
      <div className="pointer-events-none absolute end-3 bottom-3 z-20 flex items-center gap-2">
        {playbackAt !== undefined && Math.abs(view.left + view.width * 0.25 - ((playbackAt - from) / MINUTE) * RIBBON_PX_PER_MIN) > view.width * 0.6 ? (
          <button type="button" onClick={() => scrollToPlaying(true)} className="pointer-events-auto inline-flex items-center gap-1 rounded-full bg-accent-solid px-3 py-1 text-xs font-semibold text-accent-solid-fg shadow-2 outline-none hover:bg-accent-solid-hover focus-visible:ring-2 focus-visible:ring-focus active:bg-accent-solid-pressed">
            <RotateCcw className="size-3" aria-hidden />
            {t('goToPlaying', { ns: 'guide', defaultValue: 'Go to playing' })}
          </button>
        ) : null}
        {Math.abs(view.left + view.width * 0.25 - nowX) > view.width * 0.6 ? (
          <button type="button" onClick={() => scrollToNow(true)} className="pointer-events-auto inline-flex items-center gap-1 rounded-full bg-accent-solid px-3 py-1 text-xs font-semibold text-accent-solid-fg shadow-2 outline-none hover:bg-accent-solid-hover focus-visible:ring-2 focus-visible:ring-focus active:bg-accent-solid-pressed">
            <RotateCcw className="size-3" aria-hidden />
            {t('jumpToNow')}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** Memoized: a scroll re-renders only the blocks whose text cap moves (the clipped ones), LV-8. */
const TimelineBlock = memo(function TimelineBlock({
  block,
  textMax,
  bare,
  now,
  channel,
  kind,
  watchingLive,
  playing,
  rtl,
  tabbable,
  pinned,
  schedule,
  onActivate,
  onFocusProgram,
  onPreview,
}: {
  block: Block;
  /** The text's width cap while the block began before the visible edge (cellTextMaxPx). */
  textMax: number | undefined;
  /** Too little of the block is in view for its text: it keeps the tooltip and the label only. */
  bare: boolean;
  now: number;
  channel: Channel;
  kind?: SourceKind;
  watchingLive: boolean;
  playing: boolean;
  rtl: boolean;
  tabbable: boolean;
  pinned: boolean;
  /** The timeline's reminders and recordings (one subscription for every block). */
  schedule: ScheduleIndex;
  onActivate(p: EpgProgram): void;
  onFocusProgram(p: EpgProgram | undefined): void;
  onPreview(p: EpgProgram | undefined): void;
}) {
  const { t, i18n } = useTranslation('live');
  const p = block.program;
  const catchup = canCatchUp(p, channel, kind, now);
  const progress = block.when === 'now' ? programProgress(p, now) : 0;
  const tone =
    playing
      ? 'border-edge bg-selected text-fg ring-1 ring-accent-mark ring-inset'
      : block.when === 'now'
      ? // On now: the raised block (white with a shadow in light, the next surface step in dark).
        // Opaque, so the now line (painted first) and the hour lines stay off its title; the line
        // shows above and below it and as a stub at its foot. Amber only in the elapsed share below.
        'border-edge bg-surface text-fg shadow-1 dark:bg-surface-3'
      : block.when === 'past'
        ? catchup
          ? 'border-edge bg-surface-2 text-fg-muted hover:border-border hover:text-fg'
          : 'border-edge/60 bg-surface-2/50 text-fg-subtle'
        : 'border-edge bg-surface-2 text-fg hover:bg-surface-3';
  const label = [
    p.title,
    formatRange(p, i18n.language),
    block.when === 'now' ? t('onNow') : '',
    playing ? t('playingNow') : '',
    block.when === 'past' && catchup ? t('catchupAvailable') : '',
    block.when === 'now' && catchup && watchingLive ? t('startOverAvailable') : '',
  ]
    .filter(Boolean)
    .join(listSeparator(i18n.language));
  return (
    <button
      type="button"
      data-start={p.start}
      data-when={block.when}
      data-playing={playing ? '' : undefined}
      tabIndex={tabbable ? 0 : -1}
      aria-label={label}
      title={p.description ? `${p.title}\n${p.description}` : p.title}
      aria-current={pinned ? 'true' : undefined}
      onClick={() => onActivate(p)}
      onMouseEnter={() => onPreview(p)}
      onFocus={() => onFocusProgram(p)}
      // overflow-clip, not hidden: the block is then no scroll container, so its text can stick.
      // A picked block (the header describes it, LG-06) carries a ring in the text colour.
      // Focus is the app's own outline, a separate frame outside the block (w-a11y-07): the playing
      // block already wears an amber inset ring, and a 2 px ring in its place read as the same mark.
      className={`absolute top-5 bottom-2 overflow-clip rounded-md border px-2 py-1 text-start ${tone} ${
        pinned ? 'ring-2 ring-fg-muted ring-inset' : ''
      }`}
      style={{ ...inlineStart(block.left + 1, rtl), width: Math.max(2, block.width - 2) }}
    >
      {block.when === 'now' ? (
        <>
          <span aria-hidden className="absolute start-0 end-0 bottom-0 h-0.5 bg-surface-3 dark:bg-pressed">
            <span className="block h-full bg-accent-mark" style={{ width: `${progress * 100}%` }} />
          </span>
          {/* The now line's stub at the foot, where the progress ends. */}
          <span aria-hidden data-testid="ribbon-now-tick" className="absolute bottom-0 h-1.5 w-0.5 bg-live" style={{ insetInlineStart: `calc(${progress * 100}% - 1px)` }} />
        </>
      ) : null}
      {/* A show that began before the visible edge keeps its title in view: the text sticks 8 px
          past the edge until the block's end pushes it out, and ends in an ellipsis inside the
          block (L3-live-5). */}
      {bare ? null : (
        <span data-testid="ribbon-block-text" className="sticky block w-max max-w-full" style={{ insetInlineStart: 8, maxWidth: textMax }}>
          <span className="relative flex items-center gap-1 truncate text-xs font-medium">
            {catchup && (block.when === 'past' || watchingLive) ? <History className="size-3 shrink-0" aria-hidden /> : null}
            <span dir="auto" className="truncate text-match-parent">
              {p.title}
            </span>
            {/* recording: */}
            <ScheduleMarkView index={schedule} channelRef={channel.ref} program={p} />
          </span>
          {/* Muted by token, not opacity: opacity over the tinted block drops below 4.5:1 in the light theme. */}
          <span className={`relative block truncate text-caption tabular-nums ${block.when === 'future' ? 'text-fg-muted' : ''}`}>
            {formatClock(ms(p.start), i18n.language)}
          </span>
        </span>
      )}
    </button>
  );
});

function ProgramList(props: ViewProps) {
  const { t, i18n } = useTranslation('live');
  const { programs, now, channel, kind } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const rowHeight = useRowHeight(LIST_ROW, LIST_ROW_SPACING);
  const virtualizer = useListVirtualizer({
    count: programs.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => rowHeight,
    overscan: 6,
    initialRect: { width: 600, height: 224 },
  });
  // A new UI scale or density: drop the cached sizes so every row takes the new height.
  const measuredHeight = useRef(rowHeight);
  useLayoutEffect(() => {
    if (measuredHeight.current === rowHeight) return;
    measuredHeight.current = rowHeight;
    virtualizer.measure();
  }, [rowHeight, virtualizer]);
  const nowIndex = programs.findIndex((p) => programWhen(p, now) === 'now');
  const playingIndex = programs.findIndex((p) => p.start === props.playingProgramStart);
  const restIndex = playingIndex >= 0 ? playingIndex : nowIndex;

  useLayoutEffect(() => {
    if (restIndex >= 0) virtualizer.scrollToIndex(restIndex, { align: 'start' });
  }, [channel.ref.itemId, restIndex, programs.length]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const cur = Number((document.activeElement as HTMLElement | null)?.dataset.index ?? restIndex);
    const next = Math.max(0, Math.min(programs.length - 1, cur + (e.key === 'ArrowDown' ? 1 : -1)));
    e.preventDefault();
    virtualizer.scrollToIndex(next, { align: 'auto' });
    requestAnimationFrame(() => scroller.current?.querySelector<HTMLElement>(`[data-index="${next}"]`)?.focus());
  };

  return (
    <div ref={scroller} onKeyDown={onKeyDown} className="h-full overflow-y-auto" role="list" aria-label={t('listView')}>
      <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
        {virtualizer.getVirtualItems().map((v) => {
          const p = programs[v.index]!;
          const when = programWhen(p, now);
          const playing = p.start === props.playingProgramStart;
          const catchup = canCatchUp(p, channel, kind, now);
          // A list can span a week of archive: the first programme of each local day carries the date.
          const prevDay = localDayKey(v.index > 0 ? ms(programs[v.index - 1]!.start) : now);
          const day = localDayKey(ms(p.start)) !== prevDay ? formatDay(ms(p.start), i18n.language) : null;
          return (
            <div key={v.key} role="listitem" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: rowHeight, transform: `translateY(${v.start}px)` }}>
              <button
                type="button"
                data-index={v.index}
                data-playing={playing ? '' : undefined}
                aria-current={playing ? 'true' : undefined}
                aria-label={playing ? `${p.title}, ${formatRange(p, i18n.language)}, ${t('playingNow')}` : undefined}
                tabIndex={v.index === (restIndex >= 0 ? restIndex : 0) ? 0 : -1}
                onClick={() => props.onActivate(p)}
                onFocus={() => props.onFocusProgram(p)}
                className={`flex h-full w-full items-center gap-3 px-4 text-start outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset ${
                  playing || (when === 'now' && !props.playingProgramStart) ? 'tuning-tick bg-selected' : 'hover:bg-hover'
                } ${when === 'past' && !catchup && !playing ? 'text-fg-subtle' : 'text-fg'}`}
              >
                <span className="flex w-24 shrink-0 flex-col text-xs tabular-nums text-fg-muted">
                  {day ? (
                    <span className="truncate text-caption font-medium text-fg" data-testid="ribbon-list-day">
                      {day}
                    </span>
                  ) : null}
                  <span>{formatRange(p, i18n.language)}</span>
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span dir="auto" className="truncate text-match-parent text-sm font-medium">
                      {p.title}
                    </span>
                    {/* recording: */}
                    <ScheduleMark channelRef={channel.ref} program={p} />
                  </span>
                  {when === 'now' ? (
                    <span className="mt-1 h-[3px] w-full max-w-48 overflow-hidden rounded-full bg-surface-3" aria-hidden>
                      <span className="block h-full bg-accent-mark" style={{ width: `${programProgress(p, now) * 100}%` }} />
                    </span>
                  ) : p.description ? (
                    <span dir="auto" className="truncate text-match-parent text-xs text-fg-muted">
                      {p.description}
                    </span>
                  ) : null}
                </span>
                {when === 'now' && catchup && props.watchingLive ? (
                  <span className="inline-flex shrink-0 items-center gap-1 text-xs text-accent">
                    <History className="size-3.5" aria-hidden />
                    {t('startOver')}
                  </span>
                ) : null}
                {when === 'now' ? (
                  <LivePill size="sm" dot="none" />
                ) : when === 'past' && catchup ? (
                  <span className="inline-flex shrink-0 items-center gap-1 text-xs text-accent">
                    <History className="size-3.5" aria-hidden />
                    {t('watch')}
                  </span>
                ) : null}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
