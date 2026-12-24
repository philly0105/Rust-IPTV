import { AlertTriangle, ChevronRight, Lock, PictureInPicture2, Play, RotateCcw, RotateCw, VolumeX, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type MouseEvent, type PointerEvent, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';

import { cursorInViewport } from '@/api/window';
import { plainChannelName } from '@/lib/channelName';
import { intlLocale } from '@/lib/intl';
import { useMediaQuery } from '@/shell/useMediaQuery';

import { cn } from '../cn';
import { bindInputModality, focusFromPointer, focusIfPlayerOwnsFocus, focusIsLost, formatTime, pressKeepsFocus, SEEK_STEP_JL } from '../format';
import { showOsd, useMediaStore } from '../media';
import { consumeMenuDismiss } from '../menuDismiss';
import { closePanel } from '../panel';
import { useStageEndedAction } from '../stage';
import { exitPip, usePipStore } from '../pip';
import {
  cancelUpNext,
  DOUBLE_CLICK_MS,
  MIN_RESUME_SECONDS,
  playUpNextNow,
  replay,
  resumeFits,
  selectEnded,
  setPaused,
  usePlayerStore,
  type PlayerState,
} from '../store';
import { useStreamInfoStore } from '../streamInfo';
import { hideZapBanner } from '../zapBanner';
import { useRetryWhenOnline, useStreamError } from '../useStreamError';
import { CinemaChrome } from './cinema/CinemaChrome';
import { Opening } from './cinema/Opening';
import { PlayerPanels } from './cinema/PlayerPanels';
import { BarReadout, Controls, CtlButton, InlineSpinner, retryPlayback } from './Controls';
import { ErrorActions } from './ErrorActions';
import { glassButton } from './glassButton';
import { InlinePlayer } from './InlinePlayer';
import { LiveProgrammeLine, PlayerChannelName, RadioPlayer, SleepPrompt, StreamInfoPanel, TitleLogo, VideoContextMenu, ZapBanner } from './lazyParts';
import { MpvSurface } from './MpvSurface';
import { ReconnectNotice, useReconnectLabel } from './ReconnectNotice';
import { useUnmutePromptShown, useUpNextCountdown } from './stripState';
import { SHORT_PLAYER_PX, STACKED_QUERY, useLowWindow, useNarrow, useSmallPlayer } from './useNarrow';
import { useZapBannerShown, useZapHover } from './zapHooks';

const HIDE_AFTER_MS = 2600;
/** ...and with the pointer resting on one of the full window's controls. */
const HELD_HIDE_AFTER_MS = 7000;
/** How often fullscreen mpv checks whether the mouse moved over the native video window. */
const CURSOR_POLL_MS = 200;

/**
 * Keeps the chrome pinned while *keyboard* focus is inside it. Focus left on a button by a
 * mouse click does not pin, or the controls would never hide again after one click.
 */
function useKeyboardFocusPin(): {
  pinned: boolean;
  onFocus(e: FocusEvent<HTMLElement>): void;
  onBlur(e: FocusEvent<HTMLElement>): void;
} {
  const [pinned, setPinned] = useState(false);
  useEffect(() => bindInputModality(), []);
  return {
    pinned,
    onFocus: (e) => {
      // The root itself takes focus only as a fallback; that is not a control in use.
      setPinned(e.target !== e.currentTarget && !focusFromPointer());
    },
    onBlur: (e) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPinned(false);
    },
  };
}

/** Space between the zap banner and a readout moved below it, px. */
const OSD_BANNER_GAP = 8;

/**
 * The zap chip on a short but wide player (the Live page's stage beside the list, where the guide
 * ribbon right below already says what airs now and next): in the title's corner, as wide as its
 * one line needs. The full banner took about a third of a 330 px stage there and covered the
 * stream's spinner and error.
 */
const SHORT_CHIP = 'top-3 max-w-[min(28rem,calc(100%-1.5rem))]';

/**
 * The readout's top (px in the surface) while the zap banner sits over its column, else
 * undefined (its usual place). Both use the surface's top corners, and in a small player the
 * banner spans the width. Follows the banner as it mounts (a lazy part) and as it or the
 * surface resizes. Layout boxes, not client rects: both pop in with a transform.
 */
function useTopClearOfZapBanner(ref: RefObject<HTMLElement | null>): number | undefined {
  // The unmute prompt (`data-osd-clear`) sits in the readout's corner too while it is up.
  const bannerShown = useZapBannerShown();
  const promptShown = useUnmutePromptShown();
  const shown = bannerShown || promptShown;
  const [top, setTop] = useState<number>();
  useLayoutEffect(() => {
    const el = ref.current;
    const host = el?.parentElement;
    if (!shown || !el || !host) {
      setTop(undefined);
      return;
    }
    let watched: HTMLElement[] = [];
    const measure = (): void => {
      const above = Array.from(host.querySelectorAll<HTMLElement>('[data-zap-banner], [data-osd-clear]'));
      for (const w of watched) if (!above.includes(w)) resizes?.unobserve(w);
      for (const a of above) if (!watched.includes(a)) resizes?.observe(a);
      watched = above;
      // Only the readout's top moves, so its sides tell whether the two share a column.
      let clear: number | undefined;
      for (const banner of above) {
        const crosses = el.offsetLeft < banner.offsetLeft + banner.offsetWidth && banner.offsetLeft < el.offsetLeft + el.offsetWidth;
        if (crosses) clear = Math.max(clear ?? 0, banner.offsetTop + banner.offsetHeight + OSD_BANNER_GAP);
      }
      setTop(clear);
    };
    const resizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    resizes?.observe(host);
    const mounts = new MutationObserver(measure);
    mounts.observe(host, { childList: true });
    measure();
    return () => {
      mounts.disconnect();
      resizes?.disconnect();
    };
  }, [ref, shown]);
  return top;
}

/**
 * Big tuner readout after a zap or volume change. `short`: a short player (a phone's stage, the
 * Live page's stage) has its title bar across the top corner the readout uses, so it shows in the
 * middle of the picture instead, a size smaller.
 */
function Osd({ short = false, cinema = false }: { short?: boolean; cinema?: boolean }) {
  const osd = useMediaStore((s) => s.osd);
  // The full window's own foot names the channel a zap lands on.
  if (!osd || (cinema && osd.zap)) return null;
  return <OsdReadout key={osd.key} primary={osd.primary} secondary={osd.secondary} locked={!!osd.locked} zap={!!osd.zap} short={short} cinema={cinema} />;
}

/** `locked`: a zap passing a channel parental controls lock; a lock stands before its number. */
function OsdReadout({
  primary,
  secondary,
  locked = false,
  zap = false,
  short,
  cinema,
}: {
  primary: string;
  secondary?: string | undefined;
  locked?: boolean;
  zap?: boolean;
  short: boolean;
  cinema: boolean;
}) {
  const { t } = useTranslation('player');
  const ref = useRef<HTMLDivElement>(null);
  const digits = /^\d+$/.test(primary);
  const top = useTopClearOfZapBanner(ref);
  return (
    <div
      ref={ref}
      // A tune's readout is said once by ZapAnnouncer.
      aria-live={zap ? undefined : 'polite'}
      aria-hidden={zap || undefined}
      data-testid="player-osd"
      // Within the player, whatever its size: long lines (file names, reasons) wrap, never clip.
      // PV-06: words sit on a glass plate, so "Forward 10 seconds" reads over a bright picture; a
      // channel number keeps the tuner's big digits with only a shadow.
      className={cn(
        'player-osd player-chrome pointer-events-none absolute z-20 max-w-[min(40rem,calc(100%-3rem))] [overflow-wrap:anywhere]',
        short ? 'inset-x-0 top-1/2 mx-auto w-fit -translate-y-1/2 text-center' : cinema ? 'end-(--cine-side) top-[calc(var(--bar-height)+0.5rem)] text-end' : 'top-5 end-6 text-end',
        digits ? '[text-shadow:0_2px_12px_rgb(0_0_0/0.8)]' : 'cine-plate rounded-3xl px-5 py-2.5',
      )}
      style={top === undefined || short ? undefined : { top }}
    >
      <div
        className={cn(
          'leading-none font-bold tracking-tight tabular-nums',
          digits ? 'text-7xl text-fg' : 'text-title',
          locked && cn('flex items-center gap-3', short ? 'justify-center' : 'justify-end'),
        )}
      >
        {locked && (
          <span data-testid="osd-locked" className="contents">
            <Lock aria-hidden className={cn('shrink-0', digits ? 'size-9' : 'size-5')} strokeWidth={2.25} />
            <span className="sr-only">{t('zapLocked')}</span>
          </span>
        )}
        {primary}
      </div>
      {secondary && <div className={cn('mt-1 line-clamp-2 text-fg-muted', short ? 'text-ui' : 'text-body')}>{secondary}</div>}
    </div>
  );
}

/**
 * "Next episode" card with a 10 s countdown; Play now or Cancel.
 * `strip` lays it out in flow (embedded mpv: nothing may float over the native window).
 */
function UpNextCard({ variant = 'overlay', compact = false, short = false }: { variant?: 'overlay' | 'strip'; compact?: boolean; short?: boolean }) {
  const { t } = useTranslation('player');
  const upNext = useUpNextCountdown();
  // Play now takes focus only when the player has it: an episode ending in the mini player
  // must not pull focus out of the list the user is browsing.
  const playNowRef = useRef<HTMLButtonElement>(null);
  const hasUpNext = !!upNext;
  useEffect(() => {
    if (hasUpNext) focusIfPlayerOwnsFocus(playNowRef.current);
  }, [hasUpNext]);
  if (!upNext) return null;
  const { left, progress, lead, series, name } = upNext;
  // The mini player is too narrow for the card: a bar across its bottom edge instead. A short
  // player (a phone's 16:9) has no height for it above the bar: the strip's one line, across the top.
  const tight = compact && variant === 'overlay';
  const topStrip = short && !compact && variant === 'overlay';
  const inline = variant === 'strip' || topStrip;
  return (
    <div
      role="status"
      data-mpv-reserved=""
      data-testid="up-next"
      aria-label={t('nextEpisode')}
      className={cn(
        'player-glass-strong overflow-hidden text-on-glass',
        tight
          ? 'absolute inset-x-0 bottom-0 z-30 border-t'
          : topStrip
            ? 'absolute inset-x-0 top-0 z-30 border-b motion-safe:animate-fade-in'
            : variant === 'overlay'
              ? 'player-glass-edge absolute end-4 bottom-28 z-30 w-72 max-w-[calc(100%-2rem)] rounded-lg border motion-safe:animate-pop-in'
              : 'shrink-0 border-t',
      )}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          cancelUpNext();
        }
      }}
    >
      <div className="h-0.5 bg-white/10">
        <div className="h-full bg-accent-mark motion-safe:transition-[width] motion-safe:duration-300" style={{ width: `${progress * 100}%` }} />
      </div>
      <div className={variant === 'overlay' && !tight && !topStrip ? 'p-3.5' : 'flex items-center gap-3 px-3 py-2'}>
        <div className="min-w-0 flex-1">
          <p className="text-caption text-on-glass-muted tabular-nums">{t('nextEpisodeIn', { count: left })}</p>
          {!tight && !inline && (
            <>
              <p data-testid="up-next-title" className="mt-1 truncate text-body font-medium" title={name}>
                {lead}
              </p>
              {series && (
                <p data-testid="up-next-series" className="player-on-glass-muted truncate text-body-sm">
                  {series}
                </p>
              )}
            </>
          )}
          {inline && (
            <p className="mt-0.5 truncate" title={name}>
              <span data-testid="up-next-title" className="text-body-sm font-medium">
                {lead}
              </span>
              {series && (
                <span data-testid="up-next-series" className="player-on-glass-muted ms-2 text-body-sm">
                  {series}
                </span>
              )}
            </p>
          )}
        </div>
        <div className={cn('flex shrink-0 gap-2', !tight && !inline && 'mt-3')}>
          <button
            ref={playNowRef}
            type="button"
            onClick={playUpNextNow}
            title={tight ? name : undefined}
            className={glassButton('primary', tight || inline ? 'xs' : 'sm')}
          >
            <Play className="fill-current" aria-hidden />
            {t('playNow')}
          </button>
          <button type="button" onClick={cancelUpNext} className={glassButton('ghost', tight || inline ? 'xs' : 'sm')}>
            {t('cancel')}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Over the DOM video once a VOD item finished: one big replay button (the controls stay usable).
 * Under the title bar, and centred in the room above the control bar; a short player (a phone's
 * 16:9) gets the small disc without its label, which the bar's own Replay already names. A stage
 * with a way out (a detail page's watch stage) says the item finished and offers it beside Replay,
 * so a finished movie is not a dead end (PV-09).
 */
function EndedOverlay({ compact, short = false, cinema = false }: { compact: boolean; short?: boolean; cinema?: boolean }) {
  const { t } = useTranslation('player');
  const ended = usePlayerStore(selectEnded);
  const upNext = useMediaStore((s) => s.upNext);
  const action = useStageEndedAction();
  // The way on takes focus when the player had it (or the page did): it stayed on the page's
  // body, so Enter did nothing, as UpNextCard's Play now already does.
  const primary = useRef<HTMLButtonElement>(null);
  const shown = ended && !upNext;
  useEffect(() => {
    if (shown) focusIfPlayerOwnsFocus(primary.current);
  }, [shown]);
  if (!shown) return null;
  // The full window's controls stay up by themselves then, with Replay as the large key.
  if (cinema) {
    return (
      <div data-testid="ended-overlay" role="status" className="pointer-events-none absolute inset-0 z-[4] bg-black/55 motion-safe:animate-fade-in">
        <span className="sr-only">{t('playbackFinished')}</span>
      </div>
    );
  }
  const small = compact || short;
  if (action && !compact) {
    return (
      <div
        data-testid="ended-overlay"
        role="status"
        className={cn(
          'player-chrome absolute inset-0 z-[8] flex flex-col items-center justify-center bg-black/55 motion-safe:animate-fade-in',
          short ? 'gap-2 pb-12' : 'gap-3 pb-20',
        )}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <p className={cn('font-medium text-on-glass [text-shadow:0_1px_3px_rgb(0_0_0/0.6)]', short ? 'text-body-sm' : 'text-title-sm')}>{t('playbackFinished')}</p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button type="button" onClick={replay} className={glassButton('secondary', short ? 'sm' : 'md')}>
            <RotateCcw aria-hidden />
            {t('replay')}
          </button>
          <button ref={primary} type="button" onClick={action.onClick} className={glassButton('primary', short ? 'sm' : 'md')}>
            {action.label}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div
      data-testid="ended-overlay"
      className={cn(
        'absolute inset-0 z-[8] flex items-center justify-center bg-black/55 motion-safe:animate-fade-in',
        compact ? 'pb-8' : short ? 'pb-12' : 'pb-20',
      )}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <button
        ref={primary}
        type="button"
        onClick={replay}
        aria-label={t('replay')}
        className="player-chrome group flex flex-col items-center gap-2 rounded-lg p-2 focus-visible:outline-2 focus-visible:outline-focus"
      >
        <span
          className={cn(
            'flex items-center justify-center rounded-full bg-glass-strong ring-1 ring-white/20 group-hover:bg-accent-solid group-hover:text-accent-solid-fg group-hover:ring-transparent group-active:bg-accent-solid-pressed motion-safe:transition-colors',
            small ? 'size-11' : 'size-16',
          )}
        >
          <RotateCcw className={small ? 'size-5' : 'size-7'} aria-hidden />
        </span>
        {!small && <span className="text-body-sm font-medium [text-shadow:0_1px_3px_rgb(0_0_0/0.6)]">{t('replay')}</span>}
      </button>
    </div>
  );
}

/**
 * Embedded mpv notices (error, up next, finished, starting) as an in-flow strip between the
 * native surface and the control bar. Marked `data-mpv-reserved`, so the bounds sent to mpv
 * exclude it even if a layout change ever pushed it over the surface.
 */
/** "Buffering" with the bar-sized spinner: embedded mpv stalled mid-stream. */
function BufferingLabel() {
  const { t } = useTranslation('player');
  return (
    <span data-testid="mpv-buffering" className="inline-flex items-center gap-1.5 text-on-glass-muted">
      <InlineSpinner />
      {t('buffering')}
    </span>
  );
}

/** Embedded mpv has the stream loaded but is waiting for data (paused-for-cache). */
function useMpvBuffering(): boolean {
  const status = usePlayerStore((s) => s.status);
  return useMediaStore((s) => !!s.mpv?.loaded && !!s.mpv.buffering) && (status === 'playing' || status === 'paused');
}

function MpvNotices({ compact, overlay = false, cinema = false }: { compact: boolean; overlay?: boolean; cinema?: boolean }) {
  const { t } = useTranslation('player');
  const status = usePlayerStore((s) => s.status);
  const error = usePlayerStore((s) => s.error);
  const source = usePlayerStore((s) => s.source);
  const ended = usePlayerStore(selectEnded);
  const upNext = useMediaStore((s) => s.upNext);
  const mpv = useMediaStore((s) => s.mpv);
  const retryRef = useRef<HTMLButtonElement>(null);
  const buffering = useMpvBuffering();
  const reconnecting = useReconnectLabel(); // failover:
  const isError = status === 'error';
  const view = useStreamError(null);
  useRetryWhenOnline(isError ? view.cls : 'generic', retryPlayback);
  useEffect(() => {
    if (isError) focusIfPlayerOwnsFocus(retryRef.current);
  }, [isError]);

  // The full window's own foot has the next episode, and Replay as its large key.
  if (upNext && status !== 'error') return cinema ? null : <UpNextCard variant="strip" />;

  const strip = cn('flex shrink-0 items-center gap-2 text-body-sm text-on-glass', cinema ? 'mb-4 rounded-md bg-white/10 px-4 py-2' : 'player-glass-strong border-t px-3 py-1.5');
  if (status === 'error') {
    return (
      <div role="alert" data-mpv-reserved="" data-error-class={view.cls} className={cn(strip, 'flex-wrap')}>
        <AlertTriangle className="size-4 shrink-0 text-warning" aria-hidden />
        {/* What happened and what to do first; the hover also has mpv's own reason. */}
        <span className="min-w-0 flex-1 truncate" title={`${view.title}. ${view.hint}${error ? `\n${error}` : ''}`}>
          <span className="font-medium">{view.title}</span>
          {!compact && <span className="ms-2 text-on-glass-muted">{view.hint}</span>}
        </span>
        {!compact && error && (
          // mpv's own reason (often a bare "HTTP 404" or "loading failed"), as InlinePlayer's
          // overlay keeps it: closed until asked for, then on a row of its own under the strip.
          <details className="group shrink-0 text-caption text-on-glass-muted open:order-last open:basis-full">
            <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-sm select-none hover:text-on-glass focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
              <ChevronRight className="size-3.5 transition-transform rtl:-scale-x-100 ltr:group-open:rotate-90 rtl:group-open:-rotate-90 motion-reduce:transition-none" aria-hidden />
              {t('errorDetails')}
            </summary>
            <p data-testid="mpv-error-detail" className="mt-1 ps-4.5 pb-0.5 font-mono break-all select-all">
              {error}
            </p>
          </details>
        )}
        <ErrorActions
          view={view}
          source={source}
          onRetry={retryPlayback}
          size="xs"
          max={compact ? 1 : 2}
          // The compact bar (the mini player, the PiP window) has no options menu to list other sources in.
          menu={!compact}
          primaryRef={retryRef}
          className="flex shrink-0 flex-wrap items-center gap-2"
        >
          {!compact && (
            <button
              type="button"
              onClick={() => usePlayerStore.setState({ mode: 'inline', status: 'loading', error: undefined })}
              className={glassButton('secondary', 'xs')}
            >
              {t('useBuiltInPlayer')}
            </button>
          )}
        </ErrorActions>
      </div>
    );
  }
  if (ended && !cinema) {
    return (
      <div role="status" data-mpv-reserved="" className={strip}>
        <span className="min-w-0 flex-1 truncate text-on-glass-muted">{t('playbackFinished')}</span>
        <button type="button" onClick={replay} className={glassButton('primary', 'xs')}>
          <RotateCcw aria-hidden />
          {t('replay')}
        </button>
      </div>
    );
  }
  // failover: smart reconnect / failover progress replaces the plain loading line.
  if (reconnecting && status === 'loading') {
    return (
      <div role="status" aria-live="polite" data-mpv-reserved="" data-testid="reconnect-notice" className={cn(strip, 'text-on-glass-muted')}>
        <InlineSpinner />
        <span className="min-w-0 truncate">{reconnecting}</span>
      </div>
    );
  }
  // Also right after Retry, while mpv still reports the failed load as loaded.
  if (mpv?.attached && status === 'loading') {
    return (
      <div role="status" aria-live="polite" data-mpv-reserved="" className={cn(strip, 'text-on-glass-muted')}>
        {t(source?.catchupProgramStart ? 'buffering' : 'mpvLoading')}
      </div>
    );
  }
  // Compact players have no bar readout; the notice sits in the overlay over
  // the video so a short cache stall does not resize the native surface.
  if (buffering && !overlay && compact) {
    return (
      <div role="status" aria-live="polite" data-mpv-reserved="" className={strip}>
        <BufferingLabel />
      </div>
    );
  }
  return null;
}

/**
 * The dial while the stream loads, or stalls while it plays. It follows the stall itself: a live
 * stream at its edge can stall and resume every few seconds, and the surface around it (the bar,
 * the media element) has no use for that (P2-PLAYER-3).
 */
function LoadingDial({ status, stallsOnly }: { status: PlayerState['status']; stallsOnly: boolean }) {
  const { t } = useTranslation('player');
  const waiting = useMediaStore((s) => s.waiting);
  // The full window says what it opens instead (cinema/Opening).
  if (stallsOnly && status === 'loading') return null;
  if (status !== 'loading' && !(waiting && status === 'playing')) return null;
  return <Tuning label={status === 'loading' ? t('loading') : t('buffering')} />;
}

/** Loading indicator: a slowly sweeping dial arc, still under reduced motion. */
function Tuning({ label }: { label: string }) {
  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center" role="status" aria-label={label}>
      <svg viewBox="0 0 48 48" className="size-12 text-white motion-safe:animate-spin" style={{ animationDuration: '1.4s' }} aria-hidden>
        <circle cx="24" cy="24" r="20" fill="none" stroke="rgb(255 255 255 / 0.15)" strokeWidth="3" />
        <path d="M24 4 a20 20 0 0 1 20 20" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      </svg>
    </div>
  );
}

/**
 * Embedded mpv with its chrome. Docked: the native window on top, every bit of DOM chrome
 * in reserved strips below it. Fullscreen and picture-in-picture: the video fills the screen
 * (or the shrunken window) and the notices and controls float over its bottom edge (cut out
 * of the native window as holes by `measureMpvLayout`). They hide after a few seconds and
 * come back only when the mouse moves over the video or a key is pressed, staying while the
 * pointer is on the bar, a menu is open, or playback is not running. The surface stays the
 * first child in every layout, so switching never remounts it (that would restart mpv).
 */
function MpvPlayer({ compact, thumb, channelList }: { compact: boolean; thumb: boolean; channelList: boolean }) {
  const { t } = useTranslation('player');
  const isFullscreen = usePlayerStore((s) => s.isFullscreen || s.isWindowFilled);
  const status = usePlayerStore((s) => s.status);
  // The PiP bar's title: a live (or catch-up) channel's in the toasts' plain form, "ESPN2 FHD (US)" (a drag region holds text only).
  const title = usePlayerStore((s) => (s.source?.isLive || s.source?.catchupProgramStart ? plainChannelName(s.source.title, false) : s.source?.title));
  const pip = usePipStore((s) => s.active);
  const [idle, setIdle] = useState(false);
  const [volumeDragging, setVolumeDragging] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [onBar, setOnBar] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  const setRoot = useCallback((el: HTMLDivElement | null) => {
    rootRef.current = el;
    setRootEl(el);
  }, []);
  const smallPlayer = useSmallPlayer(rootEl);
  /** Short (any width): the zap banner is the one-line chip (see PlayerSurface). */
  const shortPlayer = useNarrow(rootEl, Number.POSITIVE_INFINITY, SHORT_PLAYER_PX);
  const low = useLowWindow(rootEl);
  const overlay = (isFullscreen || pip) && !compact;
  /** The full window and full screen: the controls of components/cinema, in solid bands. */
  const cinema = overlay && !pip && !thumb;
  const panelOpen = useMediaStore((s) => !!s.panel) && cinema;
  const zapShown = useZapBannerShown();
  const small = compact || pip;
  const focusPin = useKeyboardFocusPin();
  const buffering = useMpvBuffering();
  /** Whether focus was last inside the player, and on which control (`data-ctl`). */
  const focusInside = useRef(false);
  const lastCtl = useRef<string | null>(null);
  const statsOpen = useStreamInfoStore((x) => x.open);

  const onControls = useRef(false);
  const poke = useCallback((): void => {
    setIdle(false);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    // As over the built-in player: a pointer at rest on the controls holds them for longer, not for ever.
    hideTimer.current = setTimeout(() => setIdle(true), onControls.current ? HELD_HIDE_AFTER_MS : HIDE_AFTER_MS);
  }, []);
  const holdControls = useCallback(
    (on: boolean): void => {
      onControls.current = on;
      poke();
    },
    [poke],
  );

  // Windows' native video window swallows DOM mouse moves, so poll the desktop cursor there.
  // macOS passes moves through to the webview; the root's pointer handler reacts at once.
  // The poll only counts movement inside the player, not on another monitor or app.
  useEffect(() => {
    if (!overlay) return;
    poke();
    let last: string | undefined;
    let stopped = false;
    const id = setInterval(() => {
      void cursorInViewport().then((p) => {
        const root = rootRef.current;
        if (stopped || !p || !root) return;
        const key = `${p.x},${p.y}`;
        const moved = last !== undefined && key !== last;
        last = key;
        if (!moved) return;
        const r = root.getBoundingClientRect();
        if (p.x >= r.left && p.x < r.right && p.y >= r.top && p.y < r.bottom) poke();
      });
    }, CURSOR_POLL_MS);
    window.addEventListener('keydown', poke);
    return () => {
      stopped = true;
      clearInterval(id);
      window.removeEventListener('keydown', poke);
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, [overlay, poke]);

  // A stall keeps the chrome up, like a pause: its readout is the only sign of it over the video.
  useEffect(() => {
    setOnBar(false);
    onControls.current = false;
  }, [cinema, pip]);
  const chromeShown =
    !overlay || !idle || (onBar && !cinema) || volumeDragging || menuOpen || panelOpen || focusPin.pinned || buffering || (cinema && zapShown) || status !== 'playing';
  // The PiP bar's title, while it is drawn (hiding it sends no pointerleave).
  const titleHover = useZapHover(overlay && pip && chromeShown && !buffering);

  // Switching between docked, fullscreen and PiP layouts re-renders the chrome, and hiding it
  // unmounts it: a focused control disappears and focus falls to <body>. Put it back on the
  // same control when it still exists, else on the player itself, so keys keep working.
  const layoutKey = `${overlay}|${pip}|${chromeShown}`;
  const prevLayout = useRef(layoutKey);
  useEffect(() => {
    if (prevLayout.current === layoutKey) return;
    const layoutChanged = prevLayout.current.split('|').slice(0, 2).join('|') !== layoutKey.split('|').slice(0, 2).join('|');
    prevLayout.current = layoutKey;
    const root = rootRef.current;
    if (!root || !focusIsLost() || (!focusInside.current && !layoutChanged)) return;
    // After a pointer press the player itself takes it, never the control last used from the
    // keyboard: the next Space must be play/pause (PL-SPACE-CLICKED-CONTROL).
    const ctl = lastCtl.current && !focusFromPointer() ? root.querySelector<HTMLElement>(`[data-ctl="${lastCtl.current}"]`) : null;
    (ctl ?? root).focus({ preventScroll: true });
  }, [layoutKey]);
  const barEvents = {
    onPointerEnter: () => setOnBar(true),
    onPointerLeave: () => {
      setOnBar(false);
      poke();
    },
    onPointerMove: poke,
  };

  return (
    <div
      ref={setRoot}
      tabIndex={-1}
      data-testid="mpv-player"
      data-player-focus=""
      data-cinema={cinema ? 'solid' : undefined}
      data-chrome={chromeShown ? 'shown' : 'hidden'}
      data-panel={panelOpen ? '' : undefined}
      data-low={cinema && low ? '' : undefined}
      className={cn('relative h-full w-full bg-black outline-none', !overlay && 'flex flex-col')}
      onPointerMove={overlay ? poke : undefined}
      onFocus={(e) => {
        focusInside.current = true;
        if (e.target !== e.currentTarget) lastCtl.current = e.target.closest('[data-ctl]')?.getAttribute('data-ctl') ?? null;
        focusPin.onFocus(e);
      }}
      onBlur={(e) => {
        const to = e.relatedTarget as Node | null;
        if (to && !e.currentTarget.contains(to)) focusInside.current = false;
        focusPin.onBlur(e);
      }}
    >
      <div className={cn('min-h-0', overlay ? 'player-picture' : 'relative flex-1')}>
        <MpvSurface className={overlay ? 'absolute! inset-0' : undefined} />
        {/* Notices cover the bottom of the picture; the native view keeps one steady size. The bottom strip says them beside it. */}
        {!overlay && !thumb && (
          <div data-mpv-overlay="" data-mpv-notices="" className="absolute inset-x-0 bottom-0 z-10">
            <MpvNotices compact={compact} />
          </div>
        )}
      </div>
      {/* In the bottom strip the picture is alone: the strip beside it has the controls. */}
      {!thumb && (
        <>
          {/* Over the video; cut out of the native window while open. Below the PiP bar in PiP. */}
          <StreamInfoPanel
            big={overlay && !small}
            columns={shortPlayer && !smallPlayer && !small}
            className={cn(
              pip
                ? 'start-2 top-11 max-h-[calc(100%-3.5rem)]'
                : cinema
                  ? 'start-(--cine-side) top-[calc(var(--bar-height)+0.75rem)] max-h-[calc(100%-var(--bar-height)-1.5rem)]'
                  : 'start-3 top-3 max-h-[calc(100%-5rem)]',
              small && 'w-56',
            )}
          />
          {/*
            Zap banner (C5): over the picture's top corner, cut out of the native video while up. The
            mini player says it in its header instead; a short player gets the one-line chip.
          */}
          {!compact && !cinema && (
            <ZapBanner
              compact={pip}
              chip={shortPlayer && !pip}
              className={
                pip
                  ? 'inset-x-2 top-11'
                  : smallPlayer
                    ? 'inset-x-2 top-2'
                    : cn(shortPlayer ? SHORT_CHIP : 'top-3 sm:top-4', statsOpen ? 'end-3 sm:end-4' : 'start-3 sm:start-4')
              }
            />
          )}
          {/* Sleep timer's last-minute prompt where toasts cannot be seen (fullscreen, PiP). */}
          {overlay && <SleepPrompt small={small} className={pip ? 'bottom-14' : 'top-[calc(var(--bar-height)+0.75rem)]'} />}
          {cinema ? (
            <>
              {chromeShown && (
                <CinemaChrome
                  solid
                  visible
                  low={low}
                  channelList={channelList}
                  onHold={holdControls}
                  onVolumeDragChange={setVolumeDragging}
                  notice={<MpvNotices compact={false} overlay cinema />}
                  readout={<BarReadout className="me-0 text-ui font-semibold" fallback={buffering ? <BufferingLabel /> : undefined} />}
                />
              )}
              <PlayerPanels channelList={channelList} />
            </>
          ) : overlay ? (
            chromeShown && (
              <>
                {pip && (
                  // Borderless window: this strip moves it, and holds the way back to the full app.
                  <div
                    data-mpv-reserved=""
                    data-tauri-drag-region=""
                    data-testid="pip-bar"
                    className="player-glass-strong absolute inset-x-0 top-0 z-10 flex h-10 items-center gap-0.5 border-b ps-3 pe-1"
                    {...barEvents}
                  >
                    {/* The PiP bar has no room for a readout of its own: volume and seek feedback replace the title briefly. */}
                    <BarReadout
                      dragRegion
                      className="me-0 flex-1 font-sans text-caption font-medium"
                      fallback={
                        buffering ? (
                          <BufferingLabel />
                        ) : (
                          <span data-tauri-drag-region="" title={title} {...titleHover}>
                            {title}
                          </span>
                        )
                      }
                    />
                    <CtlButton id="pip-exit" shortcut="exitPip" label={t('exitPip')} onClick={() => void exitPip()} className="size-8 [&_svg]:size-4">
                      <PictureInPicture2 />
                    </CtlButton>
                    <CtlButton
                      id="pip-close"
                      label={t('close')}
                      onClick={() => {
                        usePlayerStore.getState().stop();
                        void exitPip();
                      }}
                      className="size-8 [&_svg]:size-4"
                    >
                      <X />
                    </CtlButton>
                  </div>
                )}
                <div data-testid="mpv-overlay-chrome" className="absolute inset-x-0 bottom-0 z-10" {...barEvents}>
                  <MpvNotices compact={small} overlay />
                  <Controls
                    variant="dock"
                    visible
                    compact={small}
                    onMenuOpenChange={setMenuOpen}
                    onVolumeDragChange={setVolumeDragging}
                    readoutIdle={buffering ? <BufferingLabel /> : undefined}
                  />
                </div>
              </>
            )
          ) : (
            <>
              <Controls variant="dock" visible compact={compact} onMenuOpenChange={setMenuOpen} onVolumeDragChange={setVolumeDragging} readoutIdle={buffering ? <BufferingLabel /> : undefined} />
            </>
          )}
        </>
      )}
    </div>
  );
}

/**
 * "Tap to unmute" (PL-MUTED-AUTOPLAY). A browser that refuses sound without a gesture (a reload
 * restoring playback, a reopened app) gets the stream started muted instead of paused; the bar
 * hides after a few seconds, so moving pictures with no sound and no reason were all there was.
 * The one call to action over the picture until sound is back; any volume change clears it.
 */
function UnmutePrompt({ compact, cinema = false }: { compact: boolean; cinema?: boolean }) {
  const { t } = useTranslation('player');
  const shown = useUnmutePromptShown();
  if (!shown) return null;
  return (
    <button
      type="button"
      data-testid="unmute-prompt"
      // The readout (OSD) moves below this while both are up.
      data-osd-clear=""
      onMouseDown={pressKeepsFocus}
      onClick={(e) => {
        e.stopPropagation();
        usePlayerStore.getState().toggleMute();
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      className={cn(
        'absolute z-[25] inline-flex items-center rounded-full font-semibold on-white hover:halo motion-safe:animate-pop-in',
        compact
          ? 'end-2 top-2 gap-1.5 px-2.5 py-1 text-caption'
          : cn('gap-2 px-4 py-2 text-ui pointer-coarse:min-h-[calc(44rem/15)]', cinema ? 'end-(--cine-side) top-[calc(var(--bar-height)+0.5rem)]' : 'end-3 top-3 sm:end-4 sm:top-4'),
      )}
    >
      <VolumeX aria-hidden className={compact ? 'size-3.5' : 'size-4'} />
      {/* The words for the pointer in use; the hidden one is not part of the name. */}
      <span className="pointer-coarse:hidden">{t('clickToUnmute')}</span>
      <span className="hidden pointer-coarse:inline">{t('tapToUnmute')}</span>
    </button>
  );
}

/** Taps further apart than this are not a double tap (touch only; the mouse has dblclick). */
export const DOUBLE_TAP_MS = 300;

/** The side of the picture a tap landed on: -1 the left third, 1 the right third, 0 the middle (RTL as drawn). */
function tapSide(e: MouseEvent, el: HTMLElement | null): -1 | 0 | 1 {
  const r = el?.getBoundingClientRect();
  if (!r || r.width <= 0) return 0;
  const x = (e.clientX - r.left) / r.width;
  return x < 1 / 3 ? -1 : x > 2 / 3 ? 1 : 0;
}

/** The picture can be stepped 10 s: VOD with a length, or live inside a rewind window. */
function canTapSeek(): boolean {
  const { source, durationSeconds } = usePlayerStore.getState();
  if (!source || source.isRadio) return false;
  if (!source.isLive) return !!durationSeconds;
  const w = useMediaStore.getState().seekable;
  return !!w && w.end - w.start >= 30;
}

/**
 * Where a double tap seeked: a soft half-disc on that side with the seconds it moved, gone after
 * a moment (YouTube's ripple). Still under reduced motion: it only fades.
 */
function TapSeekRipple({ side, seconds, onDone }: { side: -1 | 1; seconds: number; onDone(): void }) {
  const { i18n } = useTranslation('player');
  useEffect(() => {
    const id = setTimeout(onDone, 650);
    return () => clearTimeout(id);
  }, [onDone]);
  const amount = new Intl.NumberFormat(intlLocale(i18n.language), { style: 'unit', unit: 'second', unitDisplay: 'short' }).format(seconds);
  const Icon = side < 0 ? RotateCcw : RotateCw;
  return (
    <div
      aria-hidden
      data-testid="tap-seek"
      data-side={side < 0 ? 'back' : 'forward'}
      className={cn(
        'pointer-events-none absolute inset-y-0 z-[6] flex w-1/3 items-center justify-center bg-white/10 motion-safe:animate-fade-in',
        side < 0 ? 'left-0 rounded-r-[50%]' : 'right-0 rounded-l-[50%]',
      )}
    >
      <span className="player-chrome flex flex-col items-center gap-1 font-numeric text-body-sm tabular-nums [text-shadow:0_1px_3px_rgb(0_0_0/0.7)]">
        <Icon className="size-6" />
        {side < 0 ? `−${amount}` : `+${amount}`}
      </span>
    </div>
  );
}

export interface PlayerSurfaceProps {
  compact: boolean;
  channelPanelAvailable: boolean;
  /**
   * The picture in the bottom strip (PlayerDock): the picture (or a station's art) and nothing over
   * it. The strip beside it names what plays and holds the controls, and a press anywhere on it
   * opens the item's page, so the picture takes no pointer of its own.
   */
  thumb?: boolean;
}

/** Everything inside the dock's host node: the media surface for the current mode plus its chrome. */
export function PlayerSurface({ compact, channelPanelAvailable, thumb = false }: PlayerSurfaceProps) {
  const { t } = useTranslation('player');
  const mode = usePlayerStore((s) => s.mode);
  const source = usePlayerStore((s) => s.source);
  const status = usePlayerStore((s) => s.status);
  const isFullscreen = usePlayerStore((s) => s.isFullscreen || s.isWindowFilled);
  const inStage = usePlayerStore((s) => s.dock === 'stage');
  const panel = useMediaStore((s) => s.panel);
  const statsOpen = useStreamInfoStore((s) => s.open);
  const pip = usePipStore((s) => s.active);
  const zapShown = useZapBannerShown();
  /** The full window and full screen: the controls of components/cinema, in place of the bar and the title over it. */
  const cinema = isFullscreen && !compact && !pip && !thumb;
  /** A phone held upright: the controls are under the picture, so nothing has to get out of its way. */
  const stacked = useMediaQuery(STACKED_QUERY) && cinema;
  const panelOpen = cinema && !!panel;
  const [idle, setIdle] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [onBar, setOnBar] = useState(false);
  /** The pointer is on one of the full window's controls. */
  const onControls = useRef(false);
  const [volumeDragging, setVolumeDragging] = useState(false);
  /** The video's own right-click menu (PL-NATIVE-CONTEXT-MENU), where it was opened. */
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const closeMenu = useCallback(() => setMenuAt(null), []);
  const focusPin = useKeyboardFocusPin();
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastClick = useRef<{ at: number; wasPaused: boolean } | null>(null);
  /** When the picture had the first click of a double click: one that began on a button gone since is not the picture's. */
  const firstClickAt = useRef(0);
  /** The press behind the coming click was a touch: whether the chrome showed before it. */
  const touchPress = useRef<{ chromeWasVisible: boolean } | null>(null);
  /** The last touch tap, for a double tap on the left or right third (PL-TOUCH-ERGONOMICS). */
  const lastTap = useRef<{ at: number; side: -1 | 0 | 1; chromeWasVisible: boolean } | null>(null);
  const [ripple, setRipple] = useState<{ side: -1 | 1; seconds: number; key: number } | null>(null);
  const endRipple = useCallback(() => setRipple(null), []);
  /** Until then a dblclick only ends what its clicks did (a menu closed, a double tap seeked): no fullscreen. */
  const swallowDoubleUntil = useRef(0);
  /** A click on an ended item: the replay waits out the double-click time (C6). */
  const replayTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  const setRoot = useCallback((el: HTMLDivElement | null) => {
    rootRef.current = el;
    setRootEl(el);
  }, []);
  const smallPlayer = useSmallPlayer(rootEl);
  const low = useLowWindow(rootEl) && cinema;
  /** Short (any width): a stream error packs into the room the bar leaves, over the title. */
  const shortPlayer = useNarrow(rootEl, Number.POSITIVE_INFINITY, SHORT_PLAYER_PX) || low || stacked;
  const shortError = shortPlayer && !compact && status === 'error';
  const endedNow = usePlayerStore(selectEnded);
  const upNextShown = useMediaStore((s) => !!s.upNext);

  const playing = status === 'playing';
  // A small player has no room for both the zap chip and the bar: after a zap the chip shows alone
  // (unless the bar is in use, or playback paused or ended), the new channel's tuning included.
  // The bar comes back when the chip goes, the stream fails, or the pointer moves over the
  // picture, which takes the chip down (see `onPointerActivity`).
  const zapChip = smallPlayer && !compact && !pip && !cinema && zapShown;
  const inUse = menuOpen || !!menuAt || focusPin.pinned || (onBar && !cinema) || volumeDragging || panelOpen;
  // In the full window the controls name the channel a zap lands on, so they show for as long as the banner would.
  const chromeVisible = inUse || stacked || (cinema && zapShown) || (zapChip ? !playing && status !== 'loading' : !idle || !playing);
  // The title takes the pointer only while the chrome shows it.
  const titleHover = useZapHover(chromeVisible);

  const poke = useCallback((): void => {
    setIdle(false);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    // Opening the full window leaves the pointer where its button was, over the controls: at rest
    // there it holds them up for longer, not for ever.
    hideTimer.current = setTimeout(() => setIdle(true), onControls.current ? HELD_HIDE_AFTER_MS : HIDE_AFTER_MS);
  }, []);
  /**
   * The pointer moved or pressed over the player: the bar comes back. While the zap chip holds it
   * down, the chip steps aside for it (the title above the bar names the channel), unless the
   * pointer is on the chip itself, which keeps it up.
   */
  const onPointerActivity = (e: PointerEvent): void => {
    if (zapChip && !chromeVisible && !(e.target instanceof Element && e.target.closest('[data-zap-banner]'))) hideZapBanner();
    poke();
  };

  useEffect(() => {
    poke();
    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
      if (replayTimer.current) clearTimeout(replayTimer.current);
      replayTimer.current = null;
    };
  }, [source?.url]);

  // A menu or the channel history opening takes the zap banner down: they share the picture's top
  // corners in a short stage, and the banner only repeats what the title bar says.
  useEffect(() => {
    if (menuOpen) hideZapBanner();
  }, [menuOpen]);

  // Expose the idle state for cursor hiding in fullscreen (player.css).
  useEffect(() => {
    const host = rootRef.current?.closest<HTMLElement>('[data-player-host]');
    if (host) host.dataset['idle'] = String(!chromeVisible);
  }, [chromeVisible]);

  // Resume notice for VOD, once the file's length is known: a saved spot past its end is not
  // applied (InlinePlayer), so it says playback starts at the beginning instead of "Resumed at".
  const resumedFrom = source?.resumeSeconds;
  const lengthKnown = usePlayerStore((s) => !!s.durationSeconds && Number.isFinite(s.durationSeconds));
  useEffect(() => {
    if (source?.url && lengthKnown && resumedFrom && resumedFrom > MIN_RESUME_SECONDS && !compact) {
      const length = usePlayerStore.getState().durationSeconds ?? 0;
      showOsd(resumeFits(resumedFrom, length) ? t('resumedAt', { time: formatTime(resumedFrom) }) : t('resumePastEnd'));
    }
    // Only when a new item starts and its length is known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source?.url, lengthKnown]);

  // Chrome that follows the stores itself, made once per change of what it is given: the surface
  // re-renders for each step of a zap (the next channel's title, the loading and playing status),
  // and these rendered again with it every time.
  const reconnectNotice = useMemo(() => <ReconnectNotice compact={compact} />, [compact]);
  const overlays = useMemo(
    () => (
      <>
        <Osd short={shortPlayer} cinema={cinema} />
        <UnmutePrompt compact={compact} cinema={cinema} />
        {/* A short player (the Live page's stage) gives it the height above the bar, over the title. */}
        <StreamInfoPanel
          big={isFullscreen && !pip}
          columns={shortPlayer && !smallPlayer && !compact && !pip}
          className={
            compact
              ? 'start-2 top-2 max-h-[calc(100%-4rem)] w-56'
              : cinema && !stacked
                ? 'start-(--cine-side) top-(--bar-height) max-h-[calc(100%-var(--bar-height)-1rem)]'
                : shortPlayer
                  ? 'start-3 top-3 max-h-[calc(100%-4.5rem)]'
                  : 'start-4 top-16 max-h-[calc(100%-9rem)]'
          }
        />
        {/*
          Zap banner (C5): the title's corner, or the far one while the channel list or stream info
          holds it. The mini player says it in its header instead; a short player gets the
          one-line chip.
        */}
        {!compact && !cinema && (
          <ZapBanner
            compact={pip}
            chip={shortPlayer && !pip}
            className={
              pip || smallPlayer ? 'inset-x-2 top-2' : cn(shortPlayer ? SHORT_CHIP : 'top-3 sm:top-4', statsOpen ? 'end-3 sm:end-4' : 'start-3 sm:start-4')
            }
          />
        )}
        {/* Sleep timer's last-minute prompt where toasts cannot be seen (fullscreen, PiP). */}
        {!compact && <SleepPrompt small={pip} className={pip ? 'bottom-16' : cinema && !stacked ? 'top-[calc(var(--bar-height)+0.75rem)]' : 'bottom-4'} />}
        <EndedOverlay compact={compact} short={shortPlayer} cinema={cinema} />
        {!cinema && <UpNextCard compact={compact} short={shortPlayer} />}
      </>
    ),
    [compact, pip, shortPlayer, smallPlayer, statsOpen, cinema, stacked],
  );
  // A page that moved under a resting pointer tells of it with an enter alone: the wait starts anew here too.
  const holdControls = useCallback(
    (on: boolean): void => {
      onControls.current = on;
      poke();
    },
    [poke],
  );
  // The bar and the full window's controls take each other's place under a pointer that never left
  // the one that went: where it is now, the next `pointerenter` says.
  useEffect(() => {
    setOnBar(false);
    onControls.current = false;
  }, [cinema]);

  if (!source) return null;

  if (mode === 'radio') {
    return (
      <div className="player-stage-dark relative h-full w-full">
        <RadioPlayer variant={thumb ? 'thumb' : 'stage'} />
        <InlinePlayer as="audio" thumb={thumb} className="pointer-events-none absolute! inset-0 bg-transparent!" />
      </div>
    );
  }

  if (mode === 'embedded-mpv') {
    return <MpvPlayer compact={compact} thumb={thumb} channelList={channelPanelAvailable} />;
  }

  if (mode === 'external') return null;

  /**
   * A touch tap shows the controls (the next tap hides them) and never pauses: play and pause are
   * on the bar. A second tap on the left or right third within `DOUBLE_TAP_MS` steps 10 s back or
   * ahead instead, and puts the controls back as they were before the first one; more taps keep
   * stepping.
   */
  const onTouchTap = (e: MouseEvent, touch: { chromeWasVisible: boolean }): void => {
    lastClick.current = null;
    const now = Date.now();
    const side = tapSide(e, rootRef.current);
    const before = lastTap.current;
    if (side !== 0 && before && before.side === side && now - before.at < DOUBLE_TAP_MS && canTapSeek()) {
      lastTap.current = { ...before, at: now };
      swallowDoubleUntil.current = now + DOUBLE_CLICK_MS;
      usePlayerStore.getState().seekBy(side * SEEK_STEP_JL);
      setRipple((r) => ({ side, seconds: (r && r.side === side ? r.seconds : 0) + SEEK_STEP_JL, key: now }));
      if (!before.chromeWasVisible && playing) {
        if (hideTimer.current) clearTimeout(hideTimer.current);
        setIdle(true);
      } else poke();
      return;
    }
    lastTap.current = { at: now, side, chromeWasVisible: touch.chromeWasVisible };
    // The second tap of a double tap in the middle: the dblclick that follows goes fullscreen.
    if (e.detail > 1) return;
    if (touch.chromeWasVisible && playing) {
      if (hideTimer.current) clearTimeout(hideTimer.current);
      setIdle(true);
    } else poke();
  };

  // A click toggles pause at once; the double click that follows puts the play state back and
  // toggles fullscreen (C6). Waiting out the double-click time instead made clicks feel slow,
  // and any wait shorter than the system's (500 ms on Windows) both paused and went fullscreen.
  const onSurfaceClick = (e: MouseEvent): void => {
    if (e.detail <= 1) firstClickAt.current = Date.now();
    const touch = touchPress.current;
    touchPress.current = null;
    // The press only closed a menu (PL-MENU-OUTSIDE-CLICK): nothing else happens, and the
    // double click it may start does not go fullscreen.
    if (consumeMenuDismiss(e.target)) {
      lastClick.current = null;
      lastTap.current = null;
      swallowDoubleUntil.current = Date.now() + DOUBLE_CLICK_MS;
      return;
    }
    // So does a press on the picture beside an open panel.
    if (closePanel()) {
      lastClick.current = null;
      lastTap.current = null;
      swallowDoubleUntil.current = Date.now() + DOUBLE_CLICK_MS;
      return;
    }
    if (touch) {
      onTouchTap(e, touch);
      return;
    }
    if (e.detail > 1) return;
    const st = usePlayerStore.getState();
    if (selectEnded(st)) {
      // Replaying cannot be undone (it seeks to 0 and drops Up next), so it waits until the
      // click is known not to start a double click.
      lastClick.current = null;
      if (replayTimer.current) clearTimeout(replayTimer.current);
      const src = st.source;
      replayTimer.current = setTimeout(() => {
        replayTimer.current = null;
        const now = usePlayerStore.getState();
        if (now.source === src && selectEnded(now)) now.togglePlay();
      }, DOUBLE_CLICK_MS);
      return;
    }
    lastClick.current = { at: Date.now(), wasPaused: st.status !== 'playing' && st.status !== 'loading' };
    st.togglePlay();
  };
  const onSurfaceDouble = (): void => {
    const whole = Date.now() - firstClickAt.current < DOUBLE_CLICK_MS;
    if (!whole || Date.now() < swallowDoubleUntil.current) return;
    if (replayTimer.current) clearTimeout(replayTimer.current);
    replayTimer.current = null;
    const lc = lastClick.current;
    lastClick.current = null;
    if (lc && Date.now() - lc.at < DOUBLE_CLICK_MS) setPaused(lc.wasPaused);
    usePlayerStore.getState().toggleFullscreen();
  };

  // The title bar fades with the chrome; the zap banner takes its corner while it is up (it says
  // all the title says), and a short player's stream error starts up there. A short player's end
  // of item (Up next across the top, the replay disc in the middle) has the height to itself too.
  const titleHidden = !chromeVisible || zapShown || shortError || (shortPlayer && (endedNow || upNextShown));
  const liveRef = source.isLive ? source.ref : undefined;
  // A phone's Live stage: the page's Now strip right under the picture says what airs and how far
  // in, so the title over a 220 px picture is the channel's name alone.
  const nameOnly = smallPlayer && inStage;

  return (
    <div
      ref={setRoot}
      // The player itself holds focus after a pointer press on a control (PL-SPACE-CLICKED-CONTROL):
      // a target with no role, so Space is play/pause there and the player's keys stay live.
      tabIndex={-1}
      data-player-focus=""
      data-cinema={cinema ? 'over' : undefined}
      data-chrome={chromeVisible ? 'shown' : 'hidden'}
      data-panel={panelOpen ? '' : undefined}
      data-stacked={stacked ? '' : undefined}
      data-low={low ? '' : undefined}
      className="relative h-full w-full overflow-hidden bg-black outline-none select-none"
      onPointerMove={onPointerActivity}
      onPointerDown={(e) => {
        // Read before the press brings the chrome up (onPointerActivity).
        touchPress.current = e.pointerType === 'touch' ? { chromeWasVisible: chromeVisible } : null;
        onPointerActivity(e);
      }}
      onFocus={(e) => {
        focusPin.onFocus(e);
        poke();
      }}
      onBlur={focusPin.onBlur}
      onPointerLeave={() => {
        setOnBar(false);
        if (playing) setIdle(true);
      }}
      // The player's own menu instead of the page's (Back, Reload, Save as), as embedded mpv has.
      onContextMenu={(e) => {
        e.preventDefault();
        setMenuAt({ x: e.clientX, y: e.clientY });
      }}
    >
      {/* The first child in every layout, whose box alone changes: a remount would start the stream again. */}
      <div className="player-picture">
        <InlinePlayer as="video" compact={compact} short={shortPlayer} thumb={thumb} opening={!cinema} />
        {/* In the bottom strip the picture is alone (see `thumb`). */}
        {!thumb && (
          <>
            {/* Click surface sits above the video so clicks never reach native controls. */}
            <div className="absolute inset-0 z-[5]" onClick={onSurfaceClick} onDoubleClick={onSurfaceDouble} aria-hidden />
            {ripple && <TapSeekRipple key={ripple.key} side={ripple.side} seconds={ripple.seconds} onDone={endRipple} />}
            {cinema ? <Opening low={shortPlayer} /> : null}
            <LoadingDial status={status} stallsOnly={cinema} />
            {/* failover: smart reconnect / failover progress under the dial. */}
            {!(cinema && status === 'loading') && reconnectNotice}
          </>
        )}
      </div>
      {!thumb && (
        <>
          {!compact && !cinema && (
            <div
              data-testid="player-titlebar"
              className={cn(
                'player-chrome player-scrim-top pointer-events-none absolute inset-x-0 top-0 z-10 px-4 pt-3 motion-safe:transition-opacity motion-safe:duration-(--duration-base) sm:px-5 sm:pt-4',
                // A short player's shade fades out sooner, so the two scrims do not meet over the middle of the picture.
                shortPlayer ? 'pb-8' : 'pb-14',
                titleHidden && 'opacity-0',
              )}
            >
              <div className="flex min-w-0 items-center gap-3">
                {/* The channel's logo where the LIVE pill was: the bar's badge is the one live mark (PL-DUPLICATE-CHROME). */}
                {liveRef && <TitleLogo channel={liveRef} posterUrl={source.posterUrl} />}
                <div className="min-w-0 flex-1">
                  {/*
                    Hovering the channel title brings up the zap banner (live TV) and, like the bar,
                    keeps the chrome up. It sits above the click layer, so it passes clicks on to it;
                    hidden chrome lets the pointer through to the video.
                  */}
                  <h2
                    data-testid="player-title"
                    dir="auto"
                    className={cn('w-fit max-w-full truncate text-title-sm [text-shadow:0_1px_3px_rgb(0_0_0/0.5)]', chromeVisible && 'pointer-events-auto')}
                    onClick={onSurfaceClick}
                    onDoubleClick={onSurfaceDouble}
                    onPointerEnter={() => {
                      setOnBar(true);
                      titleHover.onPointerEnter();
                    }}
                    onPointerLeave={() => {
                      setOnBar(false);
                      titleHover.onPointerLeave();
                    }}
                  >
                    {/* A catch-up programme's title is its channel's name too. */}
                    {liveRef || source.catchupProgramStart ? <PlayerChannelName title={source.title} glass /> : source.title}
                  </h2>
                  {/* What airs now, kept current while the channel plays (PL-STALE-PROGRAMME); an episode's line for VOD. */}
                  {liveRef ? (
                    !nameOnly && <LiveProgrammeLine channel={liveRef} fallback={source.subtitle} />
                  ) : (
                    source.subtitle && (
                      <p dir="auto" data-testid="player-subtitle" className="mt-0.5 truncate text-body-sm text-on-glass-muted">
                        {source.subtitle}
                      </p>
                    )
                  )}
                </div>
              </div>
            </div>
          )}

          {overlays}

          {cinema ? (
            <CinemaChrome visible={chromeVisible} low={low} channelList={channelPanelAvailable} onHold={holdControls} onVolumeDragChange={setVolumeDragging} />
          ) : (
            <div
              data-testid="overlay-chrome"
              // Only the bar's pane takes the pointer (Controls): the scrim above it lets it through.
              className="pointer-events-none absolute inset-x-0 bottom-0 z-20"
              // Resting the pointer on the bar (volume slider, time, a held scrub) keeps it up.
              onPointerEnter={() => setOnBar(true)}
              onPointerLeave={() => setOnBar(false)}
            >
              <Controls variant="overlay" visible={chromeVisible} compact={compact} short={shortPlayer} onMenuOpenChange={setMenuOpen} onVolumeDragChange={setVolumeDragging} />
            </div>
          )}

          {cinema && <PlayerPanels channelList={channelPanelAvailable} />}
          {menuAt && <VideoContextMenu at={menuAt} onClose={closeMenu} />}
        </>
      )}
    </div>
  );
}
