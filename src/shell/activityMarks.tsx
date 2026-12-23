/**
 * Small marks that say something is running away from its page: a download in the queue on
 * Library's Downloads tab, a recording being written on its Scheduled tab, and either on Library in
 * the top bar and on the phone tab bar's More tab. A dot in the mark tone (no count, no motion), so
 * it never competes with the page you are on, with its meaning in screen-reader text that joins the
 * link's name. Each mark reads its own query, so a progress burst re-renders the dot and not the bar.
 */

import { useTranslation } from 'react-i18next';

import { useRpcQuery } from '@/api/query';
import { useActiveDownloads } from '@/features/library/hooks/useActiveDownloads';
import { cn } from '@/ui';

export type ActivityKind = 'downloads' | 'recording' | 'any';

/** The words for what runs, or null when nothing does. */
function useActivityText(kind: ActivityKind): string | null {
  const { t } = useTranslation('shell');
  const { downloading, queued } = useActiveDownloads();
  // The Scheduled page's own query (recordings.update keeps it fresh); only the writing ones count.
  // Hide mode leaves a locked channel's recording out of it, and so out of this mark too: the mark
  // leads to that page, and like the downloads one it shows only what the page lists.
  const recordings = useRpcQuery('recordings.list', undefined, { staleTime: 30_000 });
  const recording = recordings.data?.some((r) => r.status === 'recording') ?? false;
  const parts: string[] = [];
  if (kind !== 'recording') {
    if (downloading > 0) parts.push(t('library:summaryDownloading', { count: downloading }));
    else if (queued > 0) parts.push(t('library:summaryQueued', { count: queued }));
  }
  if (kind !== 'downloads' && recording) parts.push(t('live:recordingNow'));
  return parts.length ? parts.join(', ') : null;
}

const PLACEMENT = {
  corner: 'absolute -top-0.5 -end-0.5 ring-2 ring-surface',
  word: 'absolute top-2 end-2',
  end: 'ms-auto',
} as const;

/**
 * The dot. `corner`: on the top end of an icon (the phone's tab bar), whose box must be `relative`.
 * `word`: beside the last letter of a pill with only a word in it (the top bar), `relative` too.
 * `end`: after a label. Hidden from assistive tech: `ActivityText`, placed after the label, says
 * the same.
 */
export function ActivityMark({ kind, placement }: { kind: ActivityKind; placement: keyof typeof PLACEMENT }) {
  const text = useActivityText(kind);
  if (!text) return null;
  return (
    <span
      aria-hidden
      data-activity-mark={kind}
      className={cn('size-2 shrink-0 rounded-full bg-accent-mark', PLACEMENT[placement])}
    />
  );
}

/** What the dot means, for screen readers, joining the name of the row it is in: ", 2 downloading". */
export function ActivityText({ kind }: { kind: ActivityKind }) {
  const text = useActivityText(kind);
  return text ? <span className="sr-only">{`, ${text}`}</span> : null;
}
