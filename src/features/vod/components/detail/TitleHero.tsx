import { Check, CircleAlert, HardDriveDownload } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { itemKey, type Download, type ItemRef } from '@/api/types';
import { listSeparator } from '@/lib/intl';
import { Hero, HeroActions, type HeroArt } from '@/shell/Hero';
import { useHeaderTitleAnchor } from '@/shell/store';
import { Billing, cn, Facts, Skeleton, TOUCH_BAND } from '@/ui';

import { formatRating } from '../../lib/format';
import { languageName } from '../../lib/language';
import type { DetailModel } from '../../lib/merge';
import { RatingFact } from '../RatingFact';
import { useDownloadText } from './actions';
import { Story } from './Story';

/** How long the hero waits for a wide picture that may come with the provider's answer, before the poster stands in. */
const PICTURE_WAIT_MS = 700;

/** True for a moment while `waiting`, then not any more: a provider that takes its time gets no empty picture. */
function useWaitABit(waiting: boolean): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setOver(true), PICTURE_WAIT_MS);
    return () => {
      clearTimeout(timer);
      setOver(false);
    };
  }, [waiting]);
  return waiting && !over;
}

export interface TitleHeroProps {
  model: DetailModel;
  itemRef: ItemRef;
  /** This title plays, in the app: the moving picture takes the still's place. */
  playing: boolean;
  /** How long it is: "2h 26m", "3 seasons". */
  length?: string | undefined;
  /** The streaming service it is from, where the app knows. */
  service?: string | undefined;
  /** More facts, after the others: a series' status, watched, its download. */
  facts?: ReactNode[];
  /** What Play starts, where the title does not say it: the episode. */
  line?: string | undefined;
  /** Where Play takes it from, when that is not the provider's own copy of this page. */
  note?: string | undefined;
  /** Something about the page that the user should know (the provider sent no details, the file is gone). */
  notice?: ReactNode;
  /** A row of the list stands in until the provider answers. */
  pending?: boolean;
  /** At the end of the picture, level with the buttons. */
  aside?: ReactNode;
  /** The buttons, the main one first. */
  children: ReactNode;
}

/**
 * The top of a title's page: its picture from edge to edge, its name, what it is about and what can be
 * done. The page's container is `relative isolate`, and its header `bare`.
 */
export function TitleHero({ model, itemRef, playing, length, service, facts = [], line, note, notice, pending = false, aside, children }: TitleHeroProps) {
  const { t, i18n } = useTranslation('vod');
  const title = model.titleBase ?? model.title;
  const rating = formatRating(model.rating, i18n.language);
  const waits = useWaitABit(pending && !model.backdropUrl);
  // A phone's bar says the title once this has scrolled away.
  const name = useHeaderTitleAnchor();
  const art: HeroArt = {
    id: itemKey(itemRef),
    name: title,
    wide: model.backdropUrl,
    // The provider's first; when it is missing or does not load, TMDB's.
    poster: model.posterUrl ?? model.posterFallbackUrl,
    posterFallback: model.posterFallbackUrl,
    sourceId: itemRef.sourceId,
    pending: waits,
  };
  return (
    <Hero size="title" art={art} playing={playing} aside={aside} aria-labelledby="vod-detail-title">
      {/* Focusable from script only: a title opened without a main button lands here (useFocusOnOpen). */}
      <Billing ref={name} id="vod-detail-title" text={title} scale={1.2} tabIndex={-1} className="outline-none" />
      {model.plot && <Story text={model.plot} />}
      <Facts
        data-testid="vod-detail-meta"
        // The line clips what hangs out of it: room below the last of its lines for a finger on the download's link.
        className="pointer-coarse:-mb-[calc(11.5rem/15)] pointer-coarse:pb-[calc(11.5rem/15)]"
        items={[
          model.year,
          length,
          rating && <RatingFact key="rating" rating={rating} />,
          model.genres.length > 0 && (
            <span key="genres" dir="auto">
              {model.genres.slice(0, 3).join(listSeparator(i18n.language))}
            </span>
          ),
          service && <bdi key="service">{service}</bdi>,
          model.language && (
            <span key="language" data-testid="vod-detail-language">
              {languageName(model.language, i18n.language, (g) => t(`languageGroup_${g}`))}
            </span>
          ),
          ...facts,
        ]}
      />
      {line && (
        <p id="vod-detail-line" dir="auto" className="truncate text-match-parent text-[1.0625rem] leading-normal font-semibold text-fg" title={line}>
          {line}
        </p>
      )}
      {(notice || note) && (
        <p role="status" className="flex max-w-[35rem] items-start gap-2 text-body-sm text-fg-muted">
          {notice && <CircleAlert aria-hidden size={16} className="mt-0.5 shrink-0 text-warning" />}
          <span className="min-w-0">{notice ?? note}</span>
        </p>
      )}
      <HeroActions data-testid="vod-hero-actions">
        {/* One group, which a Streaming tab's look finds its buttons in (ServiceTitlePage). */}
        <div className="contents">{children}</div>
      </HeroActions>
    </Hero>
  );
}

/** "Watched" among the facts, for the page itself to say so and not only a menu. */
export function WatchedFact() {
  const { t } = useTranslation('vod');
  return (
    <span className="inline-flex items-center gap-1.5" data-testid="vod-watched-fact">
      <Check aria-hidden size={14} strokeWidth={3} />
      {t('watched')}
    </span>
  );
}

/** How the title's download is doing, among the facts: a link to it. Nothing while there is none. */
export function DownloadFact({ download, href }: { download: Download | undefined; href: string }) {
  if (!download || download.status === 'canceled') return null;
  return <DownloadFactLink download={download} href={download.status === 'completed' ? href : '/downloads'} />;
}

function DownloadFactLink({ download, href }: { download: Download; href: string }) {
  const text = useDownloadText(download);
  return (
    <Link to={href} className={cn('inline-flex items-center gap-1.5 rounded-sm underline-offset-4 hover:text-fg hover:underline', TOUCH_BAND)} data-testid="vod-download-fact">
      <HardDriveDownload aria-hidden size={14} />
      {text}
    </Link>
  );
}

/** The hero's place while the title is not known yet. */
export function TitleHeroSkeleton() {
  const { t } = useTranslation('vod');
  return (
    <>
      <span role="status" className="sr-only">
        {t('loading')}
      </span>
      <Hero size="title" art={null} aria-hidden aria-busy="true" data-testid="vod-hero-skeleton">
        <Skeleton className="h-14 w-[min(26rem,70vw)] rounded-lg" />
        <Skeleton className="mt-1 h-4 w-[min(33rem,78vw)]" />
        <Skeleton className="h-4 w-[min(27rem,62vw)]" />
        <span className="mt-2 flex gap-2.5">
          <Skeleton className="h-13 w-32 rounded-control" />
          <Skeleton className="h-13 w-32 rounded-control" />
          <Skeleton className="size-13 rounded-control" />
        </span>
      </Hero>
    </>
  );
}
