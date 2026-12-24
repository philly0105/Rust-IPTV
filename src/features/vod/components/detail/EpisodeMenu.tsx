import { CircleCheck, Info, Play, RotateCcw } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { Episode } from '@/api/types';
import { ContextMenu, type MenuEntry } from '@/features/live/components/ContextMenu';
import { Button, Dialog, Facts } from '@/ui';

import { useDownloadItem } from './actions';
import { offlineDownload, useEpisodeFacts, type EpisodeFacts, type EpisodesProps } from './episodeFacts';
import { EpisodePicture } from './EpisodePicture';
import { WatchedFact } from './TitleHero';

export interface EpisodeMenuRequest {
  ep: Episode;
  pos: { x: number; y: number };
}

export interface EpisodeMenuProps extends Omit<EpisodesProps, 'onMenu' | 'onPlay'> {
  request: EpisodeMenuRequest | null;
  onClose: () => void;
  onPlay: (ep: Episode, opts?: { fromStart?: boolean }) => void;
  onToggleWatched: (ep: Episode) => void;
  canDownload: boolean;
  pendingDownload: string | null;
  onDownload: (ep: Episode) => void;
}

/**
 * An episode's menu (its button, a right click, the menu key, a long press): play it, from the start or
 * from where it was left, mark it, download it, and Details with the whole of what it is about.
 */
export function EpisodeMenu({ request, onClose, onPlay, onToggleWatched, canDownload, pendingDownload, onDownload, ...props }: EpisodeMenuProps) {
  const { t } = useTranslation('vod');
  const facts = useEpisodeFacts(props);
  const downloadItem = useDownloadItem();
  const [details, setDetails] = useState<Episode | null>(null);
  // What it was about, while the dialog goes away.
  const last = useRef<Episode | null>(null);
  last.current = details ?? last.current;
  const itemsFor = (ep: Episode, f: EpisodeFacts): MenuEntry[] => [
    { id: 'play', label: t(f.resumable ? 'resume' : 'play'), icon: <Play aria-hidden size={16} />, onSelect: () => onPlay(ep) },
    ...(f.resumable ? [{ id: 'start-over', label: t('startOver'), icon: <RotateCcw aria-hidden size={16} />, onSelect: () => onPlay(ep, { fromStart: true }) }] : []),
    { id: 'details', label: t('shell:details'), icon: <Info aria-hidden size={16} />, onSelect: () => setDetails(ep) },
    { id: 'sep', type: 'separator' },
    { id: 'watched', label: t(f.watched ? 'markUnwatched' : 'markWatched'), icon: <CircleCheck aria-hidden size={16} />, onSelect: () => onToggleWatched(ep) },
    ...(canDownload ? [downloadItem({ download: f.download, pending: pendingDownload === ep.id, onStart: () => onDownload(ep), href: downloadedHref(f) })] : []),
  ];
  const about = request ? facts(request.ep) : undefined;
  const shown = last.current;
  const f = shown ? facts(shown) : undefined;
  return (
    <>
      <ContextMenu
        pos={request?.pos ?? null}
        items={request && about ? itemsFor(request.ep, about) : []}
        label={about?.name ?? ''}
        header={about ? { title: about.name, subtitle: [about.code, about.state ?? about.runtime].filter(Boolean).join(' · ') } : undefined}
        onClose={onClose}
      />
      {shown && f && (
        <Dialog
          open={details !== null}
          onClose={() => setDetails(null)}
          title={f.name}
          size="md"
          testId="episode-details"
          footer={
            <div className="flex w-full flex-wrap items-center gap-2.5">
              <Button
                variant="primary"
                icon={<Play aria-hidden size={16} className="fill-current" />}
                onClick={() => {
                  setDetails(null);
                  onPlay(shown);
                }}
                data-autofocus=""
              >
                {[t(f.resumable ? 'resume' : 'play'), f.resumable && f.state].filter(Boolean).join(' · ')}
              </Button>
              {f.resumable && (
                <Button
                  icon={<RotateCcw aria-hidden size={16} />}
                  onClick={() => {
                    setDetails(null);
                    onPlay(shown, { fromStart: true });
                  }}
                >
                  {t('startOver')}
                </Button>
              )}
            </div>
          }
        >
          <EpisodePicture ep={shown} facts={f} width={480} plain className="w-full" />
          <Facts className="mt-4" items={[f.code, f.runtime, f.date, f.watched && <WatchedFact key="watched" />, f.download && offlineDownload(f.download) && t('downloaded')]} />
          {shown.plot && (
            <p dir="auto" className="mt-3 text-body leading-relaxed text-match-parent text-fg">
              {shown.plot}
            </p>
          )}
        </Dialog>
      )}
    </>
  );
}

const downloadedHref = (f: EpisodeFacts) => (f.download ? `/my-videos/${f.download.id}` : '/my-videos');
