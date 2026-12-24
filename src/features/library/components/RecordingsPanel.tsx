/**
 * My Videos > Recordings: files in the recordings folder (the player's record
 * button and scheduled recordings). Play, show in folder, delete (to the
 * Recycle Bin on Windows) with Undo; a file that went missing says so.
 */

import { Disc3, Download as DownloadIcon, FolderOpen, Play, Trash2 } from 'lucide-react';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { invalidate, useRpcQuery } from '@/api/query';
import { isDesktop, rpc, rpcRaw } from '@/api/transport';
import type { RecordingFile } from '@/api/types';
import { dateTimeFormat, intlLocale } from '@/lib/intl';
import { scheduleRemoval, usePendingRemovals } from '@/features/sources/lib/pendingRemoval';
import { buttonClass } from '@/ui/Button';
import { Tooltip } from '@/ui/Tooltip';

import { Badge, EmptyState, ErrorState, IconButton, SkeletonList, playSource, useToast, errorDescription } from '../deps';
import { formatBytes, formatDuration } from '../lib/format';
import { fileTitle } from '../lib/myvideos';

/** Entries whose name, channel or title contains `query` (case-insensitive). */
export function filterRecordings(files: readonly RecordingFile[], query: string): RecordingFile[] {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return [...files];
  return files.filter((f) => [f.fileName, f.channelName, f.title].some((s) => s?.toLocaleLowerCase().includes(q)));
}

export function useRecordingFiles() {
  return useRpcQuery('recordings.library', undefined, { staleTime: 10_000 });
}

/** Files in the recordings folder minus those waiting out their Undo, so a delete leaves every view at once. */
export function useVisibleRecordingFiles(): { query: ReturnType<typeof useRecordingFiles>; files: RecordingFile[] } {
  const query = useRecordingFiles();
  const hidden = usePendingRemovals((s) => s.ids);
  const files = useMemo(() => (query.data ?? []).filter((f) => !hidden.has(`recording:${f.id}`)), [query.data, hidden]);
  return { query, files };
}

/** Plays a recording file; a failure says so and refreshes the list (the file may be gone). */
export function usePlayRecording(): (f: RecordingFile) => Promise<void> {
  const { t } = useTranslation('library');
  const { toast } = useToast();
  return useCallback(
    async (f: RecordingFile) => {
      try {
        await playSource(await rpc('recordings.playSource', { id: f.id }), { fill: true });
      } catch (e) {
        toast({ variant: 'error', title: t('recPlayFailed'), description: errorDescription(e) });
        void invalidate('recordings.');
      }
    },
    [t, toast],
  );
}

export function RecordingsPanel({ search }: { search: string }) {
  const { t } = useTranslation('library');
  const { query, files } = useVisibleRecordingFiles();
  const visible = useMemo(() => filterRecordings(files, search), [files, search]);

  if (query.isLoading) return <SkeletonList rows={6} className="pt-2" />;
  if (query.isError) return <ErrorState error={query.error} retrying={query.isFetching} onRetry={() => void query.refetch()} />;
  if ((query.data ?? []).length === 0) {
    return (
      <EmptyState
        icon={<Disc3 size={28} aria-hidden />}
        title={t('recordingsEmptyTitle')}
        description={t('recordingsEmptyBody')}
        action={
          <Link to="/epg" className={buttonClass('secondary', 'md')}>
            {t('scheduledOpenGuide')}
          </Link>
        }
      />
    );
  }
  if (visible.length === 0) return <EmptyState title={t('noMatchTitle')} description={t('noMatchSearch', { query: search })} />;
  return (
    <ul aria-label={t('filterRecordings')} className="flex min-h-0 flex-col divide-y divide-divider overflow-y-auto rounded-lg border border-edge bg-surface" data-testid="recordings-list">
      {visible.map((f) => (
        <RecordingFileRow key={f.id} file={f} />
      ))}
    </ul>
  );
}

function RecordingFileRow({ file: f }: { file: RecordingFile }) {
  const { t, i18n } = useTranslation('library');
  const { toast } = useToast();
  const lang = i18n.language;
  // The programme title leads and the channel sits in the line under it, as on the Scheduled page;
  // a loose file is named as the All view's card names it.
  const name = f.title ?? f.channelName ?? fileTitle(f.fileName);
  const writing = f.status === 'recording';
  const date = dateTimeFormat(intlLocale(lang), { dateStyle: 'medium', timeStyle: 'short' }).format(Date.parse(f.date));
  const duration = f.durationSeconds ? formatDuration(f.durationSeconds, { locale: lang, t: (key, vars) => i18n.t(`vod:${key}`, vars) }) : '';

  const playRecording = usePlayRecording();
  const play = () => playRecording(f);

  const reveal = async () => {
    try {
      await rpc('recordings.reveal', { id: f.id });
    } catch (e) {
      toast({ variant: 'error', title: t('recRevealFailed'), description: errorDescription(e) });
    }
  };

  const remove = () => {
    scheduleRemoval({
      id: `recording:${f.id}`,
      // A server may run on a system without a Recycle Bin, where the file is deleted.
      toast: { title: f.fileAvailable ? t(isDesktop ? 'recDeleted' : 'recDeletedNoBin', { name: f.fileName }) : t('recForgotten', { name: f.fileName }) },
      undoLabel: t('recUndo'),
      // keepalive (in `call`) when the page unloads before the undo window passed.
      remove: async (call) => void (await rpcRaw('recordings.delete', { id: f.id }, call)),
      onRemoved: () => void invalidate('recordings.'),
      onFailed: (e) => toast({ variant: 'error', title: t('recDeleteFailed'), description: errorDescription(e) }),
    });
  };

  return (
    <li className="flex items-center gap-4 px-4 py-3" data-testid="recording-file" data-available={f.fileAvailable}>
      <IconButton
        variant="secondary"
        label={t('recPlay', { name: f.fileName })}
        icon={<Play size={16} aria-hidden />}
        disabled={!f.fileAvailable}
        onClick={() => void play()}
        data-testid="recording-play"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 items-baseline gap-2">
          <span dir="auto" className="truncate text-sm font-medium text-fg" title={f.fileName}>
            {name}
          </span>
          {f.part ? <span className="shrink-0 text-xs text-fg-muted">{t('recPart', { n: f.part })}</span> : null}
          {/* The same mark as Scheduled's Recording now rows. */}
          {writing ? (
            <Badge variant="live" className="shrink-0 font-numeric uppercase tracking-wide">
              {t('scheduledRec')}
            </Badge>
          ) : null}
          {!f.fileAvailable ? (
            <Badge variant="warning" className="shrink-0" data-testid="recording-missing">
              {t('fileMissing')}
            </Badge>
          ) : null}
        </div>
        <span className="flex min-w-0 flex-wrap gap-x-3 text-xs text-fg-muted">
          {f.title && f.channelName ? (
            <span dir="auto" className="min-w-0 max-w-full truncate">
              {f.channelName}
            </span>
          ) : null}
          <span className="shrink-0 tabular-nums">{date}</span>
          {duration ? <span className="shrink-0 tabular-nums">{duration}</span> : null}
          {f.fileAvailable ? <span className="shrink-0 font-display tabular-nums">{formatBytes(f.sizeBytes, lang)}</span> : null}
        </span>
      </div>
      {/* In a browser the file is on the server: this copies it to the device in hand. */}
      {!isDesktop && f.fileAvailable && !writing ? (
        <Tooltip content={t('recSaveToDevice', { name: f.fileName })} describe={false}>
          <a
            href={`/api/recordings/${encodeURIComponent(f.id)}`}
            download={f.fileName}
            aria-label={t('recSaveToDevice', { name: f.fileName })}
            className={buttonClass('ghost', 'md', 'w-10 shrink-0 px-0 text-fg-muted hover:text-fg pointer-coarse:min-w-[calc(44rem/15)]')}
            data-testid="recording-save"
          >
            <DownloadIcon size={16} aria-hidden />
          </a>
        </Tooltip>
      ) : null}
      {isDesktop && f.fileAvailable ? (
        <IconButton label={t('recReveal', { name: f.fileName })} icon={<FolderOpen size={16} aria-hidden />} onClick={() => void reveal()} data-testid="recording-reveal" />
      ) : null}
      <IconButton
        label={t('recDelete', { name: f.fileName })}
        icon={<Trash2 size={16} aria-hidden />}
        disabled={writing}
        onClick={remove}
        data-testid="recording-delete"
      />
    </li>
  );
}
