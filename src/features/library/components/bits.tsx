/** Small presentational pieces shared by the library pages. */

import { k } from '../lib/keys';
import { Clapperboard, Film, Pause, Radio, Tv } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import type { ContentType, DownloadStatus, Source } from '@/api/types';
import { buttonClass } from '@/ui/Button';
import { cn } from '@/ui/cn';
import { SourceMonogram as Monogram } from '@/ui/SourceMonogram';

import { Badge, Button, Dialog, NoSourcesActions, SectionHeader, railLinkIds, useNoSourcesAdding, useRowHeight } from '../deps';

/**
 * Source provenance: the rail's monogram (same hue, so a source is recognised at a glance) and
 * the name in quiet text, no outline. Rows show it only where the page mixes sources, and a page
 * whose rows all share one source can leave it out. Deleted sources read as such.
 */
export function SourceBadge({ source, className }: { source: Source | undefined; className?: string }) {
  const { t } = useTranslation('library');
  const name = source?.name ?? t('sourceRemoved');
  return (
    <span className={cn('inline-flex min-w-0 max-w-[14rem] items-center gap-1.5 text-caption text-fg-subtle', className)} title={name} data-testid="source-badge">
      {source && <SourceMonogram name={source.name} />}
      <span dir="auto" className="truncate">
        {name}
      </span>
    </span>
  );
}

/** The rail's source monogram at 16 px: two initials on the source's own hue. Decorative; the name sits beside it. */
export function SourceMonogram({ name, className }: { name: string; className?: string }) {
  return <Monogram name={name} className={cn('size-4 rounded-xs text-[calc(8rem/15)] leading-none', className)} />;
}

export function ContentIcon({ type, size = 16, className }: { type: ContentType; size?: number; className?: string }) {
  const Icon = type === 'live' ? Tv : type === 'radio' ? Radio : type === 'series' ? Clapperboard : Film;
  return <Icon aria-hidden size={size} className={className} />;
}

/**
 * Only the running transfer takes the accent (as text on a neutral chip); paused and queued are
 * neutral, paused with its glyph, so a paused row no longer reads as the warning-yellow twin of a
 * downloading one.
 */
const STATUS_VARIANT: Record<DownloadStatus, 'accent' | 'neutral' | 'warning' | 'danger' | 'outline' | 'success'> = {
  downloading: 'accent',
  queued: 'neutral',
  paused: 'neutral',
  failed: 'danger',
  canceled: 'outline',
  completed: 'success',
};

export function StatusBadge({ status, className }: { status: DownloadStatus; className?: string }) {
  const { t } = useTranslation('library');
  return (
    <Badge variant={STATUS_VARIANT[status]} className={className} data-status={status}>
      {status === 'paused' && <Pause aria-hidden size={12} className="shrink-0" />}
      {t(k('status', status))}
    </Badge>
  );
}

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  /**
   * The way out. "Keep" by default, for a confirm whose action is itself a cancel ("Cancel this
   * download?"); a clear names its own action, so it takes the app's usual "Cancel".
   */
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  children?: ReactNode;
  onConfirm: () => void;
  onClose: () => void;
}

export function ConfirmDialog({ open, title, description, confirmLabel, cancelLabel, danger, busy, children, onConfirm, onClose }: ConfirmDialogProps) {
  const { t } = useTranslation('library');
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {cancelLabel ?? t('keep')}
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} loading={busy} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
    </Dialog>
  );
}

/**
 * The page's single `<h1>`. The shell header shows the same text as a styled
 * paragraph (C16), so this one is visually hidden; pass the exact string given
 * to `usePageHeader` so assistive tech and the window title agree.
 */
export function PageTitle({ children }: { children: string }) {
  return <h1 className="sr-only">{children}</h1>;
}

/**
 * A section's heading row in a virtual list: the kit's SectionHeader (title, count, and the hint
 * and the action at the end, centred on one line), at the foot of the row's fixed height so it
 * sits on the rows it heads. The lists bleed their rows' hover fill into the gutter (`-mx-2` on
 * the scroller, `px-2` on each row), and the heading takes the rows' padding too, so heading,
 * artwork and the header title share one line.
 */
export function SectionHeading({ title, count, hint, action }: { title: string; count: number; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex h-full flex-col justify-end px-2 pb-2">
      <SectionHeader
        title={title}
        count={count}
        action={
          hint || action ? (
            <>
              {hint && <span className="hidden min-w-0 truncate text-caption text-fg-subtle sm:inline">{hint}</span>}
              {action}
            </>
          ) : undefined
        }
      />
    </div>
  );
}

/** The heading's one line of text-title-sm at 100 %. */
const HEADING_LINE_PX = 24;

/**
 * A SectionHeading row's height at the current UI scale and density, from its height at 100 %.
 * The heading's text line follows the scale only; the rest of the row (the heading's min-h-8 box,
 * its pb-2 and the room above it) is spacing, which compact density tightens.
 */
export function useHeadingRowHeight(px: number): number {
  return useRowHeight(px, px - HEADING_LINE_PX);
}

/**
 * Empty-state action for Favorites and History: points at where items come
 * from. Inside a source (or when any source exists) it opens that source's
 * channels; with no sources at all it offers the shared Add a source and
 * Import a backup, as every page without a source does, and keeps them while
 * their add dialog is open (the new source is listed before its import runs).
 * Renders nothing while sources are still loading so the button never flips.
 */
export function BrowseAction({ sourceId, sources, loading }: { sourceId?: string | undefined; sources: ReadonlyMap<string, Source>; loading?: boolean }) {
  const { t } = useTranslation('library');
  const adding = useNoSourcesAdding();
  if (loading && !sourceId) return null;
  const target = sourceId ?? sources.keys().next().value;
  if (target && !adding) {
    return (
      <Link to={`/s/${encodeURIComponent(target)}/live`} className={buttonClass('primary', 'md')} data-testid="library-empty-browse">
        {t('browseChannels')}
      </Link>
    );
  }
  return <NoSourcesActions testId="library-empty-add-source" />;
}

/**
 * Removing the last row of Favorites or Recently watched (Delete, the row's remove button) swaps the
 * list for the empty state, and focus, which sat in a row, would drop to <body>. When that happens
 * focus moves to the empty state's {@link BrowseAction}, else to the page (#main).
 */
export function useFocusWhenEmptied(empty: boolean): void {
  const was = useRef(empty);
  useEffect(() => {
    const before = was.current;
    was.current = empty;
    if (!empty || before) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body && active.isConnected) return;
    const action = document.querySelector<HTMLElement>('[data-testid="library-empty-browse"], [data-testid="library-empty-add-source"]');
    (action ?? document.getElementById('main'))?.focus();
  }, [empty]);
}

/**
 * Empty-state action for Downloads and My Videos: downloads start from a movie's or an episode's
 * page, so the way in is the catalogue, not the other offline page (which is empty too). It opens
 * the first source whose Movies the rail shows, else the first with Series; a live-only setup gets
 * BrowseAction's channels, and no source at all leads to adding one. Like BrowseAction it renders
 * nothing while sources load, so a deep link never flashes "Add a source".
 */
export function BrowseMoviesAction({ sources, loading }: { sources: ReadonlyMap<string, Source>; loading?: boolean }) {
  const { t } = useTranslation('library');
  const adding = useNoSourcesAdding();
  if (loading) return null;
  // Add a source's dialog is open: BrowseAction keeps it up until the dialog closes.
  if (adding) return <BrowseAction sources={sources} />;
  const list = [...sources.values()];
  const movies = list.find((s) => railLinkIds(s).includes('movies'));
  if (movies) {
    return (
      <Link to={`/s/${encodeURIComponent(movies.id)}/movies`} className={buttonClass('primary', 'md')} data-testid="library-empty-movies">
        {t('browseMovies')}
      </Link>
    );
  }
  const series = list.find((s) => railLinkIds(s).includes('series'));
  if (series) {
    return (
      <Link to={`/s/${encodeURIComponent(series.id)}/series`} className={buttonClass('primary', 'md')} data-testid="library-empty-series">
        {t('browseSeries')}
      </Link>
    );
  }
  return <BrowseAction sources={sources} />;
}
