import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { SHELF_CHANNELS } from '@/api/bootPrefetch';
import type { Category, ItemRef } from '@/api/types';
import { ErrorState, Skeleton, useListVirtualizer, usePageScroll } from '@/ui';

import { useLiveViewChannels } from '../hooks/useLiveViewChannels';
import { PAGE_SETTLE_MS, usePagedChannels, type PagedChannels } from '../hooks/usePagedChannels';
import { BlockHead } from './BlockHead';
import { ChannelGrid } from './ChannelGrid';
import type { LiveShared } from './channelView';
import { CARD_GAP, CARD_WIDTH, cardHeight, gutterPx, headHeights, lineColumns, lineHeight, useSize, type LiveLayout, type Size } from './layout';
import { LiveCardSkeleton } from './LiveCard';
import { LiveLineSkeleton } from './LiveLine';
import { LiveShelf } from './LiveShelf';
import { useListWidth } from './useListWidth';

/** What the page asks a group's channels with. */
export interface GroupReading {
  sourceId: string;
  radio: boolean;
  now: number;
  epgOffsetMinutes: number;
  stalkerEpg: boolean;
  shortEpg: boolean;
}

interface BlockShared {
  layout: LiveLayout;
  size: Size;
  width: number;
  live: LiveShared;
  reading: GroupReading;
  playingRef: ItemRef | undefined;
  playingNumber: number | undefined;
  zapKeys: boolean;
  hrefFor(id: string): string;
  seeAllLabel(count: number): string;
  countLabel(count: number): string;
  onGroupMenu(pos: { x: number; y: number }, group: Category): void;
  groupLocked(id: string): boolean;
}

export interface LiveBlocksProps extends Omit<BlockShared, 'size' | 'width'> {
  /** The groups to show, in their order; none is empty. */
  groups: readonly Category[];
  /** The user's favorites, before the groups. Playing one makes channel up and down walk them, so `live` is their own. */
  favorites: { id: string; title: string; live: LiveShared } | null;
}

interface BlockProps extends BlockShared {
  /** Where the block begins in what scrolls, in px. */
  start: number;
  main: boolean;
}

/** All of a group's channels as lines under its heading. */
function Lines({ id, list, title, provided, count, locked, onMenu, paged, start, main, ...p }: BlockProps & { id: string; list: string; title: string; provided: boolean; count: number; locked: boolean; onMenu?: ((pos: { x: number; y: number }) => void) | undefined; paged: PagedChannels }) {
  const heads = headHeights(p.size);
  return (
    <section aria-labelledby={id} className="px-(--page-gutter)" data-testid="live-lines">
      <div style={{ height: heads.head, marginBottom: heads.below }}>
        <BlockHead id={id} title={title} provided={provided} locked={locked} count={p.countLabel(paged.total ?? count)} onMenu={onMenu} />
      </div>
      {paged.error && paged.total === undefined ? (
        <ErrorState error={paged.error} onRetry={paged.retry} size="inline" />
      ) : (
        <ChannelGrid
          id={list}
          label={title}
          paged={paged}
          shape="list"
          live={p.live}
          playingRef={p.playingRef}
          playingNumber={p.playingNumber}
          zapKeys={p.zapKeys}
          main={main}
          expected={count}
          margin={start + heads.all}
        />
      )}
    </section>
  );
}

const GroupBlock = memo(function GroupBlock({ group, paused, ...p }: BlockProps & { group: Category; paused: boolean }) {
  const { reading, live } = p;
  const paged = usePagedChannels({ ...reading, categoryId: group.id, paused, ...(p.layout === 'cards' ? { pageSize: SHELF_CHANNELS } : undefined) });
  const id = `live-group-${group.id}`;
  const locked = p.groupLocked(group.id);
  const onMenu = (pos: { x: number; y: number }) => p.onGroupMenu(pos, group);
  if (p.layout === 'list') {
    return <Lines {...p} id={id} list={`${reading.sourceId}|${group.id}`} title={group.name} provided count={group.itemCount} locked={locked} onMenu={onMenu} paged={paged} />;
  }
  return (
    <LiveShelf
      id={id}
      title={group.name}
      provided
      locked={locked}
      onMenu={onMenu}
      paged={paged}
      live={live}
      size={p.size}
      width={p.width}
      to={p.hrefFor(group.id)}
      seeAllLabel={p.seeAllLabel}
      main={p.main}
    />
  );
});

/**
 * Everything a source has on air: the favorites, then each group, as a row of cards or as all of its
 * channels in lines. Only the groups on screen are drawn, and only they ask for their channels and
 * what is on; a scroll that flies past groups asks for those it stops at.
 */
export const LiveBlocks = memo(function LiveBlocks({ groups, favorites, ...shared }: LiveBlocksProps) {
  const { layout, hrefFor, reading } = shared;
  const root = useRef<HTMLDivElement>(null);
  const size = useSize();
  const [guess] = useState(() => window.innerWidth);
  const outer = useListWidth(root, guess);
  // The margin is a share of the window, scrollbar and all.
  const width = outer - 2 * gutterPx(window.innerWidth, size);
  const heads = headHeights(size);
  const favoriteChannels = useLiveViewChannels(favorites ? 'favorites' : undefined, { ...reading, contentType: reading.radio ? 'radio' : 'live' });
  const favoriteCount = favoriteChannels?.total ?? 0;
  const lead = favorites && favoriteCount > 0 ? 1 : 0;
  const count = groups.length + lead;

  const heights = useMemo(() => {
    const row = cardHeight(Math.round(CARD_WIDTH * size.space), size);
    const { columns } = lineColumns(width, size);
    const of = (channels: number) => heads.all + (layout === 'cards' ? row : Math.ceil(channels / columns) * lineHeight(size));
    return [...(lead ? [of(favoriteCount)] : []), ...groups.map((g) => of(g.itemCount))];
  }, [groups, lead, favoriteCount, layout, width, size, heads.all]);

  const keyAt = useCallback((i: number) => (i < lead ? 'favorites' : (groups[i - lead]?.id ?? i)), [groups, lead]);
  const page = usePageScroll(root, true);
  const virtualizer = useListVirtualizer({
    count,
    getScrollElement: page.scroller,
    scrollMargin: page.margin,
    inPage: true,
    estimateSize: (i) => heights[i] ?? 0,
    getItemKey: keyAt,
    overscan: 1,
  });
  const measuredFor = useRef(heights);
  useLayoutEffect(() => {
    if (measuredFor.current === heights) return;
    measuredFor.current = heights;
    virtualizer.measure();
  }, [heights, virtualizer]);
  const shown = virtualizer.getVirtualItems();
  const first = shown[0]?.index ?? 0;
  const last = shown[shown.length - 1]?.index ?? 0;

  // A step onto the next group asks at once; a jump over several waits until the page rests.
  const [asked, setAsked] = useState({ first, last });
  useEffect(() => {
    if (asked.first === first && asked.last === last) return;
    const step = first <= asked.last + 1 && last >= asked.first - 1;
    const id = window.setTimeout(() => setAsked({ first, last }), step ? 0 : PAGE_SETTLE_MS);
    return () => window.clearTimeout(id);
  }, [first, last, asked]);

  return (
    <div ref={root} style={{ height: virtualizer.getTotalSize(), position: 'relative' }} data-testid="live-blocks">
      {shown.map((v) => {
        const start = v.start - virtualizer.options.scrollMargin;
        const group = groups[v.index - lead];
        const props = { ...shared, size, width, start: page.margin + start, main: v.index === 0 };
        return (
          <div key={v.key} className="absolute inset-x-0 top-0" style={{ transform: `translateY(${start}px)`, paddingTop: heads.above }}>
            {v.index < lead && favorites && favoriteChannels ? (
              layout === 'list' ? (
                <Lines {...props} live={favorites.live} id="live-favorites" list={`${reading.sourceId}|${favorites.id}`} title={favorites.title} provided={false} count={favoriteCount} locked={false} paged={favoriteChannels} />
              ) : (
                <LiveShelf
                  id="live-favorites"
                  title={favorites.title}
                  paged={favoriteChannels}
                  live={favorites.live}
                  size={size}
                  width={width}
                  to={hrefFor(favorites.id)}
                  seeAllLabel={shared.seeAllLabel}
                  main={props.main}
                />
              )
            ) : (
              group && <GroupBlock {...props} group={group} paused={v.index < asked.first || v.index > asked.last} />
            )}
          </div>
        );
      })}
    </div>
  );
});

/** Two groups' places while the groups are being read. */
export function LiveBlocksSkeleton({ layout }: { layout: LiveLayout }) {
  const size = useSize();
  const heads = headHeights(size);
  const card = Math.round(CARD_WIDTH * size.space);
  const cards = layout === 'cards';
  return (
    <div aria-hidden className="overflow-hidden px-(--page-gutter)">
      {[0, 1].map((i) => (
        <div key={i} style={{ paddingTop: heads.above }}>
          <div className="flex items-center" style={{ height: heads.head, marginBottom: heads.below }}>
            <Skeleton className="h-6 w-40" />
          </div>
          <div className={cards ? 'flex' : 'grid'} style={{ gap: cards ? CARD_GAP * size.space : 0 }}>
            {Array.from({ length: cards ? 8 : 4 }, (_, j) => (
              <div key={j} className="shrink-0" style={cards ? { width: card } : { height: lineHeight(size) }}>
                {cards ? <LiveCardSkeleton /> : <LiveLineSkeleton wide />}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
