import {
  ArrowLeftRight,
  CircleSlash,
  Ellipsis,
  LayoutPanelLeft,
  LoaderCircle,
  Lock,
  LockOpen,
  MonitorPlay,
  Replace,
  RotateCw,
  ShieldAlert,
  TriangleAlert,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { memo, useState, type DragEvent, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { ParentalMode } from '@/api/types';
import { ChannelLogo, ChannelName } from '@/features/live/components/ChannelLogo';
import { useDisplayPrefs } from '@/features/live/hooks/useDisplayPrefs';
import { glassButton } from '@/features/player/components/glassButton';
import { plainChannelName } from '@/lib/channelName';
import { Ident } from '@/shell/Ident';

import { cn, Kbd, Menu, Tooltip, type MenuItem } from '../deps';
import { classifyTileFault, retriesWhenOnline, tileFaultCopy } from '../errors';
import type { MultiviewTile } from '../types';
import { useRetryWhenOnline } from '../useRetryWhenOnline';
import { TILE_START_STAGGER_MS, useTilePlayback } from '../useTilePlayback';
import type { LockGate } from '../useWallData';

/** Drag payload type: a tile key, only meaningful inside this wall. */
export const TILE_DRAG_TYPE = 'application/x-tsrust-multiview-tile';

export interface TileProps {
  tile: MultiviewTile;
  /** 0-based slot; the number shown (and its key) is slot + 1. */
  slot: number;
  /** This tile holds the wall's sound (the tally). */
  hasSound: boolean;
  /** Sound actually plays: it holds the sound, the wall is not muted, the main player is quiet. */
  audible: boolean;
  volume: number;
  lock: LockGate;
  /** How a locked tile unlocks (copy only). */
  parentalMode: ParentalMode;
  /** The tile's source is gone (removed since the wall was saved). */
  sourceMissing: boolean;
  /** The tile's account has more tiles on the wall than connections. */
  overLimit: boolean;
  /** Programme on air now (guide data). */
  programme?: string | undefined;
  /** Key of the tile being moved, while the wall is in swap mode. */
  swapFrom: string | null;
  /** It has the large place of "One large". */
  large: boolean;
  /** This tile was made the large one ("Make large"): its tool puts it back instead. */
  enlarged: boolean;
  onListen(key: string): void;
  /** The wall's mute: the tile with the sound turns it off and on where it says "Sound on". */
  onMute(): void;
  onClose(key: string): void;
  onReplace(key: string): void;
  onSwapStart(key: string): void;
  onSwapTarget(key: string): void;
  onSwapCancel(): void;
  onUnlock(tile: MultiviewTile): void;
  onRecheck(): void;
  onDropTile(from: string, to: string): void;
  /** Make this tile the large one (1+3, slot 1), or put it back where it was. */
  onEnlarge(key: string): void;
  /** Watch this tile's channel in the main player (Live TV), which closes the wall. */
  onWatch(key: string): void;
}

/** A small spinner; its rotation is decoration, so it stops under reduced motion. */
function Spinner() {
  return <LoaderCircle aria-hidden size={16} className="shrink-0 motion-safe:animate-spin" />;
}

/** Near the top edge of the tile, and clear of the wall's own controls while they lie over it (wall.css). */
const TOP = 'top-[var(--clear,0.5rem)] @[24rem]/tile:top-[var(--clear,0.75rem)]';

/** What the tile is doing, on a dark pill at its top. */
const STATUS = 'cine-plate flex h-9 items-center gap-2 rounded-control px-3.5 text-sm font-semibold text-fg';

/** On a touch screen a tile's keys keep the 44 px floor as a see-through band around 36 px, so a phone's small tiles keep their picture. */
const TOUCH_BAND = "relative pointer-coarse:min-h-0 pointer-coarse:before:absolute pointer-coarse:before:-inset-1 pointer-coarse:before:content-['']";

/** What can be done about a tile that does not play. `icon` stands for the words on the smallest tiles. */
interface PanelAction {
  label: string;
  icon: ReactNode;
  onClick(): void;
  testId?: string;
}

/**
 * Why a tile is not playing and what can be done about it, over the tile itself: icon, headline, one
 * line of help, actions.
 *
 * Every slot is 16:9, so the tile's width also sets its height, and this grows with the width. Under
 * 14rem (a phone's small tiles) the headline stands in the top corner and the first action is a round
 * key in the bottom one, where the sound's would be. From there it is in the middle, above the tile's
 * foot: the icon beside the headline, from 17rem the second action (it is in the tile's menu as well),
 * from 20rem the icon above the headline, and from 26rem the help too.
 */
function TilePanel({
  icon,
  title,
  hint,
  action,
  second,
  testId,
  role,
  errorClass,
}: {
  icon: ReactNode;
  title: string;
  hint: string;
  action: PanelAction;
  second?: Omit<PanelAction, 'icon'>;
  testId: string;
  role?: 'alert';
  errorClass?: string;
}) {
  return (
    <div role={role} data-testid={testId} data-error-class={errorClass} className="flex max-w-96 flex-col items-center gap-2 text-center motion-safe:animate-fade-in">
      {/* Clear of the tile's own tools in the corner. */}
      <div
        data-testid="multiview-panel-head"
        className={cn(
          'flex items-center justify-center gap-2 px-9 @[20rem]/tile:flex-col',
          '@max-[14rem]/tile:absolute @max-[14rem]/tile:start-2.5 @max-[14rem]/tile:end-12 @max-[14rem]/tile:top-2.5 @max-[14rem]/tile:z-20 @max-[14rem]/tile:justify-start @max-[14rem]/tile:px-0 @max-[14rem]/tile:text-start',
        )}
      >
        <span className="flex shrink-0 text-fg-muted @max-[14rem]/tile:hidden">{icon}</span>
        <p className="line-clamp-2 text-sm font-semibold text-balance text-fg wrap-anywhere @max-[14rem]/tile:text-caption @[26rem]/tile:text-body">{title}</p>
      </div>
      <p className="hidden text-sm text-pretty text-fg-muted @[26rem]/tile:block">{hint}</p>
      <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-1.5 @max-[14rem]/tile:absolute @max-[14rem]/tile:end-2 @max-[14rem]/tile:bottom-2 @max-[14rem]/tile:z-20 @[26rem]/tile:mt-1">
        <button
          type="button"
          data-testid={action.testId}
          onClick={action.onClick}
          className={cn(glassButton('primary', 'xs'), TOUCH_BAND, 'pointer-coarse:h-9 @max-[14rem]/tile:size-9 @max-[14rem]/tile:px-0')}
        >
          {action.icon}
          <span className="@max-[14rem]/tile:sr-only">{action.label}</span>
        </button>
        {second ? (
          <button type="button" data-testid={second.testId} onClick={second.onClick} className={cn(PANEL_SECONDARY, '@max-[17rem]/tile:hidden')}>
            {second.label}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** The dark pill of a panel: its second action, and Cancel while a tile moves. */
const PANEL_SECONDARY = cn(glassButton('secondary', 'xs'), TOUCH_BAND, 'pointer-coarse:h-9');

/** Tools at the top of a tile: round dark keys. */
const TOOL = cn(glassButton('secondary', 'sm'), TOUCH_BAND, 'w-9 px-0');

/** Keys of their own on a tile wide enough and under a mouse: Close first, then the others. Everywhere all of them are in the menu. */
const TOOL_WIDE = 'hidden [@media(hover:hover)]:@[14rem]/tile:inline-flex';
const TOOL_WIDER = 'hidden [@media(hover:hover)]:@[20rem]/tile:inline-flex';

/**
 * Where there is hover the tools are unseen until the pointer or the focus comes to the tile, or
 * their menu is open. Without hover they are always there.
 */
const TOOLS_SHOW =
  '[@media(hover:hover)]:opacity-0 group-hover/tile:opacity-100 group-focus-within/tile:opacity-100 has-[[aria-expanded=true]]:opacity-100 ' +
  'motion-safe:transition-opacity motion-safe:duration-(--duration-fast)';

/** A wall in full screen (or on a short window) that nobody touches keeps its names and its frame, and puts the keys away. */
const IDLE_AWAY = 'in-data-idle:pointer-events-none! in-data-idle:opacity-0!';

/**
 * One channel on the wall: its own <video> and engine (useTilePlayback), and what a viewer needs on
 * it. Its foot names the channel and what is on, with a key that says "Sound on" or "Listen"; the
 * tile with the sound has a white frame. The tools sit at the top and show on hover and focus
 * (always on touch screens).
 *
 * The whole tile is a button that gives it the sound (`data-tile-main`), drawn under the
 * chrome so the tool buttons are its siblings, never nested controls.
 */
export const Tile = memo(function Tile({
  tile,
  slot,
  hasSound,
  audible,
  volume,
  lock,
  parentalMode,
  sourceMissing,
  overLimit,
  programme,
  swapFrom,
  large,
  enlarged,
  onListen,
  onMute,
  onClose,
  onReplace,
  onSwapStart,
  onSwapTarget,
  onSwapCancel,
  onUnlock,
  onRecheck,
  onDropTile,
  onEnlarge,
  onWatch,
}: TileProps) {
  const { t } = useTranslation(['multiview', 'common', 'player']);
  const blocked = lock !== 'open' || sourceMissing;
  const playback = useTilePlayback(tile, { audible, volume, locked: blocked, startDelayMs: slot * TILE_START_STAGGER_MS });
  const { phase, fault, buffering, soundBlocked, videoRef, retry, unblockSound } = playback;
  const [dropTarget, setDropTarget] = useState(false);
  const number = slot + 1;
  const name = tile.title;
  const { stripCountryPrefix } = useDisplayPrefs();
  // Heard and written as toasts word it: "ESPN HD (US)", not the provider's "US| ESPN HD" (w-a11y-03).
  const spoken = plainChannelName(name, stripCountryPrefix);
  const errorClass = !blocked && phase === 'error' && fault ? classifyTileFault(fault, overLimit) : null;
  useRetryWhenOnline(errorClass !== null && retriesWhenOnline(errorClass), retry);

  const swapping = swapFrom !== null;
  const isSwapSource = swapFrom === tile.key;
  const isSwapTarget = swapping && !isSwapSource;

  const listen = () => {
    // The click is a gesture: sound the browser held back may start now.
    unblockSound();
    onListen(tile.key);
  };

  const onMainClick = (e: MouseEvent<HTMLButtonElement>) => {
    if (isSwapTarget) {
      onSwapTarget(tile.key);
      return;
    }
    if (isSwapSource) {
      onSwapCancel();
      return;
    }
    listen();
    e.currentTarget.focus();
  };

  const onDragStart = (e: DragEvent<HTMLDivElement>) => {
    e.dataTransfer.setData(TILE_DRAG_TYPE, tile.key);
    e.dataTransfer.effectAllowed = 'move';
  };
  const accepts = (e: DragEvent) => e.dataTransfer.types.includes(TILE_DRAG_TYPE);
  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!accepts(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (!dropTarget) setDropTarget(true);
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    setDropTarget(false);
    if (!accepts(e)) return;
    e.preventDefault();
    const from = e.dataTransfer.getData(TILE_DRAG_TYPE);
    if (from && from !== tile.key) onDropTile(from, tile.key);
  };

  const soundLabel = hasSound ? t('hasSound', { name: spoken }) : t('listen', { name: spoken });
  const mainLabel = isSwapTarget ? t('swapHereLabel', { name: spoken, slot: number }) : isSwapSource ? t('swapCancel') : soundLabel;
  // "Make large" does nothing for the one that is large already, unless it is there to be put back.
  const canEnlarge = !large || enlarged;
  const enlargeLabel = enlarged ? t('restoreLabel', { name: spoken }) : t('enlargeLabel', { name: spoken });

  // What keeps the tile from playing, and what can be done about it.
  let panel: ReactNode = null;
  // What it is doing meanwhile.
  let status: { text: string; testId?: string } | null = null;
  const again = { label: t('common:retry'), icon: <RotateCw aria-hidden /> };
  const change = { label: t('replace'), icon: <Replace aria-hidden />, onClick: () => onReplace(tile.key) };
  const remove = { label: t('common:close'), onClick: () => onClose(tile.key) };
  if (sourceMissing) {
    panel = (
      <TilePanel
        testId="multiview-tile-missing"
        role="alert"
        icon={<CircleSlash aria-hidden size={20} />}
        title={t('sourceMissingTitle')}
        hint={t('sourceMissing')}
        action={change}
        second={remove}
      />
    );
  } else if (lock === 'locked') {
    panel = (
      <TilePanel
        testId="multiview-tile-locked"
        icon={<Lock aria-hidden size={20} />}
        title={t(parentalMode === 'hide' ? 'hiddenTitle' : 'lockedTitle')}
        hint={t(parentalMode === 'hide' ? 'hiddenBody' : 'lockedBody')}
        action={{ label: t('unlock'), icon: <LockOpen aria-hidden />, onClick: () => onUnlock(tile) }}
        second={remove}
      />
    );
  } else if (lock === 'error') {
    panel = (
      <TilePanel
        testId="multiview-tile-lock-error"
        role="alert"
        icon={<ShieldAlert aria-hidden size={20} />}
        title={t('lockCheckFailedTitle')}
        hint={t('lockCheckFailed')}
        action={{ ...again, onClick: onRecheck }}
      />
    );
  } else if (lock === 'pending') {
    status = { text: t('checkingLock') };
  } else if (errorClass) {
    const copy = tileFaultCopy(errorClass);
    panel = (
      <TilePanel
        testId="multiview-tile-error"
        role="alert"
        errorClass={errorClass}
        icon={<TriangleAlert aria-hidden size={20} className="text-warning" />}
        title={t(copy.title)}
        hint={t(copy.hint)}
        action={{ ...again, onClick: retry, testId: 'multiview-tile-retry' }}
        second={change}
      />
    );
  } else if (phase === 'resolving' || phase === 'loading') {
    status = { text: t('tuning'), testId: 'multiview-tile-tuning' };
  } else if (buffering) {
    status = { text: t('buffering') };
  }

  const items: MenuItem[] = [
    // The tile being heard says so: giving it the sound again would do nothing. On a muted
    // wall the tile with sound still offers it, since choosing it unmutes the wall.
    {
      id: 'listen',
      label: audible ? t('hasSoundShort') : t('listenShort'),
      icon: <Volume2 aria-hidden size={16} />,
      hint: <Kbd combo={String(number)} size="sm" />,
      disabled: audible,
      onSelect: listen,
    },
    ...(canEnlarge
      ? [
          {
            id: 'enlarge',
            label: enlarged ? t('restoreShort') : t('enlargeShort'),
            icon: <LayoutPanelLeft aria-hidden size={16} className="rtl:-scale-x-100" />,
            hint: <Kbd combo="z" size="sm" />,
            onSelect: () => onEnlarge(tile.key),
          },
        ]
      : []),
    { id: 'swap', label: t('swapShort'), icon: <ArrowLeftRight aria-hidden size={16} />, hint: <Kbd combo="s" size="sm" />, onSelect: () => onSwapStart(tile.key) },
    { id: 'replace', label: t('replace'), icon: <Replace aria-hidden size={16} />, hint: <Kbd combo="r" size="sm" />, onSelect: () => onReplace(tile.key) },
    { id: 'watch', label: t('watchShort'), icon: <MonitorPlay aria-hidden size={16} />, onSelect: () => onWatch(tile.key) },
    { id: 'close', label: t('common:close'), icon: <X aria-hidden size={16} />, hint: <Kbd combo="delete" size="sm" />, onSelect: () => onClose(tile.key) },
  ];

  // Nothing known to be on: the channel's number says more than a gap.
  const onNow = programme ?? (tile.number !== undefined ? t('player:channelNumber', { number: tile.number }) : null);

  return (
    <div
      role="group"
      aria-label={t('tileLabel', { slot: number, name: spoken })}
      data-testid="multiview-tile"
      data-tile-key={tile.key}
      data-slot={number}
      data-phase={blocked ? 'blocked' : phase}
      data-sound={hasSound ? 'true' : 'false'}
      draggable={!swapping}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={() => setDropTarget(false)}
      onDragEnd={() => setDropTarget(false)}
      onDrop={onDrop}
      className="group/tile @container/tile relative isolate rounded-lg text-fg"
    >
      <div className="absolute inset-0 overflow-hidden rounded-[inherit] bg-black">
        <video
          ref={videoRef}
          muted
          playsInline
          disablePictureInPicture
          disableRemotePlayback
          aria-hidden
          tabIndex={-1}
          data-testid="multiview-video"
          className="pointer-events-none absolute inset-0 size-full object-contain"
        />
        {/* Until there is a picture, the channel's own card. Under a panel only its colour, and darker. */}
        {blocked || phase !== 'playing' ? (
          <Ident name={name} logo={tile.logo} number={tile.number} sourceId={tile.ref.sourceId} bare={panel !== null} className={panel ? 'brightness-60' : undefined} />
        ) : null}
      </div>

      {/* The tile itself: click or Enter gives it the sound; in swap mode it is the target. */}
      <button
        type="button"
        data-tile-main=""
        data-slot-focus={slot}
        data-testid="multiview-tile-main"
        aria-pressed={swapping ? undefined : hasSound}
        aria-label={mainLabel}
        aria-keyshortcuts={String(number)}
        onClick={onMainClick}
        // A double click makes the tile the large one (or puts it back), as Z does.
        onDoubleClick={() => {
          if (!swapping) onEnlarge(tile.key);
        }}
        className="peer/main absolute inset-0 cursor-pointer rounded-[inherit] outline-none focus-visible:shadow-none"
      />

      {/* The panel stands in the room above the foot, so the names never cover its buttons. On the
          smallest tiles it has no room of its own and takes the tile's corners. */}
      {panel ? (
        <div
          data-testid="multiview-tile-centre"
          className="pointer-events-none absolute inset-x-0 top-0 bottom-10 z-20 flex items-center justify-center px-2 pt-2 @max-[14rem]/tile:static @max-[14rem]/tile:p-0 @[24rem]/tile:bottom-16"
        >
          {panel}
        </div>
      ) : null}
      {status ? (
        <div role="status" data-testid={status.testId} className={cn(STATUS, TOP, 'pointer-events-none absolute start-2 z-10 @max-[12rem]/tile:px-2.5 @[24rem]/tile:start-3')}>
          <Spinner />
          <span className="@max-[12rem]/tile:sr-only">{status.text}</span>
        </div>
      ) : null}

      {/* The browser held back sound until the first click or key on the page. */}
      {soundBlocked && phase === 'playing' && !blocked ? (
        <button type="button" onClick={listen} className={cn(glassButton('primary', 'sm'), 'absolute inset-x-0 top-1/2 z-20 mx-auto w-max -translate-y-1/2')}>
          <VolumeX aria-hidden />
          {t('soundBlocked')}
        </button>
      ) : null}

      {/* The foot: the channel and what is on, over a shade that is as high as they are. */}
      <div
        className={cn(
          'pointer-events-none absolute inset-x-0 bottom-0 z-10 flex items-end gap-2 rounded-b-lg ps-3 pe-2 pt-10 pb-2 @max-[14rem]/tile:pt-4 @[24rem]/tile:items-center @[24rem]/tile:gap-3 @[24rem]/tile:px-4 @[24rem]/tile:pt-14 @[24rem]/tile:pb-4',
          'bg-[linear-gradient(to_top,rgb(0_0_0/0.82),rgb(0_0_0/0.6)_55%,transparent)]',
          panel !== null && '@max-[14rem]/tile:pe-13',
        )}
      >
        <ChannelLogo src={tile.logo} name={name} size={38} sourceId={tile.ref.sourceId} className="hidden rounded-[26%] @[24rem]/tile:inline-flex" />
        <div data-testid="multiview-tile-strip" className="flex min-w-0 flex-1 flex-col py-0.5 leading-tight">
          {/* A tile put up from a Sports card leads with the game ("Chargers at Ravens"), since event
              channels are often named only "NFL 02"; the channel goes on the second line. */}
          {tile.caption ? (
            <span dir="auto" title={tile.caption} data-testid="multiview-tile-caption" className="truncate text-match-parent text-sm font-semibold @[24rem]/tile:text-body">
              {tile.caption}
            </span>
          ) : null}
          {/* Drawn as Live TV draws it, "ESPN HD US": the place's tag after the name, quiet. The
              tooltip keeps the provider's name. */}
          <ChannelName
            name={name}
            strip={stripCountryPrefix}
            title={name}
            className={cn(
              'min-w-0 truncate text-match-parent',
              tile.caption ? 'text-caption text-white/86 @max-[14rem]/tile:hidden @[24rem]/tile:text-sm' : 'text-sm font-semibold @[24rem]/tile:text-body',
            )}
            tagClassName="text-white/70"
          />
          {onNow && !tile.caption ? (
            <span
              dir="auto"
              className={cn('line-clamp-2 text-match-parent text-caption text-white/86 @max-[14rem]/tile:hidden @[24rem]/tile:line-clamp-1 @[24rem]/tile:text-sm', panel !== null && '@max-[24rem]/tile:hidden')}
            >
              {onNow}
            </span>
          ) : null}
        </div>
        {/* The sound, on every tile that plays. A tile too narrow for the word has the sign alone. */}
        {panel ? null : (
          <Tooltip content={soundLabel} shortcut={String(number)} tone="glass" describe={false}>
            <button
              type="button"
              data-testid="multiview-tile-listen"
              aria-pressed={audible}
              onClick={audible ? onMute : listen}
              className={cn(
                glassButton('secondary', 'sm'),
                'pointer-events-auto w-9 px-0 aria-pressed:on-pale aria-pressed:hover:halo @[14rem]/tile:w-auto @[14rem]/tile:px-3 @[24rem]/tile:h-11 @[24rem]/tile:px-4.5 @[24rem]/tile:text-ui',
                TOUCH_BAND,
                IDLE_AWAY,
                swapping && 'hidden',
              )}
            >
              {audible ? <Volume2 aria-hidden /> : <VolumeX aria-hidden />}
              <span className="@max-[14rem]/tile:sr-only">{hasSound ? (audible ? t('hasSoundShort') : t('player:muted')) : t('listenShort')}</span>
            </button>
          </Tooltip>
        )}
      </div>

      {/* Tools: shown on hover and focus, always where there is no hover. */}
      <div
        data-testid="multiview-tile-tools"
        className={cn('absolute end-2 z-30 flex gap-1.5 @[24rem]/tile:end-3', TOP, TOOLS_SHOW, IDLE_AWAY, swapping && 'hidden')}
      >
        {canEnlarge ? (
          <Tooltip content={enlargeLabel} shortcut="z" tone="glass" describe={false}>
            <button
              type="button"
              className={cn(TOOL, TOOL_WIDER)}
              aria-label={enlargeLabel}
              aria-keyshortcuts="Z"
              data-testid="multiview-tile-enlarge"
              onClick={() => onEnlarge(tile.key)}
            >
              <LayoutPanelLeft aria-hidden className="rtl:-scale-x-100" />
            </button>
          </Tooltip>
        ) : null}
        <Tooltip content={t('watchLabel', { name: spoken })} tone="glass" describe={false}>
          <button type="button" className={cn(TOOL, TOOL_WIDER)} aria-label={t('watchLabel', { name: spoken })} data-testid="multiview-tile-watch" onClick={() => onWatch(tile.key)}>
            <MonitorPlay aria-hidden />
          </button>
        </Tooltip>
        <Menu
          label={t('tileMenuLabel', { name: spoken })}
          tooltip={t('tileMenuLabel', { name: spoken })}
          trigger={<Ellipsis aria-hidden strokeWidth={3} className="size-5! rotate-90" />}
          triggerClassName={TOOL}
          align="end"
          // On a phone the menu is a sheet over the lower half of the wall: it names the tile.
          sheetHeader={{
            title: tile.caption ?? spoken,
            subtitle: [t('tileSheetSubtitle', { slot: number }), tile.caption ? spoken : programme].filter(Boolean).join(' · '),
            media: <ChannelLogo src={tile.logo} name={name} size={36} sourceId={tile.ref.sourceId} />,
          }}
          items={items}
        />
        <Tooltip content={t('closeLabel', { name: spoken })} shortcut="delete" tone="glass" describe={false}>
          <button
            type="button"
            className={cn(TOOL, TOOL_WIDE)}
            aria-label={t('closeLabel', { name: spoken })}
            aria-keyshortcuts="Delete"
            data-testid="multiview-tile-close"
            onClick={() => onClose(tile.key)}
          >
            <X aria-hidden />
          </button>
        </Tooltip>
      </div>

      {/* Swap mode: every other tile becomes a target; this one says how to back out. */}
      {isSwapTarget ? (
        <div aria-hidden className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center rounded-[inherit] bg-black/60 outline-2 -outline-offset-6 outline-white/70 outline-dashed">
          <span className="flex h-9 items-center gap-1.5 rounded-control px-3.5 text-sm font-semibold on-pale">
            <ArrowLeftRight size={16} className="shrink-0" />
            {t('swapHere')}
          </span>
        </div>
      ) : null}
      {/* A click on the moving tile or Escape cancels too; the button is the way that shows, and the
          only one on a touch screen. */}
      {isSwapSource ? (
        <div className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center gap-2.5 rounded-[inherit] bg-black/72">
          <span aria-hidden className="px-3 text-center text-sm font-semibold text-balance @[24rem]/tile:text-body">
            {t('swapping')}
          </span>
          <Tooltip content={t('swapCancel')} shortcut="escape" tone="glass" describe={false}>
            <button type="button" data-testid="multiview-swap-cancel" className={cn(PANEL_SECONDARY, 'pointer-events-auto')} onClick={onSwapCancel}>
              {t('common:cancel')}
            </button>
          </Tooltip>
        </div>
      ) : null}

      {/* The tile with the sound: a white frame, faint while it is silent. Inside its edges where the
          wall reaches the window's. */}
      {hasSound ? (
        <span
          aria-hidden
          data-testid="multiview-tally"
          data-muted={audible ? undefined : 'true'}
          className={cn('pointer-events-none absolute inset-0 z-40 rounded-[inherit] ring-[0.1875rem] in-data-floating:ring-inset', audible ? 'ring-accent-mark' : 'ring-white/40')}
        />
      ) : null}
      {dropTarget ? <span aria-hidden data-testid="multiview-drop" className="pointer-events-none absolute inset-0 z-40 rounded-[inherit] ring-[0.3125rem] ring-pale in-data-floating:ring-inset" /> : null}
      {/* Focus is set in from the edge, on a dark band, so it never reads as the frame of the sound. */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-1.5 z-40 rounded-md opacity-0 shadow-[0_0_0_0.375rem_rgb(0_0_0/0.5)] ring-[0.1875rem] ring-focus peer-focus-visible/main:opacity-100"
      />
    </div>
  );
});
