import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useRpcQuery } from '@/api/query';
import { RpcError, isDesktop, rpc } from '@/api/transport';

import { useToast, errorDescription } from '@/ui';
import { SettingsRow } from '../components';
import type { SettingsPatch } from '../lib/patch';
import { FolderField, pickDirectoryDesktop } from './FolderField';

/** `<downloads>/recordings`, joined with the separator the downloads path already uses. */
export function defaultRecordingsDir(downloads: string): string {
  if (!downloads) return '';
  const sep = downloads.includes('\\') ? '\\' : '/';
  return `${downloads.replace(/[\\/]+$/, '')}${sep}recordings`;
}

/**
 * Where live recordings (`mpv.record`) go: `settings.recordingsDir`, or
 * `<downloads>/recordings` when unset (null). Only the desktop app can change
 * it; in the browser the core refuses the field, so the row only names it.
 */
export function RecordingsFolderRow({ value, update }: { value: string | null; update: (patch: SettingsPatch) => Promise<boolean> }) {
  const { t } = useTranslation('settings');
  const { toast } = useToast();
  const downloads = useRpcQuery('downloads.dir', undefined, { staleTime: 60_000 });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fallback = defaultRecordingsDir(downloads.data?.path ?? '');
  const shown = value ?? fallback;

  const save = async (next: string | null) => {
    setBusy(true);
    setError(null);
    const ok = await update({ recordingsDir: next });
    setBusy(false);
    if (ok) toast({ variant: 'success', title: next ? t('recordingsFolderSaved') : t('recordingsFolderReset'), description: next ?? undefined });
  };

  const choose = async () => {
    try {
      const picked = await pickDirectoryDesktop(t('chooseRecordingsFolder'), shown || undefined);
      if (picked && picked !== value) await save(picked);
    } catch (e) {
      setError(RpcError.from(e).message);
    }
  };

  const openFolder = async () => {
    try {
      await rpc('app.openPath', { path: shown });
    } catch (e) {
      toast({ variant: 'error', title: t('openFolderFailed'), description: errorDescription(e) });
    }
  };

  return (
    <SettingsRow
      label={t('recordingsFolder')}
      description={!isDesktop ? t('recordingsFolderHintServer') : value ? t('recordingsFolderHintCustom') : t('recordingsFolderHint')}
      error={error}
      stack
    >
      {({ id, describedBy }) => (
        <FolderField
          id={id}
          describedBy={describedBy}
          path={shown}
          busy={busy}
          onChoose={() => void choose()}
          onOpen={() => void openFolder()}
          onReset={value ? () => void save(null) : undefined}
          testId="recordings-dir"
        />
      )}
    </SettingsRow>
  );
}
