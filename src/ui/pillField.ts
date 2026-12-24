import { TOUCH_TARGET } from './Button';

/**
 * The pill a Select and a SearchInput sit in: the secondary button's, because both are pressed
 * before anything is typed or chosen, and stand in a row with buttons. A magnifier or a chevron
 * says what each is, so the edge can stay a hairline (WCAG 1.4.11 asks for 3:1 only where the edge
 * is what identifies the control).
 */
export const PILL_FIELD =
  // The fill stops inside the border, which shows only for focus and errors: else it ran 1 px past the pill's own edge.
  'w-full rounded-control border border-transparent bg-clip-padding pill-dark text-fg placeholder:text-fg-subtle hover:pill-dark-hover ' +
  'focus-visible:border-focus focus-visible:shadow-[inset_0_0_0_1px_var(--color-focus)] disabled:cursor-not-allowed disabled:opacity-42 ' +
  'aria-[invalid=true]:border-danger motion-safe:transition-[background-color,box-shadow,border-color] forced-colors:border-[CanvasText] ' +
  TOUCH_TARGET;
