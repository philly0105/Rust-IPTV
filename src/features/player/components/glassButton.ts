import { BUTTON_VARIANTS, type ButtonVariant } from '@/ui/Button';

import { cn } from '../cn';

/**
 * Buttons laid over the picture (the error overlay and the mpv error strip, Up next, the external
 * player's stage, the sleep prompt): the kit Button's pills, with the full window's dark pill
 * (`cine-ctl`, player.css) for the second choice, which reads over any frame. `primary` is white,
 * one per surface; `ghost` is text only. Under a coarse pointer every size grows to the 44 px
 * touch floor.
 */
export type GlassButtonVariant = Exclude<ButtonVariant, 'danger'>;
/** `xs` for the small window and the strips, `sm` for a short player, `md` everywhere else. */
export type GlassButtonSize = 'xs' | 'sm' | 'md';

const BASE =
  'inline-flex shrink-0 items-center justify-center rounded-control font-semibold tracking-[-0.012em] whitespace-nowrap select-none ' +
  'disabled:cursor-not-allowed disabled:opacity-42 aria-disabled:cursor-progress aria-disabled:opacity-70 ' +
  'motion-safe:transition-[color,background-color,box-shadow,opacity,scale] motion-safe:duration-(--duration-fast) motion-safe:active:scale-[0.955] pointer-coarse:min-h-[calc(44rem/15)]';

export const GLASS_BUTTON_VARIANTS: Record<GlassButtonVariant, string> = {
  primary: BUTTON_VARIANTS.primary,
  secondary: 'cine-ctl text-fg',
  ghost: BUTTON_VARIANTS.ghost,
};

const SIZES: Record<GlassButtonSize, string> = {
  xs: 'h-8 gap-1.5 px-3 text-sm [&_svg]:size-3.5',
  sm: 'h-9 gap-1.5 px-3.5 text-sm [&_svg]:size-4',
  md: 'h-11 gap-2 px-4.5 text-ui [&_svg]:size-4',
};

export function glassButton(variant: GlassButtonVariant, size: GlassButtonSize = 'md', className?: string): string {
  return cn(BASE, GLASS_BUTTON_VARIANTS[variant], SIZES[size], className);
}
