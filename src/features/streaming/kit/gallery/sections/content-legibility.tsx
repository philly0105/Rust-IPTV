/**
 * Gallery: words over pictures, at their worst case. The banner over a plain white picture and
 * over a dark one, so the copy shade can be judged (and measured) where it matters and where it
 * should cost nothing; wide cards and continue cards with the title and the time left shown over
 * their art, which the kit hides until a look opts in.
 */

import { useMemo } from 'react';

import { ContinueRow, HeroBanner, TitleRow, type HeroSlideView, type TitleView } from '../../content';
import { ServiceThemeProvider } from '../../loader/context';
import type { GalleryContext, GallerySection } from '../types';
import { HERO_LABELS, ROW_LABELS, SectionLabel, galleryTitles, heroActions, previewActions, say, withTheme } from './content-data';

/** A flat picture drawn in the page, `w` by `h`. No request leaves the page. */
function flatPicture(fill: string, w: number, h: number): string {
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${fill}"/></svg>`)}`;
}

const WHITE_WIDE = flatPicture('#ffffff', 1600, 900);
const DARK_WIDE = flatPicture('#101318', 1600, 900);

/** Shows the words over the art inside this section only. Important, because the kit's rules sit outside any cascade layer and beat a utility. */
const SHOW_FOOT = '[&_[data-svc=card-art-title]]:block! [&_[data-svc=card-time-left]]:block!';

function Legibility({ ctx }: { ctx: GalleryContext }) {
  const slides = useMemo(() => {
    const [a, b] = galleryTitles(2, 29);
    const slide = (v: TitleView, url: string, kicker: string): HeroSlideView[] => [{ ...v, backdropUrl: url, kicker, plot: v.plot ?? 'A lighthouse keeper finds a second light on the far side of the bay, and nobody on the island will say who tends it.', actions: heroActions(v.title) }];
    return { white: slide(a!, WHITE_WIDE, 'Over a white picture'), dark: slide(b!, DARK_WIDE, 'Over a dark picture') };
  }, []);
  const cards = useMemo(
    () =>
      galleryTitles(6, 31).map((v, i): TitleView => ({
        ...v,
        backdropUrl: i % 2 === 0 ? WHITE_WIDE : v.backdropUrl,
        title: i === 2 ? `${v.title}: The Long Way Back Across the Water` : v.title,
      })),
    [],
  );
  const resume = useMemo(() => cards.map((v, i): TitleView => ({ ...v, progress: 0.2 + i * 0.12, watched: false })), [cards]);
  const timeLeft = useMemo(() => (v: TitleView) => `${Math.max(4, Math.round((1 - (v.progress ?? 0)) * 96))} min left`, []);
  if (ctx.state !== 'ready') return null;
  const common = { labels: ROW_LABELS, onOpen: (v: TitleView) => say(`Open ${v.title}`)(), previewActions, eager: true };
  const wide = withTheme(ctx.theme, { layout: { card: 'landscape', continueCard: 'landscape', caption: 'none' } });
  return (
    <div className="flex flex-col gap-8 py-2">
      <SectionLabel>The banner&apos;s copy shade over a white picture: the copy holds 4.5:1 while the picture beyond its reach stays clear. A look tunes it with --svc-copy-shade, --svc-copy-shade-reach and --svc-copy-shade-color.</SectionLabel>
      <ServiceThemeProvider theme={ctx.theme}>
        <div data-gallery-shade="white">
          <HeroBanner slides={slides.white} labels={HERO_LABELS} motion={false} onOpen={(s) => say(`Open ${s.title}`)()} />
        </div>
      </ServiceThemeProvider>
      <SectionLabel>The same over a dark picture, where the shade should be all but invisible.</SectionLabel>
      <ServiceThemeProvider theme={ctx.theme}>
        <div data-gallery-shade="dark">
          <HeroBanner slides={slides.dark} labels={HERO_LABELS} motion={false} onOpen={(s) => say(`Open ${s.title}`)()} />
        </div>
      </ServiceThemeProvider>
      <SectionLabel>Wide cards with no caption and the title shown over the art (card-art-title), white pictures in turn. Hidden by the kit; a look shows it with display: block.</SectionLabel>
      <div className={SHOW_FOOT} data-gallery-foot="">
        <ServiceThemeProvider theme={wide}>
          <TitleRow id="gallery-art-title" title="Wide cards, title over the art" titles={cards} {...common} />
          <ContinueRow id="gallery-art-time-left" title="Continue watching, time left over the art" titles={resume} timeLeft={timeLeft} {...common} />
        </ServiceThemeProvider>
      </div>
    </div>
  );
}

export const section: GallerySection = {
  id: 'content-legibility',
  title: 'Words over pictures: banner shade, titles and time left over card art',
  order: 22,
  render: (ctx) => <Legibility ctx={ctx} />,
};
