import { defaultRangeExtractor, type Range } from '@tanstack/react-virtual';
import { Ellipsis } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefCallback } from 'react';
import { useTranslation } from 'react-i18next';

import type { Episode } from '@/api/types';
import { useLongPress } from '@/features/live/hooks/useLongPress';
import { documentIsRtl, scrollLeftFor, scrollStart, useIsRtl } from '@/features/live/lib/rtl';
import { buttonMenuAnchor, menuHandlers } from '@/shell/dashboard/cards';
import { useMediaQuery } from '@/shell/useMediaQuery';
import { CARD_ROOT, IconButton, cn, motionOff, shelfStep, useListVirtualizer, useScaledPx } from '@/ui';

import { targetIndex } from '../../lib/gridNav';
import { useEpisodeFacts, type EpisodeFacts, type EpisodesProps } from './episodeFacts';
import { EpisodeLine } from './EpisodeLine';
import { EpisodePicture } from './EpisodePicture';

/** A card at 100 % scale: 17.5rem, and 15rem on a phone, where the next one still has to show; and the space between two. */
const CARD = 262;
const CARD_PHONE = 225;
const GAP = 17;
/** Cards kept ready on either side of the ones that show. */
const SPARE = 3;

/** Steps along the shelf by whole cards, for the arrows beside its heading. */
export function stepEpisodes(track: HTMLElement, dir: 1 | -1): void {
  const rtl = documentIsRtl();
  const to = shelfStep(scrollStart(track, rtl), dir, track.clientWidth, Number(track.dataset['pitch']));
  track.scrollTo({ left: scrollLeftFor(to, rtl), behavior: motionOff() ? 'auto' : 'smooth' });
}

/**
 * A season as a row of wide cards. Only the cards near the view are there, so a season of hundreds opens
 * as fast as one of eight. The row is one Tab stop: the arrow keys walk its cards, Home and End jump to
 * its ends. It opens at the episode that plays or is next.
 */
export function EpisodeShelf({ trackRef, ...props }: EpisodesProps & { trackRef: RefCallback<HTMLElement> }) {
  const { episodes, playingEpisodeId, nextEpisodeId, onPlay, onMenu } = props;
  const { t } = useTranslation('vod');
  const facts = useEpisodeFacts(props);
  const rtl = useIsRtl();
  const card = useScaledPx(useMediaQuery('(width < 40rem)') ? CARD_PHONE : CARD, true);
  const gap = useScaledPx(GAP, true);
  const pitch = card + gap;
  const count = episodes.length;
  const playing = playingEpisodeId ? episodes.findIndex((e) => e.id === playingEpisodeId) : -1;
  const [start] = useState(() => Math.max(0, playing, playing < 0 ? episodes.findIndex((e) => e.id === nextEpisodeId) : 0));
  const track = useRef<HTMLDivElement | null>(null);
  const setTrack = useCallback<RefCallback<HTMLDivElement>>(
    (el) => {
      track.current = el;
      trackRef(el);
    },
    [trackRef],
  );

  // The card that holds the row's Tab stop, and the one with the focus in it: that one stays while the
  // row scrolls away under a wheel, else the focus would drop to the page.
  const [current, setCurrent] = useState(start);
  const focused = useRef<number | null>(null);
  const wanted = useRef<number | null>(null);
  const rangeExtractor = useCallback((range: Range) => {
    const shown = defaultRangeExtractor(range);
    const at = focused.current;
    return at === null || at >= range.count || shown.includes(at) ? shown : [...shown, at].sort((a, b) => a - b);
  }, []);
  const v = useListVirtualizer<HTMLDivElement, HTMLElement>({
    horizontal: true,
    isRtl: rtl,
    count,
    getScrollElement: () => track.current,
    estimateSize: () => card,
    gap,
    overscan: SPARE,
    // No further than the row can scroll, so the first cards drawn are the ones that show.
    initialOffset: () => Math.min(start * pitch, Math.max(0, count * pitch - window.innerWidth)),
    rangeExtractor,
  });
  const drawnAt = useRef(card);
  useLayoutEffect(() => {
    if (drawnAt.current === card) return;
    drawnAt.current = card;
    v.measure();
  }, [card, v]);

  const scrollToCard = (index: number, smooth = false) => {
    const el = track.current;
    if (!el) return;
    const room = el.clientWidth - 2 * (parseFloat(getComputedStyle(el).paddingInlineStart) || 0);
    const from = scrollStart(el, rtl);
    const at = index * pitch;
    if (at >= from && at + card <= from + room) return;
    const left = scrollLeftFor(at, rtl);
    if (smooth && !motionOff()) el.scrollTo({ left, behavior: 'smooth' });
    else el.scrollLeft = left;
  };
  const cardAt = (index: number) => track.current?.querySelector<HTMLElement>(`[data-grid-index="${index}"]`);

  // Opens with its episode first, and goes along when the next one starts by itself.
  const follow = useRef(-1);
  useLayoutEffect(() => {
    // `initialOffset` alone scrolls the wrong way where the page reads from right to left.
    if (start > 0 && track.current) track.current.scrollLeft = scrollLeftFor(start * pitch, rtl);
    follow.current = playing;
    // Once, as it opens.
  }, []);
  useEffect(() => {
    if (playing < 0 || playing === follow.current) return;
    follow.current = playing;
    scrollToCard(playing, true);
  });

  // A card that was not there yet takes the focus once the scroll has drawn it.
  useLayoutEffect(() => {
    const el = wanted.current === null ? null : cardAt(wanted.current);
    if (!el) return;
    wanted.current = null;
    el.focus({ preventScroll: true });
  });
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const at = Number((e.target as HTMLElement).closest<HTMLElement>('[data-grid-index]')?.dataset['gridIndex'] ?? NaN);
    const to = Number.isInteger(at) ? targetIndex(e.key, at, 1, count, 1, rtl) : null;
    if (to === null) return;
    e.preventDefault();
    scrollToCard(to);
    const el = cardAt(to);
    if (el) el.focus({ preventScroll: true });
    else wanted.current = to;
  };

  const shown = v.getVirtualItems();
  // Scrolled away from it, the Tab stop is the first card that shows.
  const stop = shown.some((i) => i.index === current) ? current : shown[Math.min(SPARE, shown.length - 1)]?.index;
  // Two lines of plot for all of them once one has a plot, so the cards end level.
  const plots = episodes.some((e) => e.plot);
  let end = 0;
  return (
    <div
      ref={setTrack}
      role="list"
      aria-label={t('episodes')}
      data-pitch={pitch}
      onKeyDown={onKeyDown}
      onFocus={(e) => {
        const at = Number(e.target.closest<HTMLElement>('[data-episode-card]')?.dataset['episodeCard'] ?? NaN);
        focused.current = Number.isInteger(at) ? at : null;
        if (Number.isInteger(at)) setCurrent(at);
      }}
      onBlur={() => {
        focused.current = null;
      }}
      // Room above and below for the frame of a card, and out to the window's edges, which cut the last one that shows.
      className="-mx-(--page-gutter) -my-2 flex scroll-px-(--page-gutter) overflow-x-auto px-(--page-gutter) py-2 scrollbar-none pointer-coarse:snap-x"
      data-testid="vod-episode-shelf"
    >
      {shown.map((item) => {
        const ep = episodes[item.index];
        if (!ep) return null;
        const before = item.start - end;
        end = item.end;
        return (
          <EpisodeCard
            key={ep.id}
            ep={ep}
            facts={facts(ep)}
            index={item.index}
            tabIndex={item.index === stop ? 0 : -1}
            width={card}
            before={before}
            plots={plots}
            onPlay={onPlay}
            onMenu={onMenu}
          />
        );
      })}
      <span aria-hidden className="shrink-0" style={{ width: Math.max(0, v.getTotalSize() - end) }} />
    </div>
  );
}

function EpisodeCard({
  ep,
  facts,
  index,
  tabIndex,
  width,
  before,
  plots,
  onPlay,
  onMenu,
}: {
  ep: Episode;
  facts: EpisodeFacts;
  index: number;
  tabIndex: number;
  width: number;
  /** The space before it, which is where the cards that are not drawn would be. */
  before: number;
  plots: boolean;
} & Pick<EpisodesProps, 'onPlay' | 'onMenu'>) {
  const { t } = useTranslation('shell');
  const openMenu = (pos: { x: number; y: number }) => onMenu(ep, pos);
  const longPress = useLongPress((x, y) => openMenu({ x, y }));
  return (
    <div role="listitem" data-episode-card={index} className="group/wide relative shrink-0 snap-start" style={{ width, marginInlineStart: before }}>
      <button
        type="button"
        data-grid-index={index}
        tabIndex={tabIndex}
        onClick={() => onPlay(ep)}
        {...menuHandlers<HTMLButtonElement>(openMenu)}
        {...longPress}
        aria-label={facts.label}
        aria-current={facts.playing ? 'true' : undefined}
        // A long press opens the menu: no text selection on touch.
        className={cn(CARD_ROOT, 'block w-full rounded-lg text-start pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]')}
      >
        <EpisodePicture ep={ep} facts={facts} width={width} />
        {/* The room for the menu button is round the name, not in it: the name has a direction of its own. */}
        <span className="mt-2.75 block pe-9">
          <span dir="auto" title={facts.name} className="block truncate text-match-parent text-ui leading-5.5 font-semibold text-fg" data-testid="episode-title">
            {facts.name}
          </span>
        </span>
        <EpisodeLine facts={facts} />
        {plots && (
          <span dir="auto" className="mt-1 line-clamp-2 min-h-[2lh] text-match-parent text-body-sm leading-[1.3125rem] text-fg-subtle">
            {ep.plot}
          </span>
        )}
      </button>
      {/* Level with the name, under the picture. */}
      <span className="absolute -end-1.5 flex h-5.5 items-center" style={{ top: `calc(${(width * 9) / 16}px + 0.6875rem)` }}>
        <IconButton
          size="sm"
          tabIndex={tabIndex}
          label={t('moreActionsFor', { title: `${facts.code} ${ep.title}` })}
          tooltip={t('common:moreActions')}
          icon={<Ellipsis aria-hidden size={18} />}
          aria-haspopup="menu"
          onClick={(e) => openMenu(buttonMenuAnchor(e.currentTarget))}
          className="opacity-0 group-focus-within/wide:opacity-100 group-hover/wide:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
          data-testid="episode-more"
        />
      </span>
    </div>
  );
}
