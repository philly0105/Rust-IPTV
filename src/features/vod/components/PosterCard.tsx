import { Lock } from 'lucide-react';
import { createContext, memo, useContext, useMemo, type ComponentPropsWithRef, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { itemKey, type ItemRef, type ItemSnapshot, type SeriesItem, type VodItem } from '@/api/types';
import { useMyListState, type MyListStatus } from '@/features/mylist/hooks/useMyList';
import { listSeparator } from '@/lib/intl';
import { CARD_ART, CARD_ART_CURSOR, CARD_ROOT, NameTile, Poster, ProgressBar, Skeleton, WatchedChip, cn } from '@/ui';

import { usePrefetchIntent, type PrefetchIntent, type PrefetchTarget } from '../hooks/prefetch';
import { formatRating } from '../lib/format';
import { languageName, type ItemLanguage } from '../lib/language';

export interface PosterCardProps {
  /** Pass `titleBase`, so a year already in `year`/`meta` is not said twice. */
  title: string;
  /** Full title for the accessible name when `title` is shortened (defaults to `title`). */
  fullTitle?: string;
  href: string;
  posterUrl?: string;
  year?: number;
  rating?: number;
  /** 0..1 watched fraction; a thin bar over the poster when > 0 (not on a watched title, which shows its tick instead). */
  progress?: number;
  /** Watched as a whole (C4): a tick on the poster's top-end corner. */
  watched?: boolean | undefined;
  /** Small overlay in the top-left corner (source badge, "New"). */
  badge?: ReactNode;
  /** Text of `badge` for the card's accessible name (the overlay itself is decorative). */
  badgeLabel?: string;
  /** What the accessible name says after the title (overrides year); the caption's second line. */
  meta?: ReactNode;
  /** Audio language from the provider title or category (`itemLanguage`), for the accessible name. */
  language?: ItemLanguage | undefined;
  /**
   * Name and year under the poster. A poster names itself, and one that opens (`OpenTitle`) shows the
   * rest, so this is for the ones that do neither: a TMDB title that leads into the search, a face.
   */
  caption?: boolean;
  index?: number;
  onClick?: (e: MouseEvent<HTMLAnchorElement>) => void;
  className?: string;
  /** The link's tab index under a roving tabindex (a rail's `rail.tabIndex`). */
  tabIndex?: number | undefined;
  /** Keyboard cursor of a listbox grid (aria-activedescendant) rests here. */
  active?: boolean;
  /**
   * False inside a listbox option (VirtualGrid): render a plain block instead
   * of a link, because an interactive element inside an option is
   * `nested-interactive`. The grid's onSelect/Enter does the navigation, and
   * the card text becomes the option's accessible name.
   */
  interactive?: boolean;
  /**
   * The title My List saves (C3): the card's name says "In My List" once it is saved. Saving is on the
   * opened card, in the poster's menu and on S, which the rail or grid binds.
   */
  myList?: { itemRef: ItemRef; snapshot: ItemSnapshot } | undefined;
  /**
   * The detail page this card opens, warmed when the pointer rests on the card or it takes
   * focus (C4). Its source also routes the poster through that source's image cache rules.
   */
  prefetch?: PrefetchTarget | undefined;
  /** Ready-made intent handlers (a TMDB rail's search link); used instead of `prefetch`. */
  intent?: PrefetchIntent | undefined;
  /** The source the artwork belongs to, when `prefetch` and `myList` do not name it. */
  sourceId?: string | undefined;
  /** Parental Ask mode: the title asks for the PIN before it opens (a lock on the poster, and in its name). */
  locked?: boolean | undefined;
  /** False for one that has nothing to open into (a TMDB title none of the sources has). */
  opens?: boolean | undefined;
  /** More for the link itself: a row's Tab stop and marks, its menu's handlers. */
  link?: Omit<ComponentPropsWithRef<'a'>, 'href' | 'children'> | undefined;
}

/** The My List target for a catalog movie or series. */
export function myListTarget(item: VodItem | SeriesItem): { itemRef: ItemRef; snapshot: ItemSnapshot } {
  const snapshot: ItemSnapshot = { title: item.titleBase || item.title, contentType: item.ref.contentType };
  if (item.posterUrl) snapshot.posterUrl = item.posterUrl;
  if (item.year) snapshot.subtitle = String(item.year);
  return { itemRef: item.ref, snapshot };
}

/**
 * Accessible name for a poster card: the full title, the year once (unless the
 * title already carries it), a plain-text secondary line, the badge text, and
 * the rating as a sentence. Without it the name read "8.2Black Harbor (2026)2026".
 */
export function posterCardLabel(parts: {
  title: string;
  year?: number | undefined;
  meta?: ReactNode;
  badgeLabel?: string | undefined;
  languageLabel?: string | undefined;
  rating?: string | undefined;
  ratedLabel: (rating: string) => string;
  /** "40% watched" when the title has a saved position. */
  progressLabel?: string | undefined;
  /** "Watched" when the title is watched as a whole. */
  watchedLabel?: string | undefined;
  /** "Locked" when the title asks for the PIN. */
  lockedLabel?: string | undefined;
  /** UI language, for the separator between the parts (", " in English). */
  language?: string | undefined;
}): string {
  const yearText = parts.year !== undefined ? String(parts.year) : undefined;
  const name = yearText && !parts.title.includes(yearText) ? `${parts.title} (${yearText})` : parts.title;
  const out = [name];
  const meta = typeof parts.meta === 'string' || typeof parts.meta === 'number' ? String(parts.meta).trim() : '';
  if (meta && !name.includes(meta)) out.push(meta);
  if (parts.languageLabel) out.push(parts.languageLabel);
  if (parts.badgeLabel) out.push(parts.badgeLabel);
  if (parts.rating) out.push(parts.ratedLabel(parts.rating));
  if (parts.watchedLabel) out.push(parts.watchedLabel);
  if (parts.progressLabel) out.push(parts.progressLabel);
  if (parts.lockedLabel) out.push(parts.lockedLabel);
  return out.join(listSeparator(parts.language));
}

/**
 * My List and the strings for every card of one grid or rail: read once, instead of a list observer
 * and `useTranslation` calls per card (L2-vod-1), which a fast scroll paid for in GC pauses
 * (L3-perf-ui-3).
 */
interface GridMyList {
  keys: ReadonlySet<string>;
  status: MyListStatus;
  t: TFunction;
  language: string;
}

const GridMyListContext = createContext<GridMyList | null>(null);

function useGridMyList(): GridMyList {
  const { keys, status } = useMyListState();
  const { t, i18n } = useTranslation('vod');
  const { language } = i18n;
  return useMemo(() => ({ keys, status, t, language }), [keys, status, t, language]);
}

/** Wrap posters in this so they share one subscription to My List, for the "In My List" in their names. */
export function GridMyListProvider({ children }: { children: ReactNode }) {
  return <GridMyListContext.Provider value={useGridMyList()}>{children}</GridMyListContext.Provider>;
}

/**
 * Poster tile used by grids and rails: the picture alone, which names itself; a title without one is a
 * tile with its name on it. What is known about it is on the card it opens into (`OpenTitle`), so the
 * poster keeps only what tells titles apart at a glance: seen, how far, locked. Hover, focus, press and
 * the grid's keyboard cursor are the shared card states (src/ui/card.ts).
 */
export const PosterCard = memo(function PosterCard(props: PosterCardProps) {
  const shared = useContext(GridMyListContext);
  if (shared) return <PosterCardBody {...props} list={shared} t={shared.t} locale={shared.language} />;
  // A grid cell's name says when its title is saved, so outside a shared list it reads the list itself.
  if (props.myList && props.interactive === false) return <PosterCardOwnList {...props} />;
  return <PosterCardOwnText {...props} />;
});

function PosterCardOwnList(props: PosterCardProps) {
  const list = useGridMyList();
  return <PosterCardBody {...props} list={list} t={list.t} locale={list.language} />;
}

function PosterCardOwnText(props: PosterCardProps) {
  const { t, i18n } = useTranslation('vod');
  return <PosterCardBody {...props} t={t} locale={i18n.language} />;
}

function PosterCardBody({
  title,
  fullTitle,
  href,
  posterUrl,
  year,
  rating,
  progress,
  watched,
  badge,
  badgeLabel,
  meta,
  language,
  caption,
  index,
  onClick,
  className,
  tabIndex,
  active,
  interactive = true,
  myList,
  prefetch,
  intent,
  sourceId,
  locked,
  opens = true,
  link,
  list,
  t,
  locale,
}: PosterCardProps & { list?: GridMyList; t: TFunction; locale: string }) {
  // Until the list is known nothing counts as saved (useInMyList's rule).
  const saved = !!myList && !!list && list.status === 'ready' && list.keys.has(itemKey(myList.itemRef));
  const ownIntent = usePrefetchIntent(intent ? null : (prefetch ?? null));
  const { onPointerEnter: warm, onPointerLeave, onFocus, onBlur } = intent ?? ownIntent;
  const artSourceId = sourceId ?? prefetch?.ref.sourceId ?? myList?.itemRef.sourceId;
  const r = formatRating(rating, locale);
  const langName = language ? languageName(language, locale, (g) => t(`languageGroup_${g}`)) : undefined;
  const hasProgress = showsProgress(progress, watched);
  const label = posterCardLabel({
    title: fullTitle ?? title,
    year,
    meta,
    badgeLabel,
    languageLabel: langName,
    rating: r ?? undefined,
    ratedLabel: (v) => t('posterRated', { rating: v }),
    progressLabel: hasProgress ? t('percentWatched', { percent: Math.max(1, Math.round(Math.min(1, progress) * 100)) }) : undefined,
    watchedLabel: watched ? t('watched') : undefined,
    lockedLabel: locked ? t('locked') : undefined,
    language: locale,
  });
  const fullLabel = saved ? `${label}${listSeparator(locale)}${t('posterInMyList')}` : label;
  const second = meta ?? year;
  const content = (
    <>
      {/* A locked title stays shut: its card would tell what the PIN is there to keep. */}
      <div data-open-art={locked || !opens ? undefined : ''} className={cn(CARD_ART, 'group/art', active && CARD_ART_CURSOR)}>
        {/* The frame's ring is the edge; the poster's own hairline would double it. */}
        <Poster src={posterUrl} sourceId={artSourceId} alt="" label={title} aspect="poster" className="after:hidden" fallback={<NameTile title={title} />} />
        {(badge || locked) && (
          <div aria-hidden className="pointer-events-none absolute start-2 top-2 flex min-w-0 max-w-[calc(100%-1rem)] gap-1">
            {locked && (
              <span data-testid="poster-locked" className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-glass-strong text-on-glass">
                <Lock aria-hidden size={12} strokeWidth={2.75} />
              </span>
            )}
            {badge}
          </div>
        )}
        {watched && <WatchedChip className="absolute end-2 top-2" testId="poster-watched" />}
        {hasProgress && (
          // Glass on the artwork in every theme; the link's name already says how far, so the bar is drawn only.
          <div className="pointer-events-none absolute inset-x-2.5 bottom-2.5">
            <ProgressBar value={progress} max={1} tone="glass" decorative />
          </div>
        )}
      </div>
      {caption && (
        <div className="mt-2.5 min-w-0">
          <div dir="auto" title={title} className="truncate text-match-parent text-ui font-semibold text-fg">
            {title}
          </div>
          {second !== undefined && second !== null && second !== '' && <div className="truncate text-body-sm text-fg-muted tabular">{second}</div>}
        </div>
      )}
    </>
  );
  const classes = cn(CARD_ROOT, 'block min-w-0 rounded-lg', className);
  if (!interactive) {
    return (
      // A named, non-interactive group: its label becomes the option's accessible name.
      // Focus stays on the listbox (aria-activedescendant), so only the pointer warms the page here.
      <div
        role="group"
        aria-label={fullLabel}
        data-grid-index={index}
        data-poster-card=""
        className={classes}
        onPointerEnter={(e: PointerEvent<HTMLElement>) => warm(e)}
        onPointerLeave={onPointerLeave}
      >
        {content}
      </div>
    );
  }
  return (
    <Link
      to={href}
      onClick={onClick}
      onPointerEnter={(e: PointerEvent<HTMLElement>) => warm(e)}
      onPointerLeave={onPointerLeave}
      onFocus={onFocus}
      onBlur={onBlur}
      data-grid-index={index}
      tabIndex={tabIndex}
      aria-label={fullLabel}
      {...link}
      className={cn(classes, link?.className)}
    >
      {content}
    </Link>
  );
}

/** A saved position draws the bar, unless the title is watched: its tick says that, and a part-filled bar would contradict it. */
function showsProgress(progress: number | undefined, watched: boolean | undefined): progress is number {
  return !watched && progress !== undefined && Number.isFinite(progress) && progress > 0;
}

/** Placeholder with the same footprint as `PosterCard`. */
export function PosterCardSkeleton({ caption, className }: { caption?: boolean; className?: string }) {
  return (
    <div aria-hidden className={cn('min-w-0', className)}>
      <div className="skeleton-surface w-full rounded-lg motion-safe:animate-shimmer" style={{ aspectRatio: 2 / 3 }} />
      {caption && (
        <>
          <Skeleton className="mt-3.5 h-3.5 w-4/5" />
          <Skeleton className="mt-2 h-3 w-2/5 opacity-70" />
        </>
      )}
    </div>
  );
}
