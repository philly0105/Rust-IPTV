/**
 * Interaction states shared by every artwork card: posters, wide cards, channel and source tiles.
 * One language everywhere, drawn on the artwork rather than around the caption:
 *
 *   rest      the picture alone; a hairline keeps a dark one off a dark page
 *   hover     a white frame just inside the picture, so nothing beside it moves
 *   focus     the focus ring outside it, like every other control
 *   pressed   gives a little (scale 0.98)
 *   cursor    the keyboard cursor of a listbox grid: the focus ring
 *
 * Movement sits behind motion-safe, so reduced motion keeps every colour and ring change and drops
 * only the press.
 *
 * Usage: put CARD_ROOT on the focusable card (link, button or grid option content), CARD_ART on the
 * element that frames the artwork, and add CARD_ART_CURSOR when a listbox's active descendant rests
 * on the card.
 */

/** The focusable card: names the `card` group and hands its focus ring to the artwork. */
export const CARD_ROOT = 'group/card outline-none focus-visible:outline-none focus-visible:shadow-none';

/**
 * The artwork frame: rest, hover, focus-visible and pressed states. The frame is an ::after layer,
 * above the picture and anything drawn on it.
 */
export const CARD_ART =
  'relative overflow-hidden rounded-lg ' +
  "after:pointer-events-none after:absolute after:inset-0 after:z-2 after:rounded-[inherit] after:shadow-[inset_0_0_0_1px_var(--color-divider)] after:content-[''] " +
  'motion-safe:after:transition-shadow motion-safe:after:duration-(--duration-fast) group-hover/card:after:shadow-[inset_0_0_0_0.1875rem_#fff] ' +
  'motion-safe:transition-[scale] motion-safe:duration-(--duration-base) motion-safe:ease-enter motion-safe:group-active/card:scale-[0.98] ' +
  'group-focus-visible/card:outline-[0.1875rem] group-focus-visible/card:outline-offset-[0.1875rem] group-focus-visible/card:outline-focus';

/**
 * The keyboard cursor of a listbox grid (aria-activedescendant) resting on this card. An outline,
 * which forced colours repaint in the system's own instead of dropping (w-a11y-06).
 */
export const CARD_ART_CURSOR = 'outline-[0.1875rem] outline-offset-[0.1875rem] outline-focus forced-colors:outline-[Highlight]';
