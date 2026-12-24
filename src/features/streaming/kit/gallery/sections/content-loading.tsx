/** Gallery: every content part loading, at the sizes of the real parts. */

import { useScaledPx } from '@/ui';

import { BrandTilesSkeleton, CardSkeleton, HeroSkeleton, PreviewPanelSkeleton, RowSkeleton, TitleGridSkeleton } from '../../content';
import { ServiceThemeProvider } from '../../loader/context';
import type { GalleryContext, GallerySection } from '../types';
import { SectionLabel } from './content-data';

function Loading({ ctx }: { ctx: GalleryContext }) {
  const poster = useScaledPx(168, true);
  const wide = useScaledPx(296, true);
  return (
    <ServiceThemeProvider theme={ctx.theme}>
      <div className="flex flex-col gap-6 py-2">
        <SectionLabel>Banner</SectionLabel>
        <HeroSkeleton />
        <SectionLabel>Rows: poster, landscape, numbered, continue</SectionLabel>
        <RowSkeleton art="poster" />
        <RowSkeleton art="landscape" />
        <RowSkeleton variant="numbered" />
        <RowSkeleton variant="continue" />
        <SectionLabel>Brand tiles</SectionLabel>
        <BrandTilesSkeleton />
        <SectionLabel>Cards and the preview panel</SectionLabel>
        <div className="flex flex-wrap items-start gap-4 px-(--page-gutter)">
          <CardSkeleton art="poster" caption="always" width={poster} />
          <CardSkeleton art="landscape" caption="always" width={wide} />
          <PreviewPanelSkeleton />
        </div>
        <SectionLabel>Grid</SectionLabel>
        <TitleGridSkeleton count={12} />
      </div>
    </ServiceThemeProvider>
  );
}

export const section: GallerySection = {
  id: 'content-loading',
  title: 'Content loading',
  order: 65,
  render: (ctx) => <Loading ctx={ctx} />,
};
