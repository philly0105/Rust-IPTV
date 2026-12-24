import { QueryClientProvider } from '@tanstack/react-query';
import { Bookmark, BookmarkCheck, BookmarkPlus, CircleDot, Heart, RefreshCw, RotateCcw } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useInRouterContext } from 'react-router';

import { queryClient, rpcKey, useRpcQuery } from '@/api/query';
import { rpc } from '@/api/transport';
import { itemKey, type Channel, type ItemRef, type SourceKind } from '@/api/types';
import { toggleFavoriteWithUndo } from '@/features/library/lib/favoriteToggle';
import { canCatchUp, ms } from '@/features/live/lib/epgTime';
import { playCatchup } from '@/features/live/lib/playback';
import { canSave, useMyListState, useMyListToggle } from '@/features/mylist';
import { CHANNEL_DURATIONS, markFor, StopRecordingDialog, useCancelPending, useRecordingCapabilities, useScheduleActions, useScheduleIndex } from '@/features/recording';
import { plainChannelName } from '@/lib/channelName';
import { intlLocale, numberFormat } from '@/lib/intl';
import { errorDescription, Menu, toast } from '@/ui';

import { useMediaStore } from '../../media';
import { isPendingZap, setPaused, sourceKindOf, usePlayerStore } from '../../store';
import { usePlayerSettings } from '../../useSettings';
import { liveWindowOf } from '../Controls';
import { useOnAir } from '../onAir';
import { CinePill, cinePillClass } from './pieces';

/*
 * What the full window offers for the item itself: keep it, record it, start it over. These reach
 * into the library, the recordings and the guide, so they load apart from the player's controls.
 */

/** The player can be drawn outside the app's own providers: the shared client is the same one. */
function App({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

const selectLiveRef = (s: ReturnType<typeof usePlayerStore.getState>): ItemRef | undefined =>
  s.source?.ref?.contentType === 'live' && (s.source.isLive || s.source.catchupProgramStart) ? s.source.ref : undefined;

function usePlainName(): string {
  const title = usePlayerStore((s) => s.source?.title) ?? '';
  return plainChannelName(title, usePlayerSettings()?.stripCountryPrefix);
}

/** Favorite and Record for a channel, My List for a title. */
export function ItemActions({ failed }: { failed: boolean }) {
  const channel = usePlayerStore(selectLiveRef);
  const isLive = usePlayerStore((s) => !!s.source?.isLive);
  const own = usePlayerStore((s) => s.source?.ref);
  const streamRecords = useMediaStore((s) => !!s.mpv?.attached);
  const inRouter = useInRouterContext();
  return (
    <App>
      {channel && <FavoritePill channel={channel} />}
      {/* Their toasts open pages. */}
      {inRouter && isLive && channel && !failed && !streamRecords && <RecordPill channel={channel} />}
      {inRouter && !channel && own && canSave(own) && <MyListPill title={own} />}
    </App>
  );
}

function FavoritePill({ channel }: { channel: ItemRef }) {
  const { t } = useTranslation('live');
  const name = usePlainName();
  const found = useRpcQuery('favorites.contains', { refs: [channel] }, { staleTime: 30_000 });
  const [busy, setBusy] = useState(false);
  const favorite = !!found.data && found.data.length > 0;
  const toggle = async (): Promise<void> => {
    const { title = '', posterUrl } = usePlayerStore.getState().source ?? {};
    setBusy(true);
    try {
      await toggleFavoriteWithUndo(channel, { title, contentType: channel.contentType, ...(posterUrl ? { posterUrl } : {}) }, name, favorite);
    } finally {
      setBusy(false);
    }
  };
  return (
    <CinePill
      id="favorite"
      label={t('favorite')}
      tooltip={favorite ? t('removeFavorite') : t('addFavorite')}
      pressed={found.data ? favorite : undefined}
      busy={busy || !found.data}
      icon={<Heart size={18} strokeWidth={2.25} className={favorite ? 'fill-current' : undefined} aria-hidden />}
      onClick={() => void toggle()}
    />
  );
}

function MyListPill({ title }: { title: ItemRef }) {
  const { t } = useTranslation('mylist');
  const { keys, status, retry } = useMyListState();
  const toggle = useMyListToggle();
  const [busy, setBusy] = useState(false);
  const ready = status === 'ready';
  const saved = ready && keys.has(itemKey(title));
  const press = (): void => {
    const { title: name = '', posterUrl } = usePlayerStore.getState().source ?? {};
    setBusy(true);
    const work = ready ? toggle(title, { title: name, contentType: title.contentType, ...(posterUrl ? { posterUrl } : {}) }) : retry();
    void work.finally(() => setBusy(false));
  };
  const Icon = status === 'loading' ? Bookmark : !ready ? RefreshCw : saved ? BookmarkCheck : BookmarkPlus;
  return (
    <CinePill
      id="mylist"
      label={t('buttonLabel')}
      tooltip={status === 'loading' ? t('checkingHint') : !ready ? t('retryHint') : saved ? t('removeHint') : t('addHint')}
      pressed={ready ? saved : undefined}
      busy={busy || status === 'loading'}
      icon={<Icon size={18} strokeWidth={2.25} aria-hidden />}
      onClick={press}
    />
  );
}

/**
 * Records the programme on now, to its end; without a guide, the channel for as long as chosen. It
 * stays pale while this channel records, and a press then stops it (asked first: that cannot be undone).
 */
function RecordPill({ channel }: { channel: ItemRef }) {
  const { t, i18n } = useTranslation('live');
  const name = usePlainName();
  const { current } = useOnAir();
  const caps = useRecordingCapabilities();
  const index = useScheduleIndex();
  const actions = useScheduleActions();
  const [busy, setBusy] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const recording = (current && markFor(index, channel, current).recording) ?? index.recordingChannels.get(itemKey(channel));
  const stopping = useCancelPending(recording?.id);
  if (caps.data?.supported !== true && !recording) return null;

  const run = async (work: () => Promise<unknown>): Promise<void> => {
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };
  const icon = <CircleDot size={18} strokeWidth={2.25} className="text-live" aria-hidden />;
  if (!recording && !current) {
    const hours = (minutes: number): string =>
      numberFormat(intlLocale(i18n.language), { style: 'unit', unit: minutes < 60 ? 'minute' : 'hour', unitDisplay: 'short' }).format(minutes < 60 ? minutes : minutes / 60);
    return (
      <Menu
        label={t('recordMenu')}
        align="end"
        items={CHANNEL_DURATIONS.map((minutes) => ({
          id: `for-${minutes}`,
          label: t('recordChannelFor', { duration: hours(minutes) }),
          onSelect: () => void run(() => actions.record({ ref: channel, channelName: name, durationMinutes: minutes })),
        }))}
        triggerClassName={cinePillClass()}
        trigger={
          <>
            {icon}
            {t('record')}
          </>
        }
      />
    );
  }
  const writing = recording?.status === 'recording';
  return (
    <>
      <CinePill
        id="record"
        label={recording ? (writing ? t('recordingNow') : t('cancelRecording')) : t('record')}
        tooltip={writing ? t('stopRecording') : !recording && current ? t('recordProgramme', { title: current.title }) : undefined}
        pressed={!!recording}
        busy={busy || stopping}
        icon={icon}
        onClick={() => {
          if (writing) setConfirmStop(true);
          else if (recording) void run(() => actions.cancelRecording(recording));
          else if (current) void run(() => actions.record({ ref: channel, channelName: name, program: current }));
        }}
      />
      <StopRecordingDialog recording={confirmStop && writing ? recording : null} onClose={() => setConfirmStop(false)} />
    </>
  );
}

/** The channel's own row (its archive) and its source's kind: the app's database, never the provider. */
export function useLiveChannel(ref: ItemRef | undefined): { channel?: Channel; kind?: SourceKind } {
  const key = ref ? itemKey(ref) : undefined;
  const [found, setFound] = useState<{ key: string; channel: Channel; kind: SourceKind }>();
  useEffect(() => {
    if (!ref || !key) return;
    let stale = false;
    const row = queryClient.fetchQuery({ queryKey: rpcKey('catalog.item', { ref }), queryFn: () => rpc('catalog.item', { ref }), staleTime: 5 * 60_000, retry: false });
    Promise.all([row, sourceKindOf(ref.sourceId)]).then(
      ([item, kind]) => {
        if (!stale && 'isRadio' in item) setFound({ key, channel: item, kind });
      },
      () => undefined,
    );
    return () => {
      stale = true;
    };
    // `ref` is named by `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return found && found.key === key ? { channel: found.channel, kind: found.kind } : {};
}

/**
 * The programme on now from its first second: within the stream when it can go back that far, else
 * from the channel's catch-up. Nothing where neither reaches it.
 */
export function StartOverLive() {
  const { t } = useTranslation('live');
  const ref = usePlayerStore((s) => (s.source?.isLive && !isPendingZap(s.source) && s.source.ref?.contentType === 'live' ? s.source.ref : undefined));
  const { current, now } = useOnAir();
  const { channel, kind } = useLiveChannel(ref);
  const [busy, setBusy] = useState(false);
  const started = current ? ms(current.start) : undefined;
  const inRewind = useMediaStore((s) => {
    const rewind = liveWindowOf(s.seekable);
    return !!rewind && started !== undefined && now - (rewind.end - rewind.start) * 1000 <= started;
  });
  const archived = !!channel && !!current && canCatchUp(current, channel, kind, now);
  if (!current || started === undefined || (!inRewind && !archived)) return null;
  const press = (): void => {
    const rewind = liveWindowOf(useMediaStore.getState().seekable);
    if (inRewind && rewind) {
      usePlayerStore.getState().seekTo(Math.max(rewind.start, rewind.end - (Date.now() - started) / 1000));
      setPaused(false);
      return;
    }
    if (!channel || !kind) return;
    setBusy(true);
    playCatchup(channel, kind, current, Date.now(), usePlayerStore.getState().source?.title, 0)
      .catch((err: unknown) => toast({ title: t('catchupFailed'), description: errorDescription(err), variant: 'error' }))
      .finally(() => setBusy(false));
  };
  return <CinePill id="start-over" label={t('startOver')} tooltip={t('startOver')} busy={busy} icon={<RotateCcw size={18} strokeWidth={2.25} aria-hidden />} onClick={press} />;
}
