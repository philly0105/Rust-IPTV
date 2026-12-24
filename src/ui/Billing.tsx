import type { ComponentPropsWithRef, CSSProperties, ReactNode } from 'react';

import { cn } from './cn';
import { LivePill } from './Misc';

/** Letters twice as wide as Latin ones: Chinese, Japanese, Korean. */
const WIDE = /[\u1100-\u115f\u2e80-\ud7ff\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/u;
/** Scripts that write marks above and below their letters, or join them: Hebrew, Arabic, Indic, Thai. */
const TALL = /[\u0590-\u109f\u1780-\u17ff\ufb1d-\ufdff\ufe70-\ufeff]/u;

/**
 * How large a title is set for its length: a short one as large as the place allows, a long one
 * smaller, so nearly every title fits two lines.
 */
export function billScale(text: string): number {
  let n = 0;
  for (const letter of text) n += WIDE.test(letter) ? 2 : 1;
  return n < 15 ? 1 : n < 28 ? 0.86 : n < 44 ? 0.7 : 0.56;
}

export interface BillingProps extends Omit<ComponentPropsWithRef<'h1'>, 'children' | 'title'> {
  /** The title: a film's, a programme's, a channel's name. */
  text: string;
  /** How large against Home's: a title's own page 1.2, over a list 0.86, in the player 0.62. */
  scale?: number;
  as?: 'h1' | 'h2' | 'p';
}

/**
 * A title over a picture. Whatever is on, live or not, is billed like a film. It keeps to three
 * lines; `pb` leaves room for the tails of the last one, which the clamp would cut, and no more: the
 * letters of a fourth line start right under them.
 */
export function Billing({ text, scale = 1, as: Tag = 'h1', className, style, ...rest }: BillingProps) {
  return (
    <Tag
      dir="auto"
      data-tall={TALL.test(text) ? '' : undefined}
      className={cn('bill -mb-[0.1em] line-clamp-3 pb-[0.1em] text-match-parent text-fg', className)}
      style={{ '--bill': (scale * billScale(text)).toFixed(3), ...style } as CSSProperties}
      {...rest}
    >
      {text}
    </Tag>
  );
}

export interface FactsProps extends Omit<ComponentPropsWithRef<'p'>, 'children'> {
  /** In order; empty ones (null, false, '') drop out. A `<b>` stands out from the rest. */
  items: ReactNode[];
  /** On an opened card, where the line is shorter and smaller. */
  small?: boolean;
}

/**
 * The line of facts under a title over a picture: year, length, rating, or the channel and its times.
 * Parted by small round dots, which are drawn, not read; a screen reader hears a comma. It wraps
 * between facts, and a dot that would start a line is clipped away.
 */
export function Facts({ items, small, className, ...rest }: FactsProps) {
  const shown = items.filter((i) => i !== null && i !== undefined && i !== false && i !== '');
  if (shown.length === 0) return null;
  return (
    <p
      className={cn(
        'flex min-w-0 flex-wrap items-center gap-y-0.5 overflow-x-clip font-medium text-fg-muted tabular [&_b]:font-semibold [&_b]:text-fg',
        small ? 'gap-x-4.5 text-body-sm' : 'gap-x-5.5 text-ui leading-6',
        className,
      )}
      {...rest}
    >
      {shown.map((item, i) => (
        <span
          key={i}
          className={cn(
            'relative inline-flex min-w-0 items-center',
            i > 0 && "before:absolute before:top-1/2 before:size-0.75 before:-translate-y-1/2 before:rounded-full before:bg-current before:opacity-75 before:content-['']",
            i > 0 && (small ? 'before:-start-2.75' : 'before:-start-3.25'),
          )}
        >
          {i > 0 && <span className="sr-only">, </span>}
          {item}
        </span>
      ))}
    </p>
  );
}

/** "Live" among the facts of a hero, a step larger than on a card. */
export function LiveFact() {
  return <LivePill className="gap-1.75 text-ui" />;
}
