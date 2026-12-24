import { Play } from 'lucide-react';
import { useMemo, useRef, type MouseEvent as ReactMouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { useRpcQuery } from '@/api/query';
import type { ItemRef, SeriesItem, SourceKind, VodItem } from '@/api/types';
import { MyListButton } from '@/features/mylist/components/MyListButton';
import { focusRoom, type RoomArt } from '@/shell/ambient';
import { Button, Facts, OpenCard, WideArt, type OpenAt, type OpenCards } from '@/ui';

import { useFormatRuntime } from '../hooks/useFormatRuntime';
import { useStartTitle, useTitleAtHand } from '../hooks/useStartTitle';
import { formatRating } from '../lib/format';
import { playLabel } from '../lib/playLabel';
import { useTitleLinks } from '../lib/titleLinks';
import { RatingFact } from './RatingFact';

/** What a poster knows of its title, for the card it opens into. */
export interface OpenTitleItem {
  ref: ItemRef;
  /** `titleBase`, the title without its year. */
  title: string;
  /** The provider's title, for the player and the card's tooltip. Defaults to `title`. */
  playerTitle?: string | undefined;
  year?: number | undefined;
  rating?: number | undefined;
  genres?: readonly string[] | undefined;
  posterUrl?: string | undefined;
  backdropUrl?: string | undefined;
  /** The title's group, so the parental gate can check group locks. */
  categoryId?: string | undefined;
}

/** The opened card's facts of a catalog row. */
export function titleOf(item: VodItem | SeriesItem): OpenTitleItem {
  const { ref, title, year, rating, genres, posterUrl, backdropUrl, categoryId } = item;
  return { ref, title: item.titleBase || title, playerTitle: title, year, rating, genres, posterUrl, backdropUrl, categoryId };
}

/** The art a title gives the room its colour with: the wide picture, else the poster, else its name. */
export function titleArt(item: Pick<OpenTitleItem, 'ref' | 'title' | 'posterUrl' | 'backdropUrl'>): RoomArt {
  return { url: item.backdropUrl ?? item.posterUrl ?? null, sourceId: item.ref.sourceId, name: item.title };
}

export interface OpenTitlesOptions<T> {
  /** What a card of the row is about. Catalog rows are taken as they are (`titleOf`). */
  title(entry: T): OpenTitleItem;
  /** The kind of the source the title is from; without it the card has no Play. */
  sourceKind(entry: T): SourceKind | undefined;
  /** The link's click, for a page that remembers its place first. */
  onOpen?: ((entry: T, e: ReactMouseEvent<HTMLAnchorElement>, index: number) => void) | undefined;
  /** The poster's menu, on a right click on the opened card. */
  menu?: ((entry: T, index: number, pos: { x: number; y: number }) => void) | null | undefined;
}

/**
 * The `open` prop of a row or grid of posters: each opens into its title's card, and the room takes
 * the title's colour while it is open. Stable, so a page that renders again leaves the row alone.
 */
export function useOpenTitles<T>(options: OpenTitlesOptions<T>): OpenCards<T> {
  const opts = useRef(options);
  opts.current = options;
  const { detailHref } = useTitleLinks();
  return useMemo(
    () => ({
      render: (entry, index, at) => {
        const { title, sourceKind, onOpen, menu } = opts.current;
        const item = title(entry);
        return (
          <OpenTitle
            at={at}
            item={item}
            sourceKind={sourceKind(entry)}
            href={detailHref(item.ref) ?? '#'}
            onOpen={onOpen && ((e) => onOpen(entry, e, index))}
            onMenu={menu ? (pos) => menu(entry, index, pos) : undefined}
          />
        );
      },
      onOpen: (entry) => focusRoom(entry === null ? null : titleArt(opts.current.title(entry))),
    }),
    [detailHref],
  );
}

export interface OpenTitleProps {
  at: OpenAt;
  item: OpenTitleItem;
  sourceKind: SourceKind | undefined;
  href: string;
  /** The link's click, for a page that remembers its place first. */
  onOpen?: ((e: ReactMouseEvent<HTMLAnchorElement>) => void) | undefined;
  /** The poster's own menu. */
  onMenu?: ((pos: { x: number; y: number }) => void) | undefined;
}

/**
 * A poster, opened: the title's wide picture, its name and what it is, Play and My List. A press beside
 * the buttons opens its page, as a press on the poster does. All it shows comes from what the app has
 * already (the catalog row, the details the hover before it asked for, the saved position).
 */
export function OpenTitle({ at, item, sourceKind, href, onOpen, onMenu }: OpenTitleProps) {
  const { t, i18n } = useTranslation('vod');
  const { ref, title } = item;
  // A portal keeps its titles to itself: the catalog has no row of one, and says so with an error.
  const row = useRpcQuery('catalog.item', { ref }, { enabled: !!sourceKind && sourceKind !== 'stalker', staleTime: 10 * 60_000 }).data;
  const known = row && 'title' in row ? (row as VodItem | SeriesItem) : undefined;
  const { model, seasonCount, start } = useTitleAtHand(ref, sourceKind);
  const play = useStartTitle();
  const runtime = useFormatRuntime();
  const wide = item.backdropUrl ?? known?.backdropUrl ?? model?.backdropUrl;
  const poster = item.posterUrl ?? known?.posterUrl ?? model?.posterUrl;
  const rating = formatRating(item.rating ?? known?.rating ?? model?.rating, i18n.language);
  const genre = (item.genres?.length ? item.genres : known?.genres?.length ? known.genres : model?.genres)?.[0];
  const seconds = (known as VodItem | undefined)?.durationSeconds ?? model?.durationSeconds;
  const label = playLabel(start, t, i18n.language);
  // The name as the provider wrote it, where it says more: "EN | Black Harbor 4K (2026)".
  const own = item.playerTitle && item.playerTitle !== title && item.playerTitle !== `${title} (${item.year})` ? item.playerTitle : undefined;
  return (
    <OpenCard
      box={at.box}
      open={at.open}
      art={<WideArt title={title} wide={wide} poster={poster} sourceId={ref.sourceId} width={at.box.wide} posterAt="end" eager />}
      press={
        // The poster under it is the card's link for the keyboard and for screen readers.
        <Link
          to={href}
          tabIndex={-1}
          aria-hidden
          title={own}
          onClick={onOpen}
          onContextMenu={
            onMenu
              ? (e) => {
                  e.preventDefault();
                  onMenu({ x: e.clientX, y: e.clientY });
                }
              : undefined
          }
          className="absolute inset-0"
          data-testid="open-title-link"
        />
      }
    >
      <span dir="auto" aria-hidden className="line-clamp-2 text-match-parent text-[1.5rem] leading-[1.08] font-bold tracking-[-0.03em] text-balance text-fg">
        {title}
      </span>
      <Facts
        small
        items={[
          item.year ?? known?.year ?? model?.year,
          ref.contentType === 'movie' ? runtime(seconds) : seasonCount > 0 && t('seasonCount', { count: seasonCount }),
          rating && <RatingFact key="rating" rating={rating} small />,
          genre,
        ]}
      />
      <span className="mt-1 flex items-center gap-2">
        <Button
          size="md"
          variant="primary"
          icon={<Play aria-hidden size={16} className="fill-current" />}
          disabled={!sourceKind}
          aria-label={`${label}: ${title}`}
          onClick={() =>
            sourceKind &&
            void play({
              ref,
              sourceKind,
              title: item.playerTitle ?? title,
              ...(item.posterUrl ? { posterUrl: item.posterUrl } : {}),
              ...(item.categoryId ? { categoryId: item.categoryId } : {}),
            })
          }
          data-testid="open-title-play"
        >
          {label}
        </Button>
        <MyListButton
          itemRef={ref}
          snapshot={{ title, contentType: ref.contentType, ...(item.posterUrl ? { posterUrl: item.posterUrl } : {}), ...(item.year ? { subtitle: String(item.year) } : {}) }}
          variant="round"
          size="md"
        />
      </span>
    </OpenCard>
  );
}
