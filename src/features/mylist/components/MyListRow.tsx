import { Check, Play } from 'lucide-react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { itemKey, type Source, type WatchlistEntry } from '@/api/types';

import { Button, LINE_HEIGHT, LINE_POSTER, LINE_SPACING, Poster, PosterCellWidthContext, SavedLine, cn, usePosterWidthBox, useRowHeight, useScaledPx, type DragHandlers, type DropSide } from '../deps';
import { titleOfEntry } from '../lib/entry';

/** The poster's width in px at 100 %: 12 spacing steps. */
const POSTER_PX = 45;

/**
 * Every prop is a value or a handler the page keeps stable (the handlers take the entry), so a line
 * does not render again when a refetch returns the same list.
 */
export interface MyListRowProps {
  entry: WatchlistEntry;
  /** Its place in the user's order; none when the list is sorted otherwise. */
  rank?: string | undefined;
  /** Named when the list spans several sources. */
  source?: Source | undefined;
  /** "Added 3 days ago", and the full date for its tooltip. */
  added: string;
  addedTitle: string;
  busy: boolean;
  /** Set while the user's own order is shown: the line can be moved. */
  drag?: DragHandlers | undefined;
  held?: boolean;
  drop?: DropSide | null;
  /** 0..1 watched, and what that leaves: "17m left", or the episode a show goes on with. */
  progress?: number | undefined;
  left?: string | undefined;
  onOpen: (entry: WatchlistEntry) => void;
  onMenu: (entry: WatchlistEntry, pos: { x: number; y: number }) => void;
  /** Plays the title, from where it was left; none when there is no one thing to play (a show that was not started). */
  onPlay?: ((entry: WatchlistEntry) => void) | undefined;
}

/** One line of My List: its place, its poster, what it is and how far it was watched, and Play. */
export const MyListRow = memo(function MyListRow({ entry, rank, source, added, addedTitle, busy, drag, held, drop, progress, left, onOpen, onMenu, onPlay }: MyListRowProps) {
  const { t } = useTranslation('mylist');
  const { ref, watched } = entry;
  const { title, year, posterUrl } = titleOfEntry(entry);
  const posterWidth = usePosterWidthBox(useScaledPx(POSTER_PX, true));
  const started = progress !== undefined && progress > 0;
  return (
    <SavedLine
      testId="mylist-row"
      entryKey={itemKey(ref)}
      contentType={ref.contentType}
      name={title}
      picture={
        <span className={LINE_POSTER}>
          <PosterCellWidthContext.Provider value={posterWidth}>
            <Poster src={posterUrl} sourceId={ref.sourceId} alt="" label={title} aspect="poster" rounded="sm" />
          </PosterCellWidthContext.Provider>
        </span>
      }
      facts={[
        ref.contentType === 'movie' ? t('typeMovie') : t('typeSeries'),
        year,
        watched && (
          <span className="text-fg" data-testid="mylist-watched">
            <Check aria-hidden size={14} strokeWidth={2.75} className="me-1 inline align-[-0.125em]" />
            {t('watched')}
          </span>
        ),
        source?.name,
        added && <span title={addedTitle}>{added}</span>,
      ]}
      progress={progress}
      left={left}
      place={rank}
      drag={drag}
      held={held}
      drop={drop}
      busy={busy}
      onOpen={() => onOpen(entry)}
      onMenu={(pos) => onMenu(entry, pos)}
      action={
        onPlay && (
          <Button
            size="sm"
            tabIndex={-1}
            icon={<Play aria-hidden size={14} className="fill-current" />}
            aria-label={started ? t('resumeTitle', { title }) : t('playTitle', { title })}
            onClick={() => onPlay(entry)}
            // A phone's line has room for the icon alone, and only what was started is worth it there.
            className={cn('max-sm:size-10 max-sm:p-0', !started && 'max-sm:hidden')}
            data-action="play"
          >
            <span className="max-sm:sr-only">{started ? t('library:rowResume') : t('vod:play')}</span>
          </Button>
        )
      }
    />
  );
});

/** Lines in the shape of the ones to come. */
export function MyListSkeleton({ rows = 7, label }: { rows?: number; label: string }) {
  const height = useRowHeight(LINE_HEIGHT, LINE_SPACING);
  return (
    <div role="status" aria-busy="true" className="-mx-2 flex max-w-5xl flex-col" data-testid="mylist-loading">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} aria-hidden className="flex items-center gap-4 p-2" style={{ height }}>
          <span className="w-7 shrink-0" />
          <span className={cn(LINE_POSTER, 'skeleton-surface motion-safe:animate-shimmer')} />
          <span className="flex min-w-0 flex-1 flex-col gap-2.5">
            <span className="skeleton-surface h-3.5 rounded-sm motion-safe:animate-shimmer" style={{ width: `${46 - (i % 3) * 9}%` }} />
            <span className="skeleton-surface h-3 w-1/3 rounded-sm opacity-70 motion-safe:animate-shimmer" />
          </span>
        </div>
      ))}
    </div>
  );
}
