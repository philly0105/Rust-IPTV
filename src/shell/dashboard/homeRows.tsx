/**
 * The rows under Home's picture (performance audit SH-4). Each one is memoized and gets stable props (its
 * items, its query's state, the shared `play`), so one of the ten or so answers of a cold start
 * re-renders the row it belongs to, not every row of up to 24 cards. The page keeps the queries: the
 * shared error, the layout gate and the quiet state read all of them.
 */

// Icons Home already shares with the shell: a lucide glyph that the player also uses (Trash2) was
// grouped into a chunk with player code, which put the player store in Home's first render.
import { CircleCheck, Info, X } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { NavigateFunction } from 'react-router';

import { useRpcQuery } from '@/api/query';
import type { CatalogSearchResult } from '@/api/rpc';
import { itemKey, type Channel, type EpgProgram, type FavoriteEntry, type ItemRef, type PlaybackPosition, type RecentEntry, type SeriesItem, type Source, type TmdbBrief, type VodItem } from '@/api/types';
import { isDesktop } from '@/api/transport';
import { GridMyListProvider } from '@/features/vod/components/PosterCard';
import { titleOf } from '@/features/vod/components/OpenTitle';
import { useRailCardBase } from '@/features/vod/hooks/useRailCardWidth';
import { timeLeftText } from '@/lib/timeLeft';
import { snapshotTitle } from '@/lib/title';
import { Button, whenIdle } from '@/ui';

import { sourceBasePath } from '../railLinks';
import { WIDE_CARD, WIDE_CARD_PHONE } from './cardWidths';
import { ChannelCard, ContinueCard, NameCard, REMOVE_FAVORITE_ID, RailPoster, SearchPoster, SourceCard, itemPath, joinList, useOpenPosters, type CardMenuItem } from './cards';
import { snapshotChannel } from './ChannelCardMenu';
import { DashboardRail, type RailCardProps } from './DashboardRail';
import { useNearView } from './nearView';
import { programmeMinutesLeft, programmeProgress } from './onAir';
import type { PlayFn } from './play';
import { minutesLeft, watchedFraction } from './progress';
import { useStableNavigate } from './stableNavigate';
import type { FavoriteItem, HalfItem, UpNextItem } from './upNext';

const WIDE = { cardWidth: WIDE_CARD, phoneCardWidth: WIDE_CARD_PHONE, skeletonAspect: 16 / 9 } as const;

/**
 * What a row gets from its query. `refetch` is TanStack's bound method (or a stable callback), so
 * it stays the same function across renders.
 */
export interface RowQueryProps {
  loading: boolean;
  loaded: boolean;
  error: unknown;
  refetch: () => unknown;
}

const refKey = (e: { ref: ItemRef }) => itemKey(e.ref);
const nextKey = (n: UpNextItem) => n.key;
const sourceKey = (s: Source) => s.id;
const trendingKey = (b: TmdbBrief) => `${b.mediaType}-${b.tmdbId}`;

/** The rows read what the app keeps on this computer or on its server. */
const dataHint = () => (isDesktop ? 'dashboardLocalDataHint' : 'dashboardServerDataHint');

/**
 * The card menu's actions load on the click: their watched-state module shares a chunk with the
 * player store, and a static import put that store in Home's first render (C4, SH-2).
 */
const continueActions = () => import('./continueActions');
/** The channel cards' Remove actions, loaded on the click like the card menu's. */
const railActions = () => import('./railActions');

/** The title of what was left half-watched, as its page has it: a snapshot of an older version still carries the provider's tags and year (L2-visual-3). */
export const halfTitle = (p: PlaybackPosition, t: TFunction): string => (p.snapshot?.title && snapshotTitle(p.ref, p.snapshot.title).title) || t('untitled');

/**
 * The menu of a title to resume (CB-CONTINUE-MENU): Go to details, Mark watched (the episode
 * it resumes), Remove from continue watching, the last two with an Undo. Shared by the card in
 * the row and the picture at the top, so the two never offer different things.
 */
export function continueMenu(p: PlaybackPosition, title: string, navigate: NavigateFunction, t: TFunction): CardMenuItem[] {
  return [
    { id: 'details', label: t('goToDetails'), icon: <Info className="size-4" />, onSelect: () => navigate(itemPath(p.ref)) },
    { id: 'watched', label: t('vod:markWatched'), icon: <CircleCheck className="size-4" />, onSelect: () => void continueActions().then((m) => m.markContinueWatched(p, title, t)) },
    { id: 'remove', label: t('removeFromContinue'), icon: <X className="size-4" />, onSelect: () => void continueActions().then((m) => m.removeFromContinue(p, title, t)) },
  ];
}

/**
 * The detail page's backdrop of a resumed movie or series (a local catalog read, shared with the
 * top picture's query), read once the card is near the view: until then, and while it loads, the card
 * draws its poster (SH-home-rpc-fanout).
 */
function useBackdrop(ref: ItemRef, near: boolean): string | undefined {
  const vod = ref.contentType === 'movie' || ref.contentType === 'series';
  const item = useRpcQuery('catalog.item', { ref }, { enabled: vod && near, staleTime: 10 * 60_000 });
  const d = item.data as { backdropUrl?: string } | undefined;
  return d && 'backdropUrl' in d ? d.backdropUrl : undefined;
}

/** Something half-watched: its picture, the episode, the time left, and its menu (CB-CONTINUE-MENU). */
function HalfCard({ position: p, rail, play }: { position: HalfItem['position']; rail: RailCardProps; play: PlayFn }) {
  const { t, i18n } = useTranslation('shell');
  const navigate = useStableNavigate();
  const [card, setCard] = useState<HTMLElement | null>(null);
  const backdropUrl = useBackdrop(p.ref, useNearView(card));
  const title = halfTitle(p, t);
  const left = minutesLeft(p);
  const series = p.ref.contentType === 'series';
  const snapshot = p.snapshot;
  return (
    <ContinueCard
      rail={{ ...rail, ref: setCard }}
      title={title}
      episode={series ? snapshot?.subtitle : undefined}
      left={left !== undefined ? timeLeftText(left, t, i18n.language) : !series ? snapshot?.subtitle : undefined}
      progress={watchedFraction(p)}
      posterUrl={snapshot?.posterUrl}
      backdropUrl={backdropUrl}
      sourceId={p.ref.sourceId}
      ariaLabel={t('resumeTitle', { title })}
      menu={continueMenu(p, title, navigate, t)}
      onPlay={() => play({ ref: p.ref, episodeId: p.episodeId, title, subtitle: snapshot?.subtitle, posterUrl: snapshot?.posterUrl })}
    />
  );
}

/** What a card says of the programme on air, at the times the app shows. */
function useAiring(programme: EpgProgram | undefined): { now?: string; still?: string | undefined; nowProgress?: number | undefined; left?: string | undefined } {
  const { t, i18n } = useTranslation('shell');
  if (!programme) return {};
  const minutes = programmeMinutesLeft(programme.end);
  return {
    now: programme.title,
    still: programme.icon,
    nowProgress: programmeProgress(programme.start, programme.end),
    left: minutes === undefined ? undefined : timeLeftText(minutes, t, i18n.language),
  };
}

interface LiveCardProps {
  rail: RailCardProps;
  entry: Pick<RecentEntry, 'ref' | 'snapshot'>;
  programme: EpgProgram | undefined;
  /** The row's own entry in the card's menu: off the favorites, off the history. */
  remove: CardMenuItem;
  sourceName: string | undefined;
  play: PlayFn;
}

/** A favorite or a recently watched channel, from its saved snapshot and the guide. */
function LiveCard({ rail, entry: { ref, snapshot }, programme, remove, sourceName, play }: LiveCardProps) {
  const airing = useAiring(programme);
  return (
    <ChannelCard
      rail={rail}
      name={snapshot.title}
      logoUrl={snapshot.posterUrl}
      {...airing}
      sourceName={sourceName}
      isRadio={ref.contentType === 'radio'}
      onPlay={() => play({ ref, title: snapshot.title, posterUrl: snapshot.posterUrl })}
      channel={snapshotChannel(ref, snapshot)}
      menuExtra={[remove]}
    />
  );
}

function FavoriteCard({ item, ...rest }: Omit<LiveCardProps, 'entry' | 'programme' | 'remove'> & { item: FavoriteItem }) {
  const { t } = useTranslation('shell');
  const { entry } = item;
  return (
    <LiveCard
      {...rest}
      entry={entry}
      programme={item.programme}
      remove={{
        id: REMOVE_FAVORITE_ID,
        label: t('library:removeFromFavorites'),
        icon: <X className="size-4" />,
        onSelect: () => void railActions().then((m) => m.removeFavorite(entry, entry.snapshot.title, t)),
      }}
    />
  );
}

export interface SourceNames {
  /** A source's name, only when there are several: under every card of the only one it says nothing. */
  sourceName(sourceId: string): string | undefined;
}

/** What was left half-watched and the favorite channels, taking turns (upNext.ts). */
export const UpNextRow = memo(function UpNextRow({
  items,
  seeAll,
  loading,
  loaded,
  error,
  refetch,
  sourceName,
  play,
}: RowQueryProps & SourceNames & { items: readonly UpNextItem[]; seeAll: string; play: PlayFn }) {
  const { t } = useTranslation('shell');
  const renderCard = useCallback(
    (item: UpNextItem, rail: RailCardProps) =>
      item.kind === 'half' ? (
        <HalfCard position={item.position} rail={rail} play={play} />
      ) : (
        <FavoriteCard item={item} rail={rail} sourceName={sourceName(item.entry.ref.sourceId)} play={play} />
      ),
    [play, sourceName],
  );
  return (
    <DashboardRail<UpNextItem>
      id="up-next"
      title={t('vod:upNext')}
      items={items}
      loading={loading}
      loaded={loaded}
      // One of its two lists failed: the other still shows, and the heading offers to try again.
      error={items.length > 0 ? undefined : error}
      errorHint={t(dataHint())}
      onRetry={() => void refetch()}
      meta={
        items.length > 0 && error ? (
          <Button size="sm" variant="ghost" onClick={() => void refetch()} data-testid="up-next-retry">
            {t('common:retry')}
          </Button>
        ) : undefined
      }
      seeAll={{ to: seeAll }}
      getKey={nextKey}
      renderCard={renderCard}
      {...WIDE}
    />
  );
});

/**
 * The most used source's first channels, for a Home with no guide data and nothing watched or
 * favourited yet: an M3U user's Home after the first import (SH-home-empty-m3u).
 */
export const SourceChannelsRow = memo(function SourceChannelsRow({ source, items, play }: { source: Source; items: readonly Channel[]; play: PlayFn }) {
  const { t } = useTranslation('shell');
  return (
    <DashboardRail<Channel>
      id="source-channels"
      title={t('railChannelsIn', { source: source.name })}
      items={items}
      loaded
      seeAll={{ to: `${sourceBasePath(source.id)}/live` }}
      getKey={refKey}
      renderCard={(c, rail) => (
        <ChannelCard rail={rail} name={c.name} logoUrl={c.logoUrl} sourceName={c.categoryName || undefined} onPlay={() => play({ ref: c.ref, title: c.name, posterUrl: c.logoUrl })} channel={c} />
      )}
      {...WIDE}
    />
  );
});

/** Recently watched channels, drawn as the favorites are. */
export const RecentLiveRow = memo(function RecentLiveRow({
  items,
  airing,
  loading,
  loaded,
  error,
  refetch,
  sourceName,
  play,
}: RowQueryProps & SourceNames & { items: readonly RecentEntry[] | undefined; airing: ReadonlyMap<string, EpgProgram> | undefined; play: PlayFn }) {
  const { t } = useTranslation('shell');
  return (
    <DashboardRail<RecentEntry>
      id="recent-live"
      title={t('railRecentLive')}
      items={items}
      loading={loading}
      loaded={loaded}
      error={error}
      errorHint={t(dataHint())}
      onRetry={() => void refetch()}
      seeAll={{ to: '/recent' }}
      getKey={refKey}
      renderCard={(r, rail) => (
        <LiveCard
          rail={rail}
          entry={r}
          programme={airing?.get(itemKey(r.ref))}
          sourceName={sourceName(r.ref.sourceId)}
          play={play}
          remove={{
            id: 'remove-recent',
            label: t('library:removeFromHistory'),
            icon: <X className="size-4" />,
            onSelect: () => void railActions().then((m) => m.removeRecent(r, r.snapshot.title, t)),
          }}
        />
      )}
      {...WIDE}
    />
  );
});

/** The poster width the cover-size setting asks for; the row applies the UI scale and the density. */
function usePosterRow() {
  const width = useRailCardBase();
  return { cardWidth: width, phoneCardWidth: width, skeletonAspect: 2 / 3, bare: true } as const;
}

/** What is known of a saved movie or show, for its poster and the card that opens from it. */
function savedTitle({ ref, snapshot }: Pick<FavoriteEntry, 'ref' | 'snapshot'>) {
  // L2-visual-3: the base title, as on its page; a year stripped from it counts as its year.
  const base = snapshotTitle(ref, snapshot.title);
  const year = Number(snapshot.subtitle) || base.year;
  return { ref, title: base.title, ...(year ? { year } : {}), ...(snapshot.posterUrl ? { posterUrl: snapshot.posterUrl } : {}) };
}

export const FavoriteTitlesRow = memo(function FavoriteTitlesRow({ items, loading, loaded, error, refetch }: RowQueryProps & { items: readonly FavoriteEntry[] }) {
  const { t } = useTranslation('shell');
  const open = useOpenPosters(savedTitle);
  return (
    <GridMyListProvider>
      <DashboardRail<FavoriteEntry>
        id="favorite-vod"
        title={t('railFavoriteVod')}
        items={items}
        loading={loading}
        loaded={loaded}
        error={error}
        errorHint={t(dataHint())}
        onRetry={() => void refetch()}
        seeAll={{ to: '/favorites' }}
        getKey={refKey}
        open={open}
        renderCard={(f, rail) => {
          const { title, year, posterUrl } = savedTitle(f);
          return <RailPoster rail={rail} itemRef={f.ref} title={title} year={year} posterUrl={posterUrl} />;
        }}
        {...usePosterRow()}
      />
    </GridMyListProvider>
  );
});

type NewTitlesProps<T> = RowQueryProps & SourceNames & { items: readonly T[]; seeAll: string | null };

/** What the sources have added lately: movies as posters, each opening in place. */
export const NewMoviesRow = memo(function NewMoviesRow({ items, seeAll, loading, loaded, error, refetch, sourceName }: NewTitlesProps<VodItem>) {
  const { t, i18n } = useTranslation('shell');
  const open = useOpenPosters<VodItem>(titleOf);
  return (
    <GridMyListProvider>
      <DashboardRail<VodItem>
        id="new-movies"
        title={t('railNewMovies')}
        items={items}
        loading={loading}
        loaded={loaded}
        error={error}
        errorHint={t(dataHint())}
        onRetry={() => void refetch()}
        {...(seeAll ? { seeAll: { to: seeAll } } : {})}
        getKey={refKey}
        open={open}
        renderCard={(v, rail) => (
          <RailPoster
            rail={rail}
            itemRef={v.ref}
            title={v.titleBase || v.title}
            year={v.year}
            rating={v.rating}
            posterUrl={v.posterUrl}
            backdropUrl={v.backdropUrl}
            meta={joinList([v.year, sourceName(v.ref.sourceId)], i18n.language) || undefined}
          />
        )}
        {...usePosterRow()}
      />
    </GridMyListProvider>
  );
});

/** New shows, by their names. */
export const NewShowsRow = memo(function NewShowsRow({ items, seeAll, loading, loaded, error, refetch, sourceName }: NewTitlesProps<SeriesItem>) {
  const { t } = useTranslation('shell');
  return (
    <DashboardRail<SeriesItem>
      id="new-shows"
      title={t('railNewShows')}
      items={items}
      loading={loading}
      loaded={loaded}
      error={error}
      errorHint={t(dataHint())}
      onRetry={() => void refetch()}
      {...(seeAll ? { seeAll: { to: seeAll } } : {})}
      getKey={refKey}
      bare
      renderCard={(s, rail) => <NameCard rail={rail} show={s} sourceName={sourceName(s.ref.sourceId)} />}
      {...WIDE}
    />
  );
});

export const SourcesRow = memo(function SourcesRow({ items, loading }: { items: readonly Source[]; loading: boolean }) {
  const { t } = useTranslation('shell');
  return (
    <DashboardRail<Source>
      id="recent-sources"
      title={t('railRecentSources')}
      items={items}
      loading={loading}
      seeAll={{ to: '/sources', label: t('manageSources') }}
      getKey={sourceKey}
      renderCard={(s, rail) => <SourceCard rail={rail} source={s} />}
      {...WIDE}
    />
  );
});

/** A title reduced for matching across catalogs: lower case, no accents, letters and digits only. */
function matchKey(title: string): string {
  return title.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * The catalog title a TMDB trending entry stands for (SH-trending-dead-end): the same name, of
 * the same kind, and the same year give or take one (release dates differ between regions and
 * providers) when both have a year. The first in the search's own order wins. Exported for tests.
 */
export function trendingMatch(b: TmdbBrief, found: CatalogSearchResult | undefined): VodItem | SeriesItem | undefined {
  if (!found) return undefined;
  const key = matchKey(b.title);
  if (!key) return undefined;
  const list: readonly (VodItem | SeriesItem)[] = b.mediaType === 'tv' ? found.series : found.movies;
  return list.find(
    (v) => matchKey(v.titleBase || v.title) === key && (b.year === undefined || v.year === undefined || Math.abs(v.year - b.year) <= 1),
  );
}

type Matches = Map<string, VodItem | SeriesItem>;

/**
 * A trending title, looked up in the local catalog. Found, it is an ordinary poster: it opens in
 * place and leads to its page. Not found (or still looking), it is a search, and says so: a portal's
 * catalog is only searched live, on the search page.
 *
 * The lookup waits until the card is near the view and the page has gone idle once (`ready`, from
 * the row), so a cold Home does not send one search per trending title (up to 40) ahead of its
 * own reads, and a `sources.changed` searches again only for the cards on screen
 * (SH-home-rpc-fanout).
 */
function TrendingCard({ b, rail, ready, matches, sourceName }: SourceNames & { b: TmdbBrief; rail: RailCardProps; ready: boolean; matches: Matches }) {
  const { i18n } = useTranslation('shell');
  const [card, setCard] = useState<HTMLElement | null>(null);
  const near = useNearView(card);
  const found = useRpcQuery(
    'catalog.search',
    { query: b.title, contentTypes: [b.mediaType === 'tv' ? 'series' : 'movie'], limit: 8 },
    // As long as the trending list itself: neither changes within the hour.
    { enabled: ready && near, staleTime: 60 * 60_000 },
  );
  const match = useMemo(() => trendingMatch(b, found.data), [b, found.data]);
  // For the card it opens into, which the row draws.
  useEffect(() => {
    if (match) matches.set(trendingKey(b), match);
    else matches.delete(trendingKey(b));
  }, [b, match, matches]);
  const cardRail: RailCardProps = { ...rail, ref: setCard };
  if (!match) return <SearchPoster rail={cardRail} title={b.title} posterUrl={b.posterUrl} year={b.year} />;
  const year = match.year ?? b.year;
  return (
    <RailPoster
      rail={cardRail}
      itemRef={match.ref}
      title={match.titleBase || match.title}
      year={year}
      rating={b.rating}
      posterUrl={match.posterUrl ?? b.posterUrl}
      backdropUrl={match.backdropUrl}
      meta={joinList([year, sourceName(match.ref.sourceId)], i18n.language) || undefined}
    />
  );
}

export const TrendingRow = memo(function TrendingRow({ items, loading, loaded, error, refetch, sourceName }: RowQueryProps & SourceNames & { items: readonly TmdbBrief[] | undefined }) {
  const { t } = useTranslation('shell');
  // The catalog lookups start once the page has gone idle after the row appeared.
  const [ready, setReady] = useState(false);
  useEffect(() => whenIdle(() => setReady(true)), []);
  const matches = useRef<Matches>(new Map()).current;
  const open = useOpenPosters<TmdbBrief>((b) => {
    const match = matches.get(trendingKey(b));
    return match && { ...titleOf(match), posterUrl: match.posterUrl ?? b.posterUrl };
  });
  return (
    <GridMyListProvider>
      <DashboardRail<TmdbBrief>
        id="tmdb-trending"
        title={t('railTrending')}
        items={items}
        loading={loading}
        loaded={loaded}
        error={error}
        onRetry={() => void refetch()}
        getKey={trendingKey}
        open={open}
        renderCard={(b, rail) => <TrendingCard b={b} rail={rail} ready={ready} matches={matches} sourceName={sourceName} />}
        {...usePosterRow()}
      />
    </GridMyListProvider>
  );
});
