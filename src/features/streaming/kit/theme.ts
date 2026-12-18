import type { ComponentType } from 'react';
import type { ServiceId } from '@/api/types';
import type { BottomBarProps, TopBarProps } from './chrome/types';
import type { ContentComponents } from './content/types';

export interface WordmarkProps {
  /** Height follows font-size: the mark is 1em tall. */
  className?: string;
  /** Accessible name; omit when the mark is decorative beside visible text. */
  title?: string;
}
export interface ServiceBrand {
  id: ServiceId;
  /** SERVICE_NAMES[id]. */
  name: string;
  /** The brand's signature colour, '#rrggbb'. Used by the tab strip for the active tab. */
  color: string;
  /** Text colour that reads on `color` at 4.5:1 or better, '#rrggbb'. */
  ink: string;
  Wordmark: ComponentType<WordmarkProps>;
  /** Compact form for narrow tabs; defaults to Wordmark. */
  Mark?: ComponentType<WordmarkProps>;
}
export interface IdentProps {
  brand: ServiceBrand;
  /** Call when finished. The host also ends it after 1200 ms and on any key or pointer press. */
  onDone(): void;
}
/** Structural choices among the kit's variants. */
export interface ServiceLayout {
  /** 'overlay': the top bar floats over the banner and turns solid once the page scrolls. 'solid': it always has its fill. */
  topBar: 'overlay' | 'solid';
  /** Where the section links (Home, Series, Movies, My List) sit in the top bar. */
  navAlign: 'start' | 'center';
  /** Banner: a full-bleed billboard with the copy at the start edge, a centred spotlight, or a carousel of large cards with the neighbours peeking in. */
  hero: 'billboard' | 'spotlight' | 'carousel';
  /** Card art of ordinary rows. */
  card: 'poster' | 'landscape';
  /** Card art of the Continue watching row. */
  continueCard: 'landscape' | 'poster';
  /** The top rated row: posters beside large numerals 1 to 10, or an ordinary row. */
  topRow: 'numbered' | 'plain';
  /** The caption under a card: always, only on hover and focus, or never (the title stays in the accessible name). */
  caption: 'always' | 'hover' | 'none';
  /** Row ids (or id prefixes such as 'facet-') in the order Home shows them; rows not listed follow in the order the core returns. */
  rowOrder?: readonly string[];
}
/** Motion choices among the kit's variants. */
export interface ServiceMotion {
  /** What a card does on hover and keyboard focus. 'expand' opens the preview panel after `hoverDelayMs`. */
  cardHover: 'lift' | 'scale' | 'glow' | 'expand';
  /** Delay before 'expand' opens; default 450. */
  hoverDelayMs?: number;
  /** How the banner changes slide. */
  heroChange: 'fade' | 'slide';
  /** Time a banner slide stays; default 8000. */
  heroDwellMs?: number;
  /** Slow zoom and drift on banner art. */
  heroDrift: boolean;
  /** Length of a row's page slide in ms; default 450. */
  pageMs?: number;
  /** Curve of a row's page slide as cubic-bezier control points; default [0.4, 0, 0.2, 1]. */
  pageEase?: readonly [number, number, number, number];
}
/** Chrome overrides (B2-kit defines the props in kit/chrome/types.ts). */
export interface ChromeComponents {
  TopBar: ComponentType<TopBarProps>;
  BottomBar: ComponentType<BottomBarProps>;
}
/** Content overrides (B3-content defines the props in kit/content/types.ts and exports `ContentComponents` from there). */
// ContentComponents has at least: HeroLayout, RowHeader, TitleCard, PreviewPanel, BrandTile.
export type ServiceComponents = ChromeComponents & ContentComponents;
export interface ServiceTheme {
  id: ServiceId;
  brand: ServiceBrand;
  layout: ServiceLayout;
  motion: ServiceMotion;
  /** Component overrides. Each takes exactly the props of the kit component it replaces. */
  components?: Partial<ServiceComponents>;
  /** Entrance animation. Rendered only when motion is allowed, the setting is on and it has not played this session. */
  Ident?: ComponentType<IdentProps>;
}
