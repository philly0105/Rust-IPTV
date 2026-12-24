import { Maximize2, X } from 'lucide-react';
import { memo, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useInRouterContext, useLocation, useNavigate, useNavigationType } from 'react-router';
import { useShallow } from 'zustand/react/shallow';

import '../player.css';

import { pageLead } from '@/shell/arrowFlow';
import { PHONE_QUERY } from '@/shell/navigation';
import { usePlaying } from '@/shell/playing';
import { useMediaQuery } from '@/shell/useMediaQuery';
import { Button, IconButton } from '@/ui/Button';
import { focusableIn } from '@/ui/focus';
import { placePortals } from '@/ui/portal';
import { Tooltip } from '@/ui/Tooltip';

import { cn } from '../cn';
import { bindExternalEvents } from '../external';
import { bindPlaybackReport } from '../playbackReport';
import { bindRecovery } from '../reconnect';
import { useMediaStore } from '../media';
import { bindLiveProgramme } from '../nowNext';
import { bindRemote } from '../remote';
import { bindParentalGuard } from '../parentalGuard';
import { lockLandscapeForVideo, unlockOrientation } from '../fullscreen';
import { bindPressGuard, closePanel } from '../panel';
import { exitPip, usePipStore } from '../pip';
import { bindPlaying, pictureMoves } from '../playing';
import { expandPath, noteStageShown, setRehome, useHeroTarget, useStageTarget } from '../stage';
import { flushProgress, reportFullscreen, usePlayerStore, type PlayerState } from '../store';
import { usePlaybackShortcuts } from '../usePlaybackShortcuts';
import { bindSettingsEvents, usePlayerSettings } from '../useSettings';
import { bindWindowHistory, leaveFullWindow } from '../windowHistory';
import { RecordControl } from './Controls';
import { PlayerSurface } from './PlayerSurface';
import { SleepTimerHost, ZapAnnouncer } from './lazyParts';
import { StripArt, StripCover, StripPip, StripPlay, StripProgress, StripReadout, StripStation, StripUnmute, StripUpNext, StripVolume, StripWords } from './StripParts';
import { useZapBannerShown } from './zapHooks';

/** The surface follows the stores itself: a dock render (a move, the strip coming and going) passes it by. */
const MemoSurface = memo(PlayerSurface);

/** A phone held sideways: the window is wide but short, under a finger. */
export const LANDSCAPE_PHONE_QUERY = '(orientation: landscape) and (max-height: 500px) and (pointer: coarse)';
/**
 * The bottom strip's height (tokens.css `--strip`: lower on a low window, on a phone and in compact).
 * While the strip shows, `--player-bar-inset` on <html> holds it, and the shell's column gives up
 * that much room at its foot, so the strip never covers anything.
 */
export const PLAYER_BAR_HEIGHT = 'var(--strip)';
/** A finger moved this far before the strip follows it down (px), and this far closes it. */
const SWIPE_SLOP_PX = 8;
const SWIPE_CLOSE_PX = 32;

/**
 * Moves the player host node. A DOM move blurs whatever was focused inside it (the PiP or
 * expand button the user just pressed), so focus is put back on the same element afterwards.
 */
export function moveKeepingFocus(host: HTMLElement, target: Element): void {
  const active = document.activeElement;
  const had = active instanceof HTMLElement && host.contains(active) ? active : null;
  target.appendChild(host);
  if (had && document.activeElement !== had && had.isConnected) had.focus({ preventScroll: true });
}

/** The whole strip as a button, under its other buttons: a press anywhere opens the item's page. */
function ExpandButton({ label }: { label: string }) {
  const inRouter = useInRouterContext();
  return inRouter ? <RouterExpand label={label} /> : <ExpandBase label={label} onExpand={() => usePlayerStore.getState().toggleFullscreen()} />;
}

function RouterExpand({ label }: { label: string }) {
  const navigate = useNavigate();
  return (
    <ExpandBase
      label={label}
      onExpand={() => {
        const { source, zapContext } = usePlayerStore.getState();
        const path = expandPath(source, zapContext);
        if (path) navigate(path);
        else usePlayerStore.getState().toggleFullscreen();
      }}
    />
  );
}

function ExpandBase({ label, onExpand }: { label: string; onExpand(): void }) {
  return (
    <Tooltip content={label} describe={false}>
      {/* A press here may start a swipe down, so it reaches the strip (no stopPropagation). */}
      <button type="button" aria-label={label} onClick={onExpand} className="absolute inset-0 cursor-pointer -outline-offset-2" />
    </Tooltip>
  );
}

/** A page opened from over the full window (the command palette, a message's button) takes its place. */
function PageFollower() {
  const { pathname } = useLocation();
  const type = useNavigationType();
  const at = useRef(pathname);
  useEffect(() => {
    if (at.current === pathname) return;
    at.current = pathname;
    if (type === 'PUSH') void leaveFullWindow();
  }, [pathname, type]);
  return null;
}

/** The picture has a frame to show: before the first one, a hero keeps its still. */
const selectHasFrame = (s: PlayerState): boolean => s.status === 'playing' || s.status === 'paused';

/** The item as the dock places it (see `PlayerDock`): primitives, compared one by one. */
function selectDockItem(s: PlayerState): { present: boolean; isLive: boolean; hasRef: boolean } {
  const src = s.source;
  return { present: !!src, isLive: !!src?.isLive, hasRef: !!src?.ref };
}

/**
 * Rendered once by the shell. Owns one persistent host node for the player and moves it
 * (DOM move, no remount) into the mounted <PlayerStage />, into the hero of a page about the item
 * that plays (<HeroStage />, the picture alone), or into the strip along the window's bottom edge.
 * The strip is there whenever the picture is not in a stage: it holds the controls.
 * Also binds playback shortcuts, remote control, external-player events and unload flushes.
 * Memoized (performance audit SH-1): the shell's own re-renders pass it by.
 */
export const PlayerDock = memo(function PlayerDock() {
  const { t } = useTranslation('player');
  // What the dock itself places and offers, not the item: a zap's placeholder (a new title over the
  // same stream) re-rendered the dock and the whole surface under it. The strip's words follow the
  // item on their own (StripParts).
  const source = usePlayerStore(useShallow(selectDockItem));
  const mode = usePlayerStore((s) => s.mode);
  const dock = usePlayerStore((s) => s.dock);
  const isFullscreen = usePlayerStore((s) => s.isFullscreen);
  const isWindowFilled = usePlayerStore((s) => s.isWindowFilled);
  const zapContext = usePlayerStore((s) => s.zapContext);
  const pip = usePipStore((s) => s.active);
  /** The browser shows the host full screen: a little later than `isFullscreen` says so, and a little longer. */
  const [onScreen, setOnScreen] = useState(false);
  const settings = usePlayerSettings();
  const stageTarget = useStageTarget();
  const heroTarget = useHeroTarget();
  const movable = usePlayerStore(pictureMoves);
  const hasFrame = usePlayerStore(selectHasFrame);
  const [host] = useState(() => {
    const el = document.createElement('div');
    el.dataset['playerHost'] = '';
    el.className = 'absolute inset-0 z-10 bg-black';
    return el;
  });
  const miniSlotRef = useRef<HTMLDivElement>(null);
  const pipSlotRef = useRef<HTMLDivElement>(null);
  const windowSlotRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);

  const visible = source.present && mode !== 'external';
  const inStage = visible && dock === 'stage' && !!stageTarget;
  const inMini = visible && !inStage && !isWindowFilled && dock !== 'hidden';
  // Away from its page the player is a strip along the bottom edge with a place of its own, never a
  // window over the page. On a phone it sits above the tab bar, with the two controls a thumb needs.
  const phone = useMediaQuery(PHONE_QUERY);
  // A zap from the strip: its words gain the channel's number (no banner over the small picture,
  // which would repeat the name).
  const zapping = useZapBannerShown();
  const channelPanelAvailable = source.isLive && (settings?.fullscreenChannelPanel ?? true) && (!!zapContext || source.hasRef);

  usePlaybackShortcuts({ channelPanelAvailable });
  // Subtitle look (C6): player.css reads these variables in `video::cue`. The mapping loads
  // on its own, outside the entry chunk; until then `video::cue` uses its fallbacks.
  useEffect(() => {
    if (!settings) return;
    let live = true;
    void import('../subtitles/style').then(({ cueCssVars, styleFromSettings }) => {
      if (!live) return;
      for (const [name, value] of Object.entries(cueCssVars(styleFromSettings(settings)))) host.style.setProperty(name, value);
    });
    return () => {
      live = false;
    };
  }, [host, settings]);

  // One-time global bindings.
  useEffect(() => {
    bindSettingsEvents();
    bindExternalEvents();
    return bindRemote();
  }, []);

  // failover: smart reconnect and live failover follow the player from here.
  useEffect(() => bindRecovery(), []);
  // downloads: the core leaves playback the connections its account allows.
  useEffect(() => bindPlaybackReport(), []);
  // A live channel's subtitle follows what airs (title bar, system media controls).
  useEffect(() => bindLiveProgramme(), []);
  // Parental controls locking again re-check what plays (Ask: PIN prompt; Hide: stop).
  useEffect(() => bindParentalGuard(), []);

  useEffect(() => {
    const onHide = (): void => {
      if (document.visibilityState === 'hidden') flushProgress();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, []);

  // The pages follow what plays without loading the player (usePlaying).
  useEffect(() => bindPlaying(), []);
  // Back closes the full window before it leaves the page.
  useEffect(() => bindWindowHistory(), []);
  // The second click of a double click on Full window is not one on what came up there.
  useEffect(() => bindPressGuard(), []);

  // Synchronous move out of a stage or a hero that is about to unmount.
  useEffect(() => {
    setRehome((removed, next) => {
      if (host.parentNode !== removed) return;
      const target = next ?? miniSlotRef.current;
      if (target) moveKeepingFocus(host, target);
    });
    return () => setRehome(null);
  }, [host]);

  // Place the host node: the picture-in-picture layer wins over the window's own, a stage, a hero and the strip.
  const inPip = pip && visible;
  // The browser ends full screen when its element moves in the page, and every slot of a page can go
  // while it lasts (a zap draws the top of Live anew). The window's layer never does: the host is there
  // before full screen begins, and until the browser says that it has ended.
  const inWindow = visible && !inPip && (isWindowFilled || isFullscreen || onScreen);
  const inHero = inMini && !inPip && !inWindow && movable && !!heroTarget;
  useLayoutEffect(() => {
    const target = inPip ? pipSlotRef.current : inWindow ? windowSlotRef.current : inStage ? stageTarget : inHero ? heroTarget : miniSlotRef.current;
    if (target && host.parentNode !== target) moveKeepingFocus(host, target);
  }, [inPip, inWindow, inStage, inHero, stageTarget, heroTarget, host]);
  // Toasts, menus and dialogs are drawn in the window's layer while it shows, and move out as it goes.
  useLayoutEffect(() => placePortals(), [inWindow]);
  // The hero's still goes once the picture has a frame, and stays away while it buffers.
  const hadFrame = useRef(false);
  useLayoutEffect(() => {
    hadFrame.current = inHero && (hadFrame.current || hasFrame);
    if (usePlaying.getState().inHero !== hadFrame.current) usePlaying.setState({ inHero: hadFrame.current });
  }, [inHero, hasFrame]);
  // The player covers the page, but the page stayed in the Tab order and kept the keys: focus left
  // on a channel row moved an unseen cursor with the arrows, and Enter tuned what it reached. While
  // the player has the window or the screen the page under it is inert and the player holds focus; when
  // it ends, focus goes back where it was. Dialogs and menus portal out of the shell, so they still work.
  useEffect(() => {
    const layer = windowSlotRef.current;
    const shell = layer?.parentElement;
    if (!inWindow || !layer || !shell) return;
    const before = document.activeElement;
    const made: HTMLElement[] = [];
    for (const el of Array.from(shell.children)) {
      if (el === layer || !(el instanceof HTMLElement) || el.inert || el.hidden) continue;
      el.inert = true;
      made.push(el);
    }
    if (!(before instanceof Node) || !host.contains(before)) host.querySelector<HTMLElement>('[data-player-focus]')?.focus({ preventScroll: true });
    // Tab wraps inside the player: past its last control it went to the browser (the address bar)
    // before it came round, one press with no focus ring anywhere.
    const wrapTab = (e: KeyboardEvent): void => {
      if (e.key !== 'Tab' || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const stops = focusableIn(host);
      const first = stops[0];
      const last = stops[stops.length - 1];
      if (!first || !last) return;
      const at = document.activeElement;
      if (e.shiftKey ? at === first || at === host.querySelector('[data-player-focus]') : at === last) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    };
    host.addEventListener('keydown', wrapTab);
    return () => {
      host.removeEventListener('keydown', wrapTab);
      for (const el of made) el.inert = false;
      const now = document.activeElement;
      if (now && now !== document.body && !host.contains(now)) return;
      // What opened it may be gone: a change of channel draws the top of Live anew. Then the page's
      // main button takes the focus, or the strip, so a remote control has somewhere to go on from.
      const from = before instanceof HTMLElement && before.isConnected && !host.contains(before) ? before : pageLead();
      (from ?? document.querySelector<HTMLElement>('[data-player-mini] button'))?.focus({ preventScroll: true });
    };
  }, [inWindow, host]);
  // Full screen with the focus nowhere (its control went): the player takes it.
  useEffect(() => {
    if (!isFullscreen) return;
    const now = document.activeElement;
    if (!now || !host.contains(now)) host.querySelector<HTMLElement>('[data-player-focus]')?.focus({ preventScroll: true });
  }, [isFullscreen, host]);

  // A phone turned sideways asks for a bigger picture: a video playing on the page, in its hero or a
  // stage, takes the window, and turning it back gives the page back. That is the turn's doing alone:
  // the page is the user's again as soon as they leave the full window, however the picture came to
  // fill it, and one they open with the phone sideways already stays. Nothing playing, nothing changes.
  const landscapePhone = useMediaQuery(LANDSCAPE_PHONE_QUERY);
  const playingVideo = usePlayerStore((s) => s.status === 'playing' && (s.mode === 'inline' || s.mode === 'embedded-mpv'));
  const onPage = inStage || inHero;
  /** It was on the page when the phone turned, and waits to play there. */
  const turned = useRef(false);
  /** It has the window from a turn. */
  const byTurn = useRef(false);
  useEffect(() => {
    turned.current = landscapePhone && onPage;
    if (landscapePhone) return;
    const { isWindowFilled: filled, toggleWindowFill } = usePlayerStore.getState();
    if (byTurn.current && filled) toggleWindowFill();
    byTurn.current = false;
  }, [landscapePhone]);
  useEffect(() => {
    if (inWindow || inPip || !onPage) turned.current = false;
    if (!inWindow) byTurn.current = false;
    if (!turned.current || !playingVideo) return;
    turned.current = false;
    byTurn.current = true;
    usePlayerStore.getState().toggleWindowFill();
  }, [landscapePhone, playingVideo, onPage, inWindow, inPip]);

  // The page showing this stream in its stage: Expand comes back to it for a stream with no page of its own.
  // Followed from the store, so a new stream (each zap) does not re-render the dock.
  useLayoutEffect(() => {
    if (!inStage) return;
    const note = (url: string | undefined): void => {
      if (url) noteStageShown(url);
    };
    note(usePlayerStore.getState().source?.url);
    return usePlayerStore.subscribe((s, prev) => {
      if (s.source?.url !== prev.source?.url) note(s.source?.url);
    });
  }, [inStage, stageTarget]);

  // Nothing left to show in the small window: give the app its window back.
  useEffect(() => {
    if (pip && !visible) void exitPip();
  }, [pip, visible]);

  useEffect(
    () => () => {
      host.remove();
    },
    [host],
  );

  // Store fullscreen flag <-> DOM fullscreen of the host (which outlives engine remounts).
  useEffect(() => {
    if (isFullscreen && document.fullscreenElement !== host) {
      host.requestFullscreen?.().then(
        () => lockLandscapeForVideo(usePlayerStore.getState().mode),
        () => reportFullscreen(false),
      );
    } else if (!isFullscreen && document.fullscreenElement === host) {
      void document.exitFullscreen().catch(() => undefined);
    }
  }, [isFullscreen, host]);
  useEffect(() => {
    const on = (): void => {
      const fs = document.fullscreenElement === host;
      setOnScreen(fs);
      reportFullscreen(fs);
      if (!fs) {
        closePanel();
        unlockOrientation();
      }
    };
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, [host]);

  // The strip's height, for the shell to keep the page's end clear of it.
  useLayoutEffect(() => {
    const html = document.documentElement;
    html.style.setProperty('--player-bar-inset', inMini ? PLAYER_BAR_HEIGHT : '0px');
    return () => {
      html.style.removeProperty('--player-bar-inset');
    };
  }, [inMini]);

  /**
   * Swiping the strip down on a phone closes the player, as on a phone's own media bars. The strip follows
   * the finger (written to its style, so the dock does not re-render per move) and springs back
   * when let go early. A press that turned into a swipe is no tap: the pointer is captured, so
   * the click lands on the strip and not on Expand under the finger.
   */
  const swipe = useRef<{ id: number; y: number; dy: number; moving: boolean } | null>(null);
  const setSwipeOffset = (dy: number): void => {
    const el = stripRef.current;
    if (!el) return;
    el.style.transform = dy ? `translateY(${dy}px)` : '';
    el.style.opacity = dy ? String(Math.max(0.3, 1 - dy / (2 * el.offsetHeight))) : '';
    el.style.transition = dy ? 'none' : '';
  };
  const onSwipeStart = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!phone || e.button !== 0) return;
    swipe.current = { id: e.pointerId, y: e.clientY, dy: 0, moving: false };
  };
  const onSwipeMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const sw = swipe.current;
    if (!sw || sw.id !== e.pointerId) return;
    sw.dy = Math.max(0, e.clientY - sw.y);
    if (!sw.moving && sw.dy > SWIPE_SLOP_PX) {
      sw.moving = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    if (sw.moving) setSwipeOffset(sw.dy);
  };
  const onSwipeEnd = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const sw = swipe.current;
    if (!sw || sw.id !== e.pointerId) return;
    swipe.current = null;
    if (!sw.moving) return;
    setSwipeOffset(0);
    if (e.type === 'pointerup' && sw.dy >= SWIPE_CLOSE_PX) usePlayerStore.getState().stop();
  };

  const isRadio = mode === 'radio';
  /** The picture alone, for as long as it sits in the strip: fullscreen from there has its full controls. */
  const thumb = inMini && !isFullscreen && !inPip;
  const upNext = useMediaStore((s) => !!s.upNext);
  const recording = useMediaStore((s) => !!s.mpv?.recording);
  const inRouter = useInRouterContext();

  return (
    <>
      {inRouter && <PageFollower />}
      {createPortal(
        <>
          <MemoSurface compact={thumb} thumb={thumb} channelPanelAvailable={channelPanelAvailable} />
          {/* In the host, which moves with the player: outside it, Fill window's inert page would silence it. */}
          <ZapAnnouncer />
        </>,
        host,
      )}
      {/* Sleep timer (C5): the one-minute warning toast. */}
      <SleepTimerHost />
      <div
        ref={stripRef}
        role="region"
        aria-label={t('nowPlaying')}
        // Toasts lift above the strip instead of covering its controls (ui/Toast.tsx).
        data-toast-avoid=""
        // Focus in here gives Space, the arrows and Page Up/Down to the player (playerOwnsPageKeys).
        data-player-mini=""
        data-layout={phone ? 'phone' : 'strip'}
        hidden={!inMini}
        className={cn(
          // z-[35]: over the page and its own raised bits (z-30 at most), under what a page opens
          // over itself, its scrims (z-40) and its menus, drawers and sheets (z-50), so a context
          // menu or the guide's programme sheet is never hidden behind the strip and a scrim dims it
          // with the page. The kit's portaled menus, dialogs, tooltips and toasts are higher still.
          'fixed inset-x-0 z-[35] flex items-center border-t border-divider bg-deep room-wash select-none',
          // touch-none: a finger on a phone's strip swipes it, it does not pan the page.
          phone ? 'touch-none gap-3 ps-2 pe-1 motion-safe:transition-[transform,opacity,background-color] motion-safe:duration-(--duration-fast)' : 'gap-4 px-(--page-gutter)',
          inMini && 'motion-safe:animate-sheet-in',
        )}
        // Right on the shell's bottom inset (a phone's tab bar).
        style={{ bottom: 'var(--shell-bottom-inset, 0px)', height: PLAYER_BAR_HEIGHT }}
        onPointerDown={onSwipeStart}
        onPointerMove={onSwipeMove}
        onPointerUp={onSwipeEnd}
        onPointerCancel={onSwipeEnd}
      >
        {/* The host's slot: the same element at every width, so a rotation never takes the player out of the page. */}
        <div
          ref={miniSlotRef}
          // A 16:9 picture (a station's square art). isolate: the host's z-index stays inside, under Expand.
          className={cn('relative isolate h-[calc(100%-0.875rem)] shrink-0 overflow-hidden rounded-md bg-black', isRadio ? 'aspect-square' : 'aspect-video')}
        >
          {/* The picture is in the page's hero, or there is none yet: the slot shows what the item is instead of a black box. */}
          {inHero ? <StripArt /> : inMini && <StripCover />}
        </div>
        {inMini && (
          <>
            <ExpandButton label={t('expand')} />
            <StripProgress seek={!phone} />
            {upNext ? (
              <StripUpNext narrow={phone} />
            ) : (
              <>
                <div className={cn('min-w-0', phone ? 'flex-1' : 'max-w-[34rem]')}>
                  <StripWords zapping={zapping} />
                </div>
                {!phone && <StripReadout />}
                <div className={cn('relative flex shrink-0 items-center', !phone && 'ms-auto gap-1')}>
                  <StripUnmute />
                  {!phone && isRadio && source.hasRef && <StripStation dir="up" />}
                  <StripPlay />
                  {!phone && isRadio && source.hasRef && <StripStation dir="down" />}
                  {!phone && (
                    <>
                      <StripVolume />
                      {recording && <RecordControl />}
                      <StripPip />
                      {!isRadio && (
                        <Button size="sm" icon={<Maximize2 size={16} aria-hidden />} onClick={() => usePlayerStore.getState().toggleWindowFill()} className="mx-1">
                          {t('windowFill')}
                        </Button>
                      )}
                    </>
                  )}
                  <IconButton label={t('close')} icon={<X size={20} aria-hidden />} onClick={() => usePlayerStore.getState().stop()} />
                </div>
              </>
            )}
          </>
        )}
      </div>
      {/* Picture-in-picture: the player covers the whole (shrunken, borderless) window. */}
      <div ref={pipSlotRef} data-pip-layer="" hidden={!inPip} className="fixed inset-0 z-[2147483000] bg-black" />
      {/* The full window stays inside the app's own; menus and dialogs can still appear over it. Full screen is shown from here too. */}
      <div ref={windowSlotRef} data-player-window-layer="" hidden={!inWindow} className="fixed inset-0 z-[45] bg-black" />
    </>
  );
});
