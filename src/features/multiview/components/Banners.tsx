import { MonitorPlay, TriangleAlert, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { plainChannelName } from '@/lib/channelName';

import { Button, cn, IconButton } from '../deps';
import { MAX_TILES } from '../layout';
import type { MultiviewTile } from '../types';
import { inUse, type SourceLoad } from '../useWallData';

/** A line about the wall: under it on the page, or on a dark plate of its own over the pictures. */
const line = (over: boolean) => cn('flex min-w-0 items-center gap-3 text-ui motion-safe:animate-fade-in max-sm:flex-wrap max-sm:gap-y-2', over && 'cine-plate rounded-xl py-2 ps-4 pe-2');

/** Identity of one over-limit situation: dismissing it hides it until the numbers change. */
export function loadKey(l: SourceLoad): string {
  return `${l.sourceId}|${l.tiles}|${l.own}|${l.max}`;
}

/** Stands for the figure while the sentence around it is translated; no name can hold it. */
const FIGURE = '\u0001';

/**
 * What the wall takes: "2 of 3 connections in use at Northwind Premium" for every account that says how
 * many it allows, amber past it. An account whose warning is up (`warned`) is left to it. With no such
 * account on the wall, how many of its places are taken.
 */
export function ConnectionFigures({ loads, warned, count }: { loads: readonly SourceLoad[]; warned: ReadonlySet<string>; count: number }) {
  const { t } = useTranslation('multiview');
  const known = loads.filter((l) => l.max > 0);
  if (known.length === 0) return <p>{t('subtitle', { n: count, max: MAX_TILES })}</p>;
  return known
    .filter((l) => !warned.has(l.sourceId))
    .map((l) => {
      const used = inUse(l);
      const over = used > l.max;
      // The name and the figure keep their own reading order inside a sentence of the other direction.
      const [before, after] = t('connectionsInUse', { figure: FIGURE, source: `\u2068${l.name || t('limitUnknownSource')}\u2069` }).split(FIGURE);
      return (
        <p key={l.sourceId} data-testid="multiview-connections" data-source-id={l.sourceId} className={cn('flex min-w-0 items-center gap-2', over && 'text-warning')}>
          {over ? <TriangleAlert aria-hidden size={18} className="shrink-0" /> : null}
          <span className="min-w-0">
            {before}
            <bdi className={cn('font-semibold tabular', !over && 'text-fg')}>{t('connectionsFigure', { used, max: l.max })}</bdi>
            {after}
          </span>
        </p>
      );
    });
}

/**
 * Accounts whose streams in use (tiles that open a stream, plus this app's recordings and
 * main player) outnumber their connections. Providers refuse (or cut) streams past the
 * limit, so tiles of that account may fail; the line says which account and by how much.
 * Dismissed per situation (the page keeps which, `loadKey`): adding another tile of that
 * account, or a recording starting on it, shows it again. The fix is nearly always closing one of
 * the account's tiles, so the line offers to close its last one (with Undo, like any close).
 */
export function LimitBanners({
  shown,
  over = false,
  lastTileOf,
  onCloseTile,
  onDismiss,
}: {
  shown: readonly SourceLoad[];
  /** Drawn over the pictures. */
  over?: boolean;
  /** The account's last tile on the wall, which the line offers to close. */
  lastTileOf(sourceId: string): MultiviewTile | undefined;
  onCloseTile(key: string): void;
  onDismiss(l: SourceLoad): void;
}) {
  const { t } = useTranslation('multiview');
  return shown.map((l) => {
    const last = lastTileOf(l.sourceId);
    return (
      <div key={l.sourceId} data-testid="multiview-limit-banner" data-source-id={l.sourceId} className={cn(line(over), 'text-warning')}>
        <TriangleAlert aria-hidden size={20} className="shrink-0" />
        <p className="min-w-0 flex-1 basis-56 font-medium text-pretty">
          {t('limitBody', { count: l.max, tiles: l.tiles, source: l.name || t('limitUnknownSource') })}
          {l.own > 0 ? ` ${t('limitOwn')}` : null}
        </p>
        <span className="flex max-w-full shrink-0 items-center gap-1 max-sm:ms-auto">
          {last ? (
            <Button size="sm" className="max-w-64 min-w-0 shrink" onClick={() => onCloseTile(last.key)} data-testid="multiview-limit-close">
              <span className="min-w-0 truncate">{t('closeLabel', { name: plainChannelName(last.title, false) })}</span>
            </Button>
          ) : null}
          <IconButton size="sm" label={t('limitDismiss')} icon={<X aria-hidden size={16} />} onClick={() => onDismiss(l)} />
        </span>
      </div>
    );
  });
}

/** The main player started something while the wall is up: the wall keeps quiet until it stops. */
export function MainPlayingBanner({ over = false, onStop }: { over?: boolean; onStop(): void }) {
  const { t } = useTranslation('multiview');
  return (
    <div data-testid="multiview-main-playing" className={line(over)}>
      <MonitorPlay aria-hidden size={20} className="shrink-0 text-fg" />
      <p className="min-w-0 flex-1 basis-56 text-pretty text-fg-muted">
        <b className="font-semibold text-fg">{t('mainPlayingTitle')}</b> {t('mainPlaying')}
      </p>
      <Button size="sm" className="max-sm:ms-auto" onClick={onStop}>
        {t('stopMain')}
      </Button>
    </div>
  );
}
