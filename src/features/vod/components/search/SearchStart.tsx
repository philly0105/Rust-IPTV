import { History, Lock, X } from 'lucide-react';
import { useMemo, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';

import { useRpcQuery } from '@/api/query';
import type { Category, RecentEntry, Source } from '@/api/types';
import { snapshotTitle } from '@/lib/title';
import { CARD_ART, CARD_ROOT, IconButton, Button, SectionHeader, WideArt, cn, tintOf, useScaledPx } from '@/ui';

import { resumeKey, useResumeLookup } from '../../hooks/queries';
import { useNearViewport } from '../../hooks/useNearViewport';
import { usePosterMenu } from '../../hooks/usePosterMenu';
import { useVodLocks } from '../../hooks/useVodLocks';
import { clearSearches, forgetSearch, useRecentSearches } from '../../lib/recentSearches';
import { detailHref } from '../../lib/search';
import { useOpenTitles } from '../OpenTitle';
import { PosterCard } from '../PosterCard';
import { PosterRail } from '../PosterRail';

const NO_QUERIES: readonly string[] = [];
/** Titles in "Jump back in". */
const JUMP_BACK_LIMIT = 16;
/** Categories of a kind that are offered before "See all". */
const BROWSE_TILES = 12;
/** The best rated titles of a category that are looked through for a wide picture. */
const TILE_TITLES = 6;

function RecentSearches({ queries, onPick }: { queries: readonly string[]; onPick: (query: string) => void }) {
  const { t } = useTranslation('vod');
  return (
    <section aria-labelledby="vod-recent-searches">
      <SectionHeader
        id="vod-recent-searches"
        title={t('recentSearches')}
        meta={
          <Button size="sm" variant="ghost" onClick={clearSearches}>
            {t('clearRecentSearches')}
          </Button>
        }
      />
      <ul className="mt-2 flex flex-wrap gap-2">
        {queries.map((q) => (
          <li key={q} className="inline-flex h-11 max-w-full items-center rounded-control pill-dark text-fg hover:pill-dark-hover motion-safe:transition-colors">
            <button type="button" data-recent-search="" onClick={() => onPick(q)} className="inline-flex h-full min-w-0 items-center gap-2 rounded-control ps-4 pe-1 text-ui font-semibold tracking-[-0.012em]">
              <History aria-hidden size={16} className="shrink-0 text-fg-muted" />
              <span dir="auto" className="min-w-0 truncate">
                {q}
              </span>
            </button>
            <IconButton size="sm" label={t('removeRecentSearch', { query: q })} icon={<X aria-hidden size={14} />} onClick={() => forgetSearch(q)} className="me-1 text-fg-muted" />
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * A category as a picture to walk into: its best rated title's, asked of the library on this device
 * once the tile comes near the screen. A portal keeps its titles to itself, and a locked category what
 * is in it: those have their name's own colour.
 */
function CategoryTile({ category, kind, sourceId, picture, locked, rootRef }: { category: Category; kind: 'movies' | 'series'; sourceId: string; picture: boolean; locked: boolean; rootRef: RefObject<HTMLElement | null> }) {
  const { t } = useTranslation('vod');
  const [ref, near] = useNearViewport<HTMLLIElement>(rootRef);
  const width = useScaledPx(300, true);
  const args = { sourceId, categoryId: category.id, query: { offset: 0, limit: TILE_TITLES, sort: 'rating' as const, dir: 'desc' as const } };
  const enabled = picture && !locked && near;
  const movies = useRpcQuery('catalog.movies', args, { enabled: enabled && kind === 'movies', staleTime: 10 * 60_000 });
  const series = useRpcQuery('catalog.series', args, { enabled: enabled && kind === 'series', staleTime: 10 * 60_000 });
  const titles = (kind === 'movies' ? movies.data : series.data)?.items ?? [];
  const title = titles.find((x) => x.backdropUrl) ?? titles.find((x) => x.posterUrl);
  const tint = tintOf(category.name);
  return (
    <li ref={ref} className="min-w-0">
      <Link
        to={`/s/${encodeURIComponent(sourceId)}/${kind}/c/${encodeURIComponent(category.id)}`}
        className={cn(CARD_ROOT, 'block rounded-lg')}
        aria-label={locked ? `${category.name}, ${t('locked')}` : undefined}
        title={category.name}
      >
        <span className={cn(CARD_ART, 'block aspect-[16/7.4]')} style={{ background: `linear-gradient(160deg, ${tint.dark[0]}, ${tint.dark[1]})` }}>
          {title && <WideArt title={category.name} wide={title.backdropUrl} poster={title.posterUrl} sourceId={sourceId} width={width} posterAt="end" />}
          {title && <span aria-hidden className="absolute inset-0 bg-[linear-gradient(var(--to),rgb(0_0_0/0.72),rgb(0_0_0/0.12)_75%)] [--to:20deg] rtl:[--to:-20deg]" />}
          <span dir="auto" className="absolute inset-x-4.5 bottom-3.5 flex items-end gap-2 text-title text-white">
            <span className="line-clamp-2 min-w-0 text-match-parent leading-[1.15] [overflow-wrap:anywhere]">{category.name}</span>
            {locked && <Lock aria-hidden size={16} className="mb-1 shrink-0" />}
          </span>
        </span>
      </Link>
    </li>
  );
}

function BrowseCategories({ source, kind, categories, named, rootRef }: { source: Source; kind: 'movies' | 'series'; categories: readonly Category[]; named: boolean; rootRef: RefObject<HTMLElement | null> }) {
  const { t } = useTranslation('vod');
  const locks = useVodLocks(source.id, kind === 'movies' ? 'movie' : 'series');
  const id = `vod-browse-${kind}`;
  return (
    <section aria-labelledby={id}>
      <SectionHeader
        id={id}
        title={t(`group_${kind}`)}
        meta={
          named ? (
            <span dir="auto" className="min-w-0 truncate text-ui text-fg-subtle">
              {source.name}
            </span>
          ) : undefined
        }
        seeAll={{ to: `/s/${encodeURIComponent(source.id)}/${kind}` }}
      />
      <ul className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(min(16.5rem,100%),1fr))] gap-4 max-sm:gap-3">
        {categories.map((c) => (
          <CategoryTile key={c.id} category={c} kind={kind} sourceId={source.id} picture={source.kind !== 'stalker' && !locks.pending} locked={locks.categoryLocked(c.id)} rootRef={rootRef} />
        ))}
      </ul>
    </section>
  );
}

/** The titles watched lately, one press from going on. */
function JumpBackIn({ sourceId, sources }: { sourceId: string | undefined; sources: readonly Source[] }) {
  const { t } = useTranslation('vod');
  const navigate = useNavigate();
  const resume = useResumeLookup();
  const jump = useJumpBack(sourceId);
  const kindOf = (e: RecentEntry) => sources.find((s) => s.id === e.ref.sourceId)?.kind;
  const nameOf = (e: RecentEntry) => snapshotTitle(e.ref, e.snapshot.title).title;
  const posterMenu = usePosterMenu({ sourceKind: undefined, resume, openDetails: (ref) => void navigate(detailHref(ref) ?? '#') });
  const menu = (e: RecentEntry, i: number, pos: { x: number; y: number }) =>
    posterMenu.open({ ref: e.ref, name: nameOf(e), title: e.snapshot.title, posterUrl: e.snapshot.posterUrl, sourceKind: kindOf(e) }, i, pos);
  const open = useOpenTitles<RecentEntry>({
    title: (e) => ({ ref: e.ref, title: nameOf(e), playerTitle: e.snapshot.title, posterUrl: e.snapshot.posterUrl }),
    sourceKind: kindOf,
    menu,
  });
  if (jump.length === 0) return null;
  return (
    <>
      <PosterRail<RecentEntry>
        title={t('jumpBackIn')}
        items={jump}
        bleed
        menu={menu}
        open={open}
        render={(e, i, rail) => {
          const kind = kindOf(e);
          return (
            <PosterCard
              index={i}
              tabIndex={rail.tabIndex}
              title={nameOf(e)}
              href={detailHref(e.ref) ?? '#'}
              posterUrl={e.snapshot.posterUrl}
              meta={e.snapshot.subtitle}
              progress={resume.get(resumeKey(e.ref))}
              sourceId={e.ref.sourceId}
              prefetch={kind ? { ref: e.ref, sourceKind: kind, posterUrl: e.snapshot.posterUrl } : undefined}
            />
          );
        }}
      />
      {posterMenu.element}
    </>
  );
}

function useJumpBack(sourceId: string | undefined): readonly RecentEntry[] {
  const recent = useRpcQuery('recent.list', sourceId ? { sourceId, limit: 60 } : { limit: 60 }, { staleTime: 30_000 });
  return useMemo(() => (recent.data ?? []).filter((e) => e.ref.contentType === 'movie' || e.ref.contentType === 'series').slice(0, JUMP_BACK_LIMIT), [recent.data]);
}

export interface SearchStartProps {
  /** The one source searched, if the search is that source's own. */
  sourceId: string | undefined;
  sources: readonly Source[];
  /** Whose categories are offered: the searched source, else the one used last. */
  browse: Source | undefined;
  /** Its name says something: there is more than one source. */
  showSource: boolean;
  /** True once the parental status says controls are off: with a PIN set, or unknown, none are offered. */
  offerRecent: boolean;
  onPick: (query: string) => void;
  /** Shown while there is none of it yet. */
  empty: ReactNode;
  rootRef: RefObject<HTMLElement | null>;
}

/**
 * The Search page before anything is typed: what was searched lately (Enter in the empty field lands
 * on the first), the titles watched lately, and categories to walk into.
 */
export function SearchStart({ sourceId, sources, browse, showSource, offerRecent, onPick, empty, rootRef }: SearchStartProps) {
  const stored = useRecentSearches();
  const queries = offerRecent ? stored : NO_QUERIES;
  const jump = useJumpBack(sourceId);
  // The landings' own arguments, so the answers usually come from the cache.
  const movies = useRpcQuery('catalog.categories', { sourceId: browse?.id ?? '', contentType: 'movie', includeHidden: true }, { enabled: !!browse });
  const series = useRpcQuery('catalog.categories', { sourceId: browse?.id ?? '', contentType: 'series', includeHidden: true }, { enabled: !!browse });
  const kinds = (
    [
      ['movies', movies.data],
      ['series', series.data],
    ] as const
  )
    .map(([kind, all]) => ({ kind, categories: (all ?? []).filter((c) => !c.hidden && c.itemCount > 0).slice(0, BROWSE_TILES) }))
    .filter((k) => k.categories.length > 0);
  if (queries.length === 0 && jump.length === 0 && kinds.length === 0) return <>{empty}</>;
  return (
    <div className="flex flex-col gap-8" data-testid="vod-search-start">
      {queries.length > 0 && <RecentSearches queries={queries} onPick={onPick} />}
      {jump.length > 0 && <JumpBackIn sourceId={sourceId} sources={sources} />}
      {browse && kinds.map(({ kind, categories }) => <BrowseCategories key={kind} source={browse} kind={kind} categories={categories} named={showSource && !sourceId} rootRef={rootRef} />)}
    </div>
  );
}
