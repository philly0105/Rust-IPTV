import { Minimize, Pause, Play, Radio, SkipBack, SkipForward, Volume1, Volume2, VolumeX } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useImageChain } from '@/ui/image';
import { Tooltip } from '@/ui/Tooltip';

import { cn } from '../cn';
import { pressReturnsFocus, safeImageUrl } from '../format';
import { useMediaStore } from '../media';
import { usePlayerStore, zap } from '../store';
import { ScreenshotButton } from './lazyParts';
import { useNarrow } from './useNarrow';

/** Below this height (CSS px) the radio stage lays out in two rows instead of a column. */
const SHORT_STAGE_PX = 420;

export interface RadioPlayerProps {
  /** 'stage' has the screen (full screen); 'thumb' is the station's art alone, for the bottom strip, which holds the controls. */
  variant?: 'stage' | 'thumb';
  className?: string;
}

/** The round icon buttons beside play, 44 px under a coarse pointer: the stations as the full window's dark keys, the quiet ones as the bar's. */
const ROUND = 'inline-flex shrink-0 items-center justify-center rounded-full motion-safe:transition-colors pointer-coarse:size-[calc(44rem/15)]';
const STATION_KEY = `${ROUND} cine-ctl size-11 text-fg`;
const RADIO_BUTTON = `${ROUND} size-9 text-on-glass hover:bg-white/12 active:bg-white/20`;

/** Signal meter: five bars that breathe while audio plays (static under reduced motion). */
function SignalMeter({ active }: { active: boolean }) {
  return (
    <span className="flex h-4 items-end gap-[3px]" aria-hidden>
      {[0.45, 0.8, 0.6, 1, 0.7].map((h, i) => (
        <span
          key={i}
          className={cn('w-[3px] origin-bottom rounded-full bg-accent-mark', active && 'player-radio-bar')}
          style={{ height: `${h * 100}%`, animationDelay: `${i * 0.13}s` }}
        />
      ))}
    </span>
  );
}

/**
 * Radio's stage: artwork, title, play/pause, previous/next station, volume.
 * Presentational: the audio element lives in the player dock, so this can render anywhere.
 */
export function RadioPlayer({ variant = 'stage', className }: RadioPlayerProps) {
  const { t } = useTranslation('player');
  const source = usePlayerStore((s) => s.source);
  const status = usePlayerStore((s) => s.status);
  const volume = usePlayerStore((s) => s.volume);
  const muted = usePlayerStore((s) => s.muted);
  const waiting = useMediaStore((s) => s.waiting);
  const isFullscreen = usePlayerStore((s) => s.isFullscreen);
  // Station art through the image cache (C3), then its own URL once and the cache again, then the radio icon.
  const art = useImageChain([safeImageUrl(source?.posterUrl)], source?.ref?.sourceId);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  // A short stage (a phone's, above the station list) has no height for the column: the art and
  // the name side by side, the controls under them.
  const shortStage = useNarrow(root, Number.POSITIVE_INFINITY, SHORT_STAGE_PX);
  if (!source) return null;

  if (variant === 'thumb') {
    return (
      <div className={cn('flex h-full w-full items-center justify-center bg-white/5 text-on-glass-muted', className)}>
        {art.url ? <img src={art.url} alt="" className="h-full w-full object-contain p-1" onError={art.onError} /> : <Radio className="size-5" aria-hidden />}
      </div>
    );
  }

  const store = usePlayerStore.getState();
  const playing = status === 'playing';
  const shown = muted ? 0 : volume;
  const VolIcon = shown === 0 ? VolumeX : shown < 0.5 ? Volume1 : Volume2;
  const canZap = !!source.ref;
  /** The column's own rows on a tall stage (no box); two rows (art with name, controls with volume) on a short one. */
  const row = shortStage ? 'flex w-full max-w-md items-center gap-4' : 'contents';

  return (
    <section
      ref={setRoot}
      aria-label={t('radio')}
      data-layout={shortStage ? 'rows' : undefined}
      className={cn(
        // The station's glow over the stage's dark (PlayerSurface): the glass accent, which every theme keeps bright.
        'player-chrome relative flex h-full w-full flex-col items-center justify-center [container-type:size] bg-[radial-gradient(ellipse_at_center,color-mix(in_srgb,var(--color-glass-accent)_14%,transparent),transparent_65%)]',
        shortStage ? 'gap-4 px-4 py-3' : 'gap-6 p-6',
        className,
      )}
    >
      <div className={row}>
        <div
          className={cn(
            'relative shrink-0 overflow-hidden bg-white/5 ring-1 ring-white/10',
            shortStage ? 'size-20 rounded-lg' : 'size-[clamp(6rem,34cqh,14rem)] rounded-xl',
          )}
        >
          {art.url ? (
            <img src={art.url} alt="" className="h-full w-full object-contain p-1" onError={art.onError} />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-on-glass-muted">
              <Radio className={shortStage ? 'size-6' : 'size-12'} aria-hidden />
            </div>
          )}
        </div>

        <div className={cn('min-w-0', shortStage ? 'flex-1' : 'max-w-full text-center')}>
          <div className={cn('flex items-center gap-2', !shortStage && 'justify-center')}>
            <SignalMeter active={playing && !waiting} />
            <span className="text-caption text-on-glass-muted">{waiting && status !== 'paused' ? t('buffering') : t('radio')}</span>
          </div>
          <p
            dir="auto"
            className={cn('truncate', 'font-semibold', shortStage ? 'mt-1 text-title-sm' : 'mt-2 text-title')}
            title={source.title}
          >
            {source.title}
          </p>
          {source.subtitle && (
            <p dir="auto" className="mt-0.5 truncate text-body-sm text-on-glass-muted">
              {source.subtitle}
            </p>
          )}
        </div>
      </div>

      <div className={row}>
        <div className={cn('flex shrink-0 items-center', shortStage ? 'gap-2' : 'gap-4')}>
          {canZap && (
            <Tooltip content={t('previousStation')} tone="glass" describe={false}>
              <button
                type="button"
                aria-label={t('previousStation')}
                onClick={() => void zap('up').catch(() => undefined)}
                className={STATION_KEY}
              >
                <SkipBack className="size-5 fill-current" aria-hidden />
              </button>
            </Tooltip>
          )}
          <Tooltip content={playing ? t('pause') : t('play')} tone="glass" describe={false}>
            <button
              type="button"
              aria-label={playing ? t('pause') : t('play')}
              onClick={() => store.togglePlay()}
              className={cn(
                'inline-flex shrink-0 items-center justify-center rounded-full bg-accent-solid text-accent-solid-fg hover:halo active:bg-accent-solid-pressed motion-safe:transition-[box-shadow,scale] motion-safe:active:scale-[0.955]',
                shortStage ? 'size-12' : 'size-16',
              )}
            >
              {playing ? <Pause className="size-6 fill-current" aria-hidden /> : <Play className="size-6 translate-x-px fill-current" aria-hidden />}
            </button>
          </Tooltip>
          {canZap && (
            <Tooltip content={t('nextStation')} tone="glass" describe={false}>
              <button
                type="button"
                aria-label={t('nextStation')}
                onClick={() => void zap('down').catch(() => undefined)}
                className={STATION_KEY}
              >
                <SkipForward className="size-5 fill-current" aria-hidden />
              </button>
            </Tooltip>
          )}
        </div>

        <div className={cn('flex items-center gap-1', shortStage ? 'min-w-0 flex-1' : 'w-64 max-w-full')}>
          <Tooltip content={muted ? t('unmute') : t('mute')} tone="glass" describe={false}>
            <button
              type="button"
              aria-label={muted ? t('unmute') : t('mute')}
              onClick={() => store.toggleMute()}
              className={RADIO_BUTTON}
            >
              <VolIcon className="size-5" aria-hidden />
            </button>
          </Tooltip>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(shown * 100)}
            aria-label={t('volume')}
            aria-valuetext={t('volumePercent', { percent: Math.round(shown * 100) })}
            onChange={(e) => store.setVolume(Number(e.target.value) / 100)}
            onPointerDown={pressReturnsFocus}
            className="player-range min-w-0 flex-1"
            style={{ ['--fill' as string]: `${Math.round(shown * 100)}%` }}
          />
          {/* Screenshot (C6): in place, like the video bar's camera, but disabled with its reason (radio has no picture). */}
          <ScreenshotButton />
        </div>
      </div>
      {/* The way out for a hand on the mouse or the glass: B or "Last channel" from a channel in full screen ends up here. */}
      {isFullscreen && (
        <Tooltip content={t('exitFullscreen')} tone="glass" describe={false}>
          <button type="button" aria-label={t('exitFullscreen')} onClick={() => store.toggleFullscreen()} className={cn(STATION_KEY, 'absolute! end-4 top-4')}>
            <Minimize className="size-5" aria-hidden />
          </button>
        </Tooltip>
      )}
    </section>
  );
}
