import { Ellipsis, Heart, History, Lock } from 'lucide-react';
import { memo, type CSSProperties, type MouseEvent } from 'react';

import { IconButton, Skeleton, cn, useUiScale } from '@/ui';

import { ChannelLogo, ChannelName } from '../components/ChannelLogo';
import { useLongPress } from '../hooks/useLongPress';
import { displayChannelName, isSeparatorName, plainChannelName, separatorLabel } from '../lib/channelName';
import { formatClock, ms } from '../lib/epgTime';
import { archiveText, awaitsGuide, channelViewName, leftText, noteChannel, onAir, words, type ChannelViewProps } from './channelView';
import { underButton } from './LiveCard';
import { NextAt } from './NextAt';

/** 2.25rem, on the 15 px root. */
const LOGO_PX = 34;

export interface LiveLineProps extends ChannelViewProps {
  /** Its column is wide enough to say what comes next, or which group the channel is in. */
  wide: boolean;
  /** A favorite has a heart beside its name. */
  hearts: boolean;
}

/**
 * Number, logo, name over programme, time left, and what follows. The number column starts at two
 * digits and is as wide as the list's highest number (`--num-w`, set by the list).
 */
const LINE_GRID =
  'grid h-full items-center gap-3.5 grid-cols-[max(2.125rem,var(--num-w,0px))_2.25rem_minmax(0,1fr)_4.75rem] ' +
  'data-wide:grid-cols-[max(2.125rem,var(--num-w,0px))_2.25rem_minmax(0,1.35fr)_4.75rem_minmax(0,1fr)] max-sm:gap-3 max-sm:grid-cols-[max(1.75rem,var(--num-w,0px))_2.25rem_minmax(0,1fr)_4.25rem]';

/** The width of `digits` tabular figures in the number's own size. */
export function numberWidth(digits: number): CSSProperties | undefined {
  return digits > 3 ? ({ '--num-w': `${digits * 0.56}rem` } as CSSProperties) : undefined;
}

export function LiveLineSkeleton({ wide }: { wide: boolean }) {
  return (
    <div aria-hidden data-wide={wide || undefined} className={cn(LINE_GRID, 'px-3')}>
      <Skeleton className="ms-auto h-3 w-5" />
      <span className="skeleton-surface size-9 rounded-[26%] motion-safe:animate-shimmer" />
      <span className="grid gap-2">
        <Skeleton className="h-3.5 w-3/5" />
        <Skeleton className="h-3 w-4/5 opacity-70" />
      </span>
    </div>
  );
}

/** A channel on one line: for long lists, and for channels whose guide has no pictures. */
export const LiveLine = memo(function LiveLine(p: LiveLineProps) {
  const { t, language, channel, index, playing, wide } = p;
  const logo = Math.round(LOGO_PX * useUiScale());
  const longPress = useLongPress((x, y) => p.onMenu({ x, y }, index));
  if (!channel) return <LiveLineSkeleton wide={wide} />;
  const menuAt = (e: MouseEvent<HTMLElement>) => {
    e.preventDefault();
    p.onMenu({ x: e.clientX, y: e.clientY }, index);
  };
  if (isSeparatorName(channel.name)) {
    // A provider's heading ("#### PRIME ####") is no channel: nothing to play, and only Hide in its menu.
    return (
      <div onContextMenu={menuAt} {...longPress} data-testid="row-separator" className={cn(LINE_GRID, 'touch-manipulation px-3 select-none [-webkit-touch-callout:none]')}>
        <span dir="auto" title={separatorLabel(channel.name)} className="col-start-2 -col-end-1 self-end truncate pb-2 text-match-parent text-caption font-semibold text-fg-subtle">
          {separatorLabel(channel.name)}
        </span>
      </div>
    );
  }
  const w = words(t);
  const { cur, next, progress, left } = onAir(p.nowNext, p.now, p.offset, p.locked);
  const { ref, name, logoUrl, number } = channel;
  const archive = archiveText(t, channel, p.kind);
  return (
    <div className={cn('group/line relative flex h-full items-center rounded-lg', playing ? 'on-pale' : 'hover:bg-hover')}>
      <button
        type="button"
        ref={(el) => noteChannel(el, { channel, nowNext: p.nowNext, favorite: p.favorite })}
        data-row-index={index}
        data-wide={wide || undefined}
        tabIndex={p.tabbable ? 0 : -1}
        aria-current={playing ? 'true' : undefined}
        aria-label={channelViewName(p, channel, cur)}
        onClick={() => p.onActivate(index, 'click')}
        onDoubleClick={() => p.onActivate(index, 'double')}
        onContextMenu={menuAt}
        {...longPress}
        className={cn(LINE_GRID, 'min-w-0 flex-1 touch-manipulation rounded-lg px-3 text-start select-none [-webkit-touch-callout:none]')}
      >
        <span className="text-end text-body-sm text-fg-subtle tabular">{number ?? ''}</span>
        <ChannelLogo src={logoUrl} name={displayChannelName(name, p.strip)} size={logo} sourceId={ref.sourceId} className="rounded-[26%]" />
        <span className="grid min-w-0">
          <span className="flex min-w-0 items-center gap-1.75">
            {/* The provider's own name in the tooltip: event channels differ at its end. */}
            <ChannelName name={name} strip={p.strip} title={name} className="truncate text-match-parent text-ui leading-5 font-semibold" />
            {p.group && !wide && (
              <span dir="auto" className="max-w-2/5 shrink-0 truncate text-caption text-fg-subtle" data-testid="row-group">
                {p.group}
              </span>
            )}
            {p.favorite && p.hearts && <Heart aria-hidden size={13} className="shrink-0 fill-current" data-testid="row-favorite" />}
            {archive && (
              <span title={archive} className="inline-flex shrink-0 text-fg-subtle">
                <History size={12} aria-label={w.archive} data-testid="row-archive" />
              </span>
            )}
            {p.locked && <Lock aria-hidden size={13} className="shrink-0 text-fg-subtle" data-testid="row-locked" />}
          </span>
          <span className="grid min-w-0 text-body-sm leading-5 text-fg-muted">
            {cur ? (
              <span dir="auto" title={cur.title} className="truncate text-match-parent" data-testid="row-now-title">
                {cur.title}
              </span>
            ) : next ? (
              <NextAt t={t} language={language} programme={next} data-testid="row-next" />
            ) : awaitsGuide(p, channel) ? (
              <span className="flex h-5 items-center" data-testid="row-guide-pending">
                <Skeleton className="h-3 w-2/5 opacity-70" />
              </span>
            ) : (
              <span dir="auto" className="truncate text-match-parent" data-testid="row-no-guide">
                {p.locked ? w.locked : p.guideDown ? w.guideDown : p.group || !channel.isRadio ? w.noGuide : channel.categoryName}
              </span>
            )}
          </span>
        </span>
        <span className="grid gap-1.25 max-sm:justify-items-end">
          {cur && (
            <>
              <span className="truncate text-caption leading-4 text-fg-subtle tabular">{leftText(t, language, left)}</span>
              <span aria-hidden className="h-0.75 w-full overflow-hidden rounded-full bg-track" data-testid="channel-progress-track">
                <span className={cn('block h-full rounded-full', playing ? 'bg-accent-mark' : 'bg-fg-muted')} style={{ width: `${progress * 100}%` }} data-testid="channel-progress" />
              </span>
            </>
          )}
        </span>
        {wide && (
          <span className="grid min-w-0 text-body-sm leading-5 text-fg-muted">
            {p.group ? (
              <span dir="auto" title={p.group} className="truncate text-match-parent" data-testid="row-group">
                {p.group}
              </span>
            ) : (
              cur &&
              next && (
                <>
                  <span className="text-caption text-fg-subtle tabular">{formatClock(ms(next.start), language)}</span>
                  <span dir="auto" title={next.title} className="truncate text-match-parent">
                    {next.title}
                  </span>
                </>
              )
            )}
          </span>
        )}
      </button>
      <IconButton
        size="sm"
        variant="ghost"
        tabIndex={-1}
        label={t('shell:moreActionsFor', { title: plainChannelName(name, p.strip) })}
        tooltip={w.more}
        icon={<Ellipsis aria-hidden size={18} />}
        aria-haspopup="menu"
        onClick={(e) => p.onMenu(underButton(e.currentTarget), index)}
        data-testid="line-more"
        className={cn(
          'absolute end-1.5 top-1/2 size-10 -translate-y-1/2 bg-lift text-fg opacity-0 group-hover/line:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100',
          // Nothing hovers under a finger: there the button has a place of its own at the end of the line.
          '[@media(hover:none)]:static [@media(hover:none)]:me-1 [@media(hover:none)]:translate-y-0 [@media(hover:none)]:bg-transparent [@media(hover:none)]:text-fg-muted [@media(hover:none)]:opacity-100',
        )}
      />
    </div>
  );
});
