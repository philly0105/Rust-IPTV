import { Captions, CaptionsOff, ChevronUp, CircleDot, Clapperboard, Clock, Film, Rows2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { isDesktop } from '@/api/transport';

import { formatTime } from '../../format';
import { useMediaStore } from '../../media';
import { openPanel, type PlayerPanel } from '../../panel';
import { usePlayerStore } from '../../store';
import { useRecordToggle } from '../Controls';
import { ItemActions } from '../lazyParts';
import { CinePill, CineSplit } from './pieces';

/** Embedded mpv writes the stream it plays to a file: no second connection to the provider. The time runs while it does. */
function StreamRecordPill() {
  const { t } = useTranslation('player');
  const { t: tl } = useTranslation('live');
  const { recording, busy, toggle } = useRecordToggle();
  const startedAt = useMediaStore((s) => s.recordStartedAt);
  const path = useMediaStore((s) => s.mpv?.recordPath ?? null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!recording) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [recording]);
  const elapsed = recording && startedAt ? Math.max(0, (now - startedAt) / 1000) : 0;
  return (
    <CinePill
      id="record"
      label={recording ? `${t('rec')} ${formatTime(elapsed)}` : tl('record')}
      tooltip={recording ? (path ? t('recordingTo', { path }) : t('recordStop')) : t('recordStart')}
      pressed={recording}
      busy={busy}
      icon={<CircleDot size={18} strokeWidth={2.25} className="text-live" aria-hidden />}
      onClick={toggle}
      className="tabular"
    />
  );
}

/**
 * One press turns the subtitles on or off, in the language they had last; the arrow beside it has
 * the languages, the sound and their look. A stream without subtitles goes straight there, where a
 * file of one's own can be loaded.
 */
function SubtitlesPill({ channelList }: { channelList: boolean }) {
  const { t } = useTranslation('player');
  const tracks = useMediaStore((s) => s.tracks.text);
  const on = tracks.find((x) => x.selected);
  const choices = { id: 'sound', label: t('subtitlesAndAudio'), expanded: false, onClick: () => openPanel('sound') };
  if (tracks.length === 0) return <CinePill {...choices} label={t('subtitles')} tooltip={t('subtitlesAndAudio')} icon={<Captions size={18} strokeWidth={2.25} aria-hidden />} />;
  return (
    <CineSplit
      main={{
        id: 'captions',
        // On live TV the C key has the channel list.
        shortcut: channelList ? undefined : 'captions',
        label: t('subtitles'),
        tooltip: on ? t('captionsOn') : t('captionsOff'),
        pressed: !!on,
        icon: on ? <Captions size={18} strokeWidth={2.25} aria-hidden /> : <CaptionsOff size={18} strokeWidth={2.25} aria-hidden />,
        onClick: () => useMediaStore.getState().commands?.setText(on ? null : (tracks[0]?.id ?? null)),
      }}
      more={{ ...choices, icon: <ChevronUp size={18} strokeWidth={2.5} aria-hidden /> }}
    />
  );
}

/** What can be done with what is on, at the end of its name's line. A phone's row scrolls sideways into the margins. */
export function CineActions({ failed, channelList }: { failed: boolean; channelList: boolean }) {
  const { t } = useTranslation('player');
  const { t: tv } = useTranslation('vod');
  const isChannel = usePlayerStore((s) => s.source?.ref?.contentType === 'live');
  const isLive = usePlayerStore((s) => !!s.source?.isLive);
  const series = usePlayerStore((s) => !!s.source?.episodeId && s.source.ref?.contentType === 'series');
  const movie = usePlayerStore((s) => s.source?.ref?.contentType === 'movie');
  const recordsStream = useMediaStore((s) => isDesktop && !!s.mpv?.attached);
  const pill = (panel: PlayerPanel, label: string, icon: typeof Clock, shortcut?: 'channelPanel') => {
    const Icon = icon;
    return <CinePill id={panel} label={label} shortcut={shortcut} expanded={false} icon={<Icon size={18} strokeWidth={2.25} aria-hidden />} onClick={() => openPanel(panel)} />;
  };
  return (
    <div role="group" aria-label={t('playerControls')} data-testid="cine-actions" className="cine-actions">
      <ItemActions failed={failed} />
      {isLive && recordsStream && !failed && <StreamRecordPill />}
      {!failed && <SubtitlesPill channelList={channelList} />}
      {isChannel && pill('next', tv('upNext'), Clock)}
      {channelList && pill('channels', t('channels'), Rows2, 'channelPanel')}
      {series && pill('episodes', tv('episodes'), Clapperboard)}
      {movie && pill('similar', tv('similar'), Film)}
    </div>
  );
}
