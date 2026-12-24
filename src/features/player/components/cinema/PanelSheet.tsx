import { QueryClientProvider } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { queryClient } from '@/api/query';
import { arrowMoveIn } from '@/shell/arrowFlow';
import { tabPanelProps, Tabs, type TabItem } from '@/ui/Tabs';

import { focusFromPointer, focusIfPlayerOwnsFocus } from '../../format';
import { useMediaStore } from '../../media';
import { closePanel, openPanel, type PlayerPanel } from '../../panel';
import { usePlayerStore } from '../../store';
import { ChannelsPanel } from './ChannelsPanel';
import { EpisodesPanel } from './EpisodesPanel';
import { MorePanel } from './MorePanel';
import { NextPanel } from './NextPanel';
import { HeadSlot } from './panelParts';
import { CineKey } from './pieces';
import { SimilarPanel } from './SimilarPanel';
import { SoundPanel } from './SoundPanel';

const PANEL_ID = 'player-panel';

/** The panel's tabs for what plays, in the order they stand. */
function usePanelTabs(channelList: boolean): TabItem[] {
  const { t } = useTranslation('player');
  const { t: tv } = useTranslation('vod');
  const isChannel = usePlayerStore((s) => s.source?.ref?.contentType === 'live');
  const series = usePlayerStore((s) => !!s.source?.episodeId && s.source.ref?.contentType === 'series');
  const movie = usePlayerStore((s) => s.source?.ref?.contentType === 'movie');
  const failed = usePlayerStore((s) => s.status === 'error');
  // The channels are open for the ones watched before, which a film has too.
  const showing = useMediaStore((s) => s.panel);
  const tab = (id: PlayerPanel, label: string): TabItem => ({ id, label });
  return [
    ...(channelList || showing === 'channels' ? [tab('channels', t('channels'))] : []),
    ...(isChannel ? [tab('next', tv('upNext'))] : []),
    ...(series ? [tab('episodes', tv('episodes'))] : []),
    ...(movie || series ? [tab('similar', tv('similar'))] : []),
    ...(failed ? [] : [tab('sound', t('subtitlesAndAudio'))]),
    tab('more', tv('captionMore')),
  ];
}

/**
 * The full window's panel: tabs for what goes with what plays, and the chosen one's body. It stays
 * open for the next pick; Escape, its close key or a press on the picture puts it away.
 */
export function PanelSheet({ channelList }: { channelList: boolean }) {
  const { t } = useTranslation('player');
  const { t: tc } = useTranslation('common');
  const wanted = useMediaStore((s) => s.panel);
  const tabs = usePanelTabs(channelList);
  const panel = (tabs.some((x) => x.id === wanted) ? wanted : tabs[0]?.id) as PlayerPanel;
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const root = useRef<HTMLElement>(null);

  // What plays changed to something this panel says nothing about (a film after a channel): the first one it has.
  useEffect(() => {
    if (wanted && wanted !== panel) openPanel(panel);
  }, [wanted, panel]);

  // The keys go on from inside the panel: at the item it says to start on, else its chosen tab.
  // The channels find their own place (ChannelsPanel).
  useEffect(() => {
    if (panel === 'channels') return;
    const el = root.current;
    const id = requestAnimationFrame(() => {
      if (!el || el.contains(document.activeElement)) return;
      // A pointer that opened it needs no ring on an item: the panel itself takes the keys.
      const start = focusFromPointer() ? el : (el.querySelector<HTMLElement>('[data-panel-start]') ?? el.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]'));
      focusIfPlayerOwnsFocus(start);
    });
    return () => cancelAnimationFrame(id);
  }, [panel]);

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closePanel();
      return;
    }
    const move = root.current && arrowMoveIn(root.current, e.nativeEvent);
    if (!move) return;
    e.preventDefault();
    e.stopPropagation();
    move();
  };

  return (
    <QueryClientProvider client={queryClient}>
      <section ref={root} tabIndex={-1} aria-label={t('panelLabel')} onKeyDown={onKeyDown} className="flex h-full min-h-0 flex-col outline-none">
        <header className="flex items-center gap-3 px-(--cine-side) pt-2 pb-2.5">
          <Tabs
            variant="pill"
            items={tabs}
            value={panel}
            onChange={(id) => openPanel(id as PlayerPanel)}
            label={t('panelLabel')}
            panelIdPrefix={PANEL_ID}
            className="min-w-0 [&_[role=tab]]:-outline-offset-1"
          />
          <div ref={setSlot} className="flex min-w-0 flex-1 items-center justify-end gap-3" />
          <CineKey id="close-panel" label={tc('close')} icon={<X size={20} strokeWidth={2.25} aria-hidden />} onClick={closePanel} className="size-11" />
        </header>
        <HeadSlot value={slot}>
          <div {...tabPanelProps(PANEL_ID, panel)} tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">
            {panel === 'channels' && <ChannelsPanel />}
            {panel === 'next' && <NextPanel />}
            {panel === 'episodes' && <EpisodesPanel />}
            {panel === 'similar' && <SimilarPanel />}
            {panel === 'sound' && <SoundPanel />}
            {panel === 'more' && <MorePanel />}
          </div>
        </HeadSlot>
      </section>
    </QueryClientProvider>
  );
}
