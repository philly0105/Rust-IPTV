import { CircleAlert, CircleCheck, CirclePause, Clock, Download as DownloadIcon, Ellipsis, Film, HardDriveDownload, Heart, LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';

import type { Download, ItemRef, ItemSnapshot } from '@/api/types';

import { toggleFavoriteWithUndo } from '@/features/library/lib/favoriteToggle';
import { useLiveProgress, type EffectiveProgress } from '@/features/library/lib/progress';
import { captureWatched } from '@/features/library/lib/watchedUndo';

import { useSetWatched } from '../../hooks/queries';
import { seriesWatchedTargets, watchedToastId, watchedUndoAll } from '../../lib/seriesWatched';
import { Button, IconButton, Menu, Skeleton, Tooltip, buttonClass, cn, useToast, errorDescription, type MenuAction, type MenuItem } from '@/ui';
import { GHOST_ICON } from '@/ui/Button';

/** The button at the end of a hero's row: all that is done to a title now and then. */
export function MoreMenu({ title, items }: { title: string; items: MenuItem[] }) {
  const { t } = useTranslation('shell');
  return (
    <Menu
      label={t('moreActionsFor', { title })}
      tooltip={t('common:moreActions')}
      items={items}
      align="start"
      trigger={<Ellipsis aria-hidden size={20} />}
      triggerClassName={buttonClass('secondary', 'lg', 'w-13 px-0 pointer-coarse:min-w-11')}
      sheetHeader={{ title }}
    />
  );
}

export function TrailerButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation('vod');
  return (
    <Button size="lg" icon={<Film aria-hidden size={18} />} onClick={onClick} data-testid="vod-trailer-button">
      {t('trailer')}
    </Button>
  );
}

/** The trailer's place while the provider's or TMDB's answer may still bring one, so the buttons after it do not jump. */
export function TrailerSlot() {
  return (
    <span data-testid="vod-trailer-slot" className="inline-flex">
      <Skeleton className="h-13 w-31 rounded-control max-sm:h-11.5 max-sm:w-26" />
    </span>
  );
}

/**
 * Adds the title to favorites or takes it off: the shared toggle's toast names the title, and a
 * removal carries Undo. The state flips at once and the answer settles it.
 */
export function useFavoriteToggle(itemRef: ItemRef, snapshot: ItemSnapshot, isFavorite: boolean) {
  const [optimistic, setOptimistic] = useState<boolean | undefined>(undefined);
  const toggle = () => {
    if (optimistic !== undefined) return;
    setOptimistic(!isFavorite);
    void toggleFavoriteWithUndo(itemRef, snapshot, snapshot.title, isFavorite).finally(() => setOptimistic(undefined));
  };
  return { toggle, pending: optimistic !== undefined, favorite: optimistic ?? isFavorite };
}

/** Favorites on or off, in a title's menu. */
export function useFavoriteItem(itemRef: ItemRef, snapshot: ItemSnapshot, isFavorite: boolean): MenuAction {
  const { t } = useTranslation('vod');
  const { toggle, favorite } = useFavoriteToggle(itemRef, snapshot, isFavorite);
  return {
    id: 'favorite',
    label: favorite ? t('removeFromFavorites') : t('addToFavorites'),
    icon: <Heart aria-hidden size={16} className={cn(favorite && 'fill-current')} />,
    onSelect: toggle,
  };
}

interface WatchedTarget {
  itemRef: ItemRef;
  episodeIds?: string[];
  /** With `episodeIds`: also set the series-level row to the new state. */
  series?: boolean;
  watched: boolean;
  /** Overrides for the two button labels (season-level wording). */
  labels?: { mark: string; unmark: string };
  /** What the toast says was marked ("Season 2", the series title). */
  name?: string;
}

/**
 * Marks a movie (no `episodeIds`) or a set of episodes watched, or takes the mark off, and with
 * `series` the series' own row too (`lib/seriesWatched` works out which episodes; they may be none):
 * what a press does, in words, and the press itself with its toast and Undo.
 */
export function useWatchedToggle({ itemRef, episodeIds, series, watched, labels, name }: WatchedTarget) {
  const { t } = useTranslation('vod');
  const { toast } = useToast();
  const setWatched = useSetWatched();
  const label = watched ? (labels?.unmark ?? t('markUnwatched')) : (labels?.mark ?? t('markWatched'));
  const toggle = async () => {
    const next = !watched;
    const targets = episodeIds ? seriesWatchedTargets(itemRef, { episodeIds, series: !!series }) : [{ ref: itemRef }];
    // The rows about to change, so Undo can put them back; without them the toast has no Undo.
    const before = await Promise.all(targets.map((x) => captureWatched(x))).catch(() => undefined);
    setWatched.mutate(
      { ref: itemRef, ...(episodeIds ? { episodeIds, series: !!series } : {}), watched: next },
      {
        onSuccess: () =>
          toast({
            // One toast per title: marking season after season replaces it (L1-vod-14).
            id: watchedToastId(itemRef),
            title: name ? t(next ? 'namedMarkedWatched' : 'namedMarkedUnwatched', { name }) : next ? t('markedWatched') : t('markedUnwatched'),
            variant: 'success',
            ...(before
              ? {
                  action: watchedUndoAll(targets, before, {
                    label: t('undo', { ns: 'library' }),
                    onFailed: () => toast({ title: t('undoFailed', { ns: 'library' }), variant: 'error' }),
                  }),
                }
              : {}),
          }),
        onError: (err) => toast({ title: t('watchedFailed'), description: errorDescription(err), variant: 'error' }),
      },
    );
  };
  return { label, toggle: () => void toggle(), pending: setWatched.isPending };
}

/** The watched mark in a menu. `disabled`: what it marks is still loading (a series' episodes). */
export function useWatchedItem(target: WatchedTarget & { disabled?: boolean }): MenuAction {
  const { label, toggle, pending } = useWatchedToggle(target);
  return {
    id: 'watched',
    label,
    icon: <CircleCheck aria-hidden size={16} />,
    disabled: pending || !!target.disabled,
    onSelect: toggle,
  };
}

/** A download's state in words, with its percent as it comes in. */
export function useDownloadText(download: Download): string {
  const { t } = useTranslation('vod');
  const percent = useDownloadPercent(download);
  switch (download.status) {
    case 'completed':
      return t('downloaded');
    case 'paused':
      return t('downloadPaused');
    case 'queued':
      return t('downloadQueuedShort');
    case 'failed':
      return t('library:failedHint');
    default:
      return percent === undefined ? t('downloading') : t('downloadingPercent', { percent });
  }
}

function DownloadText({ download }: { download: Download }) {
  return useDownloadText(download);
}

/**
 * The download of a movie or an episode in its menu: start it, try it again, or see how it is doing
 * where it is (`href` once it is done, else the Downloads page).
 */
export function useDownloadItem(): (args: { download: Download | undefined; pending: boolean; onStart: () => void; href: string }) => MenuAction {
  const { t } = useTranslation('vod');
  const navigate = useNavigate();
  return ({ download, pending, onStart, href }) => {
    if (!download || download.status === 'canceled' || download.status === 'failed') {
      const failed = download?.status === 'failed';
      return { id: 'download', label: failed ? t('downloadRetry') : t('download'), icon: <DownloadIcon aria-hidden size={16} />, disabled: pending, onSelect: onStart };
    }
    return {
      id: 'download',
      label: <DownloadText download={download} />,
      icon: <HardDriveDownload aria-hidden size={16} />,
      onSelect: () => void navigate(download.status === 'completed' ? href : '/downloads'),
    };
  };
}

export function downloadPercent(d: Pick<EffectiveProgress, 'bytesDownloaded' | 'totalBytes'>): number | undefined {
  if (!d.totalBytes || d.totalBytes <= 0) return undefined;
  return Math.min(100, Math.round((d.bytesDownloaded / d.totalBytes) * 100));
}

/**
 * How much of `d` is in, from its live `downloads.progress` sample while it transfers (DL-7). The
 * page no longer refetches `downloads.list` for progress, so this is what moves the ring and the
 * percent, and an event re-renders only the control that calls it.
 */
function useDownloadPercent(d: Download): number | undefined {
  return downloadPercent(useLiveProgress(d));
}

/** The download of one episode in its row: a compact control that shows how it is doing. */
export function DownloadButton({
  download,
  pending,
  onStart,
  label,
  downloadedHref = '/my-videos',
}: {
  download: Download | undefined;
  pending: boolean;
  onStart: () => void;
  /** Accessible context, e.g. the episode title. */
  label?: string;
  /** Where the finished download opens: its own My Videos page when the caller knows it (VL-offline-play). */
  downloadedHref?: string;
}) {
  const { t } = useTranslation('vod');
  const status = download?.status;
  const ctx = label ? ` ${label}` : '';

  if (status === 'completed') {
    // The file-on-disk glyph the row's facts use, in the quiet icon tone: a green tick here sat
    // beside the green watched tick and read as a second one (vod-detail-02).
    return (
      <Tooltip content={t('downloaded')} describe={false}>
        <Link to={downloadedHref} aria-label={`${t('downloaded')}${ctx}`} className={buttonClass('ghost', 'sm', cn(COMPACT_SLOT, GHOST_ICON))}>
          <HardDriveDownload aria-hidden size={16} />
        </Link>
      </Tooltip>
    );
  }
  if (download && (download.status === 'downloading' || download.status === 'queued')) return <DownloadingLink download={download} ctx={ctx} />;
  if (status === 'paused') {
    return (
      <Tooltip content={t('downloadPaused')} describe={false}>
        <Link to="/downloads" aria-label={`${t('downloadPaused')}${ctx}`} className={buttonClass('ghost', 'sm', cn(COMPACT_SLOT, GHOST_ICON))}>
          {/* A paused state, not a Pause button: the glyph in a circle, in the quiet tone. */}
          <CirclePause aria-hidden size={16} />
        </Link>
      </Tooltip>
    );
  }
  const failed = status === 'failed';
  const text = failed ? t('downloadRetry') : t('download');
  return (
    <IconButton
      size="sm"
      className={COMPACT_SLOT}
      label={`${text}${ctx}`}
      icon={failed ? <CircleAlert aria-hidden size={16} className="text-danger" /> : <DownloadIcon aria-hidden size={16} />}
      loading={pending}
      onClick={onStart}
    />
  );
}

/**
 * The compact control's box, the same in every state, so the watched toggle beside it keeps its
 * place down the episode list while a download spins, waits or pauses (vod-detail-03).
 */
const COMPACT_SLOT = 'w-14 px-0 justify-center';

/**
 * {@link DownloadButton} while its row is queued or coming in: the percent from the live sample.
 * Only a download under way spins and shows the percent; a queued one waits under a clock, so it
 * does not look like a transfer stuck at 0 %.
 */
function DownloadingLink({ download, ctx }: { download: Download; ctx: string }) {
  const { t } = useTranslation('vod');
  const pct = useDownloadPercent(download);
  const queued = download.status === 'queued';
  const text = queued ? t('downloadQueuedShort') : pct !== undefined ? t('downloadingPercent', { percent: pct }) : t('downloading');
  return (
    <Tooltip content={text} describe={false}>
      <Link to="/downloads" aria-label={`${text}${ctx}`} className={buttonClass('ghost', 'sm', cn(COMPACT_SLOT, 'gap-1 text-xs', queued && GHOST_ICON))}>
        {queued ? <Clock aria-hidden size={14} /> : <LoaderCircle aria-hidden size={14} className="motion-safe:animate-spin" />}
        {!queued && pct !== undefined ? `${pct}%` : null}
      </Link>
    </Tooltip>
  );
}
