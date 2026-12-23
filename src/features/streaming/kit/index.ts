/*
 * The streaming kit: look types, look loading, the service chrome and the page states. The frame
 * and the pages import from here; the content parts (banner, rows, cards) come from ./content.
 */

export type { ServiceTheme, ServiceBrand, ServiceLayout, ServiceMotion, ServiceComponents, ChromeComponents, WordmarkProps, IdentProps } from './theme';

export { serviceBrand, hasOwnBrand, ServiceWordmark } from './loader/brands';
export type { ServiceWordmarkProps } from './loader/brands';
export { loadServiceTheme, peekServiceTheme, preloadServiceTheme, isReferenceTheme } from './loader/load';
export { ServiceThemeProvider, useServiceTheme, useOptionalServiceTheme, useLoadedTheme } from './loader/context';
export type { LoadedTheme, ServiceThemeProviderProps } from './loader/context';

export type { ChromeNavItem, ChromeProps, ChromeSearch, TopBarProps, TopBarPage, BottomBarProps } from './chrome/types';
export { ServiceChrome } from './chrome/ServiceChrome';
export { TopBar } from './chrome/TopBar';
export { BottomBar } from './chrome/BottomBar';
export { useChromeScroll } from './chrome/scroll';
export type { ChromeScroll } from './chrome/scroll';

export { PageSkeleton, EmptyPanel, ErrorPanel } from './states/States';
export type { PageSkeletonProps, EmptyPanelProps, ErrorPanelProps, PanelAction } from './states/States';
