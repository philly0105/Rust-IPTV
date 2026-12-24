import { HardDriveDownload } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { Download } from '@/api/types';
import { MetaLine, cn } from '@/ui';

import { useDownloadText } from './actions';
import { offlineDownload, type EpisodeFacts } from './episodeFacts';

/**
 * The line under an episode's name: how it stands first, then its length, when it was added and its
 * download. One line high: what does not fit is left out whole. Watched is the tick on its picture.
 */
export function EpisodeLine({ facts, className }: { facts: EpisodeFacts; className?: string }) {
  const { state, playing, upNext, resumable, runtime, date, download } = facts;
  return (
    <MetaLine
      as="span"
      className={cn('h-5.5 overflow-hidden leading-5.5', className)}
      items={[
        state && (
          <span key="state" className={cn('whitespace-nowrap tabular', (playing || upNext) && 'font-semibold text-pale')} data-testid={upNext && !resumable ? 'episode-up-next' : 'episode-state'}>
            {state}
          </span>
        ),
        // Of one that is under way, how much is left says more.
        !resumable && runtime && (
          <span key="runtime" className="whitespace-nowrap tabular">
            {runtime}
          </span>
        ),
        download && <DownloadMark key="download" download={download} />,
        date && (
          <span key="date" className="whitespace-nowrap">
            {date}
          </span>
        ),
      ]}
    />
  );
}

/** Its download: the mark alone once it is on disk (the play button's name says it), else how it is doing. */
function DownloadMark({ download }: { download: Download }) {
  const { t } = useTranslation('vod');
  const text = useDownloadText(download);
  const saved = !!offlineDownload(download);
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap tabular" data-testid={saved ? 'episode-offline' : 'episode-download-state'}>
      <HardDriveDownload aria-hidden size={14} className="shrink-0" />
      {saved ? <span className="sr-only">{t('downloaded')}</span> : text}
    </span>
  );
}
