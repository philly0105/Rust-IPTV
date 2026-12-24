import type { ReactNode, Ref } from 'react';

import { TOUCH_TARGET, TOUCH_TARGET_SQUARE } from '@/ui/Button';
import { Tooltip } from '@/ui/Tooltip';

import { cn } from '../../cn';
import { pressKeepsFocus } from '../../format';
import { CTL_KEYS, type CtlShortcut } from '../Controls';

/*
 * The controls over the picture in the full window. They are dark enough to read over any frame,
 * with a hairline and nothing blurred behind them (`cine-ctl` in player.css), and turn pale while
 * what they stand for is on.
 */
const CONTROL = cn(
  'cine-ctl relative inline-flex shrink-0 items-center justify-center rounded-control font-semibold tracking-[-0.012em] whitespace-nowrap text-fg select-none',
  'aria-pressed:on-pale aria-pressed:hover:halo disabled:cursor-default disabled:opacity-42 aria-disabled:cursor-default aria-disabled:opacity-42',
  'motion-safe:transition-[color,background-color,box-shadow,opacity,scale] motion-safe:duration-(--duration-fast) motion-safe:active:scale-[0.955] disabled:active:scale-100',
);

interface ControlProps {
  /** Stable control id (`data-ctl`): focus comes back to it after the controls were away. */
  id: string;
  label: string;
  icon: ReactNode;
  onClick(): void;
  pressed?: boolean | undefined;
  disabled?: boolean | undefined;
  /** Working: it keeps its place and focus and takes no press. */
  busy?: boolean | undefined;
  shortcut?: CtlShortcut | undefined;
  /** Says more than the label does (the state behind a toggle, the channel it goes to). */
  tooltip?: string | undefined;
  /** Opens a panel. */
  expanded?: boolean | undefined;
  className?: string | undefined;
  ref?: Ref<HTMLButtonElement>;
}

function ControlButton({ id, label, onClick, pressed, disabled, busy, shortcut, tooltip, expanded, className, children, named, ref }: Omit<ControlProps, 'icon'> & { children: ReactNode; named: boolean }) {
  const key = shortcut ? CTL_KEYS[shortcut] : undefined;
  // Words beside the icon say it already: then only the key, or a line that says more, is worth a tooltip.
  const content = tooltip ?? (named && !key ? null : label);
  return (
    <Tooltip content={content} shortcut={key?.combo} describe={tooltip !== undefined && tooltip !== label}>
      <button
        ref={ref}
        type="button"
        data-ctl={id}
        aria-label={named ? undefined : label}
        aria-keyshortcuts={key?.aria}
        aria-pressed={pressed}
        aria-expanded={expanded}
        aria-busy={busy || undefined}
        aria-disabled={busy || undefined}
        disabled={disabled}
        onMouseDown={pressKeepsFocus}
        onClick={busy ? undefined : onClick}
        className={cn(CONTROL, className)}
      >
        {children}
      </button>
    </Tooltip>
  );
}

const PILL = cn('h-(--cine-pill) gap-2 px-4.5 text-ui', TOUCH_TARGET);

/** The pill's look for a button drawn elsewhere (a kit menu's trigger). */
export function cinePillClass(className?: string): string {
  return cn(CONTROL, PILL, className);
}

/** An icon with its word: what can be done with what is on. */
export function CinePill({ icon, className, ...rest }: ControlProps) {
  return (
    <ControlButton {...rest} named className={cn(PILL, className)}>
      {icon}
      <span className="truncate">{rest.label}</span>
    </ControlButton>
  );
}

/** A round key with an icon alone, named by its tooltip. */
export function CineKey({ icon, className, ...rest }: ControlProps) {
  return (
    <ControlButton {...rest} named={false} className={cn('size-(--cine-key)', TOUCH_TARGET_SQUARE, className)}>
      {icon}
    </ControlButton>
  );
}

/** Two halves in one pill: the press does it, the arrow beside it has the choices. */
export function CineSplit({ main, more }: { main: ControlProps; more: ControlProps }) {
  const on = main.pressed;
  return (
    <span className="inline-flex shrink-0 gap-px">
      <CinePill {...main} className="rounded-e-none pe-3.5" />
      {/* Pale with its other half, but not a toggle of its own. */}
      <ControlButton {...more} named={false} className={cn('h-(--cine-pill) w-10.5 rounded-s-none pe-0.5', TOUCH_TARGET, on && 'cine-ctl-on')}>
        {more.icon}
      </ControlButton>
    </span>
  );
}

/** White: the one thing to press. Play and pause, large; smaller, back to what is on air. */
export function CinePlay({ id, label, icon, onClick, shortcut, ref }: ControlProps & { ref?: Ref<HTMLButtonElement> | undefined }) {
  const key = shortcut ? CTL_KEYS[shortcut] : undefined;
  return (
    <Tooltip content={label} shortcut={key?.combo} describe={false}>
      <button
        ref={ref}
        type="button"
        data-ctl={id}
        aria-label={label}
        aria-keyshortcuts={key?.aria}
        onMouseDown={pressKeepsFocus}
        onClick={onClick}
        className="inline-flex size-(--cine-play) shrink-0 items-center justify-center rounded-full bg-accent-solid text-accent-solid-fg select-none hover:halo active:bg-accent-solid-pressed motion-safe:transition-[box-shadow,scale] motion-safe:duration-(--duration-fast) motion-safe:active:scale-[0.955]"
      >
        {icon}
      </button>
    </Tooltip>
  );
}

export interface Choice {
  id: string;
  label: string;
  /** More about it, on hover and to a screen reader. */
  hint?: string | undefined;
  disabled?: boolean | undefined;
}

/** One of a few, as pills: the chosen one is pale. For a row that is short and fixed use the kit's SegmentedControl. */
export function Choices({ label, value, options, onPick }: { label: string; value: string | null; options: readonly Choice[]; onPick(id: string): void }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={o.id === value}
          title={o.hint}
          disabled={o.disabled}
          onClick={() => onPick(o.id)}
          className={cn(CONTROL, 'h-10 max-w-full px-4 text-ui', TOUCH_TARGET)}
        >
          <span dir="auto" className="truncate">
            {o.label}
          </span>
        </button>
      ))}
    </div>
  );
}

/** A named group of choices in a panel. */
export function PanelGroup({ title, note, wide, children }: { title: string; note?: ReactNode; wide?: boolean; children: ReactNode }) {
  return (
    <section className={cn('grid min-w-0 content-start gap-2.5', wide ? 'max-w-lg' : 'max-w-sm')}>
      <h3 className="flex flex-wrap items-baseline gap-x-2 text-ui font-semibold text-fg">
        {title}
        {note && <span className="text-sm font-medium text-fg-muted">{note}</span>}
      </h3>
      {children}
    </section>
  );
}

/** Groups side by side, wrapping as the window narrows, one under another on a phone. */
export function PanelGroups({ children }: { children: ReactNode }) {
  return <div className="flex min-h-0 flex-1 flex-wrap content-start gap-x-14 gap-y-6 overflow-y-auto px-(--cine-side) pt-2 pb-6 max-sm:flex-col max-sm:flex-nowrap">{children}</div>;
}
