import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Outlet, useLocation, useNavigate, useNavigationType } from 'react-router';

import type { Settings } from '@/api/types';
import { isDesktop } from '@/api/transport';
import { rememberStreamingEntry, STREAMING_PATH } from '@/features/streaming/nav';
import { leaveBareWindowFullscreen } from '@/api/window';
import { ChannelEditDialogHost } from '@/features/channeledit/DialogHost';
import { ListsDialogHost } from '@/features/lists/host';
import { registerGateHost } from '@/features/parental/gate';
import { useParentalEvents } from '@/features/parental/status';
import '@/i18n';
import { focusToasts, ToastViewport } from '@/ui';
import { isTypingTarget } from '@/ui/focus';

import { arrowMove, enterPage, skipToContent } from './arrowFlow';
import { ConnectionBanner, ConnectionWatcher } from './connection';
import { ContextPanel } from './ContextPanel';
import { useLanguageSync, useLastRoutePersistence, useShellEvents, useWindowStatePersistence } from './effects';
import { focusSearchWhenReady, SEARCH_FIELD } from './focusSearch';
import { PHONE_QUERY, rememberRouteSource } from './navigation';
import { DocumentTitle, PageHead } from './PageHead';
import { SecureContextNotice } from './SecureContextNotice';
import { useOutletScrollMemory } from './scrollMemory';
import { bufferPaletteKeys } from './paletteKeys';
import { EVENTS_KEY, noteRestoring } from './pageSleep';
import { modalOpen, pageCovered, PageKeys, useShortcut, type ShortcutOptions } from './shortcuts';
import { PLAYER_PREFETCH_DELAY_MS, scheduleIdleLoad, schedulePlayerLoad } from './idleLoad';
import { ShellSkeleton } from './ShellSkeleton';
import { useShellStore, type ShellStore } from './store';
import { useStreamingNav } from './streamingNav';
import { ThemeSync, useTheme } from './theme';
import { useMediaQuery } from './useMediaQuery';
import { useSettings, useSettingsValue } from './useSettings';
import { SHELL_BOTTOM_INSET, TabBar } from './TabBar';
import { BarAsideButton, PhoneBar, TopBar } from './TopBar';

// player: the dock and the external-playback footer carry the whole playback UI (surfaces,
// controls, engines, the store), about a third of the app's code, in their own chunk, out of the
// entry. The shell renders only once the router has loaded
// the first route's chunks, and the player request waits for that and then for the browser's
// first idle moment, so it never competes with the page being opened. It starts at once when
// there is playback to restore, and on the first pointer or key press (the start of any play
// intent; a page that plays imports the player itself, so by then the chunk is usually in).
type PlayerModule = typeof import('@/features/player');
let loadedPlayer: PlayerModule | null = null;
let playerModule: Promise<PlayerModule> | null = null;

function loadPlayerModule(): Promise<PlayerModule> {
  playerModule ??= import('@/features/player').then((m) => (loadedPlayer = m));
  return playerModule;
}

export { PLAYER_IDLE_TIMEOUT_MS, PLAYER_PREFETCH_DELAY_MS, PLAYER_SCROLL_QUIET_MS, scheduleIdleLoad, schedulePlayerLoad } from './idleLoad';
export { ShellSkeleton } from './ShellSkeleton';

/** The player's resume record in sessionStorage (RESUME_KEY in features/player/store.ts). */
export const PLAYER_RESUME_KEY = 'player.resume';

function playbackToRestore(): boolean {
  try {
    // The second: a film in a separate player, whose footer a page opened again shows (features/player/external.ts).
    // The third: events that woke this page, most of them for the player.
    return [PLAYER_RESUME_KEY, 'player.external', EVENTS_KEY].some((key) => sessionStorage.getItem(key) !== null);
  } catch {
    return false;
  }
}

/** The player module once loaded (on the first render when an earlier shell already loaded it). */
function usePlayerModule(): PlayerModule | null {
  const [player, setPlayer] = useState(loadedPlayer);
  useEffect(() => {
    if (player) return;
    let live = true;
    const cancel = schedulePlayerLoad(
      () => {
        // A failed chunk load leaves the shell usable without the dock, like a missing engine.
        void loadPlayerModule()
          .then((m) => {
            if (live) setPlayer(m);
          })
          .catch(() => {});
      },
      playerModule !== null || playbackToRestore(),
      window,
      PLAYER_PREFETCH_DELAY_MS,
    );
    return () => {
      live = false;
      cancel();
    };
  }, [player]);
  return player;
}

/**
 * Run 2 C7: counts watch time from the player store for as long as the shell is mounted. The
 * reporter loads with the player store in a lazy chunk instead of pulling it into the main one,
 * and starts with the player module (`enabled`); it reads the store's state when it starts.
 */
function useWatchStats(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    let stop: (() => void) | null = null;
    void import('@/features/stats/reporter')
      .then((m) => {
        if (live) stop = m.startWatchStatsReporter();
      })
      .catch(() => {});
    return () => {
      live = false;
      stop?.();
    };
  }, [enabled]);
}

// recording: renders nothing; split out so the recording hooks and schedule logic stay out of the main chunk.
const RecordingWatcher = lazy(() => import('@/features/recording/components/RecordingWatcher').then((m) => ({ default: m.RecordingWatcher })));
// parental: the PIN dialogs (C2) load with the shell, outside the main chunk.
const ParentalGateHost = lazy(() => import('@/features/parental/GateHost').then((m) => ({ default: m.ParentalGateHost })));
// The palette and the `?` overlay only show on demand, from their own chunks (outside the main
// one). Each mounts on its first open (`OnFirstOpen`) and its chunk loads ahead on the player's
// schedule, so neither competes with the first page.
const loadCommandPalette = () => import('./CommandPalette');
const loadShortcutOverlay = () => import('./ShortcutOverlay');
const CommandPalette = lazy(() => loadCommandPalette().then((m) => ({ default: m.CommandPalette })));
const ShortcutOverlay = lazy(() => loadShortcutOverlay().then((m) => ({ default: m.ShortcutOverlay })));
const selectPaletteOpen = (s: ShellStore) => s.paletteOpen;
const selectHelpOpen = (s: ShellStore) => s.helpOpen;

/**
 * Renders `children` from the first time `isOpen` reads true from the shell store, and keeps them mounted after that, so a
 * closing animation and the palette's own reset on the next open still run. Before, the command
 * palette mounted closed with the shell: on a cold start its chunk (with cmdk) downloaded among
 * Home's chunks, and its render built every command, about 100 ms of a 4x-throttled cold boot
 * spent on a palette nobody had opened. `preload` starts the chunk download when the first route
 * has had the browser to itself for a while (`schedulePlayerLoad`), or at the first key or
 * pointer press, so the first open usually finds it loaded.
 */
export function OnFirstOpen({ isOpen, preload, children }: { isOpen: (s: ShellStore) => boolean; preload: () => Promise<unknown>; children: ReactNode }) {
  // Read here, not in ShellLayout: opening the palette re-renders this leaf, not the shell.
  const opened = useShellStore(isOpen);
  const [mounted, setMounted] = useState(opened);
  if (opened && !mounted) setMounted(true);
  useEffect(() => {
    if (mounted) return;
    return scheduleIdleLoad(() => void preload().catch(() => undefined));
  }, [mounted, preload]);
  return mounted ? <Suspense fallback={null}>{children}</Suspense> : null;
}
// Run 3 C7: the first-run tour and What's new. The host (decision, store) loads right after the
// shell; the overlays and release notes are its own lazy chunks. Imported from `host`, not the
// barrel, so RELEASE_NOTES and its icons stay out of this chunk.
const OnboardingHost = lazy(() => import('@/features/onboarding/host').then((m) => ({ default: m.OnboardingHost })));

let playbackRestored = false;

/**
 * F11 (L2-desktop-8). With a source in the dock it is the player's fullscreen, as `f` is.
 * Otherwise it fills the screen with the whole app: element fullscreen on the page, which the
 * desktop window follows (bindWindowFullscreen in main.tsx), so the key works on the desktop,
 * where WebView2 has no F11 of its own, and in the browser alike. Exported for tests.
 */
export function toggleFullscreenKey(): void {
  const player = loadedPlayer?.usePlayerStore?.getState();
  if (player?.source && player.mode !== 'external') {
    player.toggleFullscreen();
    return;
  }
  if (document.fullscreenElement) {
    void document.exitFullscreen?.()?.catch(() => undefined);
    return;
  }
  const enter = () => void document.documentElement.requestFullscreen?.()?.catch(() => undefined);
  // A desktop window that opened fullscreen (settings.windowStart) has no page fullscreen to leave:
  // F11 takes the window itself out.
  if (isDesktop) void leaveBareWindowFullscreen().then((left) => left || enter());
  else enter();
}

/**
 * Ctrl+F and Ctrl+R leave the page, which would throw away a dialog's or a field's typed text
 * (the Add source URL and credentials): there they claim the key, so the browser neither
 * reloads nor opens its find bar, and do nothing. From the command palette they still run.
 */
function navigationKeyBlocked(e: KeyboardEvent): boolean {
  if (useShellStore.getState().paletteOpen) return false;
  return modalOpen() || isTypingTarget(e.target);
}

function GlobalShortcuts() {
  const { t } = useTranslation('shell');
  const navigate = useNavigate();
  const area = 'Global';
  const { toggle: toggleTheme } = useTheme();

  useShortcut(
    'mod+k',
    () => {
      const s = useShellStore.getState();
      // Inside the palette it closes it; over another dialog it does not open.
      if (!s.paletteOpen && modalOpen()) return;
      // What is typed right after the press belongs in the palette's field, on its first open too.
      if (!s.paletteOpen) bufferPaletteKeys();
      s.setPaletteOpen(!s.paletteOpen);
    },
    { description: t('scPalette'), area, allowInInput: true, allowInModal: true },
  );
  // Ctrl+F and "/" mean one thing everywhere: this page's search field (its head's, or one the
  // page marks with data-page-search, as Live TV and a category grid do), else the Search page.
  const search = () => {
    const field = document.querySelector<HTMLInputElement>(SEARCH_FIELD);
    if (field) {
      field.focus();
      field.select();
      return;
    }
    navigate('/search');
    focusSearchWhenReady();
  };
  const searchThisPage = (e: KeyboardEvent) => {
    e.preventDefault();
    useShellStore.getState().setPaletteOpen(false);
    // Under the player's full window the field is out of reach: the page comes back first, as with
    // the Search over the picture.
    if (pageCovered()) void loadPlayerModule().then((m) => m.leaveFullWindow()).then(search);
    else search();
  };
  useShortcut(
    'mod+f',
    (e) => {
      if (navigationKeyBlocked(e)) return;
      searchThisPage(e);
    },
    { description: t('scSearch'), area, allowInInput: true, allowInModal: true },
  );
  // Typed in a field, "/" is text; the registry leaves it to the field.
  useShortcut('/', searchThisPage, { description: t('scSearch'), area });
  // Desktop only: the app window has no reload, so Ctrl+R is free there. In a browser it is the
  // reload key, and claiming it sent a user refreshing a stuck page to Recently watched instead
  // (SH-ctrl-r-browser); there the palette and Library lead to it.
  useShortcut(
    'mod+r',
    (e) => {
      if (navigationKeyBlocked(e)) return;
      useShellStore.getState().setPaletteOpen(false);
      navigate('/recent');
    },
    { description: t('scRecent'), area, allowInInput: true, allowInModal: true, enabled: isDesktop },
  );
  useShortcut(
    '?',
    () => {
      const s = useShellStore.getState();
      s.setHelpOpen(!s.helpOpen);
    },
    { description: t('scHelp'), area },
  );
  useShortcut(
    'mod+shift+l',
    () => toggleTheme(),
    { description: t('scTheme'), area, allowInInput: true, allowInModal: true },
  );
  useShortcut('f8', () => focusToasts(), { description: t('scNotifications'), area, allowInInput: true });
  // Open Streaming, only while the bar shows it (the rule lives in useStreamingNav).
  const streamingShown = useStreamingNav().visible;
  useShortcut(
    'alt+shift+s',
    () => {
      if (modalOpen()) return;
      navigate(STREAMING_PATH);
    },
    { description: t('scStreaming'), area, enabled: streamingShown },
  );
  // The arrows move around the page, unless something on it wants them (arrowFlow.ts). Not in a
  // streaming service's look, which has its own keys.
  const arrows = useShellStore((s) => s.takeover === null);
  const move = useRef<(() => void) | null>(null);
  const flow: ShortcutOptions = {
    description: t('scMove'),
    area: 'Navigation',
    enabled: arrows,
    global: true,
    priority: -1,
    when: (e) => {
      move.current = modalOpen() ? null : arrowMove(e);
      return move.current !== null;
    },
  };
  const flowTo = () => move.current?.();
  useShortcut('arrowup', flowTo, flow);
  useShortcut('arrowdown', flowTo, flow);
  useShortcut('arrowleft', flowTo, flow);
  useShortcut('arrowright', flowTo, flow);
  useShortcut('f11', toggleFullscreenKey, { description: t('scFullscreen'), area, allowInInput: true, allowInModal: true });
  useShortcut(
    'escape',
    () => {
      const s = useShellStore.getState();
      if (s.paletteOpen) return s.setPaletteOpen(false);
      if (s.helpOpen) return s.setHelpOpen(false);
      if (s.panelOpen) return s.setPanelOpen(false);
      // Focus goes back to the Menu button that opened it (BarAsideButton).
      if (s.navPeek) return s.setNavPeek(false);
      // Leaves a search or text field; a focused link, card or button keeps focus (and the Tab position).
      const active = document.activeElement;
      if (active instanceof HTMLElement && isTextEntry(active)) active.blur();
    },
    { description: t('scEscape'), area, allowInInput: true },
  );
  return null;
}

export { skipToContent } from './arrowFlow';

const NON_TEXT_INPUTS = new Set(['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'color', 'file', 'image']);

/** A field that takes typed text: Escape leaves it. */
export function isTextEntry(el: HTMLElement): boolean {
  if (el instanceof HTMLInputElement) return !NON_TEXT_INPUTS.has(el.type);
  return el instanceof HTMLTextAreaElement || el.isContentEditable === true;
}

/**
 * Navigation side effects of the shell: overlays that belong to the page being left (the
 * palette, the `?` overlay, the context drawer) close when the location changes, Back or
 * Forward included, and the outlet keeps its scroll position and focus per history entry.
 */
function ShellNavigationEffects() {
  const { key, pathname, search } = useLocation();
  const last = useRef(key);
  // Live, Movies and Series in the bars and the palette open the source the user last opened.
  useEffect(() => {
    rememberRouteSource(pathname);
  }, [pathname]);
  // The Streaming page's Exit and Escape lead back to the last page outside it (paths under
  // /streaming are ignored there). Not `/`: it only redirects to the startup screen, and a cold
  // start passes through it on the way to a deep link.
  useEffect(() => {
    if (pathname !== '/') rememberStreamingEntry(pathname + search);
  }, [pathname, search]);
  useEffect(() => {
    if (last.current === key) return;
    last.current = key;
    const s = useShellStore.getState();
    if (s.paletteOpen) s.setPaletteOpen(false);
    if (s.helpOpen) s.setHelpOpen(false);
    if (s.panelOpen) s.setPanelOpen(false);
    if (s.navPeek) s.setNavPeek(false);
  }, [key]);
  useOutletScrollMemory();
  useMainFocusRescue();
  return null;
}

/**
 * When the focused control inside the page goes away (Try again swaps an error for a skeleton,
 * a dismissed card unmounts), focus would fall to <body>, where Tab starts over from the skip
 * link. It moves to the page's main region instead, in this one place for every page.
 */
function useMainFocusRescue() {
  useEffect(() => {
    const main = document.getElementById('main');
    if (!main) return;
    let held: Element | null = null;
    const observer = new MutationObserver(() => {
      if (!held || held.isConnected) return;
      held = null;
      observer.disconnect();
      const active = document.activeElement;
      if (!active || active === document.body) main.focus({ preventScroll: true });
    });
    const onFocusIn = (e: FocusEvent) => {
      held = e.target as Element;
      observer.observe(main, { childList: true, subtree: true });
    };
    const onFocusOut = (e: FocusEvent) => {
      // Focus moved on to something else (a dialog, the bar): nothing to rescue.
      if (e.relatedTarget && !main.contains(e.relatedTarget as Node)) {
        held = null;
        observer.disconnect();
      }
    };
    main.addEventListener('focusin', onFocusIn);
    main.addEventListener('focusout', onFocusOut);
    return () => {
      observer.disconnect();
      main.removeEventListener('focusin', onFocusIn);
      main.removeEventListener('focusout', onFocusOut);
    };
  }, []);
}

/** How long after a new page opens the announcer names it: its header is set by then. */
export const ROUTE_ANNOUNCE_DELAY_MS = 400;

/**
 * Names the page that opened, for screen readers: a page change by a link, the palette or a key
 * changes only document.title, which they do not read, and focus rightly stays where it was (the
 * link in the bar). A polite live region gets the page's title (the header's, as the window shows it)
 * a moment after each new pathname; not on the first load, not for a query-only change, and not
 * on Back or Forward, where focus goes back to where it was on that page and says enough.
 */
function RouteAnnouncer() {
  const { pathname } = useLocation();
  const navigationType = useNavigationType();
  const popRef = useRef(false);
  popRef.current = navigationType === 'POP';
  const last = useRef(pathname);
  const [text, setText] = useState('');
  useEffect(() => {
    if (last.current === pathname) return;
    last.current = pathname;
    setText('');
    if (popRef.current) return;
    let unsubscribe: (() => void) | undefined;
    const announce = (): boolean => {
      const header = useShellStore.getState().header;
      const title = header?.documentTitle || header?.title;
      if (title) setText(title);
      return !!title;
    };
    // A page that names itself late (its title waits for data) is named when it does.
    const timer = window.setTimeout(() => {
      if (!announce()) unsubscribe = useShellStore.subscribe(() => announce() && unsubscribe?.());
    }, ROUTE_ANNOUNCE_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      unsubscribe?.();
    };
  }, [pathname]);
  return (
    <p className="sr-only" aria-live="polite" aria-atomic="true" data-route-announcer="">
      {text}
    </p>
  );
}

// SH-1 (performance audit): the shell's router and settings readers live in these leaves. The
// router hands every route a new context on each navigation, and `useNavigate`/`useLocation` in
// ShellLayout re-rendered it, and everything under it (dock, controls, bars), on each
// navigation, each typed `?q=` and each `lastRoute` save. ShellLayout reads only the language.

/** Wires app events to the cache, toasts and navigation (useShellEvents). Renders nothing. */
function ShellEvents() {
  useShellEvents();
  return null;
}

/** Saves the current screen as settings.lastRoute (useLastRoutePersistence). Renders nothing. */
function LastRoutePersistence() {
  const settings = useSettings();
  useLastRoutePersistence(settings.isSuccess, settings.data?.lastRoute);
  return null;
}

/** ThemeSync fed from settings, so a settings write re-renders this leaf only. */
function SettingsThemeSync() {
  const settings = useSettings();
  return <ThemeSync settingsTheme={settings.data?.theme} appearance={settings.data} />;
}

const selectLanguage = (s: Settings) => s.language;

/**
 * While the phone tab bar shows, --shell-bottom-inset on <html> holds its height (safe area
 * included), so overlays fixed to the bottom of the window (the mini player, toasts) can lift
 * above it; 0px otherwise. On <html>, not the shell's root, because those overlays portal to
 * <body>.
 */
function useShellBottomInset(tabBar: boolean): void {
  useLayoutEffect(() => {
    const html = document.documentElement;
    html.style.setProperty('--shell-bottom-inset', tabBar ? SHELL_BOTTOM_INSET : '0px');
    return () => {
      html.style.removeProperty('--shell-bottom-inset');
    };
  }, [tabBar]);
}

/** The page keeps no room for the bar while it steps aside; only a phone's status bar stays clear. */
const NO_BAR = { '--top-bar': 'env(safe-area-inset-top, 0px)' } as CSSProperties;

/**
 * Layout route (C7): the floating bar of places (on a phone a bar with the title, and the tabs at
 * the foot), the offline strip, the page with its head, the context panel, the player's strip and
 * dock, and the external playback footer, plus palette, shortcut overlay, and toasts.
 *
 * The page's scroller, <main>, has the whole window: the bar floats over it, and the page starts
 * --top-bar down (its padding). A picture at the top of a page goes up behind the bar.
 */
export function ShellLayout() {
  const { t } = useTranslation('shell');
  const language = useSettingsValue(selectLanguage);
  const wide = useMediaQuery('(min-width: 1440px)');
  // Below sm the places are in a tab bar at the foot (CB-PHONE-NAV).
  const phone = useMediaQuery(PHONE_QUERY);
  // A page that takes the whole window (Multi-view on a phone held sideways, Live TV on a phone
  // while a channel plays); a floating Menu button opens the bar over it.
  const stepAside = useShellStore((s) => !!s.header?.stepAside);
  const navPeek = useShellStore((s) => s.navPeek);
  // A streaming service has the window: its own top bar (and on a phone its bottom bar) stands in
  // for the app's. Set by the Streaming frame through useTakeover, so the shell still reads no
  // router state.
  const takeover = useShellStore((s) => s.takeover);
  const barAway = takeover !== null || stepAside;

  useParentalEvents();
  const player = usePlayerModule();
  useWatchStats(!!player);
  // The layout counts as the parental gate's host from its first render, so a PIN request made
  // before the dialogs can show (restoring a locked channel under the language skeleton, or
  // while their chunk loads) waits in the queue instead of being refused.
  useEffect(() => registerGateHost(), []);
  const languageSettled = useLanguageSync(language.data, language.isError);
  useWindowStatePersistence();
  // The player's strip keeps to the bottom of the window during a takeover, above the service's own
  // bottom bar; the inset stays as tall as the tab bar it replaces.
  useShellBottomInset(phone && languageSettled);

  useEffect(() => {
    if (playbackRestored) return;
    playbackRestored = true;
    // Nothing to restore: leave the player to its idle-time load.
    if (!playbackToRestore()) return;
    noteRestoring(loadPlayerModule().then((m) => m.restorePlayback()));
  }, []);

  // The same first child in both branches, so the leaves stay mounted when the skeleton goes.
  const leaves = (
    <>
      <ShellEvents />
      <LastRoutePersistence />
      <SettingsThemeSync />
      <ConnectionWatcher />
      <DocumentTitle />
    </>
  );

  if (!languageSettled) {
    return (
      <>
        {leaves}
        <ShellSkeleton phone={phone} />
      </>
    );
  }

  return (
    <>
      {leaves}
      {/* The side safe areas: a phone on its side keeps the page and the bar off the notch. */}
      <div
        className="flex h-dvh min-h-0 w-full flex-col overflow-hidden ps-[env(safe-area-inset-left,0px)] pe-[env(safe-area-inset-right,0px)] text-fg"
        style={barAway ? NO_BAR : undefined}
        data-testid="shell"
        data-takeover={takeover ?? undefined}
      >
        <a
          href="#main"
          // Past the page's toolbar to what it is about (the channel list, the guide grid) when the
          // page marks it, and without a #main history entry that the next Back would only strip.
          onClick={(e) => {
            e.preventDefault();
            skipToContent();
          }}
          className="sr-only z-[90] rounded-control px-5 py-2.5 text-ui font-semibold on-white focus:not-sr-only focus:fixed focus:top-3 focus:start-3"
        >
          {t('skipToContent')}
        </a>
        <GlobalShortcuts />
        <ConnectionBanner />
        <div className="relative flex min-h-0 flex-1">
          {phone ? !barAway && <PhoneBar /> : (!barAway || (navPeek && !takeover)) && <TopBar intoPage={enterPage} />}
          {!phone && stepAside && !takeover && (navPeek ? <BarScrim /> : <BarAsideButton />)}
          {/*
            The outlet is a bounded flex column at every width: the row above has a definite height
            (h-dvh minus the strip and the tab bar), and min-h-0 lets it shrink. Pages either grow
            (main scrolls) or fill it with `flex-1 min-h-0` and scroll inside, which gives
            VirtualList / VirtualGrid a bounded scroll parent. What a page scrolls to stays clear of
            the bar (scroll-pt).
          */}
          <main
            id="main"
            tabIndex={-1}
            data-shell-outlet=""
            className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto scroll-pt-[calc(var(--top-bar)+0.75rem)] pt-(--top-bar) focus:outline-none"
          >
            <PageKeys value>
              {!barAway && <PageHead phone={phone} />}
              <Outlet />
            </PageKeys>
          </main>
          <ShellNavigationEffects />
          <RouteAnnouncer />
          <ContextPanel inline={wide} />
        </div>
        {player && <player.ExternalPlaybackFooter />}
        {/*
          The picture away from its page plays in a strip along the bottom edge (PlayerDock, which
          writes its height to --player-bar-inset). The page gives up that much room, so nothing on
          it is ever under the strip.
        */}
        <div aria-hidden className="shrink-0" style={{ height: 'var(--player-bar-inset, 0px)' }} data-player-bar-spacer="" />
        {phone && !takeover && <TabBar />}
        {player && <player.PlayerDock />}
        <OnFirstOpen isOpen={selectPaletteOpen} preload={loadCommandPalette}>
          <CommandPalette />
        </OnFirstOpen>
        <OnFirstOpen isOpen={selectHelpOpen} preload={loadShortcutOverlay}>
          <ShortcutOverlay />
        </OnFirstOpen>
        <ToastViewport />
        <SecureContextNotice />
        <Suspense fallback={null}>
          <ParentalGateHost />
        </Suspense>
        {/* recording: it imports the player, so it mounts with it (it picks up reminders that fired before it listened). */}
        {player && (
          <Suspense fallback={null}>
            <RecordingWatcher />
          </Suspense>
        )}
        {/* Run 2: the list and rename dialogs. Both hosts are small; each dialog is its own lazy chunk. */}
        <ListsDialogHost />
        <ChannelEditDialogHost />
        <Suspense fallback={null}>
          <OnboardingHost />
        </Suspense>
      </div>
    </>
  );
}

/** Behind the bar while it is open over a page that has the window: a press on the page closes it. */
function BarScrim() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // The Menu button went as the bar came: focus takes the place the page belongs to, else the first.
    const bar = ref.current?.parentElement?.querySelector('[data-testid="top-nav"]');
    (bar?.querySelector<HTMLElement>('[aria-current="page"]') ?? bar?.querySelector<HTMLElement>('a[href]'))?.focus();
  }, []);
  return (
    <div
      ref={ref}
      aria-hidden
      data-testid="bar-scrim"
      className="fixed inset-0 z-[33] bg-scrim motion-safe:animate-fade-in"
      onMouseDown={(e) => {
        // The press's default would move focus to <body>.
        e.preventDefault();
        useShellStore.getState().setNavPeek(false);
      }}
    />
  );
}
