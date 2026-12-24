import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '../../cn';
import { focusFromPointer, focusIsLost } from '../../format';
import { useMediaStore } from '../../media';
import { usePlayerStore } from '../../store';
import { CineActions } from './CineActions';
import { KeyRow } from './KeyRow';
import { NextUp } from './NextUp';
import { NowPlaying } from './NowPlaying';
import { ScrubRow } from './ScrubRow';
import { TopPills } from './TopPills';

/** Room between the subtitles and the name under them, px. */
const SUBTITLE_GAP = 10;

/**
 * Tells the surface how far up the controls reach (`--cine-foot`), so subtitles, the failure and
 * the end of a film sit above them, whatever the name's length and the window's width make of it.
 */
function useFootHeight(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const foot = ref.current;
    const root = foot?.parentElement;
    if (!foot || !root) return;
    const measure = (): void => {
      const head = foot.querySelector<HTMLElement>('.cine-head');
      if (head && foot.offsetHeight > 0) root.style.setProperty('--cine-foot', `${foot.offsetHeight - head.offsetTop + SUBTITLE_GAP}px`);
    };
    measure();
    const resizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    resizes?.observe(foot);
    return () => {
      resizes?.disconnect();
      root.style.removeProperty('--cine-foot');
    };
  }, [ref]);
}

/** A panel takes the controls' place: the control that opened it with a key has the focus again once it closes. */
function usePanelFocus(ref: RefObject<HTMLElement | null>, open: boolean): void {
  const opener = useRef<string | null>(null);
  useLayoutEffect(() => {
    const foot = ref.current;
    if (open) {
      const at = document.activeElement;
      opener.current = at && foot?.contains(at) ? (at.closest('[data-ctl]')?.getAttribute('data-ctl') ?? null) : null;
      return;
    }
    const id = opener.current;
    opener.current = null;
    if (!focusIsLost()) return;
    // After a pointer it is the player itself: the next Space is play and pause, not the panel again.
    const back = id && !focusFromPointer() ? foot?.querySelector<HTMLElement>(`[data-ctl="${id}"]`) : null;
    (back ?? foot?.closest<HTMLElement>('[data-player-focus]'))?.focus({ preventScroll: true });
  }, [ref, open]);
}

export interface CinemaChromeProps {
  /** Out of sight, it keeps its place: Tab still finds it, which brings it back. */
  visible: boolean;
  /** A low window (a phone on its side): the name on one line with its actions beside it. */
  low: boolean;
  /** Over embedded mpv, whose window lies above the page: solid bands, which are cut out of it. */
  solid?: boolean;
  /** Embedded mpv's notices, on top of the block: nothing can lie over its picture. */
  notice?: ReactNode;
  /** What a key just did, in the top band, for the same reason. */
  readout?: ReactNode;
  channelList: boolean;
  /** The pointer is on a control, or has left them. */
  onHold(on: boolean): void;
  onVolumeDragChange(dragging: boolean): void;
}

/**
 * The full window's controls: the way out over the top of the picture, and one block at its foot
 * with what is on, where it is, and the keys. The block lets the pointer through to the picture
 * except on its controls.
 */
export function CinemaChrome({ visible, low, solid = false, notice, readout, channelList, onHold, onVolumeDragChange }: CinemaChromeProps) {
  const { t } = useTranslation('player');
  const foot = useRef<HTMLDivElement>(null);
  const panelOpen = useMediaStore((s) => !!s.panel);
  const failed = usePlayerStore((s) => s.status === 'error');
  const nextUp = useMediaStore((s) => !!s.upNext) && !failed;
  useFootHeight(foot);
  usePanelFocus(foot, panelOpen);
  const hold = { onPointerEnter: () => onHold(true), onPointerLeave: () => onHold(false) };
  return (
    <>
      <div className="cine-top player-chrome" data-testid="cine-top" data-shown={visible} data-mpv-reserved={solid ? '' : undefined} {...hold}>
        <TopPills />
        {readout && <span className="absolute end-(--cine-side) flex">{readout}</span>}
      </div>
      <div
        ref={foot}
        role="group"
        aria-label={t('playerControls')}
        data-player-controls=""
        data-testid="cine-foot"
        data-shown={visible}
        data-failed={failed ? '' : undefined}
        hidden={panelOpen}
        className="cine-foot player-chrome"
        {...hold}
      >
        {notice}
        <div className={cn('cine-head', low && 'cine-head-low')}>
          <NowPlaying failed={failed} oneLine={low} />
          {nextUp ? <NextUp small={low} /> : <CineActions failed={failed} channelList={channelList} />}
        </div>
        {!failed && <ScrubRow shown={visible && !panelOpen} />}
        <KeyRow failed={failed} onVolumeDragChange={onVolumeDragChange} />
      </div>
    </>
  );
}
