/**
 * The dashboard's My List rail (contract C3): saved movies and series in the
 * user's order, a "See all" link to /my-list, and the kit's watched tick on
 * finished titles. Renders nothing when the rail is switched off in Settings or the
 * list is empty; the detail pages and posters carry the invitation to save
 * something instead, so an empty dashboard does not grow an empty shelf.
 */

import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { itemKey, type Settings, type WatchlistEntry } from '@/api/types';
import { GridMyListProvider } from '@/features/vod/components/PosterCard';
import { useRailCardBase } from '@/features/vod/hooks/useRailCardWidth';
import { snapshotTitle } from '@/lib/title';
import { RailPoster, useOpenPosters } from '@/shell/dashboard/cards';

import { DashboardRail, usePendingRemovals, useSettingsValue } from '../deps';
import { useMyList } from '../hooks/useMyList';
import { MY_LIST_PATH } from '../paths';

/** Same cap as the dashboard's other rails; the page shows everything. */
export const MY_LIST_RAIL_LIMIT = 24;

export interface MyListRailProps {
  /**
   * The dashboard already shows one error for every rail (the server is
   * unreachable): this rail then stays quiet instead of repeating it.
   */
  hideError?: boolean;
}

// Read alone: the write of another setting (the last screen, saved after each move) draws no poster again.
const onHome = (settings: Settings) => settings.dashboardRails.myList;

/** What is known of a saved title, for its poster and the card that opens from it. */
function titleOfEntry({ ref, snapshot }: WatchlistEntry) {
  // Older snapshots hold the provider's raw name ("EN - Heat (1995)"); show what the VOD cards show.
  const base = snapshotTitle(ref, snapshot.title);
  const year = Number(snapshot.subtitle) || base.year;
  return { ref, title: base.title, ...(year ? { year } : {}), ...(snapshot.posterUrl ? { posterUrl: snapshot.posterUrl } : {}) };
}

export function MyListRail({ hideError = false }: MyListRailProps = {}) {
  const { t } = useTranslation('mylist');
  const on = useSettingsValue(onHome).data;
  // The command's default staleTime: every write that changes a Watched tag invalidates the key
  // (watchlist.changed, the player's finishing save and the mark-watched actions through
  // invalidateWatched), so a dashboard visit need not re-read it.
  const query = useMyList();
  const hidden = usePendingRemovals((s) => s.ids);
  const items = useMemo<WatchlistEntry[] | undefined>(() => {
    if (!query.data) return undefined;
    const visible = hidden.size > 0 ? query.data.filter((e) => !hidden.has(e.ref.sourceId)) : query.data;
    return visible.slice(0, MY_LIST_RAIL_LIMIT);
  }, [query.data, hidden]);
  const open = useOpenPosters(titleOfEntry);
  const width = useRailCardBase();

  if (on === false) return null;
  const total = query.data ? query.data.filter((e) => !hidden.has(e.ref.sourceId)).length : 0;

  return (
    <GridMyListProvider>
      <DashboardRail<WatchlistEntry>
        id="my-list"
        title={t('title')}
        items={items}
        loading={query.isPending}
        loaded={query.isSuccess}
        error={hideError ? undefined : (query.error ?? undefined)}
        errorHint={t('errorHint')}
        onRetry={() => void query.refetch()}
        seeAll={{ to: MY_LIST_PATH, label: t('seeAll') }}
        meta={
          total > 0 ? (
            <span className="shrink-0 text-ui text-fg-subtle tabular max-sm:hidden" data-testid="mylist-rail-count">
              {t('count', { count: total })}
            </span>
          ) : undefined
        }
        getKey={(e) => itemKey(e.ref)}
        cardWidth={width}
        phoneCardWidth={width}
        skeletonAspect={2 / 3}
        bare
        open={open}
        renderCard={(e, rail) => {
          const { title, year, posterUrl } = titleOfEntry(e);
          const kind = e.ref.contentType === 'series' ? t('typeSeries') : t('typeMovie');
          return <RailPoster rail={rail} itemRef={e.ref} title={title} year={year} posterUrl={posterUrl} meta={kind} watched={e.watched} saysSaved={false} />;
        }}
      />
    </GridMyListProvider>
  );
}
