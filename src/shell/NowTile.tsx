import type { ComponentPropsWithRef, ReactNode } from 'react';

import { cn, ProgressBar, useScaledPx } from '@/ui';

import { Shot } from './Ident';

export interface NowTileProps extends Omit<ComponentPropsWithRef<'button'>, 'title' | 'children' | 'name'> {
  /** The programme on air; without a guide, or where the channel is what was looked for, the channel. */
  title: ReactNode;
  /** Under it: the channel (a `ChannelName`, which cuts itself), or what stands in for the guide. */
  line?: ReactNode;
  /** "19 min left". */
  left?: string | undefined;
  /** A quieter line under that, for what tells two channels of one name apart. In place of `progress`. */
  meta?: ReactNode;
  /** 0..1 of the programme gone by. */
  progress?: number | undefined;
  /** This is what plays. */
  current?: boolean;
  still?: string | null | undefined;
  /** The channel's name, for its card's colour, with its logo or number. */
  name: string;
  logo?: string | null | undefined;
  number?: number | null | undefined;
  sourceId?: string | undefined;
}

/**
 * What a channel airs, small enough that a window shows two dozen of them: the picture, the programme,
 * the channel and how long is left. The whole tile is one button.
 */
export function NowTile({ title, line, left, meta, progress, current, still, name, logo, number, sourceId, className, ...rest }: NowTileProps) {
  // 6.75rem, on the 15 px root.
  const width = useScaledPx(101);
  return (
    <button
      type="button"
      aria-current={current ? 'true' : undefined}
      data-now-tile=""
      className={cn(
        'group/card relative grid w-full min-w-0 grid-cols-[6.75rem_minmax(0,1fr)] items-center gap-3.5 rounded-[1.125rem] p-2 text-start hover:bg-hover active:bg-active aria-[current]:bg-active motion-safe:transition-colors',
        "after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:content-[''] hover:after:shadow-[inset_0_0_0_0.125rem_rgb(255_255_255/0.4)]",
        className,
      )}
      {...rest}
    >
      <Shot still={still} name={name} logo={logo} number={number} sourceId={sourceId} width={width} className="rounded-[0.6875rem]" />
      <span className="grid min-w-0 gap-0.5 pe-2 leading-5">
        <span dir="auto" title={typeof title === 'string' ? title : undefined} className="truncate text-match-parent text-ui font-semibold text-fg">
          {title}
        </span>
        <span className="flex min-w-0 justify-between gap-3 text-caption text-fg-muted">
          {typeof line === 'string' ? (
            <span dir="auto" title={line} className="min-w-0 truncate text-match-parent">
              {line}
            </span>
          ) : (
            line
          )}
          {left && <span className="shrink-0 tabular">{left}</span>}
        </span>
        {meta && <span className="flex min-w-0 gap-1.5 text-caption text-fg-subtle">{meta}</span>}
        {progress !== undefined && <ProgressBar decorative value={progress} max={1} size="xs" className="mt-1.25" />}
      </span>
    </button>
  );
}
