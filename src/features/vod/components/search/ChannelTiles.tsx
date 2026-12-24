import { Lock, Radio } from 'lucide-react';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';

import { useRpcQuery } from '@/api/query';
import { itemKey, type Channel, type EpgProgram } from '@/api/types';
import { ChannelName } from '@/features/live/components/ChannelLogo';
import { useDisplayPrefs } from '@/features/live/hooks/useDisplayPrefs';
import { useLongPress } from '@/features/live/hooks/useLongPress';
import { useNow } from '@/features/live/hooks/useNow';
import { plainChannelName } from '@/features/live/lib/channelName';
import { minutesLeft, shiftProgram } from '@/features/live/lib/epgTime';
import { timeLeftText } from '@/lib/timeLeft';
import { joinList, menuHandlers, useChannelMenu } from '@/shell/dashboard/cards';
import { NowTile } from '@/shell/NowTile';
import { usePlayingChannel } from '@/shell/playing';
import { cn, gridLayout, useListVirtualizer, usePageScroll, useScaledPx } from '@/ui';

import { handleGridKeyDown } from '../../lib/gridNav';
import type { SearchLocks } from '../../hooks/useSearchLocks';
import { SEARCH_LIMIT, type SearchHit } from '../../lib/search';

export type PlayChannel = (c: Channel, hit: SearchHit) => void;

/**
 * What is on now on the first channel hits (one `epg.nowNext`), by `itemKey`: how a user tells "ESPN
 * HD" from "ESPN (Backup)". Null once the guide has answered that it has nothing for a channel. A
 * channel that asks for the PIN is not asked about.
 */
export function useOnNow(hits: readonly SearchHit[], locked: SearchLocks['locked']): ReadonlyMap<string, EpgProgram | null> {
  const { epgOffsetMinutes } = useDisplayPrefs();
  const refs = useMemo(
    () =>
      hits
        .slice(0, SEARCH_LIMIT)
        .filter((h) => !locked(h.item))
        .map((h) => h.ref),
    [hits, locked],
  );
  const q = useRpcQuery('epg.nowNext', { refs, offsetMinutes: epgOffsetMinutes }, { enabled: refs.length > 0, staleTime: 60_000 });
  return useMemo(() => {
    const on = new Map<string, EpgProgram | null>();
    if (!q.data) return on;
    for (const ref of refs) {
      const key = itemKey(ref);
      const program = q.data[key]?.now;
      on.set(key, program ? shiftProgram(program, epgOffsetMinutes) : null);
    }
    return on;
  }, [q.data, refs, epgOffsetMinutes]);
}

interface ChannelTileProps {
  hit: SearchHit;
  index: number;
  showSource: boolean;
  /** `settings.stripCountryPrefix`. */
  strip: boolean;
  /** Undefined until the guide has answered. */
  program: EpgProgram | null | undefined;
  /** It asks for the PIN: said in place of what is on. */
  locked: boolean;
  now: number;
  current: boolean;
  onPlay: PlayChannel;
}

/**
 * One channel hit: a press plays it. Its name leads, being what was searched for, then what is on it
 * now, then what tells two channels of one name apart. Right click, a long press, Shift+F10 or the
 * menu key opens the channel's menu.
 */
const ChannelTile = memo(function ChannelTile({ hit, index, showSource, strip, program, locked, now, current, onPlay }: ChannelTileProps) {
  const { t, i18n } = useTranslation(['live', 'common']);
  const { language } = i18n;
  const channel = hit.item as Channel;
  const { ref, number, categoryName, isRadio } = channel;
  const play = () => onPlay(channel, hit);
  const menu = useChannelMenu(channel, play, program?.title);
  const longPress = useLongPress((x, y) => menu?.({ x, y }));
  const left = program ? timeLeftText(minutesLeft(program, now), t, language) : undefined;
  return (
    <NowTile
      data-grid-index={index}
      // Read as the tile shows it: "ESPN HD (US)", not the provider's "US| ESPN HD".
      aria-label={joinList([plainChannelName(hit.title, strip), program?.title, left, locked && t('locked'), isRadio && t('radio'), number, categoryName && plainChannelName(categoryName, false), showSource && hit.sourceName], language)}
      title={<ChannelName name={hit.title} strip={strip} title={hit.title} />}
      line={
        program ? (
          <span title={program.title} data-testid="search-channel-now">
            {program.title}
          </span>
        ) : locked ? (
          <span className="inline-flex max-w-full items-center gap-1.5" data-testid="search-channel-locked">
            <Lock aria-hidden size={13} className="shrink-0" />
            <span className="truncate">{t('locked')}</span>
          </span>
        ) : (
          // A blank line meanwhile, so the tile keeps its height when the guide answers.
          <span data-testid="search-channel-no-guide">{program === null ? t(isRadio ? 'radio' : 'noGuideShort') : '\u00a0'}</span>
        )
      }
      left={left}
      meta={
        <span className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden" data-testid="search-channel-meta">
          {isRadio && <Radio aria-hidden size={13} className="shrink-0" />}
          {number !== undefined && <span className="tabular shrink-0">{number}</span>}
          {/* A provider's group name runs to 90 characters: it gives way first, and the source keeps a share of the line. */}
          {categoryName && <ChannelName name={categoryName} title={categoryName} className="min-w-0 truncate" />}
          {showSource && (number !== undefined || !!categoryName) && <span aria-hidden>·</span>}
          {showSource && (
            <span dir="auto" title={hit.sourceName} className="max-w-[60%] shrink-0 truncate" data-testid="search-channel-source">
              {hit.sourceName}
            </span>
          )}
          {/* Holds the line's height for a channel with nothing to say here. */}
          {!isRadio && number === undefined && !categoryName && !showSource && '\u00a0'}
        </span>
      }
      current={current}
      still={program?.icon}
      name={hit.title}
      logo={hit.imageUrl}
      number={number}
      sourceId={ref.sourceId}
      onClick={play}
      {...menuHandlers<HTMLButtonElement>(menu)}
      {...(menu ? longPress : {})}
    />
  );
});

/** Narrowest a tile gets, and the space between tiles, at 100 % scale. */
const TILE_MIN = 330;
const TILE_GAP = 11;
/** Three lines of text and the tile's padding, a little more than its picture, on the 15 px root. */
const TILE_HEIGHT = 76;
const ROW_GAP = 6;

/** The tiles' own padding lines their pictures up with the page. */
const GRID = '-mx-2';

interface ChannelTilesProps {
  hits: readonly SearchHit[];
  /** What asks for the PIN. */
  locked: SearchLocks['locked'];
  showSource: boolean;
  strip: boolean;
  onPlay: PlayChannel;
}

/** The most channels Top results shows, on the widest window. */
export const TOP_CHANNELS = 12;
/** What it shows where they stand under each other. */
const TOP_CHANNELS_NARROW = 4;

/** The first channels of an answer: two whole rows, however wide the window is. */
export const ChannelTilesTop = memo(function ChannelTilesTop({
  hits,
  locked,
  showSource,
  strip,
  onPlay,
  on,
}: ChannelTilesProps & { /** What is on now, by `itemKey`. */ on: ReadonlyMap<string, EpgProgram | null> }) {
  const ref = useRef<HTMLDivElement>(null);
  const width = useWidth(ref);
  const { columns } = gridLayout(width, useScaledPx(TILE_MIN, true), useScaledPx(TILE_GAP, true));
  const now = useNow();
  const playing = usePlayingChannel();
  const shown = hits.slice(0, columns === 1 ? TOP_CHANNELS_NARROW : Math.min(columns * 2, TOP_CHANNELS));
  return (
    <div ref={ref} role="list" className={cn('grid gap-x-3 gap-y-1.5', GRID)} style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
      {shown.map((h, i) => {
        const key = itemKey((h.item as Channel).ref);
        return (
          <div key={h.key} role="listitem" className="min-w-0">
            <ChannelTile hit={h} index={i} showSource={showSource} strip={strip} program={on.get(key)} locked={locked(h.item)} now={now} current={playing === key} onPlay={onPlay} />
          </div>
        );
      })}
    </div>
  );
});

/** The element's width, read before the first paint and kept current. 960 in a place without layout. */
function useWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(960);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => el.clientWidth > 0 && setWidth(el.clientWidth);
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return width;
}

/** Every channel hit, with only the rows near the screen mounted, so a thousand of them scroll with the page. */
export const ChannelTiles = memo(function ChannelTiles({ hits, locked, showSource, strip, onPlay }: ChannelTilesProps) {
  const ref = useRef<HTMLDivElement>(null);
  const width = useWidth(ref);
  const page = usePageScroll(ref, true);
  const { columns } = gridLayout(width, useScaledPx(TILE_MIN, true), useScaledPx(TILE_GAP, true));
  const height = useScaledPx(TILE_HEIGHT);
  const gap = useScaledPx(ROW_GAP, true);
  const now = useNow();
  const on = useOnNow(hits, locked);
  const playing = usePlayingChannel();
  const virtualizer = useListVirtualizer({
    count: Math.ceil(hits.length / columns),
    getScrollElement: page.scroller,
    estimateSize: () => height + gap,
    overscan: 4,
    scrollMargin: page.margin,
    inPage: true,
    initialRect: { width: 960, height: 720 },
  });
  useEffect(() => {
    virtualizer.measure();
  }, [columns, height, gap, virtualizer]);
  return (
    <div
      ref={ref}
      role="list"
      data-testid="vod-search-channels"
      data-columns={columns}
      className={GRID}
      style={{ position: 'relative', height: virtualizer.getTotalSize() }}
      onKeyDown={(e) => {
        const index = Number((e.target as Element).closest<HTMLElement>('[data-grid-index]')?.dataset['gridIndex']);
        const row = Math.floor(index / columns);
        // Up from the first row and Down from the last lead on to what is above and below.
        if ((e.key === 'ArrowUp' && row === 0) || (e.key === 'ArrowDown' && row === Math.floor((hits.length - 1) / columns))) return;
        handleGridKeyDown(e, { count: hits.length });
      }}
    >
      {virtualizer.getVirtualItems().map((row) => (
        <div
          key={row.key}
          role="presentation"
          className="absolute inset-x-0 top-0 grid gap-x-3"
          style={{ height, transform: `translateY(${row.start - virtualizer.options.scrollMargin}px)`, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        >
          {hits.slice(row.index * columns, (row.index + 1) * columns).map((h, j) => {
            const i = row.index * columns + j;
            const key = itemKey((h.item as Channel).ref);
            return (
              <div key={h.key} role="listitem" aria-posinset={i + 1} aria-setsize={hits.length} className="min-w-0">
                <ChannelTile hit={h} index={i} showSource={showSource} strip={strip} program={on.get(key)} locked={locked(h.item)} now={now} current={playing === key} onPlay={onPlay} />
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
});
