/**
 * One thing per line (a recording, a search result, a list's channel): its picture, what it is, and
 * what can be done with it at the end. ROW goes on the line, ROW_HIT on the link or button that covers
 * the picture and the words, so the buttons after it stay their own.
 *
 *   <li className={ROW}>
 *     <Link className={ROW_HIT}><Shot className={ROW_PICTURE} /><span className={ROW_TEXT}>
 *       <span className={ROW_TITLE}>…</span><span className={ROW_LINE}>…</span></span></Link>
 *     <span className={ROW_ACTIONS}>…</span>
 *   </li>
 */
export const ROW = 'group/row relative flex min-w-0 items-center gap-4 rounded-[1.125rem] p-2 hover:bg-hover motion-safe:transition-colors max-sm:flex-wrap max-sm:gap-x-3 max-sm:gap-y-2';
export const ROW_HIT = 'flex min-w-0 flex-1 items-center gap-4 rounded-lg text-start max-sm:basis-50 max-sm:gap-3';
/** A 16:9 still; `aspect-[2/3] w-14` instead for a poster, `aspect-square w-12` for a logo. */
export const ROW_PICTURE = 'relative aspect-video w-30 shrink-0 overflow-hidden rounded-[0.75rem] max-sm:w-23';
export const ROW_TEXT = 'grid min-w-0 flex-1 gap-px';
export const ROW_TITLE = 'line-clamp-2 text-match-parent text-body leading-5.5 font-semibold text-fg';
export const ROW_LINE = 'truncate text-match-parent text-body-sm text-fg-muted';
export const ROW_ACTIONS = 'flex shrink-0 items-center gap-1.5 pe-2 max-sm:ms-auto max-sm:pe-1';

/** Several of them side by side where there is room; the rows' own padding lines their pictures up with the page. */
export const ROW_GRID = '-ms-2 -me-4 grid grid-cols-[repeat(auto-fill,minmax(min(33rem,100%),1fr))] gap-x-6 gap-y-0.5';

/**
 * A quiet surface for forms, settings and long texts: a little darker than the room, with wide corners.
 * The hairline is all that shows it on true black, where the room and its sheets are the same.
 */
export const SHEET = 'rounded-sheet bg-surface inset-ring inset-ring-divider room-wash';
