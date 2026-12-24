import { Lock, Pause, PictureInPicture2, Play, RotateCcw, SkipBack, SkipForward, Volume1, Volume2, VolumeX, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { listSeparator } from '@/lib/intl';
import { timeLeftText } from '@/lib/timeLeft';
import { Button, IconButton } from '@/ui/Button';
import { Poster } from '@/ui/Poster';

import { cn } from '../cn';
import { LIVE_EDGE_SLACK, LIVE_EDGE_SLACK_MPV } from '../format';
import { useMediaStore } from '../media';
import { cancelUpNext, isLockedZap, playUpNextNow, replay, selectEnded, usePlayerStore, zap, type PlayerState } from '../store';
import { liveWindowOf, PositionSeekBar, retryPlayback } from './Controls';
import { PlayerChannelName } from './lazyParts';
import { useOnAir } from './onAir';
import { useReconnectLabel } from './ReconnectNotice';
import { useUnmutePromptShown, useUpNextCountdown } from './stripState';

/*
 * What the bottom strip holds beside the picture (PlayerDock): the name, what is on, and the few
 * things worth doing to it while the page is somewhere else. Each piece follows the player on its
 * own, so a status step, a zap or the position never draws the dock again.
 */

/** The item's own picture (a poster, a channel's logo), while the moving one is in the page's hero. */
export function StripArt() {
  const title = usePlayerStore(selectTitle) ?? '';
  const src = usePlayerStore((s) => s.source?.posterUrl);
  const sourceId = usePlayerStore((s) => s.source?.ref?.sourceId);
  const isChannel = usePlayerStore(selectNamesChannel);
  return <Poster src={src} sourceId={sourceId} alt="" label={title} aspect="wide" fit={isChannel ? 'contain' : 'cover'} rounded="md" className="h-full" eager />;
}

/**
 * Over the small picture until this stream has shown one of its own, and after it failed: what the
 * item is, instead of a black box or the channel before it. Not over embedded mpv, whose window
 * lies above the page.
 */
export function StripCover() {
  const url = usePlayerStore((s) => s.source?.url);
  const status = usePlayerStore((s) => s.status);
  const inline = usePlayerStore((s) => s.mode === 'inline');
  const [shownUrl, setShownUrl] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (status === 'playing' || status === 'paused') setShownUrl(url);
  }, [status, url]);
  if (!inline || !(status === 'error' || (status === 'loading' && shownUrl !== url))) return null;
  return (
    <div data-testid="strip-cover" className="absolute inset-0 z-20 bg-deep motion-safe:animate-fade-in">
      <StripArt />
    </div>
  );
}

const selectTitle = (s: PlayerState): string | undefined => s.source?.title;
/** The title names a channel: live, or a catch-up programme. */
const selectNamesChannel = (s: PlayerState): boolean => !!s.source?.isLive || !!s.source?.catchupProgramStart;

/** Whole minutes left of the movie, episode or catch-up programme; nothing while its length is unknown. */
const selectVodLeft = (s: PlayerState): number | undefined =>
  s.source && !s.source.isLive && !s.source.isRadio && s.durationSeconds ? Math.round((s.durationSeconds - s.positionSeconds) / 60) : undefined;

/**
 * The strip's two lines. What is on leads: a channel's programme, with the channel and the time left
 * under it; a title, with its episode. While the player is busy (reconnecting, a failure, opening)
 * the second line says so; a failure, and a channel still being tuned, are told under the channel's
 * own name. For as long as the zap banner would show, the channel has its number before its name.
 */
export function StripWords({ zapping = false }: { zapping?: boolean }) {
  const { t, i18n } = useTranslation('player');
  const title = usePlayerStore(selectTitle);
  const subtitle = usePlayerStore((s) => s.source?.subtitle);
  const isChannel = usePlayerStore(selectNamesChannel);
  const isLive = usePlayerStore((s) => !!s.source?.isLive);
  const isRadio = usePlayerStore((s) => !!s.source?.isRadio);
  const locked = usePlayerStore((s) => isLockedZap(s.source));
  const status = usePlayerStore((s) => s.status);
  const ended = usePlayerStore(selectEnded);
  const reconnecting = useReconnectLabel();
  const onAir = useOnAir();
  const vodLeft = usePlayerStore(selectVodLeft);
  if (title === undefined) return null;

  const failed = status === 'error' && !reconnecting;
  const doing = reconnecting ?? (failed ? t('errorTitle') : status === 'loading' ? t('loading') : ended ? t('playbackFinished') : undefined);
  const onNow = isLive ? onAir.current?.title : isChannel ? subtitle : undefined;
  const programme = failed || locked || (zapping && doing) ? undefined : onNow;
  const minutes = isLive ? onAir.left : vodLeft;
  const left = doing || minutes === undefined || minutes < 1 ? undefined : timeLeftText(minutes, t, i18n.language);
  const number = zapping ? onAir.info?.number : undefined;
  const channel = (
    <span className="flex min-w-0 items-baseline gap-1.5">
      {number !== undefined && (
        <span data-testid="zap-number" className="shrink-0 text-fg-muted tabular-nums">
          {number}
        </span>
      )}
      <PlayerChannelName title={title} className="min-w-0" />
      {locked && (
        <span data-testid="zap-locked" className="shrink-0 self-center text-fg-muted">
          <Lock size={14} aria-hidden />
          <span className="sr-only">{t('zapLocked')}</span>
        </span>
      )}
    </span>
  );
  // Without a programme the channel leads, and its line is what it was started with (a programme this
  // guide does not have, its source's name), or just that it is live.
  const line = doing ?? (programme ? channel : locked ? undefined : (subtitle ?? (isRadio ? t('radio') : isLive ? t('live') : undefined)));
  return (
    <>
      <p className="flex min-w-0 items-center text-body leading-snug font-semibold text-fg">
        {programme || !isChannel ? (
          <span dir="auto" className="min-w-0 truncate" title={programme ?? title}>
            {programme ?? title}
          </span>
        ) : (
          channel
        )}
      </p>
      {(line || left) && (
        // One line high: where the channel's name and the time left do not fit together, the time wraps out of sight.
        <p className={cn('flex h-[1lh] min-w-0 flex-wrap items-center overflow-hidden text-sm', failed ? 'text-danger' : 'text-fg-muted')}>
          <span className="flex max-w-full min-w-0 items-center">
            {isLive && !doing && <span className="me-1.5 size-1.5 shrink-0 rounded-full bg-live-dot" aria-hidden />}
            {/* dir="auto" truncates a Latin programme at its own end; text-match-parent keeps it on the name's side in RTL. */}
            <span dir="auto" data-testid="mini-bar-status" className="min-w-0 truncate text-match-parent">
              {line}
            </span>
          </span>
          {left && (
            <span data-testid="mini-bar-left" className="shrink-0 whitespace-pre tabular-nums">
              {line && listSeparator(i18n.language)}
              {left}
            </span>
          )}
        </p>
      )}
    </>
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
      <div className="h-full bg-accent-mark" style={{ width: `${Math.min(100, Math.max(0, share))}%` }} />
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
