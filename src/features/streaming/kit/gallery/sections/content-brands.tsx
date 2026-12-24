/** Gallery: the brand tiles (the Disney+ brand facets), and loading. */

import { BrandTiles, BrandTilesSkeleton } from '../../content';
import { ServiceThemeProvider } from '../../loader/context';
import type { GalleryContext, GallerySection } from '../types';
import { BRAND_TILES, ROW_LABELS, say } from './content-data';

function Brands({ ctx }: { ctx: GalleryContext }) {
  return (
    <ServiceThemeProvider theme={ctx.theme}>
      <div className="py-2">
        {ctx.state === 'loading' ? (
          <BrandTilesSkeleton />
        ) : (
          <BrandTiles title="Brands" tiles={ctx.state === 'empty' ? [] : BRAND_TILES} labels={ROW_LABELS} onOpen={(t) => say(`Open ${t.name}`)()} />
        )}
      </div>
    </ServiceThemeProvider>
  );
}

export const section: GallerySection = {
  id: 'content-brands',
  title: 'Brand tiles',
  order: 50,
  render: (ctx) => <Brands ctx={ctx} />,
};
