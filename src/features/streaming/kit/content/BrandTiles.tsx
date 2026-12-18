/**
 * Brand tiles: a row of large tiles, one per brand (Marvel, Pixar, Star Wars, National
 * Geographic), each with the brand's name and its title count. Brand names are never translated;
 * the count arrives as ready text. The row shares the title rows' track, so it pages, snaps and
 * takes part in the arrow keys between rows.
 */

import { useCallback, useId, type CSSProperties } from 'react';
import { Link } from 'react-router';

import { Poster, useScaledPx } from '@/ui';

import { PHONE_QUERY, useMedia } from './hooks';
import { RowHeader as KitRowHeader } from './Row';
import { useContentLook } from './theme';
import { RowPages, Track, usePagesStore } from './Track';
import './content.css';
import type { BrandTileProps, BrandTileRootProps, BrandTileView, ContentComponents, RowLink } from './types';

/** Tile widths at 100 % scale: desktop, then phone. */
export const BRAND_TILE_WIDTH = { wide: 248, phone: 168 };
const TILE_GAP = 14;

/** The kit's brand tile: the brand name set large over an optional picture, the count below. */
export function BrandTile({ view, href, current, rootProps }: BrandTileProps) {
  const body = (
    <>
      <span data-svc="brand-art" aria-hidden>
        {view.artUrl && <Poster src={view.artUrl} alt="" label={view.name} aspect="wide" sourceId={view.artSourceId} rounded="md" tint="dark" className="svc-poster" />}
        <span data-svc="brand-name">{view.name}</span>
      </span>
      {view.count && (
        <span data-svc="brand-count" aria-hidden>
          {view.count}
        </span>
      )}
    </>
  );
  return (
    <div data-svc="brand" data-facet={view.facet} data-current={current || undefined}>
      {href ? (
        <Link to={href} {...rootProps}>
          {body}
        </Link>
      ) : (
        <button type="button" {...rootProps}>
          {body}
        </button>
      )}
    </div>
  );
}

const BRAND_DEFAULTS = { BrandTile, RowHeader: KitRowHeader } satisfies Pick<ContentComponents, 'BrandTile' | 'RowHeader'>;

export interface BrandTilesProps {
  /** The row's heading (`Brands`). */
  title: string;
  tiles: readonly BrandTileView[];
  labels: { previous: string; next: string };
  hrefFor?(tile: BrandTileView): string | undefined;
  onOpen?(tile: BrandTileView, index: number): void;
  seeAll?: RowLink;
  level?: 2 | 3;
}

export function BrandTiles({ title, tiles, labels, hrefFor, onOpen, seeAll, level }: BrandTilesProps) {
  const look = useContentLook(BRAND_DEFAULTS);
  const { BrandTile: Tile, RowHeader } = look.components;
  const headingId = `${useId()}-title`;
  const pages = usePagesStore();
  const phone = useMedia(PHONE_QUERY);
  const width = useScaledPx(phone ? BRAND_TILE_WIDTH.phone : BRAND_TILE_WIDTH.wide, true);
  const gap = useScaledPx(TILE_GAP, true);
  const open = useCallback(
    (index: number) => {
      const tile = tiles[index];
      if (tile) onOpen?.(tile, index);
    },
    [tiles, onOpen],
  );
  if (tiles.length === 0) return null;
  const style = { '--svc-card-width': `${width}px`, '--svc-card-gap': `${gap}px` } as CSSProperties;
  return (
    <section data-svc="row" data-row="brands" data-variant="brands" aria-labelledby={headingId} style={style}>
      <RowHeader id={headingId} title={title} seeAll={seeAll} level={level} />
      <RowPages store={pages} />
      <Track
        count={tiles.length}
        step={width + gap}
        labels={labels}
        labelledBy={headingId}
        variant="brands"
        onEnter={open}
        onPages={pages.set}
        renderItem={(index, state) => {
          const view = tiles[index]!;
          const rootProps: BrandTileRootProps = {
            ref: noRef,
            tabIndex: state.current ? 0 : -1,
            'aria-label': view.count ? `${view.name}, ${view.count}` : view.name,
            'data-svc': 'brand-tile',
            'data-facet': view.facet,
            'data-grid-index': index,
            onClick: () => open(index),
          };
          return <Tile view={view} href={hrefFor?.(view)} current={state.current} rootProps={rootProps} />;
        }}
      />
    </section>
  );
}

const noRef = () => undefined;

/** The brand row while it loads. */
export function BrandTilesSkeleton({ count = 4 }: { count?: number }) {
  const phone = useMedia(PHONE_QUERY);
  const width = useScaledPx(phone ? BRAND_TILE_WIDTH.phone : BRAND_TILE_WIDTH.wide, true);
  const gap = useScaledPx(TILE_GAP, true);
  const style = { '--svc-card-width': `${width}px`, '--svc-card-gap': `${gap}px` } as CSSProperties;
  const cells = [];
  for (let i = 0; i < count; i++)
    cells.push(
      <li key={i} data-svc="row-item">
        <div data-svc="brand" data-skeleton="">
          <span data-svc="skeleton-block" className="motion-safe:animate-shimmer" data-shape="brand" />
          <span data-svc="skeleton-line" className="motion-safe:animate-shimmer" data-width="meta" />
        </div>
      </li>,
    );
  return (
    <div data-svc="row" data-variant="brands" data-skeleton="" aria-hidden style={style}>
      <div data-svc="row-header">
        <span data-svc="skeleton-line" className="motion-safe:animate-shimmer" data-width="heading" />
      </div>
      <div data-svc="row-body" data-at-start="">
        <ul data-svc="row-track" data-variant="brands">
          {cells}
        </ul>
      </div>
    </div>
  );
}
