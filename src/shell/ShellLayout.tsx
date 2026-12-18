import { PanelLeftOpen } from 'lucide-react';
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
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
import { cn, focusToasts, IconButton, Skeleton, ToastViewport } from '@/ui';
import { isTypingTarget } from '@/ui/focus';

import { ConnectionBanner, ConnectionWatcher } from './connection';
import { ContextPanel } from './ContextPanel';
import { useLanguageSync, useLastRoutePersistence, useShellEvents, useWindowStatePersistence } from './effects';
import { focusSearchWhenReady, SEARCH_FIELD } from './focusSearch';
import { Header, HEADER_SEARCH_WIDTH } from './Header';
import { LIBRARY_LINKS, PHONE_QUERY, RAIL_DOCK_QUERY, RAIL_WATCH_LINKS, rememberRouteSource } from './navigation';
import { Rail } from './Rail';
import { SecureContextNotice } from './SecureContextNotice';
import { useOutletScrollMemory } from './scrollMemory';
import { bufferPaletteKeys } from './paletteKeys';
import { modalOpen, useShortcut } from './shortcuts';
import { PLAYER_PREFETCH_DELAY_MS, scheduleIdleLoad, schedulePlayerLoad } from './idleLoad';
import { useShellStore, type ShellStore } from './store';
import { useStreamingNav } from './streamingNav';
import { ThemeSync, useReducedMotion, useTheme } from './theme';
import { useMediaQuery } from './useMediaQuery';
import { useSettings, useSettingsValue } from './useSettings';
import { SHELL_BOTTOM_INSET, TabBar, TAB_BAR_HEIGHT } from './TabBar';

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

/** The player's resume record in sessionStorage (RESUME_KEY in features/player/store.ts). */
export const PLAYER_RESUME_KEY = 'player.resume';

function playbackToRestore(): boolean {
  try {
    return sessionStorage.getItem(PLAYER_RESUME_KEY) !== null;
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
  // Ctrl+F and "/" mean one thing everywhere: this page's search field (the header's, or one the
  // page marks with data-page-search, as Live TV and a category grid do), else the Search page.
  const searchThisPage = (e: KeyboardEvent) => {
    e.preventDefault();
    useShellStore.getState().setPaletteOpen(false);
    const field = document.querySelector<HTMLInputElement>(SEARCH_FIELD);
    if (field) {
      field.focus();
      field.select();
      return;
    }
    navigate('/search');
    focusSearchWhenReady();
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
  // (SH-ctrl-r-browser); there the palette and the rail lead to it.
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
  // Open Streaming, only while its sidebar row shows (the rule lives in useStreamingNav).
  const streamingShown = useStreamingNav().visible;
  useShortcut(
    'alt+shift+s',
    () => {
      if (modalOpen()) return;
      navigate(STREAMING_PATH);
    },
    { description: t('scStreaming'), area, enabled: streamingShown },
  );
  useShortcut('f11', toggleFullscreenKey, { description: t('scFullscreen'), area, allowInInput: true, allowInModal: true });
  useShortcut(
    'escape',
    () => {
      const s = useShellStore.getState();
      if (s.paletteOpen) return s.setPaletteOpen(false);
      if (s.helpOpen) return s.setHelpOpen(false);
      if (s.panelOpen) return s.setPanelOpen(false);
      if (s.railPeek) {
        // Focus goes back to Expand sidebar, the button that opened it (the rail is the same element).
        s.setRailPeek(false);
        document.querySelector<HTMLElement>('[data-rail-peek]')?.focus();
        return;
      }
      // Leaves a search or text field; a focused link, card or button keeps focus (and the Tab position).
      const active = document.activeElement;
      if (active instanceof HTMLElement && isTextEntry(active)) active.blur();
    },
    { description: t('scEscape'), area, allowInInput: true },
  );
  return null;
}

/** The first control a `data-skip-target="first"` region hands focus to. */
const FIRST_CONTROL = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]';

/**
 * The skip link's target: the page's first `[data-skip-target]` (its main list, grid or rail), at
 * the item in it that takes Tab (the roving row, cell or card), else `main#main` itself. A region
 * of plain controls (a settings section) says `data-skip-target="first"`: its first control.
 * Exported for tests.
 */
export function skipToContent(): void {
  const main = document.getElementById('main');
  const target = main?.querySelector<HTMLElement>('[data-skip-target]');
  const into = target?.querySelector<HTMLElement>(target.dataset['skipTarget'] === 'first' ? FIRST_CONTROL : '[tabindex="0"]') ?? target;
  into?.focus();
  if (!into || document.activeElement !== into) main?.focus();
}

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
  // The phone tab bar's Live TV tab, and Live TV, Movies and Series in the rail and the palette,
  // open the source the user last opened.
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
    if (s.railPeek) s.setRailPeek(false);
  }, [key]);
  useOutletScrollMemory();
  useMainFocusRescue();
  return null;
}

/**
 * Room at the end of a page that scrolls in <main>, as tall as the floating mini player sits over
 * the window's foot (PlayerDock writes --player-float-inset), so the page's last row can scroll
 * clear of it (v-shell-home-13). A page that fills <main> and scrolls inside itself (the guide, a
 * catalog grid) gets none: a strip across the whole width would only shorten it. Those scrollers
 * (VirtualGrid, VirtualList, VirtualCardGrid, VirtualRows, the guide's grid) end in a bottom padding
 * of the same variable instead, so their last row scrolls clear without the page losing height.
 */
function FloatInsetSpacer() {
  const ref = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    const spacer = ref.current;
    const main = spacer?.parentElement;
    if (!spacer || !main || typeof ResizeObserver === 'undefined') return;
    const check = () => setScrolls(main.scrollHeight - spacer.offsetHeight > main.clientHeight + 1);
    const resize = new ResizeObserver(check);
    const watch = () => {
      resize.disconnect();
      resize.observe(main);
      for (const child of main.children) if (child !== spacer) resize.observe(child);
      check();
    };
    const children = new MutationObserver(watch);
    children.observe(main, { childList: true });
    watch();
    return () => {
      resize.disconnect();
      children.disconnect();
    };
  }, []);
  return <div ref={ref} aria-hidden className="shrink-0" style={{ height: scrolls ? 'var(--player-float-inset, 0px)' : 0 }} data-player-float-spacer="" />;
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
      // Focus moved on to something else (a dialog, the rail): nothing to rescue.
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
 * rail link). A polite live region gets the page's title (the header's, as the window shows it)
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
// ShellLayout re-rendered it, and everything under it (dock, controls, rail, header), on each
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
 * Text-free stand-in for the shell (SH-boot-skeletons): the router's first frame while a deep
 * link's page chunks load (routes.tsx AppLoading), and the shell's own while a fresh profile
 * waits for the server's language (no English first frame). One geometry for both, laid out like
 * the real rail and header (the brand row, the Watch and Library groups at --rail-item-height,
 * the footer row, the search slot, the phone tab bar), so nothing jumps as the shell replaces it.
 */
export function ShellSkeleton({
  collapsed,
  railHidden,
  phone = false,
  homeBody = true,
  testId = 'shell-skeleton',
}: {
  collapsed: boolean;
  railHidden: boolean;
  phone?: boolean;
  /**
   * Home's shape under the header (a title, a wide block, a rail). Off, one faint line where every
   * page starts: a cold link to Live TV or the guide drew Home's blocks and then jumped to columns.
   */
  homeBody?: boolean;
  testId?: string;
}) {
  const rows = (n: number) =>
    Array.from({ length: n }, (_, i) => (
      <div key={i} className={cn('flex h-(--rail-item-height) items-center gap-3', collapsed ? 'justify-center' : 'px-3')}>
        {/* The rail's 20 px glyph box, so the label bars start where the labels will. */}
        <span className="inline-flex size-5 shrink-0 items-center justify-center">
          <Skeleton className="size-[calc(18rem/15)] rounded-sm" />
        </span>
        {!collapsed && <Skeleton className={cn('h-3', i % 3 === 0 ? 'w-24' : i % 3 === 1 ? 'w-20' : 'w-28')} />}
      </div>
    ));
  const label = () => (collapsed ? <span className="mx-3 my-1.5 block border-t border-divider" /> : <Skeleton className="ms-3 mt-4 mb-2 h-2.5 w-14" />);
  return (
    <div className="flex h-dvh min-h-0 w-full overflow-hidden bg-bg text-fg" data-testid={testId} aria-busy="true">
      {!phone && (
        <div
          aria-hidden
          hidden={railHidden}
          className={cn('flex h-full shrink-0 flex-col border-e border-divider bg-surface', collapsed ? 'w-(--rail-width-collapsed)' : 'w-(--rail-width)')}
        >
          <div className={cn('flex h-(--header-height) shrink-0 items-center gap-2.5', collapsed ? 'justify-center' : 'px-4')}>
            <Skeleton className={cn('shrink-0 rounded-[22%]', collapsed ? 'size-8' : 'size-7')} />
            {!collapsed && <Skeleton className="h-4 w-28" />}
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-hidden px-2">
            {/* The Watch label, which the expanded rail shows above Home (the icon rail has no rule there). */}
            {!collapsed && label()}
            {/* Every Watch link the rail shows, Live TV, Movies and Series included: most sources have movies and series. */}
            {rows(RAIL_WATCH_LINKS.length)}
            {label()}
            {/* Library's everyday links and its More row, folded as it is unless the user opened it. */}
            {rows(LIBRARY_LINKS.filter((l) => !l.more).length + 1)}
          </div>
          {/* The footer row: Settings, and beside it (expanded) the shortcuts and collapse buttons. */}
          <div className={cn('flex shrink-0 items-center gap-0.5 border-t border-divider p-2', collapsed && 'flex-col')}>
            <div className="min-w-0 flex-1">{rows(1)}</div>
            {Array.from({ length: collapsed ? 1 : 2 }, (_, i) => (
              <div key={i} className={cn('flex h-(--rail-item-height) shrink-0 items-center justify-center', collapsed ? 'w-full' : 'w-(--rail-item-height)')}>
                <Skeleton className="size-[calc(18rem/15)] rounded-sm" />
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
        <div aria-hidden className="flex h-[calc(var(--header-height)+env(safe-area-inset-top,0px))] shrink-0 pt-[env(safe-area-inset-top,0px)] items-center gap-3 border-b border-divider px-(--page-gutter) sm:gap-4">
          <Skeleton className="h-6 w-32" />
          <div className="flex-1" />
          {!phone && (
            <>
              <Skeleton className={cn('me-1 h-8 rounded-md', HEADER_SEARCH_WIDTH)} />
              <Skeleton className="size-10 rounded-md" />
            </>
          )}
        </div>
        <div aria-hidden className="flex min-h-0 flex-1 flex-col gap-6 overflow-hidden px-(--page-gutter) py-6">
          {homeBody ? (
            <>
              <Skeleton className="h-5 w-48" />
              <Skeleton className="h-40 w-full max-w-[80rem] rounded-lg" />
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-24 w-full max-w-[80rem] rounded-lg" />
            </>
          ) : (
            <Skeleton className="h-5 w-48 opacity-60" />
          )}
        </div>
        {phone && (
          <div aria-hidden className="grid shrink-0 grid-cols-5 items-center border-t border-divider bg-surface pb-[env(safe-area-inset-bottom,0px)]" style={{ height: SHELL_BOTTOM_INSET }}>
            {Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="flex flex-col items-center gap-1.5" style={{ height: TAB_BAR_HEIGHT }}>
                <Skeleton className="mt-2.5 size-[calc(22rem/15)] rounded-sm" />
                <Skeleton className="h-2.5 w-10" />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The way back to the rail while a page has the whole window (railAside): Expand sidebar, floating
 * on glass in the top-start corner. It takes focus back when the rail it opened closes (Escape, the
 * scrim, Collapse), since the rail's own button goes with the rail.
 */
function RailAsideButton() {
  const { t } = useTranslation('shell');
  const setRailPeek = useShellStore((s) => s.setRailPeek);
  const ref = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    // Only when focus went with the rail: a link in it may have opened a page that took it.
    if (railAsideOpened && (!document.activeElement || document.activeElement === document.body)) ref.current?.focus();
    railAsideOpened = false;
  }, []);
  return (
    <IconButton
      ref={ref}
      label={t('expandRail')}
      tooltipSide="inline-end"
      tooltipTone="glass"
      icon={<PanelLeftOpen aria-hidden size={18} className="rtl:-scale-x-100" />}
      aria-expanded={false}
      onClick={() => {
        railAsideOpened = true;
        setRailPeek(true);
      }}
      data-rail-peek=""
      data-testid="rail-aside"
      className="fixed start-[calc(env(safe-area-inset-left,0px)+0.5rem)] top-[calc(env(safe-area-inset-top,0px)+0.5rem)] z-30 bg-glass-strong text-on-glass shadow-1 hover:bg-glass-strong hover:text-on-glass"
    />
  );
}
/** Set when the floating Expand sidebar opens the rail, so the button that comes back takes focus. */
let railAsideOpened = false;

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

/** A little longer than --duration-slow, so the rail's width transition has ended before it unmounts. */
export const RAIL_TRANSIT_MS = 320;

/**
 * Where the rail is in leaving or coming back for a streaming takeover:
 * - `shown`: in place, no transition classes (collapse and expand stay instant as ever);
 * - `leaving`: shrinking to nothing, then `gone`;
 * - `gone`: not rendered;
 * - `arriving`: mounted at no width for one frame, then `entering`;
 * - `entering`: growing back to its width, then `shown`.
 * With reduced motion it goes straight between `shown` and `gone`.
 */
type RailPresence = 'shown' | 'leaving' | 'gone' | 'arriving' | 'entering';

/** A takeover that starts this soon after the shell first draws is the page opening there (a reload): no slide. */
const RAIL_SETTLE_MS = 600;

function useRailPresence(away: boolean, drawn: boolean): RailPresence {
  const reduced = useReducedMotion();
  const [phase, setPhase] = useState<RailPresence>(away ? 'gone' : 'shown');
  const [wasAway, setWasAway] = useState(away);
  const [drawnAt, setDrawnAt] = useState<number | null>(null);
  if (drawn && drawnAt === null) setDrawnAt(performance.now());
  if (wasAway !== away) {
    setWasAway(away);
    const instant = reduced || drawnAt === null || performance.now() - drawnAt < RAIL_SETTLE_MS;
    if (instant) setPhase(away ? 'gone' : 'shown');
    else if (away) setPhase(phase === 'gone' || phase === 'arriving' ? 'gone' : 'leaving');
    else setPhase(phase === 'shown' || phase === 'entering' ? phase : 'arriving');
  }
  useEffect(() => {
    if (phase === 'leaving' || phase === 'entering') {
      const timer = window.setTimeout(() => setPhase(phase === 'leaving' ? 'gone' : 'shown'), RAIL_TRANSIT_MS);
      return () => window.clearTimeout(timer);
    }
    if (phase !== 'arriving') return;
    // Two frames: the browser must lay the rail out at no width before the width can grow.
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setPhase('entering'));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [phase]);
  return phase;
}

/**
 * Layout route (C7): rail (or, on a phone, the bottom tab bar), header, the offline strip,
 * context panel, outlet, player dock, and the external playback footer, plus palette, shortcut
 * overlay, and toasts.
 */
export function ShellLayout() {
  const { t } = useTranslation('shell');
  const language = useSettingsValue(selectLanguage);
  const railPref = useShellStore((s) => s.railCollapsed);
  const narrow = useMediaQuery(RAIL_DOCK_QUERY);
  const wide = useMediaQuery('(min-width: 1440px)');
  // Below sm the tab bar replaces the rail (CB-PHONE-NAV).
  const phone = useMediaQuery(PHONE_QUERY);
  // Hiding the rail is a narrow-window choice: from 1100 px up it always shows, and on a phone
  // there is no rail to show.
  const railHidden = useShellStore((s) => s.railHidden) && narrow && !phone;
  // Below 1100 px the icon rail opens over the page (Expand sidebar), only while it is docked.
  const railPeekPref = useShellStore((s) => s.railPeek);
  const railPeek = railPeekPref && narrow && !phone && !railHidden;
  const collapsed = !railPeek && (railPref || narrow);
  // A page that takes the whole window (header.stepAside: Multi-view on a phone held sideways)
  // takes the docked icon rail's column too; a floating Expand sidebar opens it over the page.
  const railAside = useShellStore((s) => !!s.header?.stepAside) && narrow && !phone && !railHidden;
  // A streaming service has the window: its own top bar (and on a phone its bottom bar) stands in
  // for the header, the rail and the tab bar. Set by the Streaming frame through useTakeover, so the
  // shell still reads no router state.
  const takeover = useShellStore((s) => s.takeover);
  // A window widened past the narrow range (or narrowed to a phone) leaves no peek to come back to.
  useEffect(() => {
    if (railPeekPref && !railPeek) useShellStore.getState().setRailPeek(false);
  }, [railPeekPref, railPeek]);

  useParentalEvents();
  const player = usePlayerModule();
  useWatchStats(!!player);
  // The layout counts as the parental gate's host from its first render, so a PIN request made
  // before the dialogs can show (restoring a locked channel under the language skeleton, or
  // while their chunk loads) waits in the queue instead of being refused.
  useEffect(() => registerGateHost(), []);
  const languageSettled = useLanguageSync(language.data, language.isError);
  const railPresence = useRailPresence(takeover !== null, languageSettled);
  useWindowStatePersistence();
  // The mini player keeps floating above the bottom of the window during a takeover, where the
  // service's own bottom bar sits in the page; the inset stays as tall as the tab bar it replaces.
  useShellBottomInset(phone && languageSettled);

  useEffect(() => {
    if (playbackRestored) return;
    playbackRestored = true;
    // Nothing to restore: leave the player to its idle-time load.
    if (!playbackToRestore()) return;
    void loadPlayerModule()
      .then((m) => m.restorePlayback())
      .catch(() => {});
  }, []);

  // The same first child in both branches, so the leaves stay mounted when the skeleton goes.
  const leaves = (
    <>
      <ShellEvents />
      <LastRoutePersistence />
      <SettingsThemeSync />
      <ConnectionWatcher />
    </>
  );

  if (!languageSettled) {
    return (
      <>
        {leaves}
        <ShellSkeleton collapsed={collapsed} railHidden={railHidden} phone={phone} />
      </>
    );
  }

  return (
    <>
      {leaves}
      {/* The side safe areas: a phone on its side keeps the rail and the header off the notch. */}
      <div
        className="flex h-dvh min-h-0 w-full overflow-hidden bg-bg ps-[env(safe-area-inset-left,0px)] pe-[env(safe-area-inset-right,0px)] text-fg"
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
          className="sr-only z-[90] rounded-md bg-accent-solid px-4 py-2 text-accent-solid-fg focus:not-sr-only focus:fixed focus:top-3 focus:start-3"
        >
          {t('skipToContent')}
        </a>
        <GlobalShortcuts />
        {!railHidden && !phone && (!railAside || railPeek) && railPresence !== 'gone' && (
          <Rail
            collapsed={collapsed}
            autoCollapsed={narrow}
            peek={railPeek}
            aside={railAside}
            transit={railPresence === 'shown' ? undefined : railPresence === 'entering' ? 'in' : 'out'}
          />
        )}
        {railAside && !railPeek && !takeover && <RailAsideButton />}
        <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
          <Header panelInline={wide} railHidden={railHidden} phone={phone} aside={takeover !== null} />
          <ConnectionBanner />
          <div className="flex min-h-0 flex-1">
            {/*
              The outlet is a bounded flex column at every width: the row above
              has a definite height (h-dvh minus header and footer), and
              min-h-0 lets it shrink. Pages either grow (main scrolls) or fill
              it with `flex-1 min-h-0` / `h-full` and scroll inside, which gives
              VirtualList / VirtualGrid a bounded scroll parent.
            */}
            <main
              id="main"
              tabIndex={-1}
              data-shell-outlet=""
              className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto focus:outline-none"
            >
              <Outlet />
              {!phone && <FloatInsetSpacer />}
            </main>
            <ShellNavigationEffects />
            <RouteAnnouncer />
            <ContextPanel inline={wide} />
          </div>
          {player && <player.ExternalPlaybackFooter />}
          {/*
            A phone's mini player bar floats over the bottom of the outlet (PlayerDock writes its
            height to --player-bar-inset): the outlet gives up that much room, so every page and
            every scroller inside one ends above the bar instead of under it.
          */}
          {phone && <div aria-hidden className="shrink-0" style={{ height: 'var(--player-bar-inset, 0px)' }} data-player-bar-spacer="" />}
          {phone && !takeover && <TabBar />}
        </div>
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
