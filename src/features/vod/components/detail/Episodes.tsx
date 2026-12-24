import { Download as DownloadIcon, Ellipsis, LayoutGrid, List, ListVideo } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { Episode, Season } from '@/api/types';
import { useIsRtl } from '@/features/live/lib/rtl';
import { intlLocale } from '@/lib/intl';
import { useMediaQuery } from '@/shell/useMediaQuery';
import { Button, EmptyState, Menu, SearchInput, Select, ShelfArrows, Skeleton, Tabs, useScaledPx, type MenuItem } from '@/ui';
import { useHiddenEdges } from '@/ui/ChipRow';

import { useWatchedItem } from './actions';
import { EpisodeList, type EpisodeListProps } from './EpisodeList';
import { EpisodeMenu, type EpisodeMenuRequest } from './EpisodeMenu';
import { EpisodeShelf, stepEpisodes } from './EpisodeShelf';

/** Past this many seasons the chips no longer fit a row: the seasons become one pick (vod-detail-12). */
const MAX_SEASON_CHIPS = 8;
/** Past this many episodes a season has a field to find one in; and past this many it is a list, unless they chose cards. */
const FIND_FROM = 25;
const LIST_FROM = 40;

/** Whether seasons are shown as cards or as a list, once the user chose; a choice of this device. */
export const EPISODE_VIEW_KEY = 'vod.episodeView';
type EpisodeView = 'cards' | 'list';

function chosenView(): EpisodeView | undefined {
  try {
    const v = localStorage.getItem(EPISODE_VIEW_KEY);
    return v === 'cards' || v === 'list' ? v : undefined;
  } catch {
    return undefined;
  }
}

/** A season's name: the provider's own when it says something, else "Season N" or "Specials". */
export function useSeasonLabel(): (s: Pick<Season, 'number' | 'name'>) => string {
  const { t } = useTranslation('vod');
  return (s) => {
    const name = s.name?.trim();
    if (name && !/^season\s*\d+$/i.test(name)) return name;
    return s.number <= 0 ? t('specials') : t('seasonNumber', { number: s.number });
  };
}

function Seasons({ seasons, value, onChange }: { seasons: readonly Season[]; value: number; onChange: (n: number) => void }) {
  const { t } = useTranslation('vod');
  const label = useSeasonLabel();
  if (seasons.length > MAX_SEASON_CHIPS) {
    return (
      <div className="w-64 max-w-full max-sm:w-full">
        <Select
          aria-label={t('seasons')}
          value={String(value)}
          onValueChange={(id) => onChange(Number(id))}
          options={seasons.map((s) => ({ value: String(s.number), label: t('seasonOption', { season: label(s), count: s.episodes.length }) }))}
          data-testid="vod-season-select"
        />
      </div>
    );
  }
  return <Tabs label={t('seasons')} value={String(value)} onChange={(id) => onChange(Number(id))} items={seasons.map((s) => ({ id: String(s.number), label: label(s) }))} />;
}

const plain = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

/** The episodes a query means: by number ("12", then "120") or by words in the name. */
export function findEpisodes(episodes: readonly Episode[], query: string): readonly Episode[] {
  const q = plain(query.trim());
  if (!q) return episodes;
  const named = (e: Episode) => plain(e.title).includes(q);
  if (!/^\d+$/.test(q)) return episodes.filter(named);
  const rank = (e: Episode) => (String(e.episode) === q ? 0 : String(e.episode).startsWith(q) ? 1 : named(e) ? 2 : 3);
  return [0, 1, 2].flatMap((r) => episodes.filter((e) => rank(e) === r));
}

export interface EpisodesSectionProps extends Omit<EpisodeListProps, 'onMenu' | 'onPlay'> {
  seasons: readonly Season[];
  /** The season on show, whose episodes `episodes` are. */
  season: number | undefined;
  onSeason: (n: number) => void;
  /** The seasons are on their way (a row of the list stands in until the provider answers). */
  loading: boolean;
  /** The provider did not answer, so there may well be episodes: asks it again. */
  retry?: { busy: boolean; run: () => void } | undefined;
  onPlay: (ep: Episode, opts?: { fromStart?: boolean }) => void;
  onDownloadSeason: () => void;
  /** The season's downloads are being started. */
  pendingSeason: boolean;
  /** What the season's watched mark covers. */
  seasonWatched: Parameters<typeof useWatchedItem>[0];
}

/**
 * A series' episodes: the seasons as chips and the season's episodes as a row of cards, or as a list, one
 * per line, once there are too many to step through (or when the user likes it better). What is done to a
 * whole season is in the heading; what is done to an episode is in its own menu.
 */
export function Episodes({ seasons, season, onSeason, loading, retry, onPlay, onDownloadSeason, pendingSeason, seasonWatched, ...list }: EpisodesSectionProps) {
  const { t, i18n } = useTranslation('vod');
  const phone = useMediaQuery('(width < 40rem)');
  const rtl = useIsRtl();
  const { episodes, canDownload, playingEpisodeId, nextEpisodeId } = list;
  const [chosen, setChosen] = useState(chosenView);
  const view = chosen ?? (episodes.length > LIST_FROM ? 'list' : 'cards');
  const [find, setFind] = useState<{ season: number | undefined; query: string }>({ season, query: '' });
  // Another season starts with all of its episodes.
  const query = find.season === season && episodes.length >= FIND_FROM ? find.query : '';
  const shown = useMemo(() => findEpisodes(episodes, query), [episodes, query]);
  const [track, setTrack] = useState<HTMLElement | null>(null);
  const edges = useHiddenEdges(track);
  const [menu, setMenu] = useState<EpisodeMenuRequest | null>(null);
  const openMenu = useCallback((ep: Episode, pos: { x: number; y: number }) => setMenu({ ep, pos }), []);
  const show = (next: EpisodeView) => {
    setChosen(next);
    try {
      localStorage.setItem(EPISODE_VIEW_KEY, next);
    } catch {
      // A full or blocked store: it lasts as long as the page.
    }
  };
  const mark = useWatchedItem(seasonWatched);
  const items: MenuItem[] = [
    ...(canDownload && phone ? [{ id: 'download-season', label: t('downloadSeason'), icon: <DownloadIcon aria-hidden size={16} />, disabled: pendingSeason, onSelect: onDownloadSeason }] : []),
    { ...mark, id: 'season-watched' },
    { id: 'sep-view', type: 'separator' },
    view === 'cards'
      ? { id: 'as-list', label: t('episodesAsList'), icon: <List aria-hidden size={16} />, onSelect: () => show('list') }
      : { id: 'as-cards', label: t('episodesAsCards'), icon: <LayoutGrid aria-hidden size={16} />, onSelect: () => show('cards') },
  ];
  const several = seasons.length > 1 && season !== undefined;
  const chips = several ? <Seasons seasons={seasons} value={season} onChange={onSeason} /> : null;
  const count = new Intl.NumberFormat(intlLocale(i18n.language)).format(episodes.length);
  const eps = { ...list, episodes: shown, onPlay, onMenu: openMenu };
  return (
    <section aria-labelledby="vod-episodes-heading" className="flex min-w-0 flex-col" data-testid="vod-episodes">
      <div className="mb-2.5 flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1.5">
        <h2 id="vod-episodes-heading" className="flex shrink-0 items-baseline gap-2.5 text-title text-fg">
          {several || episodes.length === 0 ? t('episodes') : t('library:episodeCount', { count: episodes.length })}
          {/* The one pick for many seasons says its count itself. */}
          {several && seasons.length <= MAX_SEASON_CHIPS && episodes.length > 0 && <span className="text-ui font-normal tracking-normal text-fg-subtle tabular">{count}</span>}
        </h2>
        {chips && <div className="min-w-0 flex-1 max-sm:order-last max-sm:basis-full">{chips}</div>}
        {episodes.length > 0 && (
          <div className="ms-auto flex min-w-0 shrink-0 flex-wrap items-center gap-1.5">
            {episodes.length >= FIND_FROM && (
              <SearchInput
                size="sm"
                value={query}
                onChange={(q) => setFind({ season, query: q })}
                placeholder={t('findEpisode')}
                className="w-52 max-sm:order-last max-sm:w-full"
                data-testid="vod-episode-find"
              />
            )}
            {canDownload && !phone && (
              <Button size="sm" variant="ghost" className="text-ui font-medium text-fg-muted hover:text-fg" loading={pendingSeason} onClick={onDownloadSeason} data-testid="vod-download-season">
                {t('downloadSeason')}
              </Button>
            )}
            <Menu label={t('seasonActions')} items={items} triggerIcon={<Ellipsis aria-hidden size={18} />} sheetHeader={{ title: several ? <SeasonName seasons={seasons} season={season} /> : t('episodes') }} />
            {view === 'cards' && track && <ShelfArrows back={rtl ? edges.right : edges.left} next={rtl ? edges.left : edges.right} onStep={(dir) => stepEpisodes(track, dir)} mouseOnly />}
          </div>
        )}
      </div>
      {loading ? (
        <EpisodesLoading />
      ) : seasons.length === 0 && retry ? (
        <EmptyState
          size="inline"
          icon={<ListVideo size={20} />}
          title={t('episodesLoadFailed')}
          action={
            <Button loading={retry.busy} onClick={retry.run}>
              {t('common:retry')}
            </Button>
          }
        />
      ) : seasons.length === 0 ? (
        <EmptyState size="inline" icon={<ListVideo size={20} />} title={t('noEpisodesTitle')} description={t('noEpisodesHintProvider')} />
      ) : shown.length === 0 && query ? (
        <EmptyState size="inline" icon={<ListVideo size={20} />} title={t('noEpisodeMatch', { query })} />
      ) : view === 'cards' ? (
        <EpisodeShelf key={`${season}|${query}`} trackRef={setTrack} {...eps} />
      ) : (
        <EpisodeList {...eps} />
      )}
      <EpisodeMenu
        request={menu}
        onClose={() => setMenu(null)}
        positions={list.positions}
        downloads={list.downloads}
        episodes={episodes}
        playingEpisodeId={playingEpisodeId}
        nextEpisodeId={nextEpisodeId}
        onPlay={onPlay}
        onToggleWatched={list.onToggleWatched}
        canDownload={canDownload}
        pendingDownload={list.pendingDownload}
        onDownload={list.onDownload}
      />
    </section>
  );
}

function SeasonName({ seasons, season }: { seasons: readonly Season[]; season: number }) {
  const label = useSeasonLabel();
  const s = seasons.find((x) => x.number === season);
  return <>{s ? label(s) : season}</>;
}

/** Cards in the row's place until the seasons are there. */
function EpisodesLoading() {
  const { t } = useTranslation('vod');
  const width = useScaledPx(262, true);
  return (
    <div role="status" aria-busy="true" className="-me-(--page-gutter) flex gap-4.5 overflow-hidden">
      <span className="sr-only">{t('loading')}</span>
      {Array.from({ length: 8 }, (_, i) => (
        <span key={i} className="block shrink-0" style={{ width }}>
          <Skeleton className="aspect-video w-full rounded-lg" />
          <Skeleton className="mt-3.5 h-3.5 w-3/4" />
          <Skeleton className="mt-2.5 h-3 w-2/5" />
        </span>
      ))}
    </div>
  );
}
