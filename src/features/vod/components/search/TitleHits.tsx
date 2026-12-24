import { memo, useCallback, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { itemKey, type SeriesItem, type VodItem } from '@/api/types';
import { useLongPress } from '@/features/live/hooks/useLongPress';
import { useMyListToggle } from '@/features/mylist/hooks/useMyListToggle';
import { useShortcut } from '@/shell';
import { Badge, cn, VirtualGrid, type VirtualItemState } from '@/ui';

import { useRailCardWidth } from '../../hooks/useRailCardWidth';
import { resumeKey, useSettings } from '../../hooks/queries';
import { useCoverWidth } from '../../hooks/useCoverWidth';
import { menuPosition, usePosterMenu } from '../../hooks/usePosterMenu';
import { useToggleWatched, useWatchedKeys } from '../../hooks/useWatched';
import { itemLanguage, languageName } from '../../lib/language';
import { detailHref, tellApart, type GroupedHit, type SearchHit } from '../../lib/search';
import { useOpenTitles, titleOf } from '../OpenTitle';
import { GridMyListProvider, myListTarget, PosterCard } from '../PosterCard';
import { PosterRail } from '../PosterRail';

const titleHit = (hit: SearchHit) => hit.item as VodItem | SeriesItem;

/** What a menu acts on, from a hit. */
export function menuItemOf(hit: SearchHit) {
  const { ref, title, titleBase, year, posterUrl, categoryId } = titleHit(hit);
  return { ref, name: titleBase || title, title, year, posterUrl, categoryId, sourceKind: hit.sourceKind };
}

/** The opened card's facts, and Play's source, of a hit. */
function useOpenHits<T>(hitOf: (entry: T) => SearchHit, menu: (entry: T, index: number, pos: { x: number; y: number }) => void) {
  return useOpenTitles<T>({ title: (e) => titleOf(titleHit(hitOf(e))), sourceKind: (e) => hitOf(e).sourceKind, menu });
}

/** What a page of results knows about its titles. */
export interface TitleFactsProps {
  /** Watched fraction by `resumeKey`. */
  resume: ReadonlyMap<string, number>;
  /** Parental Ask mode: the title asks for the PIN before it opens. */
  locked: (item: VodItem | SeriesItem) => boolean;
  /** Several sources are searched, so a poster's name says which one it is from. */
  showSource: boolean;
}

/**
 * One poster hit. Memoized on the hit and primitives, so a scroll step or a keystroke re-renders only
 * the posters that change.
 */
const HitPoster = memo(function HitPoster({
  hit,
  index,
  progress,
  watched,
  locked,
  showSource,
  several,
  tag = several,
  tabIndex,
  active,
  interactive = true,
}: {
  hit: SearchHit;
  index: number;
  progress: number | undefined;
  watched: boolean;
  locked: boolean;
  showSource: boolean;
  /** The poster stands for its copies in more sources: "2 sources", on it and in its name. */
  several?: string | undefined;
  /** What tells it from another poster of the same title. */
  tag?: string | undefined;
  tabIndex?: number | undefined;
  active?: boolean;
  interactive?: boolean;
}) {
  const item = titleHit(hit);
  const { ref, title, titleBase, categoryName, rating, backdropUrl } = item;
  const language = useMemo(() => itemLanguage(title, categoryName), [title, categoryName]);
  const myList = useMemo(() => myListTarget(item), [item]);
  const { sourceKind, imageUrl } = hit;
  const prefetch = useMemo(() => (sourceKind ? { ref, sourceKind, posterUrl: imageUrl, backdropUrl } : undefined), [sourceKind, ref, imageUrl, backdropUrl]);
  return (
    <PosterCard
      index={index}
      title={titleBase || hit.title}
      fullTitle={hit.title}
      href={hit.href ?? '#'}
      posterUrl={imageUrl}
      meta={hit.meta}
      rating={rating}
      progress={progress}
      watched={watched}
      language={language}
      badge={
        tag && (
          // Clear of the tick at the other corner.
          <Badge variant="neutral" className={cn('min-w-0 shrink bg-glass-strong text-on-glass', watched && 'me-7')}>
            {tag}
          </Badge>
        )
      }
      badgeLabel={showSource ? (several ?? hit.sourceName) : undefined}
      myList={myList}
      prefetch={prefetch}
      locked={locked}
      tabIndex={tabIndex}
      active={active}
      interactive={interactive}
    />
  );
});

/** What stands on the posters of titles that are there more than once, by the hit's key: "Italian", "Northwind". */
function useTags(hits: readonly SearchHit[]): ReadonlyMap<string, string> {
  const { t, i18n } = useTranslation('vod');
  const { language: locale } = i18n;
  return useMemo(
    () =>
      new Map(
        [...tellApart(hits)].map(([key, { language, sourceName }]) => [
          key,
          [language && languageName(language, locale, (g) => t(`languageGroup_${g}`)), sourceName].filter(Boolean).join(' · '),
        ]),
      ),
    [hits, t, locale],
  );
}

/** How many of each type Top results shows before "See all". */
const TOP_POSTERS = 12;

export interface TitleRailProps extends TitleFactsProps {
  /** Names the section for Back, which looks for a result by its place in it. */
  section: string;
  title: string;
  count: ReactNode;
  /** One poster per title: its copies in other sources go with it. */
  folded: readonly GroupedHit[];
  seeAll?: string | undefined;
  menu: (hit: SearchHit, pos: { x: number; y: number }) => void;
}

/** A row of posters among the top results, each opening in place. */
export const TitleRail = memo(function TitleRail({ section, title, count, folded, seeAll, menu, resume, locked, showSource }: TitleRailProps) {
  const { t } = useTranslation('vod');
  const cardWidth = useRailCardWidth();
  const items = useMemo(() => folded.slice(0, TOP_POSTERS), [folded]);
  const watched = useWatchedKeys(useMemo(() => items.map((g) => titleHit(g.hit)), [items]));
  const tags = useTags(useMemo(() => items.map((g) => g.hit), [items]));
  const openMenu = useCallback((g: GroupedHit, _index: number, pos: { x: number; y: number }) => menu(g.hit, pos), [menu]);
  const open = useOpenHits<GroupedHit>((g) => g.hit, openMenu);
  return (
    <div className="min-w-0" data-search-section={section}>
      <PosterRail<GroupedHit>
        title={title}
        count={count}
        seeAll={seeAll ? { to: seeAll } : undefined}
        items={items}
        cardWidth={cardWidth}
        bleed
        myList={(g) => myListTarget(titleHit(g.hit))}
        menu={openMenu}
        open={open}
        render={(g, i, rail) => {
          const item = titleHit(g.hit);
          return (
            <HitPoster
              hit={g.hit}
              index={i}
              progress={resume.get(resumeKey(item.ref))}
              watched={watched.has(itemKey(item.ref))}
              locked={locked(item)}
              showSource={showSource}
              several={g.others.length > 0 ? t('sourcesCount', { count: g.others.length + 1 }) : undefined}
              tag={tags.get(g.hit.key)}
              tabIndex={rail.tabIndex}
            />
          );
        }}
      />
    </div>
  );
});

export interface TitleGridProps extends TitleFactsProps {
  kind: 'movies' | 'series';
  hits: readonly SearchHit[];
  /** The poster the keyboard's cursor starts on: the one that was opened, on a return. */
  initialIndex?: number | undefined;
  /** A result is about to open. */
  onOpen: (index: number) => void;
  /** Up from the first row. */
  onLeaveTop: (e: KeyboardEvent<HTMLElement>) => void;
}

/** Every movie or series that matches, in a grid that scrolls with the page. */
export const TitleGrid = memo(function TitleGrid({ kind, hits, resume, locked, showSource, initialIndex, onOpen, onLeaveTop }: TitleGridProps) {
  const { t } = useTranslation('vod');
  const navigate = useNavigate();
  const box = useRef<HTMLDivElement>(null);
  const coverWidth = useCoverWidth(useSettings().coverSize);
  const watched = useWatchedKeys(useMemo(() => hits.map(titleHit), [hits]));
  // Every copy has a poster of its own here.
  const tags = useTags(hits);
  const [focused, setFocused] = useState(false);
  const openTitle = (hit: SearchHit | undefined, index: number) => {
    const href = hit && detailHref(hit.ref);
    if (!href) return;
    onOpen(index);
    void navigate(href);
  };
  const posterMenu = usePosterMenu({ sourceKind: undefined, resume, openDetails: (_ref, index) => openTitle(hits[index], index) });
  const openMenu = posterMenu.open;
  const menu = useCallback((hit: SearchHit, index: number, pos: { x: number; y: number }) => openMenu(menuItemOf(hit), index, pos), [openMenu]);
  const open = useOpenHits<SearchHit>((h) => h, menu);

  /** The option an element is in, with its place in the list. */
  const optionOf = (el: Element | null | undefined) => {
    const cell = el?.closest<HTMLElement>('[role="option"]');
    const index = Number(cell?.dataset['index']);
    const hit = cell && box.current?.contains(cell) && Number.isInteger(index) ? hits[index] : undefined;
    return cell && hit ? { cell, hit, index } : undefined;
  };
  /** The poster under the keyboard's cursor. */
  const underCursor = () => {
    const list = document.activeElement;
    const id = list && box.current?.contains(list) ? list.getAttribute('aria-activedescendant') : null;
    return id ? optionOf(document.getElementById(id)) : undefined;
  };
  const toggleMyList = useMyListToggle();
  useShortcut(
    's',
    () => {
      const at = underCursor();
      if (!at) return;
      const { itemRef, snapshot } = myListTarget(titleHit(at.hit));
      void toggleMyList(itemRef, snapshot);
    },
    { description: t('shortcutMyList'), area: 'Vod', enabled: focused },
  );
  const toggleWatched = useToggleWatched();
  useShortcut(
    'w',
    () => {
      const at = underCursor();
      if (at) void toggleWatched(at.hit.ref);
    },
    { description: t('shortcutWatched'), area: 'Vod', enabled: focused },
  );
  const cursorMenu = () => {
    const at = underCursor();
    if (!at) return;
    const r = at.cell.getBoundingClientRect();
    menu(at.hit, at.index, { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 120) });
  };
  useShortcut('shift+f10', cursorMenu, { description: t('shortcutPosterMenu'), area: 'Vod', enabled: focused });
  useShortcut('contextmenu', cursorMenu, { description: t('shortcutPosterMenu'), area: 'Vod', enabled: focused });
  // iOS fires no contextmenu on a long press.
  const longPress = useLongPress((x, y) => {
    const at = optionOf(document.elementFromPoint(x, y));
    if (at) menu(at.hit, at.index, { x, y });
  });

  const render = useCallback(
    (hit: SearchHit, index: number, state: VirtualItemState) => {
      const item = titleHit(hit);
      return (
        <HitPoster
          hit={hit}
          index={index}
          progress={resume.get(resumeKey(item.ref))}
          watched={watched.has(itemKey(item.ref))}
          locked={locked(item)}
          showSource={showSource}
          tag={tags.get(hit.key)}
          active={state.active && focused}
          interactive={false}
        />
      );
    },
    [resume, watched, locked, showSource, tags, focused],
  );
  return (
    <GridMyListProvider>
      <div
        ref={box}
        // A long press opens the poster's menu: no link preview or text selection on touch.
        className="pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]"
        onContextMenu={(e: MouseEvent<HTMLDivElement>) => {
          const at = optionOf(e.target as Element);
          if (!at) return;
          e.preventDefault();
          menu(at.hit, at.index, menuPosition(e, at.cell));
        }}
        onFocus={(e) => setFocused(e.target.getAttribute('role') === 'listbox')}
        onBlur={(e) => {
          if (e.target.getAttribute('role') === 'listbox') setFocused(false);
        }}
        {...longPress}
      >
        <VirtualGrid<SearchHit>
          items={hits}
          minColumnWidth={coverWidth}
          aspect="poster"
          captionHeight={0}
          postersFillCells
          scroll="page"
          open={open}
          label={t(`group_${kind}`)}
          testId={`vod-search-${kind}`}
          initialActiveIndex={initialIndex}
          getKey={(h) => h.key}
          render={render}
          onSelect={openTitle}
          onLeaveTop={onLeaveTop}
        />
      </div>
      {posterMenu.element}
    </GridMyListProvider>
  );
});
