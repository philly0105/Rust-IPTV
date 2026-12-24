/** Gallery: one row per hover behaviour (lift, scale, glow, expand), so each can be tried. */

import { useMemo } from 'react';

import { TitleRow, type CardHover } from '../../content';
import { ServiceThemeProvider } from '../../loader/context';
import type { GalleryContext, GallerySection } from '../types';
import { ROW_LABELS, galleryTitles, previewActions, say, withTheme } from './content-data';

const HOVERS: readonly { id: CardHover; label: string }[] = [
  { id: 'lift', label: 'Lift: the card rises with a shadow' },
  { id: 'scale', label: 'Scale: the card grows in place' },
  { id: 'glow', label: 'Glow: a ring and a halo in the accent' },
  { id: 'expand', label: 'Expand: rest on a card for the preview (Space from the keyboard)' },
];

function HoverRows({ ctx }: { ctx: GalleryContext }) {
  const titles = useMemo(() => galleryTitles(14, 21), []);
  return (
    <div className="flex flex-col gap-8 py-2">
      {HOVERS.map((h) => (
        <ServiceThemeProvider key={h.id} theme={withTheme(ctx.theme, { motion: { cardHover: h.id } })}>
          <div data-gallery-hover={h.id}>
            <TitleRow
              id={`gallery-hover-${h.id}`}
              title={h.label + (h.id === ctx.theme.motion.cardHover ? ' (this look)' : '')}
              titles={ctx.state === 'loading' ? undefined : titles}
              loading={ctx.state === 'loading'}
              labels={ROW_LABELS}
              previewActions={previewActions}
              onOpen={(v) => say(`Open ${v.title}`)()}
              eager
            />
          </div>
        </ServiceThemeProvider>
      ))}
    </div>
  );
}

export const section: GallerySection = {
  id: 'content-hover',
  title: 'Card hover',
  order: 40,
  render: (ctx) => <HoverRows ctx={ctx} />,
};
