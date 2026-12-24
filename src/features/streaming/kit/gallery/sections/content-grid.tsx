/** Gallery: the title grid with sparse pages (later pages arrive after a wait, one fails), and loading. */

import { useCallback, useEffect, useMemo, useState } from 'react';

import { TitleGrid, TitleGridSkeleton, type TitleGridPage, type TitleView } from '../../content';
import { ServiceThemeProvider } from '../../loader/context';
import type { GalleryContext, GallerySection } from '../types';
import { ROW_LABELS, galleryTitles, previewActions, say } from './content-data';

const PAGE = 24;
const TOTAL = 120;
const FAILING_PAGE = 3;

/** Pages arrive after a short wait, the way the core answers; one page fails. */
function useFixturePages(all: readonly TitleView[]) {
  return useCallback(
    function usePage(pageIndex: number, fetchNow: boolean): TitleGridPage {
      const [ready, setReady] = useState(pageIndex === 0);
      useEffect(() => {
        if (!fetchNow || ready) return;
        const id = setTimeout(() => setReady(true), 350 + pageIndex * 60);
        return () => clearTimeout(id);
      }, [fetchNow, ready, pageIndex]);
      if (pageIndex === FAILING_PAGE) return { titles: undefined, error: ready };
      return { titles: ready ? all.slice(pageIndex * PAGE, pageIndex * PAGE + PAGE) : undefined };
    },
    [all],
  );
}

function Grid({ ctx }: { ctx: GalleryContext }) {
  const all = useMemo(() => galleryTitles(TOTAL, 29), []);
  const usePage = useFixturePages(all);
  return (
    <ServiceThemeProvider theme={ctx.theme}>
      <div className="h-[36rem] overflow-hidden" data-gallery-grid="">
        {ctx.state === 'loading' ? (
          <TitleGridSkeleton />
        ) : (
          <TitleGrid
            total={ctx.state === 'empty' ? 0 : TOTAL}
            pageSize={PAGE}
            usePage={usePage}
            labels={{ ...ROW_LABELS, grid: 'All titles', pageError: 'These titles did not load' }}
            previewActions={previewActions}
            onOpen={(v) => say(`Open ${v.title}`)()}
          />
        )}
      </div>
    </ServiceThemeProvider>
  );
}

export const section: GallerySection = {
  id: 'content-grid',
  title: 'Title grid',
  order: 60,
  render: (ctx) => <Grid ctx={ctx} />,
};
