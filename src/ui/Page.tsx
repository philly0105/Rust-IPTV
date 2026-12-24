import { ArrowLeft, ChevronRight } from 'lucide-react';
import type { ComponentPropsWithRef, MouseEvent, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { buttonClass } from './Button';
import { cn } from './cn';
import { GLASS_FOCUS } from './focus';

/**
 * Page widths (DS-PAGE-FRAME), in rem so they follow the UI scale:
 *   narrow   60rem  a single column of rows
 *   column   74rem  settings and forms, in the middle of the window with their page head
 *   default  84rem  lists, stats, archive, scheduled
 *   wide     no cap poster grids, pages that mix rails with rows of text
 *   full     no cap the guide, the player, anything that scrolls sideways
 */
export type PageWidth = 'narrow' | 'column' | 'default' | 'wide' | 'full';

/**
 * A centred column. Rows with a name at one end and a control at the other fall apart when they are
 * as wide as a big window, and a sheet of them hugging one side leaves the rest empty. The page head
 * takes the same box (`header.column`), so the two keep one starting line.
 */
export const PAGE_COLUMN = 'mx-auto max-w-[calc(74rem+2*var(--page-gutter))]';

const PAGE_WIDTHS: Record<PageWidth, string> = {
  narrow: 'max-w-[calc(60rem+2*var(--page-gutter))]',
  column: PAGE_COLUMN,
  default: 'max-w-[calc(84rem+2*var(--page-gutter))]',
  wide: 'max-w-none',
  full: 'max-w-none',
};

export interface PageProps extends ComponentPropsWithRef<'div'> {
  width?: PageWidth;
  /** Element to render; `main` is the shell's, so a page is a div or a section. */
  as?: 'div' | 'section';
}

/**
 * The page container: side padding from --page-gutter (tokens.css), which the top bar and the page
 * head use too, so everything starts on the same line. Content starts at the gutter and stops at
 * the width's cap; only a `column` is centred, with its head, or a page would leave that line on wide
 * windows. The page head (PageHead in the shell) brings the space above; pass classes to lay out
 * children (`flex flex-col gap-8`).
 */
export function Page({ width = 'default', as: Tag = 'div', className, ...rest }: PageProps) {
  return <Tag data-page={width} className={cn('w-full px-(--page-gutter) pt-2 pb-14', PAGE_WIDTHS[width], className)} {...rest} />;
}

export interface PageHeaderProps {
  title: ReactNode;
  /** One line under the title. */
  subtitle?: ReactNode;
  /** A number after the title, in the muted tone ("Movies 1,204"). Format it first. */
  count?: ReactNode;
  /** Buttons on the inline end; they wrap under the title on narrow screens. */
  actions?: ReactNode;
  /** Heading level. Default h1: a page has one. */
  as?: 'h1' | 'h2';
  id?: string;
  className?: string;
}

/**
 * An in-page title row: heading (text-title), optional count and subtitle, and an actions slot.
 * Most pages put their title in the shell's page head with usePageHeader and keep a visually hidden
 * h1; PageHeader is for pages whose title belongs in the content (a detail page body, a page the
 * head leaves untitled).
 */
export function PageHeader({ title, subtitle, count, actions, as: Heading = 'h1', id, className }: PageHeaderProps) {
  return (
    <div className={cn('flex flex-wrap items-end justify-between gap-x-6 gap-y-3', className)}>
      <div className="flex min-w-0 flex-col gap-1">
        <Heading id={id} dir="auto" className="flex min-w-0 items-baseline gap-2.5 text-title text-fg">
          <span className="min-w-0 break-words">{title}</span>
          {count !== undefined && count !== null && <span className="shrink-0 text-body font-normal tracking-normal text-fg-subtle tabular">{count}</span>}
        </Heading>
        {subtitle ? <p className="text-body-sm text-fg-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export interface SectionHeaderProps {
  title: ReactNode;
  /** A number after the title, muted. */
  count?: ReactNode;
  /** The same place for what is not part of the heading's name ("11 titles", a badge). */
  meta?: ReactNode;
  /** Where "See all" goes; the link text defaults to "See all". */
  seeAll?: { to: string; label?: ReactNode };
  /** Controls on the inline end, before See all (rail arrows, a sort menu). */
  action?: ReactNode;
  /** Heading level. Default h2. */
  as?: 'h2' | 'h3';
  id?: string;
  className?: string;
}

/**
 * The "See all" link in a section's heading row. A bare pill, so it reads as something to press; on a
 * touch screen an invisible band takes its target to 44 px.
 */
export const SEE_ALL_LINK =
  'relative inline-flex h-9 shrink-0 items-center gap-1 rounded-control px-3 text-ui font-medium whitespace-nowrap text-fg-muted hover:bg-active hover:text-fg active:bg-pressed pointer-coarse:min-h-[calc(34rem/15)] ' +
  'motion-safe:transition-[color,background-color,scale] motion-safe:active:scale-[0.955] pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-[calc(5rem/15)]';

/**
 * The heading row of a section or rail: an h2 in text-title with an optional count and, right
 * after it, a "See all" link with a chevron (SEE_ALL_LINK), then any controls at the inline end.
 * See all follows the words it belongs to: at the far end of a wide window it was a glance and a
 * long reach away from them.
 */
export function SectionHeader({ title, count, meta, seeAll, action, as: Heading = 'h2', id, className }: SectionHeaderProps) {
  const { t } = useTranslation('common');
  return (
    <div data-arrow-loose="" className={cn('flex min-h-11 items-center gap-2', className)}>
      <Heading id={id} dir="auto" className={cn('flex min-w-0 items-baseline gap-2.5 text-fg', Heading === 'h2' ? 'text-title' : 'text-title-sm')}>
        <span className="truncate">{title}</span>
        {count !== undefined && count !== null && <span className="shrink-0 text-ui font-normal tracking-normal text-fg-subtle tabular">{count}</span>}
      </Heading>
      {meta}
      {seeAll && (
        <Link to={seeAll.to} className={SEE_ALL_LINK}>
          {seeAll.label ?? t('seeAll')}
          <ChevronRight aria-hidden size={14} className="rtl:rotate-180" />
        </Link>
      )}
      {action && <div className="ms-auto flex shrink-0 items-center gap-2">{action}</div>}
    </div>
  );
}

export interface BackButtonProps {
  /** Link target. Without it the button only calls `onClick`. */
  to?: string;
  /**
   * Runs on activation. With `to` as well, the link's own navigation is cancelled, so the page
   * can go back in history while the link still shows where back is (and opens in a new tab).
   */
  onClick?: () => void;
  /** Defaults to "Back". Name the destination when it helps ("Movies", "My Videos"). */
  label?: ReactNode;
  /** `glass` over artwork or video. The dark pill reads on both, so the two look alike. */
  tone?: 'default' | 'glass';
  className?: string;
  'data-testid'?: string;
}

/** The back control: a dark pill with a leading arrow (mirrored in RTL), where the wordmark stands on other pages. */
export function BackButton({ to, onClick, label, tone = 'default', className, ...rest }: BackButtonProps) {
  const { t } = useTranslation('common');
  const cls = buttonClass('secondary', 'md', cn('ps-3.5', tone === 'glass' && GLASS_FOCUS, className));
  const content = (
    <>
      <ArrowLeft aria-hidden size={18} className="rtl:rotate-180" />
      <span className="min-w-0 truncate">{label ?? t('back')}</span>
    </>
  );
  if (to) {
    const click = onClick
      ? (e: MouseEvent<HTMLAnchorElement>) => {
          // Modified clicks (new tab, new window) keep the link's own behaviour.
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
          e.preventDefault();
          onClick();
        }
      : undefined;
    return (
      <Link to={to} className={cls} onClick={click} {...rest}>
        {content}
      </Link>
    );
  }
  return (
    <button type="button" className={cls} onClick={onClick} {...rest}>
      {content}
    </button>
  );
}
