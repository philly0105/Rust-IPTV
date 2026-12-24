import { ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { Link } from 'react-router';

import { SHELF_CHANNELS } from '@/api/bootPrefetch';
import { itemKey } from '@/api/types';
import { KEEP_SCROLL } from '@/shell/scrollMemory';
import { CARD_ART, CARD_ROOT, ErrorState, ShelfArrows, cn, stepShelf, useOpenRow } from '@/ui';

import type { PagedChannels } from '../hooks/usePagedChannels';
import { isSeparatorName } from '../lib/channelName';
import { documentIsRtl } from '../lib/rtl';
import { BlockHead, type BlockHeadProps } from './BlockHead';
import { playableFrom } from './ChannelGrid';
import { onAir, type LiveShared } from './channelView';
import { CARD_GAP, CARD_OPENS, CARD_WIDTH, LINE_GAP, LINE_INSET, cardHeight, headHeights, lineColumns, lineHeight, type Size } from './layout';
import { LiveCard, LiveCardSkeleton, OpenLiveCard, lendRoom } from './LiveCard';
import { LiveLine, numberWidth } from './LiveLine';
import { rowIndexOf, useChannelPresses } from './useChannelPresses';

/** Up to this many channels stand as cards even when the guide has no pictures: they fit in a glance. */
const FEW = 12;
/** Under this many there is nothing more to see. */
const SEE_ALL_FROM = 6;
/** Lines of channels in a shelf without pictures, as high together as its cards would be. */
const SHELF_LINES = 3;

export interface LiveShelfProps extends Omit<BlockHeadProps, 'children' | 'seeAll' | 'count'> {
  paged: PagedChannels;
  live: LiveShared;
  size: Size;
  /** The page's width between its margins, in px. */
  width: number;
  /** Where all of its channels are. */
  to: string;
  /** "See all 115", for a count. */
  seeAllLabel(count: number): string;
  /** The page's first list of channels: the skip link and the arrow keys from the bar land on it. */
  main?: boolean;
}

/** A long group whose guide has no picture for any of the channels read: names and programmes say more than two dozen logos. */
export function isPlain(paged: PagedChannels, count: number): boolean {
  if (count <= FEW) return false;
  return !paged.loaded.some(({ index }) => !!paged.getNowNext(index)?.now?.icon);
}

/**
 * One group's channels in a row that scrolls sideways: cards, or three lines of names where the guide
 * has no pictures. Only the cards that show, and a few after them, are drawn. One Tab stop, which the
 * arrow keys move; up and down go on to the rows around it (shell/arrowFlow.ts).
 */
export function LiveShelf({ id, title, provided, locked, onMenu, paged, live, size, width, to, seeAllLabel, main = false }: LiveShelfProps) {
  const latest = useRef({ paged, live });
  latest.current = { paged, live };
  const track = useRef<HTMLDivElement>(null);
  const [active, setActiveState] = useState(0);
  const setActive = useCallback((to: number) => setActiveState(to), []);
  const presses = useChannelPresses(track, latest, setActive);

  const total = paged.total;
  const count = Math.min(total ?? 0, SHELF_CHANNELS);
  // Which of the two it will be is known once the guide has answered; a short shelf is cards anyway.
  const undecided = total === undefined || (total > FEW && !!paged.guidePending);
  const plain = !undecided && isPlain(paged, total ?? 0);
  const card = Math.round(CARD_WIDTH * size.space);
  const gap = Math.round(CARD_GAP * size.space);
  const height = cardHeight(card, size);
  const { columns, next } = lineColumns(width, size);
  const drawable = plain ? Math.min(count, SHELF_LINES * columns) : count;
  const more = total !== undefined && total > drawable;

  // ---- which cards are drawn, and the arrows
  const pitch = card + gap;
  const across = Math.ceil((width * 1.12) / pitch) + 1;
  const [reached, setReached] = useState(0);
  const drawn = Math.min(count, Math.max(across, reached));
  const { setVisibleRange } = paged;
  const asked = (plain ? drawable : drawn || across) - 1;
  useEffect(() => setVisibleRange(0, asked), [setVisibleRange, asked]);
  const [ends, setEnds] = useState({ back: false, next: true });
  const overflows = !plain && (count + (more ? 1 : 0)) * pitch - gap > width;
  useEffect(() => {
    const el = track.current;
    if (!el || plain) return;
    const read = () => {
      const at = Math.abs(el.scrollLeft);
      const room = el.scrollWidth - el.clientWidth - 2;
      setEnds((e) => (e.back === at > 2 && e.next === at < room ? e : { back: at > 2, next: at < room }));
      const to = Math.ceil((at + el.clientWidth) / pitch) + 3;
      setReached((r) => Math.max(r, to));
    };
    el.addEventListener('scroll', read, { passive: true });
    return () => el.removeEventListener('scroll', read);
  }, [plain, undecided, pitch]);

  const opening = useOpenRow(track, {
    enabled: !plain && count > 0,
    resetKey: `${id} ${count} ${card}`,
    widen: (c) => c.width * CARD_OPENS,
    onOpen: (index) => {
      const ch = index === null ? undefined : paged.getChannel(index);
      lendRoom(ch, ch && index !== null ? onAir(live.locksPending ? undefined : paged.getNowNext(index), live.now, live.offset, live.locked(ch)).cur : undefined);
    },
  });

  // A shelf that lost its last channels keeps its Tab stop on one it has.
  const stop = Math.min(active, Math.max(0, drawable - 1));
  const first = paged.getChannel(0);
  useLayoutEffect(() => {
    if (first && isSeparatorName(first.name)) setActiveState((a) => (a === 0 ? playableFrom(latest.current.paged, 0, 1, drawable) : a));
  }, [first, drawable]);

  const moveTo = (to: number, dir: 1 | -1) => {
    const end = more && !plain ? drawable : drawable - 1;
    let index = Math.max(0, Math.min(end, to));
    if (index < drawable) index = playableFrom(paged, index, dir, drawable);
    // A step past the last card drawn so far, or to the end.
    if (index >= drawn && !plain) flushSync(() => setReached(count));
    const el = track.current?.querySelector<HTMLElement>(index === drawable ? '[data-shelf-end]' : `button[data-row-index="${index}"]`);
    if (!el) return;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (!(e.target instanceof Element) || e.target.closest('[data-open-card]')) return;
    const atEnd = !!e.target.closest('[data-shelf-end]');
    const focused = atEnd ? drawable : rowIndexOf(e.target);
    if (focused === null) return;
    const forward = (e.key === 'ArrowRight') !== documentIsRtl();
    switch (e.key) {
      case 'ArrowLeft':
      case 'ArrowRight': {
        if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
        const to = focused + (forward ? 1 : -1);
        if (to < 0) return;
        moveTo(to, forward ? 1 : -1);
        break;
      }
      case 'ArrowDown':
      case 'ArrowUp': {
        // Three lines under each other move like a list; off their edges, and from cards, on to what is around.
        const to = focused + (e.key === 'ArrowDown' ? columns : -columns);
        if (!plain || to < 0 || to >= drawable) return;
        moveTo(to, e.key === 'ArrowDown' ? 1 : -1);
        break;
      }
      case 'Home':
        moveTo(0, 1);
        break;
      case 'End':
        moveTo(drawable, -1);
        break;
      default:
        if (atEnd || !presses.key(e, focused)) return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  const seeAll = (total ?? 0) >= SEE_ALL_FROM ? { to, label: seeAllLabel(total ?? 0) } : undefined;
  const heads = headHeights(size);
  const digits = plain ? Math.max(0, ...paged.loaded.map(({ channel }) => String(channel.number ?? '').length)) : 0;

  const cell = (index: number) => {
    const channel = paged.getChannel(index);
    const nowNext = live.locksPending ? undefined : paged.getNowNext(index);
    const favorite = !!channel && live.favorite(channel, paged.isFavorite(index));
    const lock = !!channel && live.locked(channel);
    const shared = {
      t: live.t,
      language: live.language,
      separator: live.separator,
      index,
      channel,
      nowNext,
      favorite,
      playing: !!channel && live.playing === itemKey(channel.ref),
      locked: lock,
      tabbable: index === stop,
      now: live.now,
      offset: live.offset,
      strip: live.strip,
      kind: channel && live.kind(channel),
      guidePending: !nowNext && (live.locksPending || !!paged.guidePendingAt?.(index)),
      guideDown: paged.guideUnavailable,
      onActivate: presses.activate,
      onFavorite: presses.onFavorite,
      onMenu: presses.onMenu,
    };
    if (plain) return <LiveLine {...shared} wide={next} hearts={!live.allFavorites} />;
    const at = opening.at(index);
    return (
      <>
        <LiveCard {...shared} width={card} />
        {at && channel && !isSeparatorName(channel.name) && (
          <OpenLiveCard
            at={at}
            t={live.t}
            language={live.language}
            index={index}
            channel={channel}
            nowNext={nowNext}
            favorite={favorite}
            locked={lock}
            now={live.now}
            offset={live.offset}
            strip={live.strip}
            onActivate={presses.activate}
            onFavorite={presses.onFavorite}
            onMenu={presses.onMenu}
          />
        )}
      </>
    );
  };

  return (
    <section aria-labelledby={id} data-testid="live-shelf">
      <div className="px-(--page-gutter)" style={{ height: heads.head, marginBottom: heads.below }}>
        <BlockHead id={id} title={title} provided={provided ?? false} locked={locked ?? false} onMenu={onMenu} seeAll={seeAll}>
          {overflows && <ShelfArrows mouseOnly back={ends.back} next={ends.next} onStep={(dir) => track.current && stepShelf(track.current, dir)} />}
        </BlockHead>
      </div>
      {paged.error && total === undefined ? (
        <div className="mx-(--page-gutter) flex items-center rounded-xl bg-surface" style={{ height }}>
          <ErrorState error={paged.error} onRetry={paged.retry} size="inline" className="flex-row flex-wrap justify-start gap-x-4 gap-y-2 px-5 py-4 text-start sm:flex-nowrap" />
        </div>
      ) : undecided ? (
        <div aria-busy="true" className="flex overflow-hidden px-(--page-gutter)" style={{ height, gap }}>
          {Array.from({ length: Math.min(across, total ?? across) }, (_, i) => (
            <div key={i} className="shrink-0" style={{ width: card }}>
              <LiveCardSkeleton />
            </div>
          ))}
        </div>
      ) : plain ? (
        <div
          ref={track}
          role="list"
          aria-labelledby={id}
          data-testid="channel-list"
          data-skip-target={main ? '' : undefined}
          onKeyDown={onKeyDown}
          onFocus={(e) => {
            const i = rowIndexOf(e.target);
            if (i !== null) setActive(i);
          }}
          className="grid content-start"
          style={{
            height,
            // The lines' own padding stands outside the page's margin.
            marginInline: `calc(var(--page-gutter) - ${LINE_INSET * size.space}px)`,
            gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
            gridAutoRows: lineHeight(size),
            columnGap: LINE_GAP * size.space,
            ...numberWidth(digits),
          }}
        >
          {Array.from({ length: drawable }, (_, i) => (
            <div key={i} role="listitem" aria-setsize={total} aria-posinset={i + 1} className="min-w-0">
              {cell(i)}
            </div>
          ))}
        </div>
      ) : (
        <div
          ref={track}
          role="list"
          aria-labelledby={id}
          data-testid="channel-list"
          data-skip-target={main ? '' : undefined}
          onKeyDown={onKeyDown}
          {...opening.handlers}
          onFocus={(e) => {
            const i = rowIndexOf(e.target);
            if (i !== null) setActive(i);
            opening.handlers.onFocus(e);
          }}
          // The row runs to the window's edge and its padding is the page's margin, so the first card
          // stands under the heading. Under a finger its cards snap.
          className="-my-1.5 flex scroll-px-(--page-gutter) overflow-x-auto overflow-y-visible px-(--page-gutter) py-1.5 scrollbar-none pointer-coarse:snap-x"
          style={{ gap }}
        >
          {Array.from({ length: count }, (_, i) => (
            <div
              key={i}
              role="listitem"
              aria-setsize={total}
              aria-posinset={i + 1}
              data-open-cell={i}
              className="relative shrink-0 snap-start"
              style={{ width: card, height }}
            >
              {i < drawn && cell(i)}
            </div>
          ))}
          {more && (
            <div role="listitem" className="shrink-0 snap-start" style={{ width: card, height }}>
              <Link to={to} state={KEEP_SCROLL} tabIndex={-1} data-shelf-end="" className={cn(CARD_ROOT, 'block rounded-lg')}>
                <span className={cn(CARD_ART, 'flex aspect-video items-center justify-center gap-1.5 bg-hover text-ui font-semibold text-fg tabular')}>
                  {seeAllLabel(total ?? 0)}
                  <ChevronRight aria-hidden size={16} className="rtl:rotate-180" />
                </span>
              </Link>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
