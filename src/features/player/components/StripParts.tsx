import { Pause, PictureInPicture2, Play, RotateCcw, SkipBack, SkipForward, Volume1, Volume2, VolumeX, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button, IconButton } from '@/ui/Button';

import { cn } from '../cn';
import { LIVE_EDGE_SLACK, LIVE_EDGE_SLACK_MPV } from '../format';
import { useMediaStore } from '../media';
import { airingPair, peekNowNext } from '../nowNext';
import { cancelUpNext, playUpNextNow, replay, selectEnded, usePlayerStore, zap, type PlayerState } from '../store';
import { liveWindowOf, PositionSeekBar, retryPlayback } from './Controls';
import { PlayerChannelName, ZapHeaderLine } from './lazyParts';
import { useReconnectLabel } from './ReconnectNotice';
import { useUnmutePromptShown, useUpNextCountdown } from './stripState';

/*
 * What the bottom strip holds beside the picture (PlayerDock): the name, what is on, and the few
 * things worth doing to it while the page is somewhere else. Each piece follows the player on its
 * own, so a status step, a zap or the position never draws the dock again.
 */

const selectTitle = (s: PlayerState): string | undefined => s.source?.title;
/** The title names a channel: live, or a catch-up programme. */
const selectNamesChannel = (s: PlayerState): boolean => !!s.source?.isLive || !!s.source?.catchupProgramStart;

/** The strip's first line: the item's name, or during a zap its number and what airs. */
export function StripTitle({ miniZap }: { miniZap: boolean }) {
  const title = usePlayerStore(selectTitle);
  const isChannel = usePlayerStore(selectNamesChannel);
  return miniZap && title !== undefined ? (
    <ZapHeaderLine title={title} />
  ) : isChannel && title !== undefined ? (
    <PlayerChannelName title={title} className="min-w-0" />
  ) : (
    <span dir="auto" className="min-w-0 truncate">
      {title}
    </span>
  );
}

/** How often the minutes left are worked out again (ms). */
const LEFT_TICK_MS = 20_000;

/**
 * Whole minutes left of what plays: the programme on now, from the guide answer already in hand
 * (never a new request), or the movie or episode. Nothing while that is unknown or almost over.
 */
function useMinutesLeft(): number | undefined {
  const vod = usePlayerStore((s) =>
    s.source && !s.source.isLive && !s.source.isRadio && s.durationSeconds ? Math.round((s.durationSeconds - s.positionSeconds) / 60) : undefined,
  );
  const ref = usePlayerStore((s) => (s.source?.isLive ? s.source.ref : undefined));
  // A new programme patches the subtitle, which is when its end changes too.
  const subtitle = usePlayerStore((s) => s.source?.subtitle);
  const [live, setLive] = useState<number | undefined>(undefined);
  useEffect(() => {
    if (!ref) {
      setLive(undefined);
      return;
    }
    const work = (): void => {
      const now = Date.now();
      const end = airingPair(peekNowNext(ref, now), now).current?.end;
      setLive(end === undefined ? undefined : Math.round((Date.parse(String(end)) - now) / 60_000));
    };
    work();
    const id = setInterval(work, LEFT_TICK_MS);
    return () => clearInterval(id);
  }, [ref, subtitle]);
  const left = ref ? live : vod;
  return left !== undefined && Number.isFinite(left) && left >= 1 ? left : undefined;
}

/** The strip's second line: what airs or the episode, or what the player is doing when that matters more. */
export function StripLine() {
  const { t } = useTranslation('player');
  const subtitle = usePlayerStore((s) => s.source?.subtitle);
  const isLive = usePlayerStore((s) => !!s.source?.isLive);
  const isRadio = usePlayerStore((s) => !!s.source?.isRadio);
  const status = usePlayerStore((s) => s.status);
  const ended = usePlayerStore(selectEnded);
  const reconnecting = useReconnectLabel();
  const left = useMinutesLeft();
  const trouble = status === 'error';
  const doing = reconnecting ?? (trouble ? t('errorTitle') : status === 'loading' ? t('loading') : ended ? t('playbackFinished') : undefined);
  const text = doing ?? subtitle ?? (isRadio ? t('radio') : isLive ? t('live') : undefined);
  if (!text) return null;
  return (
    <p className={cn('flex min-w-0 items-center gap-1.5 text-sm', trouble && !reconnecting ? 'text-danger' : 'text-fg-muted')}>
      {isLive && !doing && <span className="size-1.5 shrink-0 rounded-full bg-live-dot" aria-hidden />}
      {/* dir="auto" truncates a Latin programme at its own end; text-match-parent keeps it on the name's side in RTL. */}
      <span dir="auto" data-testid="mini-bar-status" className="min-w-0 truncate text-match-parent">
        {text}
      </span>
      {!doing && left !== undefined && (
        <span data-testid="mini-bar-left" className="shrink-0 whitespace-nowrap tabular-nums max-sm:hidden">
          · {t('zapMinutesLeft', { minutes: left })}
        </span>
      )}
    </p>
  );
}

/**
 * Play or pause, Replay at the end of an item, Retry after a failure (the picture is too small for
 * the error panel).
 */
export function StripPlay({ className }: { className?: string }) {
  const { t } = useTranslation('player');
  const status = usePlayerStore((s) => s.status);
  const ended = usePlayerStore(selectEnded);
  if (ended) return <IconButton label={t('replay')} icon={<RotateCcw size={20} aria-hidden />} onClick={replay} className={cn('text-fg', className)} />;
  if (status === 'error') return <IconButton label={t('retry')} icon={<RotateCcw size={20} aria-hidden />} onClick={retryPlayback} className={cn('text-fg', className)} />;
  const playing = status === 'playing' || status === 'loading';
  return (
    <IconButton
      label={playing ? t('pause') : t('play')}
      shortcut="space"
      icon={playing ? <Pause size={22} className="fill-current" aria-hidden /> : <Play size={22} className="fill-current" aria-hidden />}
      onClick={() => usePlayerStore.getState().togglePlay()}
      className={cn('text-fg', className)}
    />
  );
}

/** Radio: the station before or after this one. */
export function StripStation({ dir }: { dir: 'up' | 'down' }) {
  const { t } = useTranslation('player');
  const Icon = dir === 'up' ? SkipBack : SkipForward;
  return <IconButton label={dir === 'up' ? t('previousStation') : t('nextStation')} icon={<Icon size={18} className="fill-current" aria-hidden />} onClick={() => void zap(dir).catch(() => undefined)} className="text-fg" />;
}

/**
 * The volume: the speaker silences it, and beside it, where the strip has the room, its slider.
 * The slider stays in view: one that slid out under the pointer moved the speaker away from it.
 */
export function StripVolume() {
  const { t } = useTranslation('player');
  const volume = usePlayerStore((s) => s.volume);
  const muted = usePlayerStore((s) => s.muted);
  const shown = muted ? 0 : volume;
  const percent = Math.round(shown * 100);
  const Icon = shown === 0 ? VolumeX : shown < 0.5 ? Volume1 : Volume2;
  return (
    <div className="flex items-center gap-1">
      <IconButton label={muted ? t('unmute') : t('mute')} shortcut="m" icon={<Icon size={20} aria-hidden />} onClick={() => usePlayerStore.getState().toggleMute()} className="text-fg" />
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={percent}
        aria-label={t('volume')}
        aria-valuetext={t('volumePercent', { percent })}
        onChange={(e) => usePlayerStore.getState().setVolume(Number(e.target.value) / 100)}
        // The arrows are the slider's own here, not the player's 10 s steps.
        onKeyDown={(e) => e.stopPropagation()}
        className="player-range me-2 hidden w-24 xl:block"
        style={{ ['--fill' as string]: `${percent}%` }}
      />
    </div>
  );
}

/** Picture in picture, where the browser or the desktop app has it: the way to float the picture over other work. */
export function StripPip() {
  const { t } = useTranslation('player');
  const can = useMediaStore((s) => s.canPip);
  const inPip = useMediaStore((s) => s.inPip);
  if (!can) return null;
  return (
    <IconButton
      label={inPip ? t('exitPip') : t('pip')}
      icon={<PictureInPicture2 size={20} aria-hidden />}
      onClick={() => useMediaStore.getState().commands?.togglePip()}
      className="text-fg"
    />
  );
}

/** "Unmute", while a browser keeps a start it would not allow with sound silent. */
export function StripUnmute() {
  const { t } = useTranslation('player');
  if (!useUnmutePromptShown()) return null;
  return (
    <Button size="sm" variant="primary" icon={<VolumeX size={16} aria-hidden />} data-testid="unmute-prompt" onClick={() => usePlayerStore.getState().toggleMute()}>
      {t('unmute')}
    </Button>
  );
}

/**
 * How far the item has got, along the strip's top edge. With a mouse it is the seek bar itself; on a
 * phone it is only a line, because a finger there swipes the strip away.
 */
export function StripProgress({ seek }: { seek: boolean }) {
  const isLive = usePlayerStore((s) => !!s.source?.isLive);
  const isRadio = usePlayerStore((s) => !!s.source?.isRadio);
  const mpv = usePlayerStore((s) => s.mode === 'embedded-mpv');
  const failed = usePlayerStore((s) => s.status === 'error');
  const duration = usePlayerStore((s) => s.durationSeconds);
  const windowed = useMediaStore((s) => !!liveWindowOf(s.seekable));
  if (isRadio || failed || (isLive ? !windowed || !seek : !duration)) return null;
  if (!seek) return <StripProgressLine />;
  return (
    <div data-testid="strip-seek" className="absolute inset-x-0 top-0 z-10">
      <PositionSeekBar
        shown
        live={isLive}
        duration={duration}
        edgeSlack={mpv ? LIVE_EDGE_SLACK_MPV : LIVE_EDGE_SLACK}
        times={false}
        edge
        onSeek={(s, step) => usePlayerStore.getState().seekTo(s, { step })}
      />
    </div>
  );
}

function StripProgressLine() {
  const share = usePlayerStore((s) => (s.durationSeconds ? Math.round((s.positionSeconds / s.durationSeconds) * 1000) / 10 : 0));
  return (
    <div aria-hidden dir="ltr" data-testid="strip-progress" className="absolute inset-x-0 top-0 h-0.5 bg-track">
      <div className="h-full bg-accent" style={{ width: `${Math.min(100, Math.max(0, share))}%` }} />
    </div>
  );
}

/** What a key just did (a channel number being typed, the volume, a 10 s step), in the strip's free middle. */
export function StripReadout() {
  const osd = useMediaStore((s) => s.osd);
  if (!osd || osd.zap) return null;
  const digits = /^\d+$/.test(osd.primary);
  return (
    <p
      key={osd.key}
      aria-live="polite"
      data-testid="player-osd"
      className={cn('player-osd pointer-events-none ms-auto max-w-80 min-w-0 truncate text-end tabular-nums max-sm:hidden', digits ? 'text-headline font-bold' : 'text-ui font-semibold')}
    >
      {osd.primary}
      {osd.secondary && <span className="ms-2 text-sm font-medium text-fg-muted">{osd.secondary}</span>}
    </p>
  );
}

/**
 * The next episode while its countdown runs, in place of the name and the controls: what comes,
 * how soon, Play now and Cancel. `narrow`: a phone's strip, whose buttons are icons.
 */
export function StripUpNext({ narrow }: { narrow: boolean }) {
  const { t } = useTranslation('player');
  const next = useUpNextCountdown();
  if (!next) return null;
  return (
    <>
      <div role="status" data-testid="up-next" aria-label={t('nextEpisode')} className="min-w-0 flex-1">
        <p data-testid="up-next-title" className="truncate text-body font-semibold" title={next.name}>
          {next.name}
        </p>
        <p className="truncate text-sm text-fg-muted tabular-nums">{t('nextEpisodeIn', { count: next.left })}</p>
      </div>
      {narrow ? (
        <div className="relative flex shrink-0 items-center">
          <IconButton label={t('playNow')} icon={<Play size={20} className="fill-current" aria-hidden />} onClick={playUpNextNow} className="text-fg" />
          <IconButton label={t('cancel')} icon={<X size={20} aria-hidden />} onClick={cancelUpNext} />
        </div>
      ) : (
        <div className="relative flex shrink-0 items-center gap-2">
          <Button size="sm" variant="primary" icon={<Play size={16} className="fill-current" aria-hidden />} onClick={playUpNextNow}>
            {t('playNow')}
          </Button>
          <Button size="sm" variant="ghost" onClick={cancelUpNext}>
            {t('cancel')}
          </Button>
        </div>
      )}
    </>
  );
}
