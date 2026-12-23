/**
 * Props of the content parts a look may replace through `theme.components`. The kit's containers
 * keep the behaviour (rotation, scrolling, keyboard, hover intent, loading) and hand an override
 * exactly the props the kit's own part gets, so a replacement only decides how things look.
 *
 * Every word a part shows or speaks arrives here as ready text: the kit and the looks carry no
 * strings of their own.
 */

import type { ComponentType, CSSProperties, HTMLAttributes, ReactNode } from 'react';
import type { ItemRef, ServiceFacet } from '@/api/types';
import type { ServiceLayout, ServiceMotion } from '../theme';

/** One title as a card, banner slide or preview panel shows it. Build it with `titleView`. */
export interface TitleView {
  /** Stable key (`itemKey(ref)`, plus the episode for continue entries). */
  key: string;
  ref: ItemRef;
  /** The title as shown, without the year in brackets. */
  title: string;
  year?: number;
  /** 0 to 10. */
  rating?: number;
  posterUrl?: string;
  /** The provider's backdrop. */
  backdropUrl?: string;
  plot?: string;
  genres?: readonly string[];
  /** 0 to 1: how far the viewer got. Shown as a bar when above 0 and not watched. */
  progress?: number;
  watched?: boolean;
  /** On the viewer's My List. */
  onMyList?: boolean;
  /** Behind the parental lock. */
  locked?: boolean;
  /** Ready text badges (`4K`, `Kids`). The caller translates facets. */
  badges?: readonly string[];
  /** Facets of the shown copy, for looks that style by facet. */
  facets?: readonly ServiceFacet[];
  /** Ready meta line for a preview panel or banner (year, genres, runtime as the page words them). */
  meta?: string;
}

/** Words a card speaks or shows. A missing label hides its mark. */
export interface CardLabels {
  watched?: string;
  onMyList?: string;
  locked?: string;
  /** Spoken progress, e.g. `40% watched`. */
  progress?: (fraction: number) => string;
  /** The rating as text, e.g. `8.1`. Default: one decimal. */
  rating?: (value: number) => string;
  /** Spoken rating, e.g. `Rated 8.1`. Default: the rating text. */
  ratingLabel?: (value: number) => string;
}

export type CardArt = 'poster' | 'landscape';
export type CardHover = ServiceMotion['cardHover'];
export type CardCaption = ServiceLayout['caption'];

/**
 * Props the container puts on a card's focusable element (a link, or a button without `href`). An
 * override must spread them onto that element, or roving focus, hover intent, the preview panel
 * and the My List key stop working.
 */
export type TitleCardRootProps = HTMLAttributes<HTMLElement> & {
  ref: (el: HTMLElement | null) => void;
  tabIndex: number;
  'aria-label': string;
  'data-svc': 'card-link';
  /** The card's place in its row or grid (the My List key reads it). */
  'data-grid-index': number;
};

export interface TitleCardProps {
  view: TitleView;
  art: CardArt;
  caption: CardCaption;
  hover: CardHover;
  labels: CardLabels;
  /** Where the card leads; without it the root is a button that calls the container's open. */
  href?: string;
  /**
   * False inside the title grid, whose cell (a listbox option) is the interactive element: the root
   * is then a plain element, never a link or button. Default true.
   */
  interactive?: boolean;
  /** Image width hint in CSS pixels (already scaled). */
  width: number;
  /** Position in a numbered row (1 to 10). */
  rank?: number;
  /** Ready text under a continue card (`38 min left`). */
  timeLeft?: string;
  /** A control beside the card (the My List button), outside the focusable root. */
  action?: ReactNode;
  /** The card holds its row's single Tab stop. */
  current: boolean;
  /** The preview panel of this card is open. */
  open: boolean;
  rootProps: TitleCardRootProps;
}

export interface PreviewPanelProps {
  view: TitleView;
  labels: CardLabels;
  /** Play, My List, details: nodes the caller builds. */
  actions?: ReactNode;
  /** Id the card points at with `aria-controls`. */
  id: string;
  /** Accessible name of the panel (usually the title). */
  label: string;
  /** Pinned panels (the gallery) sit in the flow, open, with no card. */
  pinned?: boolean;
  /** Where a press on the art leads. */
  href?: string;
  /** Position and the open animation's origin from the container; spread onto the root. */
  style?: CSSProperties;
  /** Root props from the container (pointer handlers, ref, key handling). Spread onto the root. */
  rootProps?: HTMLAttributes<HTMLElement> & { ref?: (el: HTMLElement | null) => void };
}

export interface RowHeaderProps {
  /** Id of the heading element; the row is labelled by it. */
  id: string;
  title: string;
  /** Ready count text (`412 titles`). */
  count?: string;
  seeAll?: RowLink;
  /** Heading level; default 2. */
  level?: 2 | 3;
}

/** A See all link: a route, a callback, or both. */
export interface RowLink {
  label: string;
  href?: string;
  onClick?: () => void;
}

export interface HeroSlideView extends TitleView {
  /** A backdrop the caller resolved later (TMDB), used when the provider has none. */
  extraBackdropUrl?: string;
  /** YouTube key of a trailer. Plays only when the banner's `trailers` is on. */
  trailerKey?: string;
  /** Short line above the title (`New on Netflix`). */
  kicker?: string;
  /** Call to action nodes (Play, More info, My List). */
  actions?: ReactNode;
}

export type HeroVariant = ServiceLayout['hero'];
export type HeroArtKind = 'backdrop' | 'extra' | 'poster' | 'tint';

/** One slide ready to draw: its view and its art layer, fallbacks and trailer already resolved. */
export interface HeroSlideRender {
  view: HeroSlideView;
  index: number;
  /** The art layer: backdrop, poster field or tint, plus the trailer while it plays. Null until the slide's art is due. */
  art: ReactNode;
  /** The kit's copy block (kicker, title, meta, badges, plot, actions). A layout may draw its own from `view`. */
  copy: ReactNode;
  /** 'active', 'leaving' (the slide going out during a change) or 'idle'. */
  state: 'active' | 'leaving' | 'idle';
  /** Id of the slide's title element, for `aria-describedby` on its actions. */
  titleId: string;
  /**
   * What a looping layout draws for a copy of this slide (the carousel's cards before the first and
   * after the last): the art without a trailer, so a copy never loads one, and the copy block with
   * no ids. A copy is inert and hidden from assistive tech. Null art until the slide's art is due.
   */
  clone?: { art: ReactNode; copy: ReactNode };
}

export interface HeroLayoutProps {
  variant: HeroVariant;
  slides: readonly HeroSlideRender[];
  active: number;
  /** +1 when moving forward, -1 back. */
  direction: 1 | -1;
  /** How the slide changes; 'none' under reduced motion. */
  change: ServiceMotion['heroChange'] | 'none';
  /** Slow drift on the active art. */
  drift: boolean;
  /** Previous, next, pause and the slide ticks, with roving focus. Place it anywhere. */
  controls: ReactNode;
  /** Opens a slide (a press on the art or a carousel card). */
  onOpen(index: number): void;
  /** Moves to a slide (a press on a peeking carousel neighbour). */
  onSelect(index: number): void;
}

export interface BrandTileView {
  facet: ServiceFacet;
  /** Brand name as shown (never translated). */
  name: string;
  /** Ready count text (`14 titles`). */
  count?: string;
  /** Optional art behind the name. */
  artUrl?: string;
  /** Source of the art, for the image cache. */
  artSourceId?: string;
}

export type BrandTileRootProps = HTMLAttributes<HTMLElement> & {
  ref: (el: HTMLElement | null) => void;
  tabIndex: number;
  'aria-label': string;
  'data-svc': 'brand-tile';
  'data-facet': ServiceFacet;
  'data-grid-index': number;
};

export interface BrandTileProps {
  view: BrandTileView;
  /** Where the tile leads; without it the root is a button. */
  href?: string;
  /** The tile holds the row's single Tab stop. */
  current: boolean;
  rootProps: BrandTileRootProps;
}

/** The content parts a look may replace. */
export interface ContentComponents {
  HeroLayout: ComponentType<HeroLayoutProps>;
  RowHeader: ComponentType<RowHeaderProps>;
  TitleCard: ComponentType<TitleCardProps>;
  PreviewPanel: ComponentType<PreviewPanelProps>;
  BrandTile: ComponentType<BrandTileProps>;
}
