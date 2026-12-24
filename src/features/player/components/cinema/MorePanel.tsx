import { Activity, CalendarRange, Camera, CircleStop, Copy, History, Info, Keyboard, LayoutGrid, Pin } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useInRouterContext } from 'react-router';

import type { ChannelQuality, ItemRef, LiveAlternate } from '@/api/types';
import { detailPath } from '@/features/library/lib/open';
import { formatClock } from '@/features/live/lib/epgTime';
import { useMultiviewMenuItem } from '@/features/multiview/useMultiviewMenuItem';
import { plainChannelName } from '@/lib/channelName';
import { listSeparator } from '@/lib/intl';
import { useShellStore } from '@/shell/store';
import { toast } from '@/ui/Toast';

import { playAlternate, rankAlternates, useAlternatesStore } from '../../failover';
import { setHistoryOpen } from '../../history';
import { useLivePin } from '../../livePins';
import { useMediaStore } from '../../media';
import { closePanel, openPanel } from '../../panel';
import { ASPECTS, setPicture, usePictureStore, ZOOMS } from '../../picture';
import { canShareSource } from '../../shareable';
import { announceSleep } from '../../sleepReadout';
import { episodeEndsAt, SLEEP_PRESETS, useSleepTimer } from '../../sleepTimer';
import { knownSourceKind, selectEnded, usePlayerStore } from '../../store';
import { toggleStreamInfo, useStreamInfoStore } from '../../streamInfo';
import { usePlayerSettings } from '../../useSettings';
import { useHasAlternates } from '../AlternateSources';
import { captureScreenshot, pictureZoomLabel, SPEEDS } from '../Controls';
import { useClock } from '../onAir';
import { useProgrammeEnd } from '../SleepTimer';
import { guidePath, useOpenPage } from './panelParts';
import { Choices, CinePill, PanelGroup, PanelGroups, type Choice } from './pieces';

const QUALITY: Record<ChannelQuality, string> = { sd: 'SD', hd: 'HD', fhd: 'FHD', uhd: '4K' };

/** Everything that is reached for now and then: how the stream plays, the picture, the sleep timer, and where else to go with it. */
export function MorePanel() {
  const hasPicture = usePlayerStore((s) => s.status !== 'error' && !s.source?.isRadio);
  return (
    <PanelGroups>
      <Actions />
      {hasPicture && <Quality />}
      {hasPicture && <Speed />}
      <Sleep />
      {hasPicture && <Picture />}
      <Sources />
    </PanelGroups>
  );
}

function Quality() {
  const { t } = useTranslation('player');
  const qualities = useMediaStore((s) => s.tracks.qualities);
  const auto = useMediaStore((s) => s.tracks.qualityAuto);
  if (qualities.length === 0) return null;
  const playing = qualities.find((q) => q.selected);
  return (
    <PanelGroup title={t('quality')} note={auto ? playing?.label : undefined}>
      <Choices
        label={t('quality')}
        value={auto ? 'auto' : (playing?.id ?? null)}
        options={[{ id: 'auto', label: t('qualityAuto') }, ...[...qualities].reverse().map((q) => ({ id: q.id, label: q.label }))]}
        onPick={(id) => useMediaStore.getState().commands?.setQuality(id)}
      />
    </PanelGroup>
  );
}

function Speed() {
  const { t } = useTranslation('player');
  const live = usePlayerStore((s) => !!s.source?.isLive);
  const rate = useMediaStore((s) => s.rate);
  if (live) return null;
  return (
    <PanelGroup title={t('speed')}>
      <Choices
        label={t('speed')}
        value={String(rate)}
        options={SPEEDS.map((s) => ({ id: String(s), label: s === 1 ? t('speedNormal') : t('speedValue', { speed: s }) }))}
        onPick={(id) => useMediaStore.getState().commands?.setRate(Number(id))}
      />
    </PanelGroup>
  );
}

/** Off, so many minutes, or the end of what is on. */
function Sleep() {
  const { t, i18n } = useTranslation('player');
  const lang = i18n.language;
  const target = useSleepTimer((s) => s.target);
  const endsAt = useSleepTimer((s) => s.endsAt);
  const live = usePlayerStore((s) => !!s.source?.isLive);
  const episodic = usePlayerStore((s) => !!s.source?.episodeId);
  const measured = usePlayerStore((s) => !s.source?.isLive && !s.source?.isRadio && !!s.durationSeconds && !selectEnded(s));
  const now = useClock(true, 15_000);
  const programme = useProgrammeEnd(live);
  const ends = live ? (programme.state === 'known' ? programme.at : null) : measured ? episodeEndsAt(now) : null;
  const end: Choice = {
    id: 'end',
    label: live ? t('sleepProgrammeEnd') : episodic ? t('sleepEpisodeEnd') : t('sleepMovieEnd'),
    hint: ends !== null ? formatClock(ends, lang) : live && programme.state === 'none' ? t('sleepNoGuide') : undefined,
    disabled: ends === null,
  };
  const value = !target ? 'off' : target.kind === 'minutes' ? String(target.minutes) : 'end';
  const pick = (id: string): void => {
    const timer = useSleepTimer.getState();
    if (id === 'off') timer.cancel();
    else if (id === 'end') timer.start({ kind: live ? 'programmeEnd' : 'episodeEnd' });
    else timer.start({ kind: 'minutes', minutes: Number(id) });
    announceSleep(t, lang);
  };
  return (
    <PanelGroup title={t('sleepTimer')} note={target && endsAt !== null ? t('sleepStopsAt', { time: formatClock(endsAt, lang) }) : undefined}>
      <Choices
        label={t('sleepTimer')}
        value={value}
        options={[{ id: 'off', label: t('sleepOffValue') }, ...SLEEP_PRESETS.map((m) => ({ id: String(m), label: t('sleepMinutes', { minutes: m }) })), end]}
        onPick={pick}
      />
    </PanelGroup>
  );
}

function Picture() {
  const { t, i18n } = useTranslation('player');
  const picture = usePictureStore();
  const mpv = usePlayerStore((s) => s.mode === 'embedded-mpv');
  return (
    <>
      <PanelGroup title={t('pictureAspect')}>
        <Choices
          label={t('pictureAspect')}
          value={picture.aspect}
          options={ASPECTS.map((a) => ({ id: a, label: a === 'auto' ? t('aspectAuto') : a === 'fill' ? t('aspectFill') : a }))}
          onPick={(id) => setPicture({ aspect: id as (typeof ASPECTS)[number] })}
        />
        {/* Browsers deinterlace on their own; only mpv takes the switch. */}
        {mpv && (
          <Choices
            label={t('picture')}
            value={picture.deinterlace ? 'deinterlace' : null}
            options={[{ id: 'deinterlace', label: t('deinterlace') }]}
            onPick={() => setPicture({ deinterlace: !picture.deinterlace })}
          />
        )}
      </PanelGroup>
      <PanelGroup title={t('pictureZoom')}>
        <Choices
          label={t('pictureZoom')}
          value={picture.zoom}
          options={ZOOMS.map((z) => ({ id: z, label: pictureZoomLabel(z, t, i18n.language) }))}
          onPick={(id) => setPicture({ zoom: id as (typeof ZOOMS)[number] })}
        />
      </PanelGroup>
    </>
  );
}

function SourceRow({ alt, preferred }: { alt: LiveAlternate; preferred: boolean }) {
  const { t, i18n } = useTranslation('player');
  return (
    <button
      type="button"
      data-testid="alternate-source"
      onClick={() => playAlternate(alt)}
      className="cine-ctl flex min-h-12 w-full items-center gap-2.5 rounded-2xl px-4 py-1.5 text-start"
    >
      <span className="grid min-w-0 flex-1 leading-5">
        <span dir="auto" className="truncate text-ui font-semibold text-fg text-match-parent">
          {alt.channel.name}
        </span>
        <span dir="auto" className="truncate text-sm text-fg-muted text-match-parent">
          {[alt.sourceName, alt.quality && QUALITY[alt.quality]].filter(Boolean).join(listSeparator(i18n.language))}
        </span>
      </span>
      {preferred && <Pin size={16} className="shrink-0 fill-current" aria-label={t('preferredSource')} />}
    </button>
  );
}

/** Other copies of the channel, best first, and which source to prefer for it from now on. */
function Sources() {
  const { t } = useTranslation('player');
  const has = useHasAlternates();
  const data = useAlternatesStore((s) => s.data);
  const ref = usePlayerStore((s) => s.source?.ref);
  const title = usePlayerStore((s) => s.source?.title) ?? '';
  const [pin, setPin] = useLivePin(data?.key);
  if (!has || !data) return null;
  const pinnedHere = !!pin && !!ref && pin.sourceId === ref.sourceId;
  return (
    <PanelGroup title={t('alternateSources')}>
      {rankAlternates(data).map((alt) => {
        const { sourceId, itemId } = alt.channel.ref;
        return <SourceRow key={`${sourceId}|${itemId}`} alt={alt} preferred={!!pin && pin.sourceId === sourceId && pin.itemId === itemId} />;
      })}
      {ref && (
        <CinePill
          id="prefer-source"
          label={t('preferSource', { channel: plainChannelName(title, false) })}
          pressed={pinnedHere}
          icon={<Pin size={16} aria-hidden />}
          onClick={() => setPin(pinnedHere ? null : ref)}
          className="h-10 max-w-full justify-self-start px-4"
        />
      )}
    </PanelGroup>
  );
}

function Action({ id, label, icon, onClick, pressed, shortcut }: { id: string; label: string; icon: ReactNode; onClick(): void; pressed?: boolean; shortcut?: 'screenshot' | 'history' }) {
  return <CinePill id={id} label={label} icon={icon} onClick={onClick} pressed={pressed} shortcut={shortcut} className="h-10 max-w-full px-4" />;
}

/** What leads to a page or the wall: none of it outside the router. */
function PageActions({ channel, title }: { channel: ItemRef | undefined; title: ItemRef | undefined }) {
  const { t } = useTranslation('player');
  const { t: ts } = useTranslation('shell');
  const { t: tv } = useTranslation('vod');
  const { t: tm } = useTranslation('multiview');
  const open = useOpenPage();
  const name = usePlayerStore((s) => s.source?.title) ?? '';
  const logo = usePlayerStore((s) => s.source?.posterUrl);
  const strip = usePlayerSettings()?.stripCountryPrefix;
  const wall = useMultiviewMenuItem(channel ? { ref: channel, title: plainChannelName(name, strip), ...(logo ? { logo } : {}) } : null);
  const page = title && detailPath(title);
  return (
    <>
      {channel && !wall.disabled && <Action id="multiview" label={tm('menuAdd')} icon={<LayoutGrid size={16} aria-hidden />} onClick={() => wall.onSelect()} />}
      {channel && <Action id="see-guide" label={t('seeInGuide')} icon={<CalendarRange size={16} aria-hidden />} onClick={() => open(guidePath(channel))} />}
      {page && <Action id="about" label={tv('openDetails')} icon={<Info size={16} aria-hidden />} onClick={() => open(page)} />}
      <span className="contents pointer-coarse:hidden">
        <Action
          id="shortcuts"
          label={ts('keyboardShortcuts')}
          icon={<Keyboard size={16} aria-hidden />}
          onClick={() => {
            // Full screen shows the player alone; the list of keys is the window's.
            if (usePlayerStore.getState().isFullscreen) usePlayerStore.getState().toggleFullscreen();
            useShellStore.getState().setHelpOpen(true);
          }}
        />
      </span>
    </>
  );
}

function Actions() {
  const { t } = useTranslation('player');
  const source = usePlayerStore((s) => s.source);
  const infoOpen = useStreamInfoStore((s) => s.open);
  const inRouter = useInRouterContext();
  const isLive = !!source?.isLive;
  const ref = source?.ref;
  const copyLink = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(source?.url ?? '');
      toast({ title: t('streamLinkCopied'), description: t('streamLinkCopiedHint'), variant: 'success' });
    } catch {
      toast({ title: t('streamLinkCopyFailed'), variant: 'error' });
    }
  };
  return (
    <div role="group" aria-label={t('settingsMenu')} className="flex w-full flex-wrap gap-2">
      {inRouter && <PageActions channel={ref?.contentType === 'live' ? ref : undefined} title={ref && ref.contentType !== 'live' ? ref : undefined} />}
      {isLive && (
        <Action
          id="history"
          label={t('channelHistory')}
          shortcut="history"
          icon={<History size={16} aria-hidden />}
          onClick={() => {
            setHistoryOpen(true);
            openPanel('channels');
          }}
        />
      )}
      <Action
        id="screenshot"
        label={t('screenshot')}
        shortcut="screenshot"
        icon={<Camera size={16} aria-hidden />}
        onClick={() => {
          closePanel();
          captureScreenshot();
        }}
      />
      <Action id="stream-info" label={t('streamInfo')} pressed={infoOpen} icon={<Activity size={16} aria-hidden />} onClick={() => void toggleStreamInfo()} />
      {source && canShareSource(source, knownSourceKind) && <Action id="copy-link" label={t('copyStreamLink')} icon={<Copy size={16} aria-hidden />} onClick={() => void copyLink()} />}
      <Action id="stop" label={t('stop')} icon={<CircleStop size={16} aria-hidden />} onClick={() => usePlayerStore.getState().stop()} />
    </div>
  );
}
