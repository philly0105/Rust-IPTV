import { FileUp, LoaderCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/ui/Button';

import { useMediaStore } from '../../media';
import { SubtitleStyleMenu, useSubtitleFile } from '../SubtitleMenu';
import { SyncRows, useSyncAvailable } from '../SyncMenu';
import { Choices, PanelGroup, PanelGroups } from './pieces';

const OFF = '';

/** The subtitles, their look, and the sound: every language the stream has, and a file of one's own. */
export function SoundPanel() {
  const { t } = useTranslation('player');
  const text = useMediaStore((s) => s.tracks.text);
  const audio = useMediaStore((s) => s.tracks.audio);
  const { loading, load } = useSubtitleFile();
  const sync = useSyncAvailable();
  const commands = (): ReturnType<typeof useMediaStore.getState>['commands'] => useMediaStore.getState().commands;
  return (
    <PanelGroups>
      <PanelGroup title={t('subtitles')} wide>
        {text.length > 0 ? (
          <Choices
            label={t('subtitles')}
            value={text.find((x) => x.selected)?.id ?? OFF}
            options={[{ id: OFF, label: t('off') }, ...text.map((x) => ({ id: x.id, label: x.label }))]}
            onPick={(id) => commands()?.setText(id === OFF ? null : id)}
          />
        ) : (
          <p className="text-ui text-fg-muted">{t('subtitleNoTracks')}</p>
        )}
        <Button
          size="sm"
          aria-busy={loading || undefined}
          aria-disabled={loading || undefined}
          icon={loading ? <LoaderCircle size={16} className="motion-safe:animate-spin" aria-hidden /> : <FileUp size={16} aria-hidden />}
          onClick={load}
          data-testid="subtitle-load"
          className="justify-self-start"
        >
          {loading ? t('subtitleLoading') : t('subtitleLoad')}
        </Button>
      </PanelGroup>
      <PanelGroup title={t('audioTrack')}>
        {audio.length > 1 ? (
          <Choices label={t('audioTrack')} value={audio.find((x) => x.selected)?.id ?? null} options={audio.map((x) => ({ id: x.id, label: x.label }))} onPick={(id) => commands()?.setAudio(id)} />
        ) : (
          <p className="text-ui text-fg-muted">{audio[0]?.label ?? t('audioTrackOnlyOne')}</p>
        )}
      </PanelGroup>
      <PanelGroup title={t('subtitleStyle.menuTitle')} wide>
        <SubtitleStyleMenu panel />
      </PanelGroup>
      {sync && (
        <PanelGroup title={t('sync')}>
          <div className="-mx-3 grid min-w-72">
            <SyncRows panel />
          </div>
        </PanelGroup>
      )}
    </PanelGroups>
  );
}
