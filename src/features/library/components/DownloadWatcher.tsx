/**
 * App-wide download feedback (VL-download-feedback): a download that finishes or fails says so
 * wherever the user is, not only on the Downloads page. A finished one toasts with Play (it plays
 * from the file); a failed one with Retry. One toast id per download, so a retry that fails again
 * replaces its toast instead of stacking.
 *
 * `downloads.update` carries no payload, so the watcher keeps the list observed (the event
 * invalidates it, and an observed query refetches) and compares each answer with the last one.
 * The first answer only sets the baseline: what finished before the app opened stays quiet.
 */

import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { useRpcQuery } from '@/api/query';
import { isDesktop, rpc } from '@/api/transport';
import type { Download, DownloadStatus } from '@/api/types';
import { toast } from '@/ui';

import { errorDescription, hideFilterChangedAt } from '../deps';
import { playDownload } from '../lib/playDownload';
import { downloadNames, downloadToastId } from '../lib/queue';

/** Downloads whose status moved to completed or failed since `before` (new rows that are already done count too). */
export function downloadTransitions(before: ReadonlyMap<number, DownloadStatus>, after: readonly Download[]): { finished: Download[]; failed: Download[] } {
  const finished: Download[] = [];
  const failed: Download[] = [];
  for (const d of after) {
    const was = before.get(d.id);
    if (was === d.status) continue;
    if (d.status === 'completed') finished.push(d);
    else if (d.status === 'failed') failed.push(d);
  }
  return { finished, failed };
}

const nameOf = (d: Download) => {
  const { title, subtitle } = downloadNames(d);
  return subtitle ? `${title} · ${subtitle}` : title;
};

/**
 * How long after Hide mode's filter changed a row the watcher has not seen counts as one the
 * change let back in. The refetch the change starts lands well within it (two 50 ms coalescing
 * windows and a round trip), even when an answer fetched before the change lands first.
 */
const FILTER_SETTLE_MS = 2_000;

/**
 * sessionStorage (desktop): the list as last seen, for the page that opens after this one was
 * closed (`shell/pageSleep.ts`). What finished in between is told then.
 */
const SEEN_KEY = 'library.downloadsSeen';

function seenBefore(): Map<number, DownloadStatus> | null {
  if (!isDesktop) return null;
  try {
    const raw = sessionStorage.getItem(SEEN_KEY);
    return raw ? new Map(JSON.parse(raw) as [number, DownloadStatus][]) : null;
  } catch {
    return null;
  }
}

export function DownloadWatcher() {
  const { t } = useTranslation('library');
  const list = useRpcQuery('downloads.list', undefined, { staleTime: 10_000 });
  const seen = useRef<Map<number, DownloadStatus> | null>(seenBefore());
  const answeredAt = useRef(Number.NEGATIVE_INFINITY);

  useEffect(() => {
    const data = list.data;
    if (!data) return;
    const before = seen.current;
    const now = performance.now();
    const changedAt = hideFilterChangedAt();
    // An unlock or a removed lock brings back downloads Hide mode left out, done long ago.
    // Those join the baseline quietly; the rows already seen still report their changes.
    const letBackIn = changedAt > answeredAt.current || now - changedAt < FILTER_SETTLE_MS;
    seen.current = new Map(data.map((d) => [d.id, d.status]));
    if (isDesktop) sessionStorage.setItem(SEEN_KEY, JSON.stringify([...seen.current]));
    answeredAt.current = now;
    if (!before) return;
    const { finished, failed } = downloadTransitions(before, letBackIn ? data.filter((d) => before.has(d.id)) : data);
    for (const d of finished) {
      toast({
        id: downloadToastId(d.id),
        variant: 'success',
        title: t('downloadDone', { title: nameOf(d) }),
        action: {
          label: t('playOffline'),
          onClick: () => {
            playDownload(d).catch((err: unknown) => toast({ variant: 'error', title: t('playFailed', { title: downloadNames(d).title }), description: errorDescription(err) }));
          },
        },
      });
    }
    for (const d of failed) {
      toast({
        id: downloadToastId(d.id),
        variant: 'error',
        title: t('downloadFailedNamed', { title: nameOf(d) }),
        ...(d.errorMessage ? { description: d.errorMessage } : {}),
        action: {
          label: t('actionRetry'),
          onClick: () => {
            rpc('downloads.retry', { id: d.id }).catch((err: unknown) =>
              toast({ variant: 'error', title: t('actionFailedRetry', { title: downloadNames(d).title }), description: errorDescription(err) }),
            );
          },
        },
      });
    }
    // Every answer moves `answeredAt`, also one equal to the last: structural sharing keeps its
    // `data`, and only `dataUpdatedAt` says it came. Otherwise an unlock that left the list as it
    // was would keep counting as unseen, and a new download failing minutes later would stay quiet.
  }, [list.data, list.dataUpdatedAt, t]);

  return null;
}
