import { ArrowLeftRight, Ellipsis, Maximize, Minimize, Minimize2, Pause, PictureInPicture2, Play, RotateCcw, RotateCw, SkipBack, SkipForward, Volume1, Volume2, VolumeX } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import { focusIfPlayerOwnsFocus, LIVE_EDGE_SLACK, LIVE_EDGE_SLACK_MPV, SEEK_STEP_JL } from '../../format';
import { canEnterFullscreen } from '../../fullscreen';
import { currentLiveKey, playPreviousChannel, previousEntry, useHistoryStore } from '../../history';
import { useMediaStore } from '../../media';
import { openPanel } from '../../panel';
import { usePipStore } from '../../pip';
import { canZap, replay, sameSource, selectEnded, setPaused, usePlayerStore, zap, type PlayerState } from '../../store';
import { liveWindowOf, retryPlayback } from '../Controls';
import { StartOverLive } from '../lazyParts';
import { CineKey, CinePill, CinePlay } from './pieces';

/** Back or ahead ten seconds: the turn arrow with the step beside it. */
function SkipKey({ dir, disabled }: { dir: -1 | 1; disabled: boolean }) {
  const { t } = useTranslation('player');
  const Icon = dir < 0 ? RotateCcw : RotateCw;
  const step = <span className="text-base tabular">{SEEK_STEP_JL}</span>;
  return (
    <CineKey
      id={dir < 0 ? 'back10' : 'fwd10'}
      shortcut={dir < 0 ? 'skipBack' : 'skipForward'}
      label={t(dir < 0 ? 'seekBack' : 'seekForward', { count: SEEK_STEP_JL })}
      disabled={disabled}
      onClick={() => usePlayerStore.getState().seekBy(dir * SEEK_STEP_JL)}
      className="w-(--cine-skip) gap-1.5"
      icon={
        dir < 0 ? (
          <>
            <Icon size={20} strokeWidth={2.25} aria-hidden />
            {step}
          </>
        ) : (
          <>
            {step}
            <Icon size={20} strokeWidth={2.25} aria-hidden />
          </>
        )
      }
    />
  );
}

/** What the keys in the middle do, from the item playing: primitives, compared one by one. */
function selectKeys(s: PlayerState) {
  const src = s.source;
  const at = src && s.queue.length > 1 ? s.queue.findIndex((q) => sameSource(q, src)) : -1;
  return {
    isLive: !!src?.isLive,
    episodic: !!src?.episodeId,
    zaps: canZap(s),
    queued: at >= 0,
    hasPrev: at > 0,
    hasNext: at >= 0 && at < s.queue.length - 1,
    hasLength: !!s.durationSeconds && Number.isFinite(s.durationSeconds),
  };
}

/** The stream's live edge moves with the media store, the position with the player's: the answer changes far less often than either. */
function onPlace(changed: () => void): () => void {
  const offs = [usePlayerStore.subscribe(changed), useMediaStore.subscribe(changed)];
  return () => offs.forEach((off) => off());
}

/** Live with nothing ahead to step to. */
function atLiveEdge(): boolean {
  const { source, mode, positionSeconds } = usePlayerStore.getState();
  if (!source?.isLive) return false;
  const rewind = liveWindowOf(useMediaStore.getState().seekable);
  return !rewind || rewind.end - positionSeconds < (mode === 'embedded-mpv' ? LIVE_EDGE_SLACK_MPV : LIVE_EDGE_SLACK);
}

/** Play in the middle, the step keys around it, and the neighbours (channels, or a queue's items) at the ends. */
function MiddleKeys({ failed }: { failed: boolean }) {
  const { t } = useTranslation('player');
  const keys = usePlayerStore(useShallow(selectKeys));
  const status = usePlayerStore((s) => (s.status === 'loading' && s.source?.isLive ? 'playing' : s.status));
  const ended = usePlayerStore(selectEnded);
  const canRewind = useMediaStore((s) => !!liveWindowOf(s.seekable));
  const atEdge = useSyncExternalStore(onPlace, atLiveEdge);
  const playing = status === 'playing' || status === 'loading';
  const store = usePlayerStore.getState();
  const canStep = keys.isLive ? canRewind : keys.hasLength && !ended;
  // At the end, with nothing coming by itself, Enter plays it again: the key takes the focus the player had.
  const again = useRef<HTMLButtonElement>(null);
  const over = useMediaStore((s) => !s.upNext) && ended;
  useEffect(() => {
    if (over) focusIfPlayerOwnsFocus(again.current);
  }, [over]);

  return (
    <div dir="ltr" data-transport="" className="cine-middle">
      {keys.zaps ? (
        <CineKey
          id="channel-up"
          shortcut="channelUp"
          label={t('previousChannel')}
          icon={<SkipBack size={20} className="fill-current" aria-hidden />}
          onClick={() => void zap('up').catch(() => undefined)}
        />
      ) : keys.queued ? (
        <CineKey
          id="prev"
          shortcut="previousItem"
          label={keys.episodic ? t('previousEpisode') : t('previous')}
          disabled={!keys.hasPrev}
          icon={<SkipBack size={20} className="fill-current" aria-hidden />}
          onClick={() => store.prev()}
        />
      ) : null}
      {!failed && <SkipKey dir={-1} disabled={!canStep} />}
      {ended ? (
        <CinePlay ref={again} id="play" label={t('replay')} icon={<RotateCcw size={30} strokeWidth={2.25} aria-hidden />} onClick={replay} />
      ) : failed ? (
        <CinePlay id="play" label={t('retry')} icon={<RotateCcw size={30} strokeWidth={2.25} aria-hidden />} onClick={retryPlayback} />
      ) : (
        <CinePlay
          id="play"
          shortcut="playPause"
          label={playing ? t('pause') : t('play')}
          icon={playing ? <Pause size={32} className="fill-current" strokeWidth={1.5} aria-hidden /> : <Play size={32} className="translate-x-0.5 fill-current" strokeWidth={1.5} aria-hidden />}
          onClick={() => store.togglePlay()}
        />
      )}
      {!failed && <SkipKey dir={1} disabled={!canStep || atEdge} />}
      {keys.zaps ? (
        <CineKey
          id="channel-down"
          shortcut="channelDown"
          label={t('nextChannel')}
          icon={<SkipForward size={20} className="fill-current" aria-hidden />}
          onClick={() => void zap('down').catch(() => undefined)}
        />
      ) : keys.queued ? (
        <CineKey
          id="next"
          shortcut="nextItem"
          label={keys.episodic ? t('nextEpisode') : t('next')}
          disabled={!keys.hasNext}
          icon={<SkipForward size={20} className="fill-current" aria-hidden />}
          onClick={() => store.next()}
        />
      ) : null}
    </div>
  );
}

/** From its first second again: a title or a catch-up programme here, a live programme from its channel's catch-up. */
function StartOver() {
  const { t } = useTranslation('vod');
  const isLive = usePlayerStore((s) => !!s.source?.isLive);
  const hasLength = usePlayerStore((s) => !!s.durationSeconds && Number.isFinite(s.durationSeconds));
  const ended = usePlayerStore(selectEnded);
  if (isLive) return <StartOverLive />;
  if (!hasLength || ended) return null;
  return (
    <CinePill
      id="start-over"
      label={t('startOver')}
      // Its word goes where the window is short, so the tooltip has it too.
      tooltip={t('startOver')}
      icon={<RotateCcw size={18} strokeWidth={2.25} aria-hidden />}
      onClick={() => {
        usePlayerStore.getState().seekTo(0);
        setPaused(false);
      }}
    />
  );
}

/** Back to the channel watched before this one; from a film, to the channel before the film. */
function LastChannel() {
  const { t } = useTranslation('player');
  const current = usePlayerStore((s) => (s.source?.isLive && s.source.ref ? currentLiveKey() : undefined));
  const last = useHistoryStore((s) => previousEntry(s.entries, current));
  if (!last) return null;
  return (
    <CinePill id="last-channel" label={t('lastChannel')} tooltip={last.title} icon={<ArrowLeftRight size={18} strokeWidth={2.25} aria-hidden />} onClick={() => void playPreviousChannel()} />
  );
}

/**
 * The speaker, with its slider beside it where the window has the room; a smaller window brings the
 * slider out under the pointer or the keyboard. The level reads over it while it is held.
 */
function Volume({ onDragChange }: { onDragChange?: ((dragging: boolean) => void) | undefined }) {
  const { t } = useTranslation('player');
  const volume = usePlayerStore((s) => s.volume);
  const muted = usePlayerStore((s) => s.muted);
  const [dragging, setDragging] = useState(false);
  const held = useRef(false);
  const drag = useCallback(
    (on: boolean): void => {
      if (held.current === on) return;
      held.current = on;
      setDragging(on);
      onDragChange?.(on);
    },
    [onDragChange],
  );
  useEffect(() => {
    if (!dragging) return;
    // The pointer may be let go anywhere, or the window lose it: the controls must not stay up for it.
    const end = (): void => drag(false);
    const events = ['pointerup', 'pointercancel', 'mouseup'] as const;
    for (const e of events) window.addEventListener(e, end, true);
    window.addEventListener('blur', end);
    return () => {
      for (const e of events) window.removeEventListener(e, end, true);
      window.removeEventListener('blur', end);
      end();
    };
  }, [dragging, drag]);
  const shown = muted ? 0 : volume;
  const percent = Math.round(shown * 100);
  const Icon = shown === 0 ? VolumeX : shown < 0.5 ? Volume1 : Volume2;
  return (
    <div data-vol="" data-dragging={dragging ? '' : undefined} className="group/vol flex items-center">
      <CineKey
        id="mute"
        shortcut="mute"
        label={muted ? t('unmute') : t('mute')}
        pressed={muted || undefined}
        icon={<Icon size={20} strokeWidth={2.25} aria-hidden />}
        onClick={() => usePlayerStore.getState().toggleMute()}
      />
      <span className="cine-volume relative flex items-center">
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
          onPointerDown={(e) => {
            if (e.button === 0) drag(true);
          }}
          className="slider w-26"
          style={{ ['--slider-fill' as string]: `${percent}%` }}
        />
        <span
          aria-hidden
          data-testid="volume-readout"
          className="paper pointer-events-none absolute bottom-full left-1/2 mb-1.5 -translate-x-1/2 rounded-full px-2.5 py-0.5 text-sm font-semibold tabular opacity-0 group-data-dragging/vol:opacity-100 group-has-[input:hover]/vol:opacity-100 group-has-[input:focus-visible]/vol:opacity-100 motion-safe:transition-opacity"
        >
          {percent}%
        </span>
      </span>
    </div>
  );
}

/** Picture in picture where the browser or the desktop app has it; elsewhere the small player along the bottom of the page. */
function SmallPlayerKey() {
  const { t } = useTranslation('player');
  const can = useMediaStore((s) => s.canPip);
  const inPip = useMediaStore((s) => s.inPip);
  const windowPip = usePipStore((s) => s.active);
  if (!can) {
    return (
      <CineKey
        id="small-player"
        label={t('smallPlayer')}
        icon={<Minimize2 size={20} strokeWidth={2.25} aria-hidden />}
        onClick={() => usePlayerStore.setState({ isFullscreen: false, isWindowFilled: false })}
      />
    );
  }
  return (
    <CineKey
      id="pip"
      label={inPip || windowPip ? t('exitPip') : t('pip')}
      icon={<PictureInPicture2 size={20} strokeWidth={2.25} aria-hidden />}
      onClick={() => useMediaStore.getState().commands?.togglePip()}
    />
  );
}

function FullscreenKey() {
  const { t } = useTranslation('player');
  const on = usePlayerStore((s) => s.isFullscreen);
  if (!canEnterFullscreen()) return null;
  return (
    <CineKey
      id="fullscreen"
      shortcut="fullscreen"
      label={on ? t('exitFullscreen') : t('fullscreen')}
      icon={on ? <Minimize size={20} strokeWidth={2.25} aria-hidden /> : <Maximize size={20} strokeWidth={2.25} aria-hidden />}
      onClick={() => usePlayerStore.getState().toggleFullscreen()}
    />
  );
}

/** The keys along the bottom: what starts it over, play in the middle, and the window's own at the end. */
export function KeyRow({ failed, onVolumeDragChange }: { failed: boolean; onVolumeDragChange?: ((dragging: boolean) => void) | undefined }) {
  const { t } = useTranslation('player');
  const { t: tv } = useTranslation('vod');
  return (
    <div className="cine-keys">
      <div className="cine-keys-start">
        {!failed && <StartOver />}
        <LastChannel />
      </div>
      <MiddleKeys failed={failed} />
      <div className="cine-keys-end">
        {!failed && <Volume onDragChange={onVolumeDragChange} />}
        <SmallPlayerKey />
        <CineKey id="options" label={tv('captionMore')} tooltip={t('settingsMenu')} expanded={false} icon={<Ellipsis size={20} strokeWidth={2.25} aria-hidden />} onClick={() => openPanel('more')} />
        <FullscreenKey />
      </div>
    </div>
  );
}
