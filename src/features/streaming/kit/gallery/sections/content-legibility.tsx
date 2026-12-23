/**
 * Gallery: words over pictures, at their worst case. The banner over a plain white picture, a mid
 * grey one and a dark one, so the copy shade can be judged (and measured) where it matters, where
 * an edge would show most, and where it should cost nothing; the white picture again in the two
 * layouts the look does not use; wide cards and continue cards with the title and the time left
 * shown over their art, which the kit hides until a look opts in. Opened in a window narrower than
 * 640 px, the banners take the phone layout: copy at the foot under a clear room.
 */

import { useMemo } from 'react';

import { ContinueRow, HeroBanner, TitleRow, type HeroSlideView, type HeroVariant, type TitleView } from '../../content';
import { ServiceThemeProvider } from '../../loader/context';
import type { GalleryContext, GallerySection } from '../types';
import { HERO_LABELS, ROW_LABELS, SectionLabel, galleryTitles, heroActions, previewActions, say, withTheme } from './content-data';

/** A flat picture drawn in the page, `w` by `h`. No request leaves the page. */
function flatPicture(fill: string, w: number, h: number): string {
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${fill}"/></svg>`)}`;
}

const WHITE_WIDE = flatPicture('#ffffff', 1600, 900);
const GREY_WIDE = flatPicture('#808080', 1600, 900);
const DARK_WIDE = flatPicture('#101318', 1600, 900);

const TONES = [
  { key: 'white', url: WHITE_WIDE, kicker: 'Over a white picture' },
  { key: 'grey', url: GREY_WIDE, kicker: 'Over a mid grey picture' },
  { key: 'dark', url: DARK_WIDE, kicker: 'Over a dark picture' },
] as const;

/** Shows the words over the art inside this section only. Important, because the kit's rules sit outside any cascade layer and beat a utility. */
const SHOW_FOOT = '[&_[data-svc=card-art-title]]:block! [&_[data-svc=card-time-left]]:block!';

function Legibility({ ctx }: { ctx: GalleryContext }) {
  const slides = useMemo(() => {
    const titles = galleryTitles(3, 29);
    return TONES.map((tone, i): { key: string; slides: HeroSlideView[] } => {
      const v = titles[i]!;
      return {
        key: tone.key,
        slides: [{ ...v, backdropUrl: tone.url, kicker: tone.kicker, plot: v.plot ?? 'A lighthouse keeper finds a second light on the far side of the bay, and nobody on the island will say who tends it.', actions: heroActions(v.title) }],
      };
    });
  }, []);
  const otherLayouts = useMemo((): HeroVariant[] => (['billboard', 'spotlight', 'carousel'] as const).filter((v) => v !== ctx.theme.layout.hero), [ctx.theme]);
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
      <SectionLabel>
        The banner&apos;s copy shade: light falling off from the banner&apos;s start edge and foot as far as the copy reaches. Over white the copy holds 4.5:1 and the picture beyond the fade stays untouched; over mid grey no edge, corner or band should show; over dark it should cost nothing. A look tunes it with --svc-copy-shade, --svc-copy-shade-reach (or its -inline and -block halves) and --svc-copy-shade-color.
      </SectionLabel>
      {slides.map((tone) => (
        <ServiceThemeProvider key={tone.key} theme={ctx.theme}>
          <div data-gallery-shade={tone.key}>
            <HeroBanner slides={tone.slides} labels={HERO_LABELS} motion={false} onOpen={(s) => say(`Open ${s.title}`)()} />
          </div>
        </ServiceThemeProvider>
      ))}
      <SectionLabel>The white picture in the layouts this look does not use, where the shade follows centred copy and a carousel card.</SectionLabel>
      {otherLayouts.map((variant) => (
        <ServiceThemeProvider key={variant} theme={ctx.theme}>
          <div data-gallery-shade={`white-${variant}`}>
            <HeroBanner slides={slides[0]!.slides} labels={HERO_LABELS} motion={false} variant={variant} onOpen={(s) => say(`Open ${s.title}`)()} />
          </div>
        </ServiceThemeProvider>
      ))}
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
