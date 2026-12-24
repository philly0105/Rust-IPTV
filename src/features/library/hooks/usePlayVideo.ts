import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { invalidate } from '@/api/query';
import { RpcError } from '@/api/transport';
import type { Download } from '@/api/types';

import { errorDescription, useToast } from '../deps';
import { playDownload, type DownloadStart } from '../lib/playDownload';
import { downloadNames } from '../lib/queue';

/** Plays a finished download, and answers whether it did. A failure says so, and a file that is gone is looked for again. */
export function usePlayVideo(): (d: Download, opts?: DownloadStart) => Promise<boolean> {
  const { t } = useTranslation('library');
  const { toast } = useToast();
  return useCallback(
    async (d: Download, opts?: DownloadStart) => {
      try {
        await playDownload(d, opts);
        return true;
      } catch (err) {
        const e = RpcError.from(err);
        const gone = e.code === 'not_found';
        toast({ title: t('playFailed', { title: downloadNames(d).title }), description: gone ? t('fileGoneHint') : errorDescription(e), variant: 'error' });
        if (gone) await Promise.all([invalidate('myvideos.'), invalidate('downloads.list')]);
        return false;
      }
    },
    [t, toast],
  );
}
