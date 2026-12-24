import { Download, Play, RotateCcw } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { Channel, EpgProgram } from '@/api/types';
import { minutesText } from '@/lib/timeLeft';
import { Shot } from '@/shell/Ident';
import { IconButton, LivePill, buttonClass, cn, useScaledPx } from '@/ui';

import type { ArchiveProgramState } from '../lib/archive';
import { formatRange, MINUTE, ms } from '../lib/epgTime';

export interface ArchiveRowProps {
  program: EpgProgram;
  state: ArchiveProgramState;
  channel: Channel;
  /** An hour of a day nobody lists: its title is its time already. */
  slot: boolean;
  /** This programme's catch-up is what the player holds. */
  playing: boolean;
  tabIndex: number;
  onFocus(): void;
  onPlay(): void;
  /** For a finished programme whose archive link ends by itself. */
  onDownload?: (() => void) | undefined;
  /** Record and Remind me, for one that is not over. */
  actions?: ReactNode;
}

/** What a press on a programme does, by its state; null for one that cannot play. */
const ACTION = { playable: 'watch', airing: 'startOver', live: 'watchLive', expired: null, future: null } as const;

/** 8.5rem on the 15 px root. */
const SHOT_PX = 128;

/** One programme a channel has shown, shows or will show: its picture, when it was on, how long it is, and Watch. */
export function ArchiveRow({ program, state, channel, slot, playing, tabIndex, onFocus, onPlay, onDownload, actions }: ArchiveRowProps) {
  const { t, i18n } = useTranslation(['live', 'vod']);
  const width = useScaledPx(SHOT_PX);
  const disabled = state === 'future' || state === 'expired';
  const dimmed = disabled && !playing;
  const onNow = state === 'airing' || state === 'live';
  const action = ACTION[state];
  const quiet = dimmed ? 'text-fg-subtle' : 'text-fg-muted';
  const mark = (size: number) => (state === 'airing' ? <RotateCcw aria-hidden size={size} /> : <Play aria-hidden size={size} className="fill-current" />);
  return (
    <li className={cn('relative flex min-w-0 items-center gap-1 rounded-xl', playing ? 'on-pale' : !dimmed && 'hover:bg-hover')}>
      <button
        type="button"
        tabIndex={tabIndex}
        aria-disabled={disabled || undefined}
        aria-current={playing ? 'true' : undefined}
        onFocus={onFocus}
        onClick={disabled ? undefined : onPlay}
        data-state={state}
        data-playing={playing ? '' : undefined}
        className={cn(
          'grid min-w-0 flex-1 grid-cols-[8.5rem_minmax(0,1fr)_auto] items-center gap-x-5 rounded-[inherit] p-2 text-start lg:grid-cols-[8.5rem_minmax(0,1fr)_minmax(0,1.25fr)_8.5rem]',
          'max-sm:grid-cols-[6.5rem_minmax(0,1fr)] max-sm:gap-x-3.5',
          dimmed ? 'cursor-default text-fg-subtle' : 'text-fg',
        )}
      >
        <Shot still={program.icon} name={channel.name} logo={channel.logoUrl} number={channel.number} sourceId={channel.ref.sourceId} width={width} className={cn('rounded-lg', dimmed && 'opacity-60')}>
          {action && !playing && (
            <span aria-hidden className="absolute start-1.5 bottom-1.5 flex size-6 items-center justify-center rounded-full bg-glass/60 text-on-glass sm:hidden">
              {mark(12)}
            </span>
          )}
        </Shot>
        <span className="grid min-w-0 gap-0.5">
          <span className="flex min-w-0 items-center gap-2.5">
            <span dir="auto" title={program.title} className={cn('line-clamp-1 text-match-parent text-ui max-sm:line-clamp-2 max-sm:leading-5', dimmed ? 'font-medium' : 'font-semibold')}>
              {program.title}
            </span>
            {onNow && !playing && <LivePill size="sm" dot="still" className="shrink-0" />}
            {playing && (
              <span className="shrink-0 text-caption font-semibold" data-testid="archive-playing">
                {t('player:nowPlaying')}
              </span>
            )}
          </span>
          <span className={cn('truncate text-body-sm tabular', quiet)}>
            {!slot && formatRange(program, i18n.language)}
            {!slot && <span className="ms-2.5">{minutesText((ms(program.end) - ms(program.start)) / MINUTE, t, i18n.language)}</span>}
            {state === 'expired' && !playing && <span className="ms-2.5">{t('archiveExpired')}</span>}
          </span>
        </span>
        <span className="min-w-0 max-lg:hidden">
          {program.description && (
            <span dir="auto" className={cn('line-clamp-2 text-match-parent text-body-sm', quiet)} data-testid="archive-description">
              {program.description}
            </span>
          )}
        </span>
        {action && !playing && (
          // What the press does. The row is the button, for the keyboard and a screen reader too; on a phone the mark on the picture says it.
          <span className={cn(buttonClass('secondary', 'sm', 'pointer-events-none justify-self-end'), 'max-sm:sr-only')}>
            {mark(14)}
            {t(action)}
          </span>
        )}
      </button>
      {/* As wide as one button without any, so the rows' words line up. */}
      <span className="me-2 flex min-w-9 shrink-0 items-center gap-1 max-sm:min-w-0">
        {actions}
        {onDownload && (
          <IconButton
            size="sm"
            label={t('downloadCatchup', { title: program.title })}
            tooltip={t('vod:download')}
            icon={<Download aria-hidden size={16} />}
            tabIndex={tabIndex}
            onClick={onDownload}
            data-testid="archive-download"
          />
        )}
      </span>
    </li>
  );
}
