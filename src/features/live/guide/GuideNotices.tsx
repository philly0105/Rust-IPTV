/**
 * What the guide has to say about itself: no guide loaded, none that matches, nothing at this time,
 * a part that did not load. All of it floats over the grid, so nothing on the page moves when a chunk
 * or a window comes and goes (L1-perf-1), and the channels stay in reach.
 */

import { CalendarClock } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { Button, buttonClass, cn, EmptyState, ErrorState, TEXT_LINK } from '@/ui';

/** In the middle of the grid, for one that has nothing to show. */
function Card({ children, ...rest }: { children: ReactNode; role?: string; 'data-testid': string }) {
  return (
    <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-deep/50 p-4 pt-12">
      <div className="pointer-events-auto max-h-full w-full max-w-md overflow-y-auto rounded-xl bg-deep shadow-3 room-wash motion-safe:animate-pop-in" {...rest}>
        {children}
      </div>
    </div>
  );
}

/** One line at the grid's foot, with what can be done about it. */
function Line({ children, action, ...rest }: { children: ReactNode; action?: ReactNode; role?: string; 'data-testid': string }) {
  return (
    <div className="pointer-events-auto flex max-w-xl items-center gap-4 rounded-xl bg-deep px-5 py-3 text-body-sm text-fg-muted shadow-3 room-wash motion-safe:animate-fade-in" {...rest}>
      <span className="min-w-0">{children}</span>
      {action}
    </div>
  );
}

const LINK = cn(TEXT_LINK, 'shrink-0');

export interface GuideNoticesProps {
  sourceId: string;
  /** The guide for this time failed: every row, or some. */
  failed: { all: boolean; error: unknown; retrying: boolean; retry(): void } | null;
  /** Not one channel here has a programme at this time. */
  empty: boolean;
  /** The time on screen has now in it. Away from it an empty window is past the guide's end, not a missing guide (L4-live-1). */
  atNow: boolean;
  /** Some guide has programmes, so these channels matched none of it. */
  guidesLoaded: boolean;
  /** The portal's own guide is not answering. */
  portalDown: { retry(): void } | null;
  /** The genre filter left nothing on screen. */
  genreHint: string | undefined;
  onAllGenres(): void;
  onMatch(): void;
  onNow(): void;
}

export function GuideNotices({ sourceId, failed, empty, atNow, guidesLoaded, portalDown, genreHint, onAllGenres, onMatch, onNow }: GuideNoticesProps) {
  const { t } = useTranslation('live');
  const { t: tg } = useTranslation('guide');
  if (failed?.all) {
    return (
      <Card data-testid="guide-window-failed">
        <ErrorState size="inline" error={failed.error} title={t('guideWindowLoadFailed')} onRetry={failed.retry} retrying={failed.retrying} />
      </Card>
    );
  }
  if (empty && atNow && !guidesLoaded) {
    // LG-10: no guide at all, over the quiet rows of the channels.
    return (
      <Card role="status" data-testid="guide-no-data">
        <EmptyState
          size="inline"
          icon={<CalendarClock size={24} />}
          title={tg('noGuideTitle')}
          description={t('guideNoData')}
          action={
            <span className="flex flex-wrap justify-center gap-2">
              <Link to="/settings/epg" className={buttonClass('primary', 'sm')}>
                {tg('addGuide')}
              </Link>
              <Link to={`/s/${encodeURIComponent(sourceId)}/live`} className={buttonClass('secondary', 'sm')}>
                {tg('watchChannels')}
              </Link>
            </span>
          }
        />
      </Card>
    );
  }
  const lines = [
    failed ? (
      <Line
        key="failed"
        role="alert"
        data-testid="guide-part-failed"
        action={
          <Button size="sm" loading={failed.retrying} onClick={failed.retry}>
            {t('retry')}
          </Button>
        }
      >
        <span className="text-danger">{t('guideLoadFailed')}</span>
      </Line>
    ) : null,
    portalDown && !failed ? (
      <Line
        key="portal"
        role="status"
        data-testid="guide-unavailable"
        action={
          <button type="button" onClick={portalDown.retry} className={LINK}>
            {t('retry')}
          </button>
        }
      >
        {t('portalGuideUnavailable')}
      </Line>
    ) : null,
    empty ? (
      <Line
        key="empty"
        data-testid="guide-no-data"
        action={
          atNow ? (
            <button type="button" className={LINK} data-testid="guide-no-match-map" onClick={onMatch}>
              {t('mapEpg')}
            </button>
          ) : (
            <button type="button" className={LINK} onClick={onNow}>
              {t('guideBackToNow')}
            </button>
          )
        }
      >
        {atNow ? t('guideNoMatch') : t('guideNoDataHere')}
      </Line>
    ) : genreHint ? (
      <Line
        key="genre"
        data-testid="guide-genre-hint"
        action={
          <button type="button" className={LINK} onClick={onAllGenres}>
            {tg('allGenres')}
          </button>
        }
      >
        {genreHint}
      </Line>
    ) : null,
  ].filter((line) => line !== null);
  if (lines.length === 0) return null;
  return <div className="pointer-events-none absolute inset-x-0 bottom-4 z-30 flex flex-col items-center gap-2 px-4">{lines}</div>;
}
