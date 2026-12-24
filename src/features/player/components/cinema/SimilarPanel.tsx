import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useInRouterContext } from 'react-router';

import { useRpcQuery } from '@/api/query';
import { itemKey, sameRef, type ItemRef, type SeriesItem, type VodItem } from '@/api/types';
import { detailPath } from '@/features/library/lib/open';
import { myListTarget, PosterCard } from '@/features/vod/components/PosterCard';
import { useCatalogMatches } from '@/features/vod/hooks/useCatalogMatches';
import { useTmdbMovie, useTmdbTv } from '@/features/vod/hooks/queries';
import { useVodLocks } from '@/features/vod/hooks/useVodLocks';
import { useWatchedKeys } from '@/features/vod/hooks/useWatched';
import { PosterCellWidthContext, usePosterWidthBox } from '@/ui/Poster';
import { useScaledPx } from '@/ui/scale';

import { usePlayerStore } from '../../store';
import { PageLink, PanelGhosts, PanelNote, PanelShelf, useOpenPage } from './panelParts';

/** A poster's width at 100 %. */
const POSTER = 139;
const MOST = 40;

/** Titles like the one that plays; a poster opens its page, and the picture goes on in the strip. */
export function SimilarPanel() {
  const ref = usePlayerStore((s) => (s.source?.ref?.contentType === 'movie' || s.source?.ref?.contentType === 'series' ? s.source.ref : undefined));
  // Posters are links: without pages there is nowhere for them to lead.
  const inRouter = useInRouterContext();
  return ref && inRouter ? <Similar key={itemKey(ref)} titleRef={ref} /> : null;
}

/**
 * What TMDB calls similar and this source has, when the title's page asked for that already, then
 * the best rated of the title's own group. All of it from the app's database.
 */
function useSimilar(ref: ItemRef): { items: (VodItem | SeriesItem)[]; pending: boolean } {
  const movie = ref.contentType === 'movie';
  const row = useRpcQuery('catalog.item', { ref }, { staleTime: 5 * 60_000 });
  const own = row.data && 'titleBase' in row.data ? (row.data as VodItem | SeriesItem) : undefined;
  const film = useTmdbMovie(movie ? (own as VodItem | undefined) : undefined, false);
  const show = useTmdbTv(movie ? undefined : (own as SeriesItem | undefined), false);
  const named = useCatalogMatches((movie ? film.data?.similar : show.data?.similar) ?? [], ref.sourceId, movie ? 'movie' : 'series');
  const args = { sourceId: ref.sourceId, categoryId: own?.categoryId ?? '', query: { offset: 0, limit: MOST, sort: 'rating' as const, dir: 'desc' as const } };
  const films = useRpcQuery('catalog.movies', args, { enabled: movie && !!own?.categoryId, staleTime: 5 * 60_000 });
  const shows = useRpcQuery('catalog.series', args, { enabled: !movie && !!own?.categoryId, staleTime: 5 * 60_000 });
  const group = movie ? films : shows;
  const items = useMemo(() => {
    const out = new Map<string, VodItem | SeriesItem>();
    for (const x of [...named.items, ...(group.data?.items ?? [])]) if (!sameRef(x.ref, ref)) out.set(itemKey(x.ref), x);
    return [...out.values()].slice(0, MOST);
  }, [named.items, group.data, ref]);
  return { items, pending: row.isPending || group.isLoading || named.pending };
}

function Similar({ titleRef }: { titleRef: ItemRef }) {
  const { t } = useTranslation('player');
  const { t: tv } = useTranslation('vod');
  const open = useOpenPage();
  const { items, pending } = useSimilar(titleRef);
  const watched = useWatchedKeys(items);
  const locks = useVodLocks(titleRef.sourceId, titleRef.contentType === 'movie' ? 'movie' : 'series');
  const width = usePosterWidthBox(useScaledPx(POSTER));
  if (items.length === 0) {
    if (pending) return <PanelGhosts count={9} className="aspect-2/3 w-37" />;
    const path = detailPath(titleRef);
    return (
      <PanelNote>
        <p>{t('similarNone')}</p>
        {path && <PageLink to={path}>{tv('openDetails')}</PageLink>}
      </PanelNote>
    );
  }
  return (
    <PosterCellWidthContext.Provider value={width}>
      <PanelShelf label={tv('similar')} opensOn="similar" posters data-testid="panel-similar">
        {items.map((x) => {
          const path = detailPath(x.ref) ?? '';
          return (
            <div key={itemKey(x.ref)} role="listitem" className="w-37 shrink-0">
              <PosterCard
                title={x.titleBase || x.title}
                fullTitle={x.title}
                href={path}
                posterUrl={x.posterUrl}
                year={x.year}
                rating={x.rating}
                watched={watched.has(itemKey(x.ref))}
                locked={locks.itemLocked(x)}
                myList={myListTarget(x)}
                sourceId={x.ref.sourceId}
                onClick={(e) => {
                  // A new tab is the browser's to open.
                  if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                  e.preventDefault();
                  open(path);
                }}
              />
            </div>
          );
        })}
      </PanelShelf>
    </PosterCellWidthContext.Provider>
  );
}
