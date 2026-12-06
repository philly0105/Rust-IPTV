import { CircleCheck, HardDriveDownload, Play } from 'lucide-react';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';

import type { Download, Episode, PlaybackPosition, Season } from '@/api/types';

import { useScrollMargin } from '../../hooks/useContainerColumns';
import { useFormatRuntime } from '../../hooks/useFormatRuntime';
import { episodeCode, isResumable, isWatched, progressFraction } from '../../lib/format';
import { handleGridKeyDown } from '../../lib/gridNav';
import { useMediaQuery } from '@/shell/useMediaQuery';
import { IconButton, MetaLine, Poster, PosterCellWidthContext, ProgressBar, Select, Tabs, WatchedChip, cn, useListVirtualizer, usePosterWidthBox, useRowHeight, useScaledPx } from '@/ui';
import { DownloadButton } from './actions';

/** A row from sm up at 100 % scale: the w-40 thumbnail beside the text, with the row's py-1 and divider. */
const ROW_H = 112;
/**
 * The part of ROW_H that is Tailwind spacing, which compact density tightens with the thumbnail: all
 * of it but the text column's caption line and two lines of plot (56 px), so the text never clips.
 */
const ROW_SPACING = 56;
/**
 * A phone's row at 100 % scale: the thumbnail, the text and the two actions on one line. The
 * actions on a line of their own under the text made each row 112 px with the space under the
 * thumbnail empty, so about two and a half episodes fit on a screen.
 */
const ROW_H_PHONE = 84;
/** The thumbnail's box, `w-28 sm:w-40`: 28 or 40 spacing steps of 3.75 px at 100 % scale. */
const THUMB_PX = 105;
const THUMB_SM_PX = 150;
/** Tailwind's `sm` breakpoint. */
const SM_QUERY = '(min-width: 40rem)';

/** Tab label for a season: provider name when meaningful, else "Season N" / "Specials". */
export function useSeasonLabel(): (s: Pick<Season, 'number' | 'name'>) => string {
  const { t } = useTranslation('vod');
  return (s) => {
    const name = s.name?.trim();
    if (name && !/^season\s*\d+$/i.test(name)) return name;
    return s.number <= 0 ? t('specials') : t('seasonNumber', { number: s.number });
  };
}

/**
 * Past this many seasons the tabs no longer fit a row (about 9 at 1440 px, 3 on a phone), and a
 * mouse wheel cannot scroll the strip to the rest: the seasons become one dropdown (vod-detail-12).
 */
const MAX_SEASON_TABS = 8;

export function SeasonTabs({ seasons, value, onChange }: { seasons: Season[]; value: number; onChange: (n: number) => void }) {
  const { t } = useTranslation('vod');
  const label = useSeasonLabel();
  if (seasons.length > MAX_SEASON_TABS) {
    return (
      <Select
        aria-label={t('seasons')}
        value={String(value)}
        onValueChange={(id) => onChange(Number(id))}
        options={seasons.map((s) => ({ value: String(s.number), label: t('seasonOption', { season: label(s), count: s.episodes.length }) }))}
        className="w-auto min-w-56"
        wrapperClassName="self-start"
        data-testid="vod-season-select"
      />
    );
  }
  return (
    <Tabs
      label={t('seasons')}
      value={String(value)}
      onChange={(id) => onChange(Number(id))}
      items={seasons.map((s) => ({
        id: String(s.number),
        label: label(s),
        badge: <span className="tabular">{s.episodes.length}</span>,
      }))}
      className="overflow-x-auto scrollbar-none"
    />
  );
}

export interface EpisodeListProps {
  episodes: Episode[];
  positions: Map<string, PlaybackPosition>;
  downloads: Map<string, Download>;
  playingEpisodeId?: string;
  /** The episode the hero's Play or Resume starts: marked "Up next" while nothing plays (vod-detail-06). */
  nextEpisodeId?: string;
  onPlay: (ep: Episode) => void;
  canDownload: boolean;
  pendingDownload: string | null;
  onDownload: (ep: Episode) => void;
  /** Row menu action: mark the episode watched or unwatched. */
  onToggleWatched?: (ep: Episode) => void;
  /** Page scroll container (rows are virtualized against it). */
  scrollRef: RefObject<HTMLElement | null>;
  /** Changes when the list above moves (season switch), so the scroll margin is remeasured. */
  layoutKey?: unknown;
}

/** A finished download of the episode whose file is on disk: the row plays it instead of streaming (VL-offline-play). */
export function offlineDownload(d: Download | undefined): Download | undefined {
  return d?.status === 'completed' && d.fileAvailable !== false ? d : undefined;
}

/**
 * Episodes of one season, virtualized. Each row plays on Enter/click (from the downloaded file when
 * there is one); arrows move between rows. A row is one surface: it lights on hover, and its facts
 * (up next, code, runtime, progress, downloaded) read as one line above the title. On a phone that
 * line keeps to the code, the runtime, Now playing and the downloaded icon.
 */
export function EpisodeList({
  episodes,
  positions,
  downloads,
  playingEpisodeId,
  nextEpisodeId,
  onPlay,
  canDownload,
  pendingDownload,
  onDownload,
  onToggleWatched,
  scrollRef,
  layoutKey,
}: EpisodeListProps) {
  const { t } = useTranslation('vod');
  const formatRuntime = useFormatRuntime();
  const listRef = useRef<HTMLDivElement>(null);
  const margin = useScrollMargin(listRef, scrollRef, [layoutKey, episodes.length]);
  // P2-POSTERS-2: the thumbnails' width is known, so they do not read their frames as they mount, a
  // forced layout per row between the rows' DOM writes.
  const sm = useMediaQuery(SM_QUERY);
  const thumbWidth = usePosterWidthBox(useScaledPx(sm ? THUMB_SM_PX : THUMB_PX, true));
  // The phone row holds two lines of title beside the thumbnail, so it grows with the UI scale.
  const phoneRowH = useScaledPx(ROW_H_PHONE);
  // From sm up the thumbnail sets the row's height, and it grows with the UI scale too.
  const smRowH = useRowHeight(ROW_H, ROW_SPACING);
  const rowH = sm ? smRowH : phoneRowH;
  const v = useListVirtualizer({
    count: episodes.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowH,
    overscan: 6,
    scrollMargin: margin,
  });
  // A window crossing sm (a tablet turned) or a new scale: drop the cached sizes so every row takes the new height.
  const measuredH = useRef(rowH);
  useLayoutEffect(() => {
    if (measuredH.current === rowH) return;
    measuredH.current = rowH;
    v.measure();
  }, [rowH, v]);

  return (
    <div
      ref={listRef}
      role="list"
      aria-label={t('episodes')}
      onKeyDown={(e) => handleGridKeyDown(e, { count: episodes.length })}
      style={{ height: v.getTotalSize(), position: 'relative' }}
    >
      {v.getVirtualItems().map((row) => {
        const ep = episodes[row.index];
        if (!ep) return null;
        const pos = positions.get(ep.id);
        const fraction = progressFraction(pos);
        const resumable = isResumable(pos);
        const watched = isWatched(pos);
        const playing = ep.id === playingEpisodeId;
        const upNext = !playingEpisodeId && ep.id === nextEpisodeId;
        const runtime = formatRuntime(ep.durationSeconds ?? pos?.durationSeconds);
        const code = episodeCode(ep.season, ep.episode);
        const hasActions = !!onToggleWatched || canDownload;
        const offline = offlineDownload(downloads.get(ep.id));
        // How far in, for the row's facts and its play button's name (the only place a phone says it in words).
        const progressLabel = !playing && resumable && pos ? t('percentWatched', { percent: Math.round(fraction * 100) }) : undefined;
        return (
          <div
            key={ep.id}
            role="listitem"
            // The divider sits on the square list item; the row inside rounds its hover fill, so the
            // rule never curls into the corners.
            className="absolute start-0 w-full border-b border-divider py-1"
            style={{ top: row.start - margin, height: rowH }}
          >
            {/* One line at every width: thumbnail, text, actions. On a phone the narrower thumbnail and
                a two-line title leave the title room to read (L3-visual-7) with the actions at the
                line's end, so a row is 84 px instead of 112 with an empty strip under the thumbnail. */}
            <div
              className={cn(
                '-mx-2 group flex h-full items-center gap-3 rounded-lg px-2 sm:gap-4',
                'hover:bg-hover motion-safe:transition-colors',
                playing && 'tuning-tick bg-selected ps-3 hover:bg-selected',
              )}
              data-testid="episode-row"
            >
              <button
                type="button"
                data-grid-index={row.index}
                onClick={() => onPlay(ep)}
                aria-label={`${resumable ? t('resume') : t('play')} ${code} ${ep.title}${upNext ? `, ${t('upNext')}` : ''}${watched ? `, ${t('watched')}` : ''}${progressLabel ? `, ${progressLabel}` : ''}${offline ? `, ${t('downloaded')}` : ''}`}
                aria-current={playing ? 'true' : undefined}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-start outline-none focus-visible:ring-2 focus-visible:ring-focus sm:gap-4"
              >
                <div className="relative w-28 shrink-0 sm:w-40" data-testid="episode-thumb">
                  {ep.posterUrl?.trim() ? (
                    <PosterCellWidthContext.Provider value={thumbWidth}>
                      <Poster src={ep.posterUrl} sourceId={ep.seriesRef.sourceId} alt="" label={ep.title.trim() || code} aspect="wide" rounded="sm">
                        <PlayHover />
                      </Poster>
                    </PosterCellWidthContext.Provider>
                  ) : (
                    // No still (normal for M3U and many Xtream providers): a quiet tile with the
                    // episode's number. Initials tinted from each title made a season a column of
                    // colours ("PI", "E2", "P2") that told the episodes apart no better than the code.
                    <div
                      className="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-sm bg-surface-2 ring-1 ring-edge ring-inset"
                      data-testid="episode-number-tile"
                    >
                      <span aria-hidden className="font-display text-title-sm tabular text-fg-muted sm:text-title">
                        {ep.episode > 0 ? `E${ep.episode}` : code}
                      </span>
                      <PlayHover />
                    </div>
                  )}
                  {/* On the thumbnail the bar is glass, and drawn only (the row says how far). A watched
                      episode shows the watched tick instead, as a poster does. */}
                  {watched ? (
                    <WatchedChip className="pointer-events-none absolute end-1.5 top-1.5" testId="episode-watched-chip" />
                  ) : fraction > 0 ? (
                    <div className="pointer-events-none absolute inset-x-1.5 bottom-1.5">
                      <ProgressBar value={fraction} max={1} size="xs" tone="glass" decorative />
                    </div>
                  ) : null}
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  {/* One line of facts, one separator between them; the runtime no longer floats to the
                      far end, where it sat on another line from the actions beside it. On a phone the
                      column is 110-140 px wide and a wrapped line pushed a two-line title out of the
                      84 px row, so there it is one line high: Watched and the percent give way to the
                      thumbnail's tick and bar (the play button's name still says both), Downloaded keeps
                      its icon, and an item that does not fit (Now playing beside a long runtime; the
                      row's tick and fill mark it too) wraps whole onto a second line that is cut off.
                      A line cut at its end showed "· N". */}
                  <MetaLine
                    as="span"
                    className="min-w-0 text-caption text-fg-subtle max-sm:h-[1lh] max-sm:overflow-hidden max-sm:whitespace-nowrap"
                    items={[
                      // First, where the eye lands coming down from the hero's Resume (vod-detail-06).
                      upNext && (
                        <span key="up-next" className="font-medium text-accent" data-testid="episode-up-next">
                          {t('upNext')}
                        </span>
                      ),
                      <span key="code" className="tabular text-fg-muted">
                        {code}
                      </span>,
                      runtime && (
                        <span key="runtime" className="tabular">
                          {runtime}
                        </span>
                      ),
                      // Watched is the thumbnail's tick and the toggle's green: a third "Watched" in
                      // words made a finished season a column of green (vod-detail-15).
                      playing && (
                        <span key="playing" className="text-accent">
                          {t('nowPlaying')}
                        </span>
                      ),
                      progressLabel && sm && (
                        <span key="progress" className="tabular">
                          {progressLabel}
                        </span>
                      ),
                      offline && (
                        <span key="offline" className="inline-flex items-center gap-1" data-testid="episode-offline">
                          <HardDriveDownload aria-hidden size={12} className="shrink-0" />
                          {sm && t('downloaded')}
                        </span>
                      ),
                    ]}
                  />
                  {/* Two lines on a phone, where the plot gives way; one beside the plot from sm up. The tooltip
                      carries the whole title wherever it is clamped. */}
                  <div
                    dir="auto"
                    title={ep.title}
                    className="line-clamp-2 text-body leading-5 font-medium [overflow-wrap:anywhere] text-fg text-match-parent sm:line-clamp-1"
                    data-testid="episode-title"
                  >
                    {ep.title}
                  </div>
                  {/* The whole plot as the tooltip where two lines cut it. */}
                  {ep.plot && (
                    <p dir="auto" title={ep.plot} className="line-clamp-2 text-body-sm text-fg-muted text-match-parent max-sm:hidden">
                      {ep.plot}
                    </p>
                  )}
                </div>
              </button>
              {hasActions && (
                <div className="flex shrink-0 items-center gap-1 sm:gap-2" data-testid="episode-actions">
                  {/* One press marks the episode, as the hero's round button does for the title: a menu
                      with this one item cost a second press for the only thing in it. The tick is green
                      while watched, and the name says what a press does. */}
                  {onToggleWatched && (
                    <IconButton
                      size="sm"
                      label={t(watched ? 'markEpisodeUnwatched' : 'markEpisodeWatched', { code })}
                      icon={<CircleCheck aria-hidden size={16} className={cn(watched && 'text-success')} />}
                      onClick={() => onToggleWatched(ep)}
                      data-testid="episode-watched-toggle"
                    />
                  )}
                  {canDownload && (
                    <DownloadButton
                      label={`${code} ${ep.title}`}
                      download={downloads.get(ep.id)}
                      pending={pendingDownload === ep.id}
                      onStart={() => onDownload(ep)}
                    />
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** The play glyph a row's thumbnail shows under the pointer. */
function PlayHover() {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute inset-0 flex items-center justify-center bg-scrim/0 opacity-0 group-hover:bg-scrim/70 group-hover:opacity-100 motion-safe:transition-opacity"
    >
      {/* On a disc, as poster cards draw it: over a tile without artwork the bare glyph landed
          between the initials and read "S▶H" (vod-detail-05). */}
      <span className="rounded-full bg-glass-strong p-2 text-on-glass">
        <Play size={18} className="fill-current" />
      </span>
    </span>
  );
}
