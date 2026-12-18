/** Gallery: poster and landscape rows, the numbered top ten and the continue row. */

import { useMemo } from 'react';

import { ContinueRow, NumberedRow, TitleRow, type TitleView } from '../../content';
import { ServiceThemeProvider } from '../../loader/context';
import { EmptyPanel, ErrorPanel } from '../../states/States';
import type { GalleryContext, GallerySection } from '../types';
import { ROW_LABELS, galleryTitles, previewActions, say, withTheme } from './content-data';

function Rows({ ctx }: { ctx: GalleryContext }) {
  const titles = useMemo(() => galleryTitles(24, 5), []);
  const top = useMemo(() => galleryTitles(10, 9), []);
  const continuing = useMemo(() => galleryTitles(8, 13).map((v, i) => ({ ...v, progress: 0.15 + ((i * 0.23) % 0.8), watched: false })), []);
  const loading = ctx.state === 'loading';
  const empty = ctx.state === 'empty';
  const failed = ctx.state === 'error';
  const list = (t: readonly TitleView[]) => (loading ? undefined : empty || failed ? [] : t);
  const common = {
    labels: ROW_LABELS,
    loading,
    empty: failed ? (
      <ErrorPanel size="inline" title="This row did not load" retry={{ label: 'Try again', onClick: say('Retrying') }} />
    ) : (
      <EmptyPanel size="inline" title="Nothing in this language" description="This row has no titles in the language you picked." />
    ),
    onOpen: (v: TitleView) => say(`Open ${v.title}`)(),
    previewActions,
    eager: true,
  };
  return (
    <div className="flex flex-col gap-8 py-2">
      <ServiceThemeProvider theme={withTheme(ctx.theme, { layout: { card: 'poster' } })}>
        <TitleRow id="gallery-poster" title="New on this tab (poster cards)" count="412 titles" seeAll={{ label: 'See all', onClick: say('See all') }} titles={list(titles)} {...common} />
      </ServiceThemeProvider>
      <ServiceThemeProvider theme={withTheme(ctx.theme, { layout: { card: 'landscape' } })}>
        <TitleRow id="gallery-landscape" title="Series (landscape cards)" count="140 titles" seeAll={{ label: 'See all', onClick: say('See all') }} titles={list(titles.slice(4))} {...common} />
      </ServiceThemeProvider>
      <ServiceThemeProvider theme={ctx.theme}>
        <NumberedRow id="gallery-top" title="Top 10 on this tab" titles={list(top)} {...common} />
        <ContinueRow id="gallery-continue" title="Continue watching" titles={list(continuing)} timeLeft={(v) => `${12 + (v.title.length % 7) * 9} min left`} {...common} />
      </ServiceThemeProvider>
    </div>
  );
}

export const section: GallerySection = {
  id: 'content-rows',
  title: 'Rows',
  order: 30,
  render: (ctx) => <Rows ctx={ctx} />,
};
