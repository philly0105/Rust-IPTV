/**
 * Gallery: the kit additions a look can use. A row long enough to page, with its page marks shown
 * (the kit hides them until a look opts in); a wide row that mixes titles with a backdrop, titles
 * with only a poster, a poster that fails and no art at all; and the numbered row loading.
 */

import { useMemo } from 'react';

import { NumberedRow, TitleRow, type TitleView } from '../../content';
import { DEFAULT_PAGE_EASE, DEFAULT_PAGE_MS } from '../../content/theme';
import { ServiceThemeProvider } from '../../loader/context';
import type { GalleryContext, GallerySection } from '../types';
import { ROW_LABELS, SectionLabel, galleryTitles, previewActions, say, withTheme } from './content-data';

/** A picture that can never decode, so the card shows what a broken poster does. No request leaves the page. */
const BROKEN_PICTURE = 'data:image/png;base64,AAAA';

/** Shows the page marks inside this section only, with the room the heading keeps for them. Important, because the kit's rules sit outside any cascade layer and beat a utility. */
const SHOW_MARKS = '[&_[data-svc=row-pages]]:flex! [&_[data-svc=row]]:[--svc-pages-room:calc(var(--svc-pages-width)+0.75rem)]';

function Additions({ ctx }: { ctx: GalleryContext }) {
  const long = useMemo(() => galleryTitles(40, 17), []);
  const wide = useMemo(() => {
    const views = galleryTitles(10, 23);
    return views.map((v, i): TitleView => {
      const kind = i % 5;
      // 0 and 3: backdrop; 1 and 4: poster only; 2: poster only, and the poster fails (then no art at all for the last one).
      if (kind === 1 || kind === 4) return { ...v, backdropUrl: undefined, title: i === 4 ? `${v.title}: The Long Way Back Home` : v.title };
      if (kind === 2) return i === 7 ? { ...v, backdropUrl: undefined, posterUrl: undefined } : { ...v, backdropUrl: undefined, posterUrl: BROKEN_PICTURE };
      return v;
    });
  }, []);
  const m = ctx.theme.motion;
  const ms = m.pageMs ?? DEFAULT_PAGE_MS;
  const ease = (m.pageEase ?? DEFAULT_PAGE_EASE).join(', ');
  const common = { labels: ROW_LABELS, onOpen: (v: TitleView) => say(`Open ${v.title}`)(), previewActions, eager: true };
  return (
    <div className="flex flex-col gap-8 py-2">
      <SectionLabel>{`Paging: the arrows slide one page in ${ms} ms on cubic-bezier(${ease}); reduced motion jumps. Page marks are shown here; a look shows them with display: flex on row-pages.`}</SectionLabel>
      <div className={SHOW_MARKS}>
        <ServiceThemeProvider theme={withTheme(ctx.theme, { layout: { card: 'poster' } })}>
          <TitleRow id="gallery-paging" title="A long row with page marks" count="40 titles" seeAll={{ label: 'See all', onClick: say('See all') }} titles={long} {...common} />
        </ServiceThemeProvider>
      </div>
      <SectionLabel>Wide cards: a backdrop where the title has one, else the whole poster on a field made from it. A poster that fails, or no art, shows the initials tile.</SectionLabel>
      <ServiceThemeProvider theme={withTheme(ctx.theme, { layout: { card: 'landscape' } })}>
        <TitleRow id="gallery-wide-fallback" title="Wide cards with and without a backdrop" titles={wide} {...common} />
      </ServiceThemeProvider>
      <SectionLabel>The numbered row while it loads: numerals and posters hold the row's height.</SectionLabel>
      <ServiceThemeProvider theme={ctx.theme}>
        <NumberedRow id="gallery-top-loading" title="Top 10 on this tab" titles={undefined} loading {...common} />
      </ServiceThemeProvider>
    </div>
  );
}

export const section: GallerySection = {
  id: 'content-additions',
  title: 'Paging, page marks, wide cards from posters, numbered loading',
  order: 34,
  render: (ctx) => <Additions ctx={ctx} />,
};
