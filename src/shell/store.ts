/**
 * Shell UI state: the page head's slots, context panel, overlays. Module-level zustand
 * store so `useShell()` works anywhere (pages, tests) without a provider.
 */

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, type KeyboardEvent, type ReactNode, type Ref, type RefCallback } from 'react';
import { create } from 'zustand';

import type { ServiceId } from '@/api/types';

export interface HeaderSearch {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Enter in the header search box. */
  onSubmit?: (value: string) => void;
  /** Every key in the header search box, before its own Enter and Escape handling (preventDefault skips those). */
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  /** The field's accessible name, when it says more than the placeholder. */
  label?: string;
  /**
   * The field itself, for a page whose results hang under it (the guide's panel): its own
   * shortcut focuses it, and closing the results hands focus back to it.
   */
  inputRef?: Ref<HTMLInputElement>;
  /** The field took focus (the guide reopens its results for the text still in it). */
  onFocus?: () => void;
  /** The id of the results the field drives, while they show (aria-controls). */
  controls?: string;
  /** The field holds its place but takes no input (the guide before its source is known). */
  disabled?: boolean;
  /**
   * The field is the global search itself (the Search page), so the header leaves out the palette
   * button it otherwise keeps beside a page's own field; Ctrl+K still opens the palette. On a phone
   * the field stays a whole box instead of folding into an icon.
   */
  hidePalette?: boolean;
}

/** The header's Back control (the kit BackButton at its leading edge). */
export interface HeaderBack {
  /** Back in history, or to the page's section when it was opened cold (useGoBack). */
  onClick: () => void;
  /** Defaults to "Back". */
  label?: string;
}

export interface HeaderState {
  title: string;
  /**
   * The window and tab title, when it is not `title`: a movie's watch view names its section in
   * the header, since the stage below shows the title, while the window keeps the title's name.
   */
  documentTitle?: string;
  subtitle?: string;
  /**
   * The end of `subtitle` that must stay whole (a count, "30,132 channels"): on a narrow header
   * the text before it truncates instead.
   */
  subtitleEnd?: string;
  actions?: ReactNode;
  search?: HeaderSearch;
  /** A Back control before the title: detail pages, which the window has no browser chrome to leave. */
  back?: HeaderBack;
  /**
   * What the header names while the page's own large title is on screen: the section the page
   * belongs to ("Movies"), so a detail page does not show its title twice. Once that title has
   * scrolled away (useHeaderTitleAnchor), `title` fades in instead. The window title is `title`
   * (or `documentTitle`) throughout.
   */
  section?: string;
  /** The page is a centred column (`<Page width="column">`), and its head keeps to that column. */
  column?: boolean;
  /**
   * The page draws its own top: a picture that starts at the window's edge, under the floating top
   * bar, with its own title and tools (Home, Live TV, a movie's page). No page head is drawn; the
   * title still names the window and is announced. The page pulls itself up under the bar with
   * `-mt-(--top-bar)` (Hero in src/shell/Hero.tsx does).
   */
  bare?: boolean;
  /**
   * The page asks the top bar to step aside too, and gets its height. For a page whose own toolbar
   * already says where the user is and holds every action (Multi-view's floating toolbar on a very
   * short window, Live TV on a phone while a channel plays). A round Menu button in the corner
   * brings the bar back over the page (`navPeek`); a phone has its tab bar.
   */
  stepAside?: boolean;
}

export interface ShellStore {
  header: HeaderState | null;
  headerOwner: string | null;
  /** The element marked with useHeaderTitleAnchor has scrolled out of view above. */
  titleScrolledAway: boolean;
  contextPanel: ReactNode | null;
  panelOwner: string | null;
  /** Narrow screens: context panel drawer open. */
  panelOpen: boolean;
  paletteOpen: boolean;
  helpOpen: boolean;
  /**
   * The page took the whole window (header.stepAside): the top bar is open over it for a moment,
   * until a link is followed, Escape or a press on the page.
   */
  navPeek: boolean;
  /**
   * The streaming service whose look has taken over the window, or null. While set, the shell
   * draws no top bar, page head or phone tab bar, and the document is dark in that service's colours.
   */
  takeover: ServiceId | null;
  setTakeover(service: ServiceId | null): void;
  setPaletteOpen(open: boolean): void;
  setHelpOpen(open: boolean): void;
  setPanelOpen(open: boolean): void;
  setNavPeek(open: boolean): void;
}

export const useShellStore = create<ShellStore>((set, get) => ({
  header: null,
  headerOwner: null,
  titleScrolledAway: false,
  contextPanel: null,
  panelOwner: null,
  panelOpen: false,
  paletteOpen: false,
  helpOpen: false,
  navPeek: false,
  takeover: null,
  setTakeover: (service) => {
    if (get().takeover !== service) set({ takeover: service, ...(service ? { navPeek: false } : {}) });
  },
  setPaletteOpen: (open) => set({ paletteOpen: open, ...(open ? { helpOpen: false } : {}) }),
  setHelpOpen: (open) => set({ helpOpen: open, ...(open ? { paletteOpen: false } : {}) }),
  setPanelOpen: (open) => set({ panelOpen: open }),
  setNavPeek: (open) => set({ navPeek: open }),
}));

export interface ShellApi {
  /** Sets the header (title, subtitle, actions, search slot). Call inside useEffect. */
  setHeader(h: HeaderState): void;
  /** Sets the right-hand context panel; `null` removes it. */
  setContextPanel(node: ReactNode | null): void;
}

/**
 * C16. Header and context panel set through this hook are reset when the
 * calling component unmounts (if no other page has replaced them since).
 */
export function useShell(): ShellApi {
  const owner = useId();
  useEffect(
    () => () => {
      const s = useShellStore.getState();
      const patch: Partial<ShellStore> = {};
      if (s.headerOwner === owner) Object.assign(patch, { header: null, headerOwner: null });
      if (s.panelOwner === owner) Object.assign(patch, { contextPanel: null, panelOwner: null, panelOpen: false });
      if (Object.keys(patch).length) useShellStore.setState(patch);
    },
    [owner],
  );
  return useMemo<ShellApi>(
    () => ({
      setHeader: (h) => useShellStore.setState({ header: h, headerOwner: owner }),
      setContextPanel: (node) =>
        useShellStore.setState(node === null ? { contextPanel: null, panelOwner: null, panelOpen: false } : { contextPanel: node, panelOwner: owner }),
    }),
    [owner],
  );
}

function setTitleScrolledAway(away: boolean): void {
  if (useShellStore.getState().titleScrolledAway !== away) useShellStore.setState({ titleScrolledAway: away });
}

/**
 * Marks the page's own large title (a detail page's h1) for a header with a `section`: while the
 * element has scrolled out of view above, the header names the page by its `title`. Returns a
 * stable ref callback. Without IntersectionObserver the header keeps the section.
 */
export function useHeaderTitleAnchor(): RefCallback<HTMLElement> {
  return useCallback((el: HTMLElement | null) => {
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => {
      const e = entries.at(-1);
      if (!e) return;
      // Out of view, and above the middle of the window: scrolled away upwards, not still below.
      const viewport = e.rootBounds?.height ?? window.innerHeight;
      setTitleScrolledAway(!e.isIntersecting && e.boundingClientRect.bottom < viewport / 2);
    });
    io.observe(el);
    return () => {
      io.disconnect();
      setTitleScrolledAway(false);
    };
  }, []);
}

/**
 * Convenience: sets the header while mounted and whenever `deps` change. A layout effect: the page
 * head is part of the page, so its title has to be there in the page's first frame, not one later.
 */
export function useShellHeader(h: HeaderState, deps: readonly unknown[]): void {
  const shell = useShell();
  useLayoutEffect(() => {
    shell.setHeader(h);
    // h is rebuilt each render; deps decide when to push it.
  }, [shell, ...deps]);
}

/**
 * Holds the takeover while mounted: sets it on mount and whenever `service` changes, and clears it
 * on unmount if it still names this caller's service. A tab switch hands the window from one
 * service to the next in one store write, so the bar never flickers back in between. A layout
 * effect: the document's colours change before the new service's first frame is painted.
 */
export function useTakeover(service: ServiceId | null): void {
  useLayoutEffect(() => {
    if (service === null) return;
    useShellStore.getState().setTakeover(service);
    return () => {
      const s = useShellStore.getState();
      if (s.takeover === service) s.setTakeover(null);
    };
  }, [service]);
}
