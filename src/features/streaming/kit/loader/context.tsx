import { createContext, useContext, useEffect, useState, type ReactElement, type ReactNode } from 'react';

import type { ServiceId } from '@/api/types';
import type { ServiceTheme } from '../theme';
import { loadServiceTheme, peekServiceTheme } from './load';

const ThemeContext = /* @__PURE__ */ createContext<ServiceTheme | null>(null);

export interface ServiceThemeProviderProps {
  theme: ServiceTheme;
  children: ReactNode;
}

/** Hands the current look to every kit part and page below it. */
export function ServiceThemeProvider({ theme, children }: ServiceThemeProviderProps): ReactElement {
  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>;
}

/** The look of the tab on show. Throws outside a ServiceThemeProvider, which is a wiring mistake. */
export function useServiceTheme(): ServiceTheme {
  const theme = useContext(ThemeContext);
  if (!theme) throw new Error('useServiceTheme needs a ServiceThemeProvider above it');
  return theme;
}

/** The look of the tab on show, or null outside a provider (parts that also render on their own). */
export function useOptionalServiceTheme(): ServiceTheme | null {
  return useContext(ThemeContext);
}

export interface LoadedTheme {
  /** The look for `id`; while it loads, the previous look (null on the first load). */
  theme: ServiceTheme | null;
  /** `theme` is the look for `id`. */
  ready: boolean;
}

/** The loaded look for `id`, or null while it loads. Keeps the previous look until the next one is ready. */
export function useLoadedTheme(id: ServiceId): LoadedTheme {
  const [shown, setShown] = useState<ServiceTheme | null>(() => peekServiceTheme(id) ?? null);
  const cached = peekServiceTheme(id);
  // A look already in memory shows in the same render as the switch, with no frame of the old one.
  const current = cached ?? shown;

  useEffect(() => {
    if (cached) {
      setShown(cached);
      return;
    }
    let live = true;
    void loadServiceTheme(id).then((theme) => {
      if (live) setShown(theme);
    });
    return () => {
      live = false;
    };
  }, [id, cached]);

  return { theme: current, ready: current !== null && current.id === id };
}
