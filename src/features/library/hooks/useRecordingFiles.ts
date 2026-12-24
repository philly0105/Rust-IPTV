/** The files in the recordings folder (the player's record button, scheduled recordings) and what can be done with one. */

import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { invalidate, useRpcQuery } from '@/api/query';
import { isDesktop, rpc, rpcRaw } from '@/api/transport';
import type { RecordingFile } from '@/api/types';
import { scheduleRemoval, usePendingRemovals } from '@/features/sources/lib/pendingRemoval';

import { errorDescription, playSource, useToast } from '../deps';

/** The files minus those waiting out their Undo, so a delete leaves every view at once. */
export function useVisibleRecordingFiles() {
  const query = useRpcQuery('recordings.library', undefined, { staleTime: 10_000 });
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

/** Shows a file in its folder, and deletes it (to the Recycle Bin on Windows) with Undo. */
export function useRecordingFileActions(): { reveal: (f: RecordingFile) => void; remove: (f: RecordingFile) => void } {
  const { t } = useTranslation('library');
  const { toast } = useToast();
  const reveal = useCallback(
    (f: RecordingFile) => {
      rpc('recordings.reveal', { id: f.id }).catch((e: unknown) => toast({ variant: 'error', title: t('recRevealFailed'), description: errorDescription(e) }));
    },
    [t, toast],
  );
  const remove = useCallback(
    (f: RecordingFile) =>
      scheduleRemoval({
        id: `recording:${f.id}`,
        // A server may run on a system without a Recycle Bin, where the file is deleted.
        toast: { title: f.fileAvailable ? t(isDesktop ? 'recDeleted' : 'recDeletedNoBin', { name: f.fileName }) : t('recForgotten', { name: f.fileName }) },
        undoLabel: t('recUndo'),
        // keepalive (in `call`) when the page unloads before the undo window passed.
        remove: async (call) => void (await rpcRaw('recordings.delete', { id: f.id }, call)),
        onRemoved: () => void invalidate('recordings.'),
        onFailed: (e) => toast({ variant: 'error', title: t('recDeleteFailed'), description: errorDescription(e) }),
      }),
    [t, toast],
  );
  return { reveal, remove };
}
