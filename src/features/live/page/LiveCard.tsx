import { Ellipsis, Heart, Lock, Play } from 'lucide-react';
import { memo, type MouseEvent } from 'react';

import type { Channel, EpgNowNext, EpgProgram } from '@/api/types';
import { focusRoom, type RoomArt } from '@/shell/ambient';
import { Ident, Shot, ShotLogo } from '@/shell/Ident';
import { Button, CARD_ART, CARD_ROOT, IconButton, LivePill, OpenCard, Poster, ProgressBar, Skeleton, cn, useUiScale, type OpenAt } from '@/ui';

import { ChannelLogo, ChannelName } from '../components/ChannelLogo';
import { useProgramDescription } from '../guide/programDescription';
import { useLongPress } from '../hooks/useLongPress';
import { displayChannelName, isSeparatorName, plainChannelName, separatorLabel } from '../lib/channelName';
import { formatClock, MINUTE, ms } from '../lib/epgTime';
import { documentIsRtl } from '../lib/rtl';
import { awaitsGuide, channelViewName, leftText, noteChannel, onAir, words, type ChannelViewProps } from './channelView';

/** 2rem, on the 15 px root. */
const LOGO_PX = 30;

export interface LiveCardProps extends ChannelViewProps {
  /** How wide the card is drawn, in px. */
  width: number;
}

/** The colour a channel lends the room while its card is open. */
export function channelArt(channel: Channel, programme: EpgProgram | undefined): RoomArt {
  return { url: programme?.icon ?? channel.logoUrl ?? null, sourceId: channel.ref.sourceId, name: channel.name };
}

/** The room takes a card's colour while it is open, and gets its own back after. */
export function lendRoom(channel: Channel | undefined, programme: EpgProgram | undefined): void {
  focusRoom(channel ? channelArt(channel, programme) : null);
}

/** Where a menu a button opens goes: just under it, from its inline start. */
export function underButton(el: HTMLElement): { x: number; y: number } {
  const r = el.getBoundingClientRect();
  return { x: documentIsRtl() ? r.right : r.left, y: r.bottom + 4 };
}

/** A card's place while its channel is on its way. */
export function LiveCardSkeleton() {
  return (
    <div aria-hidden className="min-w-0">
      <div className="skeleton-surface aspect-video w-full rounded-lg motion-safe:animate-shimmer" />
      <div className="mt-2.5 flex h-5 items-center">
        <Skeleton className="h-3.5 w-4/5" />
      </div>
      <div className="flex h-5 items-center">
        <Skeleton className="h-3 w-1/2 opacity-70" />
      </div>
    </div>
  );
}

/**
 * A channel as a picture of what is on: the programme's still, or the channel's own card where the
 * guide has none, with the programme, the channel and how long is left under it. A press plays it.
 * Rest on it and it opens (`OpenLiveCard`), for which it marks itself with `data-open-art`.
 */
export const LiveCard = memo(function LiveCard(p: LiveCardProps) {
  const { t, language, channel, index, width } = p;
  const logo = Math.round(LOGO_PX * useUiScale());
  const longPress = useLongPress((x, y) => p.onMenu({ x, y }, index));
  if (!channel) return <LiveCardSkeleton />;
  const menuAt = (e: MouseEvent<HTMLElement>) => {
    e.preventDefault();
    p.onMenu({ x: e.clientX, y: e.clientY }, index);
  };
  if (isSeparatorName(channel.name)) {
    // A provider's heading ("#### PRIME ####") is no channel: nothing to play, and only Hide in its menu.
    return (
      <div onContextMenu={menuAt} {...longPress} data-testid="row-separator" className="flex aspect-video items-end rounded-lg bg-hover p-3.5 select-none">
        <span dir="auto" title={separatorLabel(channel.name)} className="line-clamp-2 text-match-parent text-ui font-semibold text-fg-muted">
          {separatorLabel(channel.name)}
        </span>
      </div>
    );
  }
  const w = words(t);
  const { cur, next, progress, left } = onAir(p.nowNext, p.now, p.offset, p.locked);
  const { ref, name, logoUrl, number } = channel;
  const waiting = awaitsGuide(p, channel);
  return (
    <div data-open-art="" className="group/wide relative h-full min-w-0 touch-manipulation">
      <button
        type="button"
        ref={(el) => noteChannel(el, { channel, nowNext: p.nowNext, favorite: p.favorite })}
        data-row-index={index}
        tabIndex={p.tabbable ? 0 : -1}
        aria-current={p.playing ? 'true' : undefined}
        aria-label={channelViewName(p, channel, cur)}
        // The provider's own name, which the card shortens.
        title={name}
        onClick={() => p.onActivate(index, 'click')}
        onDoubleClick={() => p.onActivate(index, 'double')}
        onContextMenu={menuAt}
        {...longPress}
        // Scrolled to, a card brings the heading over its row along.
        className={cn(CARD_ROOT, 'block w-full scroll-mt-16 rounded-lg text-start select-none [-webkit-touch-callout:none]')}
      >
        <span className={cn(CARD_ART, 'block aspect-video')}>
          <Shot still={cur?.icon} name={name} logo={logoUrl} number={number} sourceId={ref.sourceId} width={width} className="absolute inset-0 h-full rounded-none">
            <ShotLogo name={name} logo={logoUrl} sourceId={ref.sourceId} size={logo} className="start-3 top-3" />
          </Shot>
          {cur && (
            <span className="absolute inset-x-2.5 bottom-2.25">
              <ProgressBar value={progress} max={1} tone="glass" decorative />
            </span>
          )}
        </span>
        {cur ? (
          <span dir="auto" className="mt-2.5 block truncate text-match-parent text-ui leading-5 font-semibold text-fg" data-testid="row-now-title">
            {cur.title}
          </span>
        ) : waiting ? (
          // The programme's place, with the channel under it already, so nothing moves when it comes.
          <span className="mt-2.5 flex h-5 items-center" data-testid="row-guide-pending">
            <Skeleton className="h-3.5 w-3/5" />
          </span>
        ) : (
          <ChannelName name={name} strip={p.strip} className="mt-2.5 block truncate text-match-parent text-ui leading-5 font-semibold text-fg" />
        )}
        <span className="flex min-w-0 items-center justify-between gap-3 text-caption leading-5 text-fg-muted">
          <span className="flex min-w-0 items-center gap-1.25">
            {p.playing ? (
              <LivePill size="sm" dot="still" label={w.onNow} className="min-w-0 text-caption" />
            ) : cur || waiting ? (
              <ChannelName name={name} strip={p.strip} className="truncate text-match-parent" />
            ) : (
              <span dir="auto" className="truncate text-match-parent" data-testid="row-no-guide">
                {p.locked
                  ? w.locked
                  : next
                    ? t('player:nextAt', { time: formatClock(ms(next.start), language), title: next.title })
                    : p.guideDown
                      ? w.guideDown
                      : channel.isRadio
                        ? channel.categoryName
                        : w.noGuide}
              </span>
            )}
            {p.locked && <Lock aria-hidden size={12} className="shrink-0" data-testid="row-locked" />}
          </span>
          {cur && <span className="shrink-0 tabular">{leftText(t, language, left)}</span>}
        </span>
      </button>
      {/* Nothing hovers under a finger, so its menu has a button there. */}
      <button
        type="button"
        tabIndex={-1}
        aria-label={t('shell:moreActionsFor', { title: plainChannelName(name, p.strip) })}
        aria-haspopup="menu"
        onClick={(e) => p.onMenu(underButton(e.currentTarget), index)}
        className="absolute end-2.5 top-2.5 z-3 hidden size-8 items-center justify-center rounded-full bg-glass/50 text-on-glass after:absolute after:-inset-[calc(7rem/15)] after:content-[''] active:scale-95 [@media(hover:none)]:inline-flex"
      >
        <Ellipsis aria-hidden size={16} />
      </button>
    </div>
  );
});

/** Past this many letters the name takes two lines of the opened card, and what it is about gets one. */
const LONG_TITLE = 34;

export interface OpenLiveCardProps {
  at: OpenAt;
  t: ChannelViewProps['t'];
  language: string;
  index: number;
  channel: Channel;
  nowNext: EpgNowNext | undefined;
  favorite: boolean;
  locked: boolean;
  now: number;
  offset: number;
  strip: boolean;
  onActivate(index: number, how: 'click' | 'double'): void;
  onFavorite(index: number): void;
  onMenu(pos: { x: number; y: number }, index: number): void;
}

function About({ channel, programme, offset, lines }: { channel: Channel; programme: EpgProgram; offset: number; lines: 1 | 2 }) {
  const { description } = useProgramDescription(channel.ref, programme, offset * MINUTE);
  if (!description) return null;
  return (
    <span dir="auto" className={cn('max-w-[86%] text-match-parent text-body-sm leading-[1.4] text-fg/90', lines === 1 ? 'line-clamp-1' : 'line-clamp-2')} data-testid="open-live-about">
      {description}
    </span>
  );
}

/** The card, opened: what is on billed like a film, what it is about, and what there is to do with it. */
export function OpenLiveCard({ at, t, language, index, channel, nowNext, favorite, locked, now, offset, strip, onActivate, onFavorite, onMenu }: OpenLiveCardProps) {
  const { ref, name, logoUrl, number } = channel;
  const w = words(t);
  const { cur, next, left } = onAir(nowNext, now, offset, locked);
  const shownName = displayChannelName(name, strip);
  const plain = plainChannelName(name, strip);
  const title = cur?.title ?? plain;
  return (
    <OpenCard
      box={at.box}
      open={at.open}
      className="[&>.open-card-text]:gap-1.5"
      art={
        <>
          <Poster
            src={cur?.icon}
            sourceId={ref.sourceId}
            alt=""
            label={name}
            aspect="wide"
            width={at.box.wide}
            eager
            fallback={<Ident name={name} logo={logoUrl} number={number} sourceId={ref.sourceId} logoAt="end-5 top-5 h-22 w-2/5 justify-end" />}
            className="absolute inset-0 h-full rounded-none bg-transparent after:hidden"
          />
          {/* The words run up to the top of this card, so the shade is at their side too. */}
          <span className="absolute inset-0 bg-linear-to-r from-black/64 via-black/44 via-46% to-transparent to-90% rtl:bg-linear-to-l" />
        </>
      }
      press={
        // The card under it is the channel's button for the keyboard and for screen readers.
        <button
          type="button"
          tabIndex={-1}
          aria-hidden
          onClick={() => onActivate(index, 'click')}
          onDoubleClick={() => onActivate(index, 'double')}
          onContextMenu={(e) => {
            e.preventDefault();
            onMenu({ x: e.clientX, y: e.clientY }, index);
          }}
          className="absolute inset-0"
          data-testid="open-live-card"
        />
      }
    >
      <span className="flex min-h-5 min-w-0 items-center gap-3 text-body-sm text-fg/92">
        {logoUrl && cur?.icon ? <ChannelLogo src={logoUrl} name={shownName} size={24} sourceId={ref.sourceId} className="shrink-0 rounded-[28%]" /> : null}
        <ChannelName name={name} strip={strip} className="min-w-0 truncate font-semibold" />
        {locked && <Lock aria-hidden size={14} className="shrink-0" />}
        {cur && <span className="shrink-0 tabular">{leftText(t, language, left)}</span>}
      </span>
      <span dir="auto" aria-hidden className="line-clamp-2 max-w-[82%] text-match-parent text-[1.25rem] leading-6 font-bold tracking-[-0.025em] text-fg">
        {title}
      </span>
      {cur ? (
        <About channel={channel} programme={cur} offset={offset} lines={title.length > LONG_TITLE ? 1 : 2} />
      ) : (
        <span dir="auto" className="max-w-[86%] truncate text-match-parent text-body-sm text-fg/90">
          {locked ? t('lockedGuide') : next ? t('player:nextAt', { time: formatClock(ms(next.start), language), title: next.title }) : channel.isRadio ? channel.categoryName : w.noGuide}
        </span>
      )}
      <span className="mt-1.5 flex items-center gap-2">
        <Button
          size="md"
          variant="primary"
          icon={<Play aria-hidden size={16} className="fill-current" />}
          aria-label={`${channel.isRadio ? t('play') : t('watchLive')}: ${plain}`}
          onClick={() => onActivate(index, 'double')}
          data-testid="open-live-watch"
        >
          {channel.isRadio ? t('play') : t('watchLive')}
        </Button>
        <Button
          size="md"
          icon={<Heart aria-hidden size={16} className={cn(favorite && 'fill-current')} />}
          aria-pressed={favorite}
          aria-label={`${w.favorite}: ${plain}`}
          onClick={() => onFavorite(index)}
          data-testid="open-live-favorite"
        >
          {w.favorite}
        </Button>
        <IconButton
          size="md"
          variant="secondary"
          label={t('shell:moreActionsFor', { title: plain })}
          tooltip={t('common:moreActions')}
          icon={<Ellipsis aria-hidden size={18} />}
          aria-haspopup="menu"
          onClick={(e) => onMenu(underButton(e.currentTarget), index)}
          data-testid="open-live-more"
        />
      </span>
    </OpenCard>
  );
}
