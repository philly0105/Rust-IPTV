import { forwardRef, memo, type KeyboardEventHandler } from 'react';
import { useTranslation } from 'react-i18next';

import { itemKey, type ItemKey, type ParentalMode } from '@/api/types';

import { capacityOf } from '../layout';
import type { MultiviewLayout, MultiviewTile } from '../types';
import type { QuickPick } from '../quickPicks';
import { useTileLock } from '../useWallData';
import { EmptyWall, FreeSlot, type PicksProps } from './FreeSlot';
import { Tile, type TileProps } from './Tile';

type TileHandlers = Pick<
  TileProps,
  'onListen' | 'onMute' | 'onClose' | 'onReplace' | 'onSwapStart' | 'onSwapTarget' | 'onSwapCancel' | 'onUnlock' | 'onDropTile' | 'onEnlarge' | 'onWatch'
>;

export interface WallProps extends TileHandlers {
  tiles: readonly MultiviewTile[];
  layout: MultiviewLayout;
  audioKey: string | null;
  /** Every tile silent (the wall's mute, or the main player is playing). */
  silent: boolean;
  volume: number;
  /** Parental controls on and locked: tiles ask `parental.check` first (undefined = not known yet). */
  parentalActive: boolean | undefined;
  parentalMode: ParentalMode;
  /** Source ids whose tiles outnumber the account's connections. */
  overLimitSources: ReadonlySet<string>;
  /** Source ids no longer in the sources list (removed since the wall was saved). */
  missingSources: ReadonlySet<string>;
  programmes: ReadonlyMap<ItemKey, string>;
  swapFrom: string | null;
  /** The tile made large with "Make large", while it still is (its Put back undoes it). */
  enlargedKey: string | null;
  /** Recent and favorite live channels not on the wall, offered in the next free place. */
  picks: readonly QuickPick[];
  /** Accounts with every stream in use: their quick picks carry the picker's warning. */
  limitedSources: ReadonlySet<string>;
  picksLoading: boolean;
  /** Key of the quick pick being put up. */
  pendingPick: string | null;
  onAdd(slot: number): void;
  onPick(p: QuickPick, slot: number): void;
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>;
}

type LockedTileProps = Omit<TileProps, 'lock' | 'onRecheck'> & { parentalActive: boolean | undefined };

/** A tile with its parental lock asked on its own, so a new tile never holds up the others. */
const LockedTile = memo(function LockedTile({ parentalActive, ...props }: LockedTileProps) {
  const { gate, recheck } = useTileLock(props.tile, parentalActive);
  return <Tile {...props} lock={gate} onRecheck={recheck} />;
});

/**
 * The wall: the channels in the order of their places, then the next free place while there is one.
 * Where each place is and how large is wall.css; the room around it is a size container. With
 * nothing on it, it says what it is for.
 */
export const Wall = forwardRef<HTMLDivElement, WallProps>(function Wall(
  {
    tiles,
    layout,
    audioKey,
    silent,
    volume,
    parentalActive,
    parentalMode,
    overLimitSources,
    missingSources,
    programmes,
    swapFrom,
    enlargedKey,
    picks,
    limitedSources,
    picksLoading,
    pendingPick,
    onAdd,
    onPick,
    onKeyDown,
    ...handlers
  },
  ref,
) {
  const { t } = useTranslation('multiview');
  const count = tiles.length;
  const free: PicksProps = { slot: count, disabled: swapFrom !== null, picks, limitedSources, picksLoading, pending: pendingPick, onAdd, onPick };
  return (
    <div
      ref={ref}
      role="region"
      aria-label={t('wallLabel')}
      aria-describedby="multiview-wall-keys"
      data-testid="multiview-wall"
      data-layout={layout}
      onKeyDown={onKeyDown}
      className={count > 0 ? 'wall' : 'flex min-h-full w-full self-start'}
    >
      <p id="multiview-wall-keys" className="sr-only">
        {t('wallKeysHint')}
      </p>
      {tiles.map((tile, slot) => {
        const hasSound = tile.key === audioKey;
        return (
          <LockedTile
            key={tile.key}
            tile={tile}
            slot={slot}
            hasSound={hasSound}
            audible={hasSound && !silent}
            volume={volume}
            parentalActive={parentalActive}
            parentalMode={parentalMode}
            sourceMissing={missingSources.has(tile.ref.sourceId)}
            overLimit={overLimitSources.has(tile.ref.sourceId)}
            programme={programmes.get(itemKey(tile.ref))}
            swapFrom={swapFrom}
            large={layout === '1+3' && slot === 0}
            enlarged={tile.key === enlargedKey}
            {...handlers}
          />
        );
      })}
      {count === 0 ? <EmptyWall {...free} /> : count < capacityOf(layout) ? <FreeSlot {...free} /> : null}
    </div>
  );
});
