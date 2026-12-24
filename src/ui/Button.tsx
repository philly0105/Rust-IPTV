import { LoaderCircle } from 'lucide-react';
import { useState, type ComponentPropsWithRef, type MouseEvent, type ReactNode, type Ref } from 'react';

import { cn } from './cn';
import { useMergedRef, useTooltip, withTooltipProps, type TooltipPlacement, type TooltipTone } from './Tooltip';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ComponentPropsWithRef<'button'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Leading icon element, e.g. `<Play size={16} />`. */
  icon?: ReactNode;
  /** Trailing icon element. */
  iconRight?: ReactNode;
  /**
   * Shows a spinner, sets aria-busy, and ignores activation. Uses aria-disabled rather than
   * native `disabled` so keyboard focus stays on the button while it works.
   */
  loading?: boolean;
}

/**
 * What every button shares: a pill (a streaming service's look gives it its own corner), and a
 * press that gives a little and springs back.
 */
const base =
  'inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-control font-semibold tracking-[-0.012em] select-none ' +
  'disabled:cursor-not-allowed disabled:opacity-42 aria-disabled:cursor-not-allowed aria-disabled:opacity-42 ' +
  'motion-safe:transition-[color,background-color,box-shadow,opacity,scale] motion-safe:duration-(--duration-fast) motion-safe:ease-enter ' +
  'motion-safe:active:scale-[0.955] motion-safe:active:duration-70 disabled:active:scale-100 aria-disabled:active:scale-100';

/**
 * Exported for tests: each variant's rest, hover and pressed classes. The looks themselves are
 * the utilities of the same names in globals.css.
 *
 * A button that stays on (aria-pressed: Favorite, Record while it records, Muted) turns pale with
 * dark text whatever its variant, so "on" is one look everywhere.
 */
export const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  // "Do it": white with near-black text, one per view. It cannot get brighter, so a ring of light
  // appears around it under the pointer.
  primary: 'bg-accent-solid text-accent-solid-fg hover:bg-accent-solid-hover hover:halo active:bg-accent-solid-pressed',
  // "You can": dark, so it reads on the page and on a picture alike.
  secondary: 'pill-dark text-fg hover:pill-dark-hover aria-expanded:pill-dark-hover active:bg-pressed',
  // Text with room around it (Cancel, See all, Clear history). An icon-only one keeps a quieter
  // tone (GHOST_ICON).
  ghost: 'bg-transparent text-fg hover:bg-active aria-expanded:bg-active active:bg-pressed',
  // Pink words, red only under the pointer: a red slab beside every Cancel shouted.
  danger: 'pill-danger hover:bg-danger-solid hover:text-white hover:shadow-none active:bg-danger-solid-pressed active:text-white',
};
const variants = BUTTON_VARIANTS;

/** "It is on": pale with dark text, for any pressed button. */
export const BUTTON_ON = 'aria-pressed:on-pale aria-pressed:shadow-none aria-pressed:hover:halo';

/**
 * Touch screens (pointer: coarse) get a 44 px floor (DS-TOUCH-TARGETS), written against the
 * 15 px root so it follows the UI scale but not compact density: a finger does not shrink. Every
 * size takes it, lg too (h-13 is under it in compact). Spacing utilities are not a floor: they
 * shrink with density.
 */
export const TOUCH_TARGET = 'pointer-coarse:min-h-[calc(44rem/15)]';
export const TOUCH_TARGET_SQUARE = 'pointer-coarse:min-h-[calc(44rem/15)] pointer-coarse:min-w-[calc(44rem/15)]';
/**
 * The same reach for something that has to stay lower than that (a switch, a link in a line of facts): a
 * press a little above or below it still meets it, and nothing moves. Not for a box that clips.
 */
export const TOUCH_BAND =
  'relative pointer-coarse:before:absolute pointer-coarse:before:inset-x-0 pointer-coarse:before:top-1/2 pointer-coarse:before:h-[calc(44rem/15)] pointer-coarse:before:-translate-y-1/2';

/** `sm` inside rows, cards and sheets; `md` for toolbars and dialogs; `lg` under a hero's words. */
const sizes: Record<ButtonSize, string> = {
  sm: cn('h-9 gap-1.5 px-3.5 text-sm', TOUCH_TARGET),
  md: cn('h-11 gap-2 px-4.5 text-ui', TOUCH_TARGET),
  lg: cn('h-13 gap-2.5 px-5.5 text-base', TOUCH_TARGET),
};

export function buttonClass(variant: ButtonVariant = 'secondary', size: ButtonSize = 'md', className?: string): string {
  return cn(base, variants[variant], BUTTON_ON, sizes[size], className);
}

export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  iconRight,
  loading = false,
  disabled,
  className,
  children,
  type = 'button',
  onClick,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={buttonClass(variant, size, className)}
      disabled={disabled}
      aria-disabled={loading || undefined}
      aria-busy={loading || undefined}
      {...rest}
      onClick={(e) => {
        // Blocks Enter/Space/click and implicit form submission while loading.
        if (loading) {
          e.preventDefault();
          return;
        }
        onClick?.(e);
      }}
    >
      {loading ? <LoaderCircle aria-hidden size={16} className="motion-safe:animate-spin" /> : icon}
      {children}
      {iconRight}
    </button>
  );
}

export interface IconButtonProps extends Omit<ComponentPropsWithRef<'button'>, 'children' | 'title'> {
  /** Accessible name; also the tooltip unless `tooltip` says otherwise. */
  label: string;
  icon: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** For toggle buttons. */
  pressed?: boolean;
  /**
   * Tooltip content. Defaults to `label`; pass other text when the tooltip should say more
   * (the state behind a toggle: "Marked as watched. Press to undo."), or `false` for none (a
   * control whose name is visible beside it). A disabled button gets no pointer events, so a
   * reason it is disabled goes in visible text or aria-describedby, not here.
   */
  tooltip?: ReactNode;
  /** Key combo shown as key caps in the tooltip (`mod+k`, `shift+b`). Display only. */
  shortcut?: string;
  tooltipSide?: TooltipPlacement;
  /** `glass` over video and artwork (the player, multi-view, the hero). */
  tooltipTone?: TooltipTone;
  /**
   * As Button's: a spinner in place of the icon, aria-busy, and activation ignored. Uses
   * aria-disabled rather than native `disabled`, which would blur the focused button and drop a
   * keyboard or remote user's focus to the page while the call runs.
   */
  loading?: boolean;
}

/**
 * An icon-only ghost button's tone: a bare glyph in the full text tone outweighs the labels around
 * it (a row's actions, a toolbar's toggles), so it rests muted and lights up under the pointer.
 */
export const GHOST_ICON = 'text-fg-muted hover:text-fg active:text-fg';

/** Round. A small thing gives more when pressed than a wide one, so it reads as a press at all. */
const iconSizes: Record<ButtonSize, string> = {
  sm: cn('size-9', TOUCH_TARGET_SQUARE),
  md: cn('size-11', TOUCH_TARGET_SQUARE),
  lg: cn('size-13', TOUCH_TARGET_SQUARE),
};
const iconPress = 'motion-safe:active:scale-90';

/**
 * Icon-only button. It shows the kit Tooltip (a white name tag, on hover after a short delay and
 * at once on keyboard focus) instead of the native title box, with the shortcut as key caps.
 */
export function IconButton({
  label,
  icon,
  variant = 'ghost',
  size = 'md',
  pressed,
  className,
  tooltip,
  shortcut,
  tooltipSide,
  tooltipTone,
  loading = false,
  type = 'button',
  ref,
  onClick,
  ...rest
}: IconButtonProps) {
  const content = tooltip === undefined ? label : tooltip;
  const { triggerProps, tooltip: tip } = useTooltip({
    content,
    shortcut,
    side: tooltipSide,
    tone: tooltipTone,
    // A tooltip that repeats the accessible name would be read twice.
    describe: content !== label,
  });
  const mergedRef = useMergedRef<HTMLElement>(ref as Ref<HTMLElement> | undefined, triggerProps.ref);
  return (
    <>
      <button
        type={type}
        aria-label={label}
        aria-pressed={pressed}
        className={cn(
          base,
          variants[variant],
          variant === 'ghost' && GHOST_ICON,
          BUTTON_ON,
          iconSizes[size],
          iconPress,
          'px-0',
          className,
        )}
        aria-disabled={loading || undefined}
        aria-busy={loading || undefined}
        {...rest}
        {...withTooltipProps(rest, triggerProps, mergedRef)}
        onClick={(e) => {
          if (loading) {
            e.preventDefault();
            return;
          }
          onClick?.(e);
        }}
      >
        {loading ? <LoaderCircle aria-hidden size={size === 'lg' ? 18 : 16} className="motion-safe:animate-spin" /> : icon}
      </button>
      {tip}
    </>
  );
}

/**
 * Props for a row of icon buttons that share one busy flag (the row's call is running): the
 * button whose press started it shows the spinner, the others ignore presses, and none takes
 * native `disabled`, which would blur the pressed button and drop a keyboard or remote user's
 * focus to the page. Spread `busyButton('remove', onRemove)` on each IconButton.
 */
export function useBusyButtons(busy: boolean) {
  const [started, setStarted] = useState<string | null>(null);
  return (name: string, onClick: (e: MouseEvent<HTMLButtonElement>) => void) => ({
    loading: busy && started === name,
    'aria-disabled': busy || undefined,
    onClick: (e: MouseEvent<HTMLButtonElement>) => {
      if (busy) return;
      setStarted(name);
      onClick(e);
    },
  });
}
