/**
 * Shared data for the content sections of the gallery: invented titles from the test fixtures,
 * artwork drawn in the page, and the plain English labels a page would translate. No section
 * here: the gallery skips a file without a `section` export.
 */

import { BookmarkPlus, Info, Play } from 'lucide-react';
import type { ReactNode } from 'react';

import { SERVICE_NAMES, type ServiceId } from '@/api/types';
import { makeTitles } from '@/features/streaming/test/fixtures';
import { Button, IconButton, toast } from '@/ui';

import type { ServiceTheme } from '../../theme';
import type { BrandTileView, HeroLabels, HeroSlideView, TitleRowLabels, TitleView } from '../../content';
import { titleView } from '../../content';

export const say = (title: string) => () => toast({ title });

/** A wide picture drawn in the page: two hues and a soft horizon, no text. */
export function drawnBackdrop(hue: number, variant = 0): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900">` +
    `<defs><radialGradient id="s" cx="${70 - variant * 20}%" cy="30%" r="70%"><stop offset="0" stop-color="hsl(${hue} 70% 62%)"/><stop offset="1" stop-color="hsl(${(hue + 50) % 360} 55% 12%)"/></radialGradient>` +
    `<linearGradient id="h" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="hsl(${(hue + 20) % 360} 60% 30%)" stop-opacity="0"/><stop offset="1" stop-color="hsl(${(hue + 200) % 360} 40% 8%)"/></linearGradient></defs>` +
    `<rect width="1600" height="900" fill="url(#s)"/>` +
    `<path d="M0 640 C 300 560 520 700 820 620 S 1300 520 1600 600 V900 H0Z" fill="url(#h)"/>` +
    `<circle cx="${1180 - variant * 500}" cy="260" r="120" fill="hsl(${(hue + 30) % 360} 90% 82%)" opacity="0.55"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** An upright picture drawn in the page. */
export function drawnPoster(hue: number): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 600">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="0.4" y2="1"><stop offset="0" stop-color="hsl(${hue} 65% 55%)"/><stop offset="1" stop-color="hsl(${(hue + 60) % 360} 60% 14%)"/></linearGradient></defs>` +
    `<rect width="400" height="600" fill="url(#g)"/><circle cx="200" cy="230" r="110" fill="hsl(${(hue + 25) % 360} 85% 80%)" opacity="0.45"/>` +
    `<rect x="40" y="430" width="320" height="10" rx="5" fill="#fff" opacity="0.35"/><rect x="90" y="456" width="220" height="8" rx="4" fill="#fff" opacity="0.25"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const BADGE_TEXT = ['4K', 'Kids', 'Docs', 'Dolby Vision'] as const;

/** `count` titles as cards show them, with drawn art and a spread of marks. */
export function galleryTitles(count: number, seed = 3): TitleView[] {
  return makeTitles(count, seed).map((t, i) => {
    const hue = (i * 47 + seed * 31) % 360;
    const view = titleView(t, {
      ...(i % 5 === 1 ? { progress: 0.18 + (i % 4) * 0.2 } : {}),
      ...(i % 7 === 3 ? { watched: true } : {}),
      ...(i % 6 === 2 ? { onMyList: true } : {}),
      ...(i % 11 === 9 ? { locked: true } : {}),
      ...(i % 4 === 0 ? { badges: [BADGE_TEXT[(i / 4) % BADGE_TEXT.length]!] } : {}),
    });
    view.posterUrl = drawnPoster(hue);
    if (i % 3 !== 2) view.backdropUrl = drawnBackdrop(hue, i % 2);
    else delete view.backdropUrl;
    view.meta = [view.year, view.genres?.slice(0, 2).join(', ')].filter(Boolean).join('   ');
    return view;
  });
}

export const ROW_LABELS: TitleRowLabels = {
  previous: 'Previous titles',
  next: 'More titles',
  watched: 'Watched',
  onMyList: 'On My List',
  locked: 'Locked',
  progress: (f) => `${Math.round(f * 100)}% watched`,
  ratingLabel: (r) => `Rated ${r.toFixed(1)}`,
};

export const HERO_LABELS: HeroLabels = {
  region: 'Featured',
  roleDescription: 'carousel',
  slide: 'slide',
  slidePosition: (i, n) => `Slide ${i} of ${n}`,
  previous: 'Previous slide',
  next: 'Next slide',
  pause: 'Pause the slides',
  play: 'Play the slides',
  ticks: 'Choose a slide',
  trailer: (title) => `Trailer: ${title}`,
};

/**
 * The banner's actions as the pages build them: Play (primary), More info, and My List as an
 * icon-only round button, so a look author sees the icon-only action here too.
 */
export function heroActions(title: string): ReactNode {
  return (
    <>
      <Button variant="primary" size="lg" onClick={say(`Play ${title}`)}>
        <Play aria-hidden size={18} fill="currentColor" />
        Play
      </Button>
      <Button variant="secondary" size="lg" onClick={say(`More about ${title}`)}>
        <Info aria-hidden size={18} />
        More info
      </Button>
      <IconButton variant="secondary" size="lg" label={`My List: ${title}`} icon={<BookmarkPlus aria-hidden size={18} />} onClick={say(`Add ${title} to My List`)} />
    </>
  );
}

/** The preview panel's actions as the pages build them: Play, then My List and More info as icons. */
export function previewActions(view: TitleView): ReactNode {
  return (
    <>
      <Button variant="primary" size="sm" onClick={say(`Play ${view.title}`)}>
        <Play aria-hidden size={14} fill="currentColor" />
        Play
      </Button>
      <IconButton variant="secondary" size="sm" label={`My List: ${view.title}`} icon={<BookmarkPlus aria-hidden size={16} />} onClick={say(`Add ${view.title} to My List`)} />
      <IconButton variant="secondary" size="sm" label="More info" icon={<Info aria-hidden size={16} />} onClick={say(`More about ${view.title}`)} />
    </>
  );
}

/** Five slides: art from the provider, from a later lookup, a poster only, nothing at all. */
export function gallerySlides(service: ServiceId): HeroSlideView[] {
  const views = galleryTitles(5, 11);
  const name = SERVICE_NAMES[service];
  return views.map((v, i) => {
    const slide: HeroSlideView = { ...v, kicker: i === 0 ? `New on ${name}` : i === 1 ? 'Top rated' : undefined, actions: heroActions(v.title) };
    const hue = (i * 71 + 200) % 360;
    if (i === 0) slide.backdropUrl = drawnBackdrop(hue, 0);
    if (i === 1) {
      delete slide.backdropUrl;
      slide.extraBackdropUrl = drawnBackdrop(hue, 1);
    }
    if (i === 2) delete slide.backdropUrl;
    if (i === 3) {
      delete slide.backdropUrl;
      delete slide.posterUrl;
    }
    if (i === 4) slide.backdropUrl = drawnBackdrop(hue, 1);
    if (!slide.kicker) delete slide.kicker;
    return slide;
  });
}

export const BRAND_TILES: BrandTileView[] = [
  { facet: 'marvel', name: 'Marvel', count: '14 titles' },
  { facet: 'pixar', name: 'Pixar', count: '9 titles', artUrl: drawnBackdrop(195, 1) },
  { facet: 'star-wars', name: 'Star Wars', count: '6 titles' },
  { facet: 'nat-geo', name: 'National Geographic', count: '22 titles', artUrl: drawnBackdrop(48, 0) },
];

/** The look with one motion or layout choice swapped, for sections that show each variant. */
export function withTheme(theme: ServiceTheme, patch: { motion?: Partial<ServiceTheme['motion']>; layout?: Partial<ServiceTheme['layout']> }): ServiceTheme {
  return { ...theme, motion: { ...theme.motion, ...patch.motion }, layout: { ...theme.layout, ...patch.layout } };
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return <p className="px-(--page-gutter) pt-2 text-sm font-semibold text-fg-muted">{children}</p>;
}
