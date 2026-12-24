import { useTranslation } from 'react-i18next';

import { formatClock, ms } from '@/features/live/lib/epgTime';
import { intlLocale } from '@/lib/intl';
import { timeLeftText } from '@/lib/timeLeft';

import { cn } from '../../cn';
import { formatTime, LIVE_EDGE_SLACK, LIVE_EDGE_SLACK_MPV, positionReadout, pressKeepsFocus } from '../../format';
import { watchLive } from '../../history';
import { useMediaStore } from '../../media';
import { usePlayerStore } from '../../store';
import { LiveBadge, liveWindowOf, useWhileShown } from '../Controls';
import { useClock, useOnAir } from '../onAir';
import { useScrub, type ScrubOptions } from '../SeekBar';

/** The times at the ends of the line. */
const TIME = 'min-w-18 shrink-0 text-ui font-medium text-fg tabular max-sm:min-w-0';

interface TrackProps {
  /** Spans lighter than the track: what is buffered, how far the programme has aired, how far back it can go. */
  spans?: readonly { left: number; width: number; tone: 'soft' | 'strong' }[];
  value: number;
  grows?: boolean;
}

function Track({ spans = [], value, grows = false }: TrackProps) {
  return (
    <span
      className={cn(
        'relative block h-2 w-full overflow-hidden rounded-full bg-white/24',
        grows && 'group-hover/seek:h-3 group-focus-visible/seek:h-3 group-data-[scrubbing]/seek:h-3 motion-safe:transition-[height] motion-safe:duration-(--duration-fast)',
      )}
    >
      {spans.map((s, i) => (
        <span key={i} className={cn('absolute inset-y-0', s.tone === 'strong' ? 'bg-white/36' : 'bg-white/24')} style={{ left: `${s.left}%`, width: `${Math.max(0, s.width)}%` }} />
      ))}
      <span className="absolute inset-y-0 left-0 bg-accent-solid" style={{ width: `${value}%` }} />
    </span>
  );
}

/** The big line: anywhere on it is a press away, with the time under the pointer over it. */
function Scrub({ label, valueText, spans, ...options }: ScrubOptions & { label(at: number): string; valueText(at: number): string; spans?: TrackProps['spans'] | undefined }) {
  const { shown, pct, hover, labelLeft, props } = useScrub(options);
  return (
    <div
      {...props}
      aria-valuetext={valueText(shown)}
      data-testid="cine-scrub"
      className="group/seek relative flex h-10 min-w-0 flex-1 cursor-pointer touch-none items-center rounded-full select-none pointer-coarse:h-[calc(44rem/15)]"
    >
      <Track spans={spans ?? []} value={pct(shown)} grows />
      <span
        aria-hidden
        data-testid="seek-thumb"
        className="pointer-events-none absolute top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent-solid shadow-1 group-hover/seek:scale-125 group-focus-visible/seek:scale-125 group-data-[scrubbing]/seek:scale-125 motion-safe:transition-[scale] motion-safe:duration-(--duration-fast)"
        style={{ left: `${pct(shown)}%` }}
      />
      {hover && (
        <span
          aria-hidden
          data-testid="seek-preview"
          data-mpv-overlay=""
          data-mpv-seek-preview=""
          className="paper pointer-events-none absolute bottom-[calc(100%-0.25rem)] -translate-x-1/2 rounded-full px-3 py-1 text-sm font-semibold whitespace-nowrap tabular"
          style={{ left: labelLeft }}
        >
          {label(hover.time)}
        </span>
      )}
    </div>
  );
}

/**
 * Back to what is on air, and how far behind it this is: white, because behind live it is the one
 * thing to do here. On a phone held upright its words may take two lines, the label at the line's
 * start steps aside and the time left is a clock (player.css), so there is a line left to aim at in
 * every language.
 */
function BackToLive({ id, label, behind, onClick }: { id: string; label: string; behind?: number; onClick(): void }) {
  return (
    <span className="cine-to-live">
      {behind !== undefined && (
        <span data-testid="behind-live" className="text-ui font-medium text-fg-muted tabular max-md:sr-only">
          -{formatTime(behind)}
        </span>
      )}
      <button
        type="button"
        dir="auto"
        data-ctl={id}
        onMouseDown={pressKeepsFocus}
        onClick={(e) => {
          // It gives way to the live mark: hand keyboard focus to play and pause first, or it would
          // fall to the page and the player's keys would stop working.
          if (document.activeElement === e.currentTarget) {
            e.currentTarget.closest('[data-player-controls]')?.querySelector<HTMLElement>('[data-ctl="play"]')?.focus({ preventScroll: true });
          }
          onClick();
        }}
        className="inline-flex h-9 shrink-0 items-center gap-2 rounded-full px-3.5 text-sm font-semibold on-white hover:halo motion-safe:transition-[box-shadow,scale] motion-safe:active:scale-[0.955] pointer-coarse:h-[calc(44rem/15)]"
      >
        <span className="size-2 shrink-0 rounded-full bg-live-dot" aria-hidden />
        <span className="cine-to-live-words">{label}</span>
      </button>
    </span>
  );
}

/**
 * Live TV on the clock: the programme from its start to its end, how far it has aired, and the part
 * of it the stream can go back to. Without a guide it is the rewind window alone, and without
 * either a full line, because there is only now.
 */
function LiveScrub({ shown }: { shown: boolean }) {
  const { t, i18n } = useTranslation('player');
  const locale = intlLocale(i18n.language);
  const mpv = usePlayerStore((s) => s.mode === 'embedded-mpv');
  const status = usePlayerStore((s) => s.status);
  const pulseKey = usePlayerStore((s) => s.source?.url ?? '');
  const position = useWhileShown(usePlayerStore, (s) => s.positionSeconds, shown);
  const seekable = useWhileShown(useMediaStore, (s) => s.seekable, shown);
  const now = useClock(shown, 1000) / 1000;
  const { current } = useOnAir();

  const rewind = liveWindowOf(seekable);
  const behind = rewind ? Math.max(0, rewind.end - position) : 0;
  const late = !!rewind && behind >= (mpv ? LIVE_EDGE_SLACK_MPV : LIVE_EDGE_SLACK);
  const reach = rewind ? now - (rewind.end - rewind.start) : now;
  const from = Math.min(current ? ms(current.start) / 1000 : now, reach);
  const to = Math.max(current ? ms(current.end) / 1000 : now, now);
  const share = (at: number): number => (to > from ? ((at - from) / (to - from)) * 100 : 100);
  const at = now - (late ? behind : 0);
  const clock = (seconds: number): string => formatClock(seconds * 1000, locale);
  const spans = [
    { left: 0, width: share(now), tone: 'soft' as const },
    ...(rewind ? [{ left: share(reach), width: share(now) - share(reach), tone: 'strong' as const }] : []),
  ];
  const measured = from < to;
  return (
    <div dir="ltr" data-testid="cine-scrub-row" className="cine-scrub-row">
      {measured && <span className={cn(TIME, late && 'cine-start-aside')}>{clock(from)}</span>}
      {rewind ? (
        <Scrub
          min={from}
          max={to}
          value={at}
          from={reach}
          to={now}
          spans={spans}
          label={(v) => (v >= now ? t('live') : clock(v))}
          valueText={(v) => (now - v < 1 ? t('live') : t('behindLive', { time: formatTime(now - v) }))}
          onSeek={(v, step) => usePlayerStore.getState().seekTo(rewind.end - Math.max(0, now - v), { step })}
        />
      ) : (
        <span aria-hidden data-testid="cine-aired" className="flex h-10 min-w-0 flex-1 items-center">
          <Track value={share(now)} />
        </span>
      )}
      {measured && <span className={cn(TIME, 'text-end')}>{current ? clock(to) : t('zapNow')}</span>}
      {late ? (
        <BackToLive id="golive" label={t('goLive')} behind={behind} onClick={() => usePlayerStore.getState().seekTo(mpv ? rewind.end - 1 : rewind.end)} />
      ) : (
        <LiveBadge status={status} pulseKey={pulseKey} />
      )}
    </div>
  );
}

/** A title or a catch-up programme: where it is, and how long it has left. */
function TitleScrub({ shown }: { shown: boolean }) {
  const { t, i18n } = useTranslation('player');
  const position = useWhileShown(usePlayerStore, (s) => s.positionSeconds, shown);
  const buffered = useWhileShown(useMediaStore, (s) => s.buffered, shown);
  const duration = usePlayerStore((s) => s.durationSeconds);
  const archive = usePlayerStore((s) => !!s.source?.catchupProgramStart && s.source.ref?.contentType === 'live');
  // An archive that plays on into live has no length of its own: the programme's is shown, not aimed at.
  const programme = usePlayerStore((s) => s.source?.catchupProgramSeconds);
  const length = duration ?? programme;
  const left = length === undefined ? undefined : Math.max(0, length - position);
  const leftText = left === undefined ? undefined : left >= 60 ? timeLeftText(Math.round(left / 60), t, i18n.language) : t('common:timeLeft', { time: formatTime(left) });
  return (
    <div dir="ltr" data-testid="cine-scrub-row" className="cine-scrub-row">
      <span data-testid="time-elapsed" className={cn(TIME, archive && 'cine-start-aside')}>
        {formatTime(position)}
      </span>
      {duration ? (
        <Scrub
          min={0}
          max={duration}
          value={position}
          spans={buffered.map((r) => ({ left: (r.start / duration) * 100, width: ((r.end - r.start) / duration) * 100, tone: 'soft' as const }))}
          label={formatTime}
          valueText={(v) => positionReadout(t, { position: v, duration })}
          onSeek={(v, step) => usePlayerStore.getState().seekTo(v, { step })}
        />
      ) : (
        <span aria-hidden className="flex h-10 min-w-0 flex-1 items-center">
          <Track value={length ? Math.min(100, (position / length) * 100) : 0} />
        </span>
      )}
      {leftText && (
        <span data-testid="time-left" title={formatTime(length)} className={cn(TIME, 'text-end', archive && 'cine-left-words')}>
          {leftText}
        </span>
      )}
      {archive && (
        <>
          {left !== undefined && (
            <span aria-hidden className={cn(TIME, 'cine-left-clock')}>
              -{formatTime(left)}
            </span>
          )}
          <BackToLive id="watchlive" label={t('watchLive')} onClick={watchLive} />
        </>
      )}
    </div>
  );
}

/** Where playback is, along the foot. `shown`: the position is followed only while it can be seen. */
export function ScrubRow({ shown }: { shown: boolean }) {
  const isLive = usePlayerStore((s) => !!s.source?.isLive);
  return isLive ? <LiveScrub shown={shown} /> : <TitleScrub shown={shown} />;
}
