/*
 * The content parts a service tab is built from: the banner, title rows (ordinary, numbered,
 * continue), cards, the preview panel, brand tiles, the title grid and their skeletons. Pages
 * hand them view models and ready text; the parts read the look from `useServiceTheme()`.
 * THEMING.md lists every styling hook and override point.
 */

export type {
  BrandTileProps,
  BrandTileRootProps,
  BrandTileView,
  CardArt,
  CardCaption,
  CardHover,
  CardLabels,
  ContentComponents,
  HeroArtKind,
  HeroLayoutProps,
  HeroSlideRender,
  HeroSlideView,
  HeroVariant,
  PreviewPanelProps,
  RowHeaderProps,
  RowLink,
  TitleCardProps,
  TitleCardRootProps,
  TitleView,
} from './types';

export { HeroBanner, HeroCopy, HeroLayout, HeroSkeleton, TRAILER_DELAY_MS, TRAILER_EMBED, TRAILER_MAX_MS, trailerSrc } from './Hero';
export type { HeroBannerProps, HeroLabels, HeroSkeletonProps } from './Hero';
export { ContinueRow, NumberedRow, RowHeader, RowSkeleton, TitleRow } from './Row';
export type { ContinueRowProps, RowSkeletonProps, TitleRowLabels, TitleRowProps } from './Row';
export { CardArtFoot, CardArtwork, CardCaption as TitleCardCaption, CardMarks, CardSkeleton, TitleCard, WidePosterArt, cardArtSource, cardLabel } from './Card';
export type { CardArtSource } from './Card';
export { actionNodes, actionVariant, markActionElements } from './actions';
export type { ActionVariant } from './actions';
export { RowPages, createPagesStore, usePagesStore } from './Track';
export type { PagesStore } from './Track';
export type { TrackPages } from './slide';
export { PreviewPanel, PreviewPanelSkeleton } from './Preview';
export { BrandTile, BrandTiles, BrandTilesSkeleton } from './BrandTiles';
export type { BrandTilesProps } from './BrandTiles';
export { TitleGrid, TitleGridSkeleton } from './TitleGrid';
export type { TitleGridPage, TitleGridProps } from './TitleGrid';
export { continueView, displayTitle, positionFraction, secondsLeft, titleView, viewMyListTarget } from './view';
export type { TitleViewExtras } from './view';
export { DEFAULT_HERO_DWELL_MS, DEFAULT_HOVER_DELAY_MS, DEFAULT_PAGE_EASE, DEFAULT_PAGE_MS } from './theme';
