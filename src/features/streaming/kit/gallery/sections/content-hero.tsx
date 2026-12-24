/** Gallery: the banner in its three layouts, each from the same slides, and each one loading. */

import { useMemo } from 'react';

import { HeroBanner, HeroSkeleton, type HeroVariant } from '../../content';
import { ServiceThemeProvider } from '../../loader/context';
import { ErrorPanel } from '../../states/States';
import type { GalleryContext, GallerySection } from '../types';
import { HERO_LABELS, SectionLabel, gallerySlides, say } from './content-data';

const VARIANTS: readonly { id: HeroVariant; label: string }[] = [
  { id: 'billboard', label: 'Billboard: full bleed, copy at the start edge' },
  { id: 'spotlight', label: 'Spotlight: centred copy, large type' },
  { id: 'carousel', label: 'Carousel: large cards, neighbours peeking in' },
];

function Banners({ ctx }: { ctx: GalleryContext }) {
  const slides = useMemo(() => gallerySlides(ctx.service), [ctx.service]);
  return (
    <ServiceThemeProvider theme={ctx.theme}>
      <div className="flex flex-col gap-8">
        {VARIANTS.map((v) => (
          <div key={v.id} data-gallery-variant={v.id} className="flex flex-col gap-2">
            <SectionLabel>
              {v.label}
              {v.id === ctx.theme.layout.hero ? ' (this look)' : ''}
            </SectionLabel>
            {ctx.state === 'loading' ? (
              <HeroSkeleton variant={v.id} />
            ) : ctx.state === 'error' ? (
              <ErrorPanel size="inline" title="The featured titles did not load" retry={{ label: 'Try again', onClick: say('Retrying') }} />
            ) : ctx.state === 'empty' ? null : (
              <HeroBanner variant={v.id} slides={slides} labels={HERO_LABELS} onOpen={(s) => say(`Open ${s.title}`)()} />
            )}
          </div>
        ))}
      </div>
    </ServiceThemeProvider>
  );
}

export const section: GallerySection = {
  id: 'content-hero',
  title: 'Banner',
  order: 20,
  render: (ctx) => <Banners ctx={ctx} />,
};
