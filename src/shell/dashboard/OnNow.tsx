/** Home's "On now": three lines of small tiles, so one look says what two dozen channels air. */

import { CalendarRange, Trophy } from 'lucide-react';
import { memo, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { itemKey } from '@/api/types';
import { ChannelName } from '@/features/live/components/ChannelLogo';
import { useDisplayPrefs } from '@/features/live/hooks/useDisplayPrefs';
import { useLongPress } from '@/features/live/hooks/useLongPress';
import { plainChannelName } from '@/lib/channelName';
import { timeLeftText } from '@/lib/timeLeft';
import { SectionHeader, Skeleton, buttonClass, cn, useUiScale } from '@/ui';

import { NowTile } from '../NowTile';
import { usePlayingChannel } from '../playing';
import { buttonMenuAnchor, CardMenuButton, hoverName, joinList, menuHandlers, useChannelMenu } from './cards';
import { useKeepFocus } from './keepFocus';
import { ON_NOW_LIMIT, ON_NOW_LINES, onNowColumns, type OnNowItem } from './onAir';
import type { PlayFn } from './play';
import { readRailCount, readRailEmpty, writeRailCount, writeRailEmpty } from './railEmpty';

/** Under each other on a phone. */
const ON_NOW_PHONE = 6;
/** The root's font size at 100 % UI scale. */
const ROOT_PX = 15;

/** `--page-gutter` (tokens.css), in px. */
const gutterPx = (width: number, rem: number) => Math.min(Math.max(2 * rem, width * 0.045), 7 * rem);

function onResize(changed: () => void): () => void {
  window.addEventListener('resize', changed);
  return () => window.removeEventListener('resize', changed);
}

/** How many tiles stand side by side in this window, and how many there are in all. */
export function useOnNowSize(phone: boolean): { columns: number; limit: number } {
  const rem = ROOT_PX * useUiScale();
  const columns = useSyncExternalStore(onResize, () => (phone ? 1 : onNowColumns(window.innerWidth, gutterPx(window.innerWidth, rem), rem)));
  return { columns, limit: phone ? ON_NOW_PHONE : Math.min(ON_NOW_LIMIT, columns * ON_NOW_LINES) };
}

/** How many tiles hold their place while they load: last time's number when that was fewer than fit, so nothing under them moves up. */
export function onNowPlaceholders(limit: number): number {
  return Math.min(limit, readRailCount('on-now') ?? limit);
}

/** The pictures line up with the page's edge: a tile's own padding stands outside it. */
const GRID = 'grid gap-x-3 gap-y-1.5 px-[calc(var(--page-gutter)-0.5rem)]';

function Tile({ item, tabIndex, playing, sourceName, play }: { item: OnNowItem; tabIndex: number; playing: boolean; sourceName: string | undefined; play: PlayFn }) {
  const { t, i18n } = useTranslation('shell');
  const { stripCountryPrefix: strip } = useDisplayPrefs();
  const { ref, name, logoUrl, channel, programme, progress } = item;
  const watch = () => play({ ref, title: name, posterUrl: logoUrl });
  const menu = useChannelMenu(channel, watch, programme.title);
  const longPress = useLongPress((x, y) => menu?.({ x, y }));
  const left = item.left === undefined ? undefined : timeLeftText(item.left, t, i18n.language);
  const label = plainChannelName(name, strip);
  return (
    <div className="group/wide relative min-w-0">
      <NowTile
        title={programme.title}
        line={<ChannelName name={name} strip={strip} title={hoverName(name, sourceName)} className="min-w-0 truncate text-match-parent" />}
        left={left}
        progress={progress}
        current={playing}
        still={programme.icon}
        name={name}
        logo={logoUrl}
        number={channel.number}
        sourceId={ref.sourceId}
        tabIndex={tabIndex}
        onClick={watch}
        {...menuHandlers<HTMLButtonElement>(menu)}
        {...(menu ? longPress : {})}
        aria-label={joinList([t('playTitle', { title: label }), programme.title, left, sourceName], i18n.language)}
        // A finger has no hover: there the menu's button has a place of its own at the end.
        className="[@media(hover:none)]:pe-11"
      />
      {menu && (
        <CardMenuButton
          label={t('moreActionsFor', { title: label })}
          tabIndex={tabIndex}
          onOpen={(el) => menu(buttonMenuAnchor(el))}
          className="top-3 start-[4.875rem] end-auto [@media(hover:none)]:start-auto [@media(hover:none)]:end-2 [@media(hover:none)]:top-1/2 [@media(hover:none)]:-translate-y-1/2 [@media(hover:none)]:bg-transparent [@media(hover:none)]:text-fg-muted"
        />
      )}
    </div>
  );
}

function TileSkeleton() {
  return (
    <div className="grid grid-cols-[6.75rem_minmax(0,1fr)] items-center gap-3.5 p-2">
      <Skeleton className="aspect-video h-auto w-full rounded-[0.6875rem]" />
      <span className="grid gap-2.5 pe-2">
        <Skeleton className="h-3.5 w-3/5" />
        <Skeleton className="h-3 w-4/5 opacity-70" />
      </span>
    </div>
  );
}

export interface OnNowProps {
  /** Undefined while the lists it reads, or the guide, have not answered. */
  items: readonly OnNowItem[] | undefined;
  /** All of them answered: with one that failed, nothing here does not mean that nothing is on. */
  loaded: boolean;
  columns: number;
  limit: number;
  /** The source's name, when there are several. */
  sourceName(sourceId: string): string | undefined;
  play: PlayFn;
}

/**
 * What is on air, the user's own channels first, each a press away, with the ways into Game Day and the
 * guide in its heading. One Tab stop, which the arrow keys move from tile to tile (shell/arrowFlow.ts).
 */
export const OnNow = memo(function OnNow({ items, loaded, columns, limit, sourceName, play }: OnNowProps) {
  const { t } = useTranslation('shell');
  const playing = usePlayingChannel();
  const [stop, setStop] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  // A tile that goes (its programme ended, or its menu took the channel to another row) hands its focus to
  // the one that took its place, or the one before it when it was the last.
  const keepFocus = useKeepFocus((_, at) => {
    const tiles = list.current?.querySelectorAll<HTMLElement>('[data-now-tile]') ?? [];
    return tiles[Math.min(Math.max(at, 0), tiles.length - 1)];
  });
  // A guide with nothing in it last time: no placeholder that would only collapse again.
  const [wasEmpty] = useState(() => readRailEmpty('on-now'));
  const count = items?.length ?? 0;
  useEffect(() => {
    if (count > 0) writeRailEmpty('on-now', false);
    else if (items && loaded) writeRailEmpty('on-now', true);
    // As many as fit: there may be more, and a larger window shows them.
    if (items && loaded) writeRailCount('on-now', count < limit ? count : undefined);
  }, [items, loaded, count, limit]);
  if (count === 0 && (items || wasEmpty)) return null;
  const quiet = cn(buttonClass('ghost', 'sm'), 'text-fg-muted hover:text-fg');
  const style = { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` };
  return (
    <section aria-labelledby="home-on-now" data-dash-grid="" data-skip-target="" data-testid="dashboard-rail-on-now" className="flex flex-col gap-2.5">
      <SectionHeader
        id="home-on-now"
        title={t('railOnNow')}
        className="px-(--page-gutter)"
        action={
          <>
            <Link to="/sports" className={quiet}>
              <Trophy aria-hidden size={16} />
              {t('sports:title')}
            </Link>
            <Link to="/epg" className={quiet}>
              <CalendarRange aria-hidden size={16} />
              {t('tabGuide')}
            </Link>
          </>
        }
      />
      {items && count > 0 ? (
        <ul
          ref={list}
          aria-labelledby="home-on-now"
          onFocus={(e) => {
            keepFocus.onFocus(e);
            setStop([...e.currentTarget.children].findIndex((tile) => tile.contains(e.target)));
          }}
          onBlur={keepFocus.onBlur}
          className={GRID}
          style={style}
        >
          {items.map((item, i) => {
            const key = itemKey(item.ref);
            return (
              <li key={key} className="min-w-0">
                <Tile item={item} tabIndex={i === Math.min(stop, count - 1) ? 0 : -1} playing={key === playing} sourceName={sourceName(item.ref.sourceId)} play={play} />
              </li>
            );
          })}
        </ul>
      ) : (
        <div className={GRID} style={style} role="status" aria-busy="true" aria-label={t('loadingRail', { title: t('railOnNow') })}>
          {Array.from({ length: onNowPlaceholders(limit) }, (_, i) => (
            <TileSkeleton key={i} />
          ))}
        </div>
      )}
    </section>
  );
});
