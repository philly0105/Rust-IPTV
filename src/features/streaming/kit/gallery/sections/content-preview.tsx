/** Gallery: the preview panel pinned open, with a backdrop and with a poster only, and loading. */

import { useMemo } from 'react';

import { PreviewPanel, PreviewPanelSkeleton, type TitleView } from '../../content';
import { ServiceThemeProvider } from '../../loader/context';
import type { GalleryContext, GallerySection } from '../types';
import { ROW_LABELS, galleryTitles, previewActions } from './content-data';

function Panels({ ctx }: { ctx: GalleryContext }) {
  const [a, b] = useMemo((): [TitleView, TitleView] => {
    const t = galleryTitles(6, 17);
    const posterOnly: TitleView = { ...t[2]! };
    delete posterOnly.backdropUrl;
    return [{ ...t[0]!, progress: 0.42, watched: false }, posterOnly];
  }, []);
  return (
    <ServiceThemeProvider theme={ctx.theme}>
      <div className="flex flex-wrap items-start gap-6 px-(--page-gutter) py-2">
        {ctx.state === 'loading' ? (
          <PreviewPanelSkeleton />
        ) : (
          <>
            <PreviewPanel pinned id="gallery-preview-a" label={a.title} view={a} labels={ROW_LABELS} actions={previewActions(a)} />
            <PreviewPanel pinned id="gallery-preview-b" label={b.title} view={b} labels={ROW_LABELS} actions={previewActions(b)} />
          </>
        )}
      </div>
    </ServiceThemeProvider>
  );
}

export const section: GallerySection = {
  id: 'content-preview',
  title: 'Preview panel',
  order: 45,
  render: (ctx) => <Panels ctx={ctx} />,
};
