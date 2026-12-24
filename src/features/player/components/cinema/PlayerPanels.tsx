import { useEffect, useRef } from 'react';

import { setHistoryOpen, useHistoryStore } from '../../history';
import { useMediaStore } from '../../media';
import { closePanel, openPanel } from '../../panel';
import { canZap, usePlayerStore } from '../../store';
import { NumberEntry, PanelSheet } from '../lazyParts';

/** A pointer resting at the window's edge for this long opens the channels. */
const EDGE_DWELL_MS = 160;
/** ...and they go again when it does not follow them down, or once it has left them. */
const EDGE_UNUSED_MS = 2500;
const EDGE_LEFT_MS = 420;
/** Requests for a menu (Shift+C, "Other sources") older than this are for one that is gone. */
const REQUEST_MS = 1000;

/**
 * The panels under the picture, and the ways to them that are not on the controls: the window's
 * start edge for the channels, the keys and buttons that ask for one menu by name, and a channel's
 * number.
 */
export function PlayerPanels({ channelList }: { channelList: boolean }) {
  const open = useMediaStore((s) => s.panel !== null);
  const wantsSubtitles = useMediaStore((s) => s.subtitleMenuAt);
  const wantsSources = useMediaStore((s) => s.sourcesMenuAt);
  const wantsHistory = useHistoryStore((s) => s.open);
  const isLive = usePlayerStore((s) => !!s.source?.isLive);
  const zaps = usePlayerStore(canZap);
  const dwell = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Runs out while the pointer is away from channels that the edge opened; null for ones that were asked for. */
  const away = useRef<ReturnType<typeof setTimeout> | null>(null);
  const byEdge = useRef(false);

  useEffect(() => {
    if (wantsSubtitles === undefined) return;
    useMediaStore.setState({ subtitleMenuAt: undefined });
    if (Date.now() - wantsSubtitles < REQUEST_MS) openPanel('sound');
  }, [wantsSubtitles]);
  useEffect(() => {
    if (wantsSources === undefined) return;
    useMediaStore.setState({ sourcesMenuAt: undefined });
    if (Date.now() - wantsSources < REQUEST_MS) openPanel('more');
  }, [wantsSources]);
  // The channels watched before are a view of the channels here; `open` is what the panel reads to start on it.
  useEffect(() => {
    if (!wantsHistory) return;
    if (channelList || isLive) openPanel('channels');
    else setHistoryOpen(false);
  }, [wantsHistory, channelList, isLive]);

  // In full screen the browser keeps Escape for itself and would leave it with the panel: while one is
  // open the key is the page's, where the browser lets it be.
  const fullscreen = usePlayerStore((s) => s.isFullscreen);
  useEffect(() => {
    if (!open || !fullscreen) return;
    const { keyboard } = navigator as Navigator & { keyboard?: { lock?(codes: string[]): Promise<void>; unlock?(): void } };
    void keyboard?.lock?.(['Escape']).catch(() => undefined);
    return () => keyboard?.unlock?.();
  }, [open, fullscreen]);

  const stopWaiting = (): void => {
    if (away.current) clearTimeout(away.current);
    away.current = null;
  };
  const closeIn = (ms: number): void => {
    stopWaiting();
    away.current = setTimeout(closePanel, ms);
  };
  // Once a panel has gone, not while none has come yet: Shift+B in the strip asks for one before this is there.
  useEffect(() => {
    if (!open) return;
    return () => {
      byEdge.current = false;
      stopWaiting();
      setHistoryOpen(false);
    };
  }, [open]);
  // Leaving the full window leaves its panel too.
  useEffect(
    () => () => {
      if (dwell.current) clearTimeout(dwell.current);
      if (away.current) clearTimeout(away.current);
      closePanel();
      setHistoryOpen(false);
    },
    [],
  );

  const stopDwelling = (): void => {
    if (dwell.current) clearTimeout(dwell.current);
    dwell.current = null;
  };
  const openByEdge = (): void => {
    dwell.current = null;
    byEdge.current = true;
    openPanel('channels');
    closeIn(EDGE_UNUSED_MS);
  };

  return (
    <>
      {zaps && <NumberEntry />}
      {channelList && !open && (
        <div
          aria-hidden
          data-testid="channel-edge"
          className="absolute inset-y-0 start-0 z-30 w-3"
          // A move, not an enter: the full window coming up under a resting pointer sends an enter too.
          onPointerMove={(e) => {
            if (e.pointerType !== 'touch') dwell.current ??= setTimeout(openByEdge, EDGE_DWELL_MS);
          }}
          onPointerLeave={stopDwelling}
          onClick={(e) => {
            e.stopPropagation();
            stopDwelling();
            openPanel('channels');
          }}
        />
      )}
      {open && (
        <div
          className="cine-panel player-chrome"
          data-mpv-reserved=""
          data-testid="player-panel"
          onPointerEnter={stopWaiting}
          onPointerLeave={() => {
            if (byEdge.current) closeIn(EDGE_LEFT_MS);
          }}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <PanelSheet channelList={channelList} />
        </div>
      )}
    </>
  );
}
