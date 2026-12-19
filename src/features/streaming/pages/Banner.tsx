/**
 * The banner of Home, Series and Movies: the newest titles that can carry one. It asks for titles
 * with a provider backdrop first and falls back to the newest titles of any kind (the kit then
 * draws their posters as a colour field). With TMDB on, the slide on show and the next one get a
 * backdrop, an overview and a trailer key through the detail page's own TMDB lookups, so the
 * answers are shared with the title page; the slides further on ask for nothing.
 *
 * Play starts through `usePlayTitle` (movies play, resuming where a position exists; series open
 * their page, where the episodes are).
 */

import { Info, Play, RotateCcw } from 'lucide-react';
import { memo, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';

import type { ServiceId, ServiceKind, ServiceTitle, ServiceTitlesArgs } from '@/api/types';
import { SERVICE_NAMES } from '@/api/types';
import { MyListButton } from '@/features/mylist/components/MyListButton';
import { resumeKey, useSettings, useSourceMap, useTmdbMovie, useTmdbTv } from '@/features/vod/hooks/queries';
import { usePlayTitle } from '@/features/vod/hooks/usePlayTitle';
import { Button, buttonClass } from '@/ui';

import { useServiceTitles } from '../hooks/queries';
import { HeroBanner, HeroSkeleton, viewMyListTarget, type HeroLabels, type HeroSlideView, type TitleView } from '../kit/content';
import { serviceTitlePath } from '../nav';
import { categoryIdOf, useTabMarks, useTitleViews } from './shared';

/** Slides in the banner. */
export const BANNER_SLIDES = 6;
/** The size of the banner's text actions, Play and More info alike. */
const BANNER_ACTION_SIZE = 'lg';

export interface BannerProps {
  service: ServiceId;
  kind?: ServiceKind;
  lang: string | undefined;
  /** The smaller banner of Series and Movies. */
  compact?: boolean;
  /** Told once the banner knows whether it has slides (the page pads its first row when not). */
  onSlides?(count: number): void;
}

export function Banner({ service, kind, lang, compact, onSlides }: BannerProps) {
  const { t } = useTranslation('streaming');
  const settings = useSettings();
  const name = SERVICE_NAMES[service];

  const withArt = useMemo<ServiceTitlesArgs>(() => strip({ service, kind, lang, sort: 'added', withBackdrop: true, limit: BANNER_SLIDES }), [service, kind, lang]);
  const anyArt = useMemo<ServiceTitlesArgs>(() => strip({ service, kind, lang, sort: 'added', limit: BANNER_SLIDES }), [service, kind, lang]);
  const first = useServiceTitles(withArt);
  const needFallback = first.data !== undefined && first.data.items.length === 0;
  const fallback = useServiceTitles(anyArt, { enabled: needFallback });
  const entries = needFallback ? fallback.data?.items : first.data?.items;
  const views = useTitleViews(entries);
  const settled = entries !== undefined || first.isError;

  useEffect(() => {
    if (settled) onSlides?.(views?.length ?? 0);
  }, [settled, views?.length, onSlides]);

  // Which slide is on show, as the banner reports it, so TMDB is asked for it and the next.
  const [shown, setShown] = useState(0);
  const tmdbOn = settings.tmdb.enabled;
  const count = entries?.length ?? 0;
  const active = shown < count ? shown : 0;
  const a = entries?.[active];
  const b = count > 1 ? entries?.[(active + 1) % count] : undefined;
  const extraA = useSlideTmdb(a, tmdbOn);
  const extraB = useSlideTmdb(b, tmdbOn);

  const labels = useMemo<HeroLabels>(
    () => ({
      region: t('heroRegion', { service: name }),
      roleDescription: t('heroRoleDescription'),
      slide: t('heroSlide'),
      // The kit already counts slides from 1.
      slidePosition: (i, n) => t('heroSlidePosition', { index: i, count: n }),
      previous: t('heroPrevious'),
      next: t('heroNext'),
      pause: t('heroPause'),
      play: t('heroPlay'),
      ticks: t('heroTicks'),
      trailer: (title) => t('heroTrailer', { title }),
    }),
    [t, name],
  );

  const kicker = t('heroKicker', { service: name });
  const slides = useMemo<HeroSlideView[] | undefined>(() => {
    if (!views || !entries) return undefined;
    return views.map((view, i) => {
      const entry = entries[i]!;
      const extra = entry === a ? extraA : entry === b ? extraB : undefined;
      const slide: HeroSlideView = { ...view, kicker, actions: <SlideActions service={service} view={view} /> };
      if (extra?.backdrop) slide.extraBackdropUrl = extra.backdrop;
      if (extra?.trailer) slide.trailerKey = extra.trailer;
      if (!slide.plot && extra?.overview) slide.plot = extra.overview;
      return slide;
    });
  }, [views, entries, a, b, extraA, extraB, kicker, service]);

  const hrefFor = useMemo(() => (slide: HeroSlideView) => serviceTitlePath(service, slide.ref), [service]);
  const style = compact ? { '--svc-hero-height': 'clamp(18rem, 36vw, min(30rem, 62vh))' } : undefined;

  if (!settled) {
    return (
      <div style={style as React.CSSProperties} data-svc-page="banner" data-compact={compact || undefined}>
        <HeroSkeleton />
      </div>
    );
  }
  if (!slides || slides.length === 0) return null;
  return (
    <div style={style as React.CSSProperties} data-svc-page="banner" data-compact={compact || undefined}>
      <HeroBanner
        slides={slides}
        labels={labels}
        motion={settings.streaming?.heroMotion ?? true}
        trailers={!!settings.streaming?.trailerBanners && tmdbOn}
        hrefFor={hrefFor}
        onActiveChange={setShown}
      />
    </div>
  );
}

function strip(args: ServiceTitlesArgs): ServiceTitlesArgs {
  const out: ServiceTitlesArgs = { service: args.service };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) Object.assign(out, { [k]: v });
  return out;
}

interface SlideExtra {
  backdrop?: string;
  overview?: string;
  trailer?: string;
}

/** TMDB's backdrop, overview and trailer for one slide, through the detail page's lookups. */
function useSlideTmdb(entry: ServiceTitle | undefined, on: boolean): SlideExtra | undefined {
  const item = entry?.item;
  const movie = useTmdbMovie(item?.ref.contentType === 'movie' ? item : undefined, on);
  const tv = useTmdbTv(item?.ref.contentType === 'series' ? item : undefined, on);
  const data = item?.ref.contentType === 'movie' ? movie.data : tv.data;
  return useMemo(() => {
    if (!on || !data) return undefined;
    const out: SlideExtra = {};
    if (data.backdropUrl) out.backdrop = data.backdropUrl;
    if (data.overview) out.overview = data.overview;
    if (data.trailerYoutubeKey) out.trailer = data.trailerYoutubeKey;
    return out;
  }, [on, data]);
}

/**
 * Play or Resume (movies), Episodes (series), More info and My List. Each carries the kit's action
 * hook; My List's button takes it from the kit's DOM pass, which also marks it icon-only.
 */
const SlideActions = memo(function SlideActions({ service, view }: { service: ServiceId; view: TitleView }) {
  const { t } = useTranslation('streaming');
  const href = serviceTitlePath(service, view.ref) ?? '';
  return (
    <>
      <PlayAction view={view} href={href} size={BANNER_ACTION_SIZE} />
      {/* A link, since it goes to a page, drawn as the Button beside it: the same size, type and
          secondary fill, so a look that styles the action hook styles all three alike. */}
      <Link to={href} className={buttonClass('secondary', BANNER_ACTION_SIZE)} data-svc-page="more-info" data-svc="action" data-variant="secondary">
        <Info aria-hidden size={18} />
        {t('moreInfo')}
      </Link>
      <MyListButton {...viewMyListTarget(view)} variant="round" />
    </>
  );
});

/**
 * The primary action for a title: Play or Resume for a movie (through the player's dynamic entry),
 * or a link to a series' page.
 */
export function PlayAction({ view, href, size = 'md' }: { view: TitleView; href: string; size?: 'md' | 'lg' }): ReactNode {
  // The primary action of every group it sits in, carried on the button itself: the kit's marks
  // on this component's element would stop here.
  const hook = { 'data-svc': 'action', 'data-variant': 'primary' } as const;
  const { t } = useTranslation('streaming');
  const play = usePlayTitle();
  const sources = useSourceMap();
  const navigate = useNavigate();
  const marks = useTabMarks();
  const resume = marks.resume.has(resumeKey(view.ref));
  if (view.ref.contentType !== 'movie') {
    return (
      // The name starts with the word on the button, so a voice user's "click Episodes" finds it.
      <Button variant="primary" size={size} onClick={() => navigate(href)} aria-label={t('actionOnTitle', { action: t('episodes'), title: view.title })} data-svc-page="play" {...hook}>
        <Play aria-hidden size={18} />
        {t('episodes')}
      </Button>
    );
  }
  const onPlay = () => {
    const source = sources.get(view.ref.sourceId);
    if (!source) {
      navigate(href);
      return;
    }
    const categoryId = categoryIdOf(view);
    void play({ ref: view.ref, sourceKind: source.kind, title: view.title, ...(view.posterUrl ? { posterUrl: view.posterUrl } : {}), ...(categoryId ? { categoryId } : {}) });
  };
  return (
    <Button variant="primary" size={size} onClick={onPlay} aria-label={resume ? t('resumeTitle', { title: view.title }) : t('playTitle', { title: view.title })} data-svc-page="play" {...hook}>
      {resume ? <RotateCcw aria-hidden size={18} /> : <Play aria-hidden size={18} />}
      {resume ? t('resume') : t('play')}
    </Button>
  );
}

