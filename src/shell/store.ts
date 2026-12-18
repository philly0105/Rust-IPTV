/**
 * Shell UI state: header slots, context panel, overlays. Module-level zustand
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
  /**
   * The page asks the header to step aside: the shell draws no header bar while it is set, and the
   * page gets its height. For a page whose own toolbar already says where the user is and holds
   * every action the header would carry (Multi-view's floating toolbar on a very short window,
   * Live TV on a phone while a channel plays, whose title only repeats the tab bar). The page must
   * keep `actions` reachable itself. Ignored while the rail is hidden: its Show button is in the
   * header.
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
  railCollapsed: boolean;
  /**
   * Below 1100 px, where the rail is always icons: the user hid it (header button brings it back).
   * Wider windows ignore it, so the rail never goes missing on a desktop.
   */
  railHidden: boolean;
  /**
   * Below 1100 px, where the rail is docked as icons: the full rail is open over the page for a
   * moment (Expand sidebar), until a link is followed, Escape, a press outside or Collapse.
   */
  railPeek: boolean;
  /**
   * The streaming service whose look has taken over the window, or null. While set, the shell
   * draws no rail, header or phone tab bar, and the document is dark in that service's colours.
   */
  takeover: ServiceId | null;
  setTakeover(service: ServiceId | null): void;
  setPaletteOpen(open: boolean): void;
  setHelpOpen(open: boolean): void;
  setPanelOpen(open: boolean): void;
  toggleRail(): void;
  toggleRailHidden(): void;
  setRailPeek(open: boolean): void;
}

const RAIL_KEY = 'tsrust.railCollapsed';
const RAIL_HIDDEN_KEY = 'tsrust.railHidden';

function storedFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function storeFlag(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? '1' : '0');
  } catch {
    // storage blocked
  }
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
  railCollapsed: storedFlag(RAIL_KEY),
  railHidden: storedFlag(RAIL_HIDDEN_KEY),
  railPeek: false,
  takeover: null,
  setTakeover: (service) => {
    if (get().takeover !== service) set({ takeover: service, ...(service ? { railPeek: false } : {}) });
  },
  setPaletteOpen: (open) => set({ paletteOpen: open, ...(open ? { helpOpen: false } : {}) }),
  setHelpOpen: (open) => set({ helpOpen: open, ...(open ? { paletteOpen: false } : {}) }),
  setPanelOpen: (open) => set({ panelOpen: open }),
  toggleRail: () => {
    const next = !get().railCollapsed;
    storeFlag(RAIL_KEY, next);
    set({ railCollapsed: next });
  },
  toggleRailHidden: () => {
    const next = !get().railHidden;
    storeFlag(RAIL_HIDDEN_KEY, next);
    set({ railHidden: next, railPeek: false });
  },
  setRailPeek: (open) => set({ railPeek: open }),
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

/** Convenience: sets the header while mounted and whenever `deps` change. */
export function useShellHeader(h: HeaderState, deps: readonly unknown[]): void {
  const shell = useShell();
  useEffect(() => {
    shell.setHeader(h);
    // h is rebuilt each render; deps decide when to push it.
  }, [shell, ...deps]);
}

/**
 * Holds the takeover while mounted: sets it on mount and whenever `service` changes, and clears it
 * on unmount if it still names this caller's service. A tab switch hands the window from one
 * service to the next in one store write, so the rail never flickers back in between. A layout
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
