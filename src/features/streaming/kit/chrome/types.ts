import type { ReactNode } from 'react';
import type { ServiceId } from '@/api/types';

/** One section link of the service's top bar (and, on phones, its bottom bar). */
export interface ChromeNavItem {
  id: 'home' | 'series' | 'movies' | 'my-list';
  label: string;
  to: string;
  current: boolean;
}

/** The search field of the top bar, and the Search item of the phone bottom bar. */
export interface ChromeSearch {
  value: string;
  onChange(value: string): void;
  onSubmit(value: string): void;
  label: string;
  placeholder: string;
  /** The search page is on show. */
  current: boolean;
  /** Where the phone bottom bar's Search item leads. */
  to: string;
}

/** What the frame hands the chrome. */
export interface ChromeProps {
  service: ServiceId;
  nav: readonly ChromeNavItem[];
  search: ChromeSearch;
  /** Leaves the takeover. */
  exit: { label: string; onClick(): void };
  /** Labels for controls the chrome draws itself. `search` is the short word under the phone bottom bar's Search item. */
  labels: { navigation: string; back: string; search: string };
  phone: boolean;
  children: ReactNode;
}

/** The Back control and title of the page on show, read from the shell header. */
export interface TopBarPage {
  title: string;
  back?: { onClick(): void; label: string };
  actions?: ReactNode;
}

/**
 * Props of the top bar. A look's `components.TopBar` receives exactly these.
 * `scrolled` is true once the page area has scrolled past the top; `overlay` is the look's
 * `layout.topBar === 'overlay'`.
 */
export interface TopBarProps {
  service: ServiceId;
  nav: readonly ChromeNavItem[];
  search: ChromeSearch;
  exit: { label: string; onClick(): void };
  labels: { navigation: string; back: string };
  phone: boolean;
  /** The shell header's title, Back and actions, when the page on show set them. */
  page: TopBarPage | null;
  /** The page area has scrolled away from the top. */
  scrolled: boolean;
  /** The bar floats over the banner until `scrolled` (layout.topBar). */
  overlay: boolean;
  /** Where the section links sit (layout.navAlign). */
  navAlign: 'start' | 'center';
}

/** Props of the phone bottom bar. A look's `components.BottomBar` receives exactly these. */
export interface BottomBarProps {
  service: ServiceId;
  nav: readonly ChromeNavItem[];
  search: ChromeSearch;
  /** `search` is the short word shown under the Search item; `search.label` stays its accessible name when the two differ. */
  labels: { navigation: string; search: string };
}
