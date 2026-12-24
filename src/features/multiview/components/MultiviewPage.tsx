import { LayoutGrid } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FocusEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';

import '@/features/player/player.css';
import '../wall.css';

import { invalidate } from '@/api/query';
import { rpc } from '@/api/transport';
import { itemKey } from '@/api/types';
import { NoSourcesState, useNoSourcesAdding } from '@/features/sources/components/NoSourcesState';
import { useGoBack } from '@/features/vod/hooks/useBackKey';
import { plainChannelName } from '@/lib/channelName';
import { PHONE_QUERY, readLastSource } from '@/shell/navigation';
import { useStartOnNextPage } from '@/shell/useStartOnNextPage';

import { addToWall, gateItem } from '../addChannel';
import { cn, ensureUnlocked, ErrorState, playItem, requestPin, Skeleton, toast, useMediaQuery, useShellHeader, useShortcut } from '../deps';
import { MAX_TILES, nextLayout } from '../layout';
import { reinsertTile, restoreClearedWall, snapshotWall, useMultiviewAudio, useMultiviewStore } from '../store';
import type { MultiviewChannelInput, MultiviewLayout, MultiviewTile } from '../types';
import { focusTileOf, liveTvPath } from '../paths';
import { useQuickPicks, type QuickPick } from '../quickPicks';
import { useMainPlayerHandoff } from '../useMainPlayerHandoff';
import { useTileMoves } from '../useTileMoves';
import { inUse, overLimit, useNowPlaying, useParentalState, useSourceLoads, useSources, useTileLogoBackfill } from '../useWallData';
import { focusSlot, useWallKeyboard } from '../useWallKeyboard';
import { useWallFullscreen } from '../useWallFullscreen';
import { ConnectionFigures, LimitBanners, loadKey, MainPlayingBanner } from './Banners';
import { ChannelPicker, type PickerMode } from './ChannelPicker';
import { Wall } from './Wall';
import { AddChannel, LAYOUT_LABEL_KEYS, LayoutSwitch, WallMenu, WallSound, type ControlTone } from './WallControls';

/** Over the pictures, the controls fade after this long without pointer or key activity. */
export const CHROME_IDLE_MS = 2_500;

/**
 * A window this short (a phone on its side) has no height to spare for a title and a foot: the
 * wall takes all of it, with its controls over it as in full screen, and they fade when idle.
 */
export const SHORT_STAGE_QUERY = '(max-height: 480px)';

const ADD: PickerMode = { kind: 'add' };

/** Full-screen chrome that gets out of the way: shown on activity, hidden when idle unless held. */
function useIdleChrome(active: boolean) {
  const [visible, setVisible] = useState(true);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const held = useRef(false);

  const poke = useCallback(() => {
    setVisible(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (!held.current) setVisible(false);
    }, CHROME_IDLE_MS);
  }, []);

  useEffect(() => {
    if (active) poke();
    else {
      clearTimeout(timer.current);
      held.current = false;
      setVisible(true);
    }
    return () => clearTimeout(timer.current);
  }, [active, poke]);

  const hold = useCallback((on: boolean) => {
    held.current = on;
    if (on) setVisible(true);
  }, []);

  return { visible: !active || visible, poke, hold };
}

/** The page while the sources list loads with nothing on the wall: what an empty wall shows, without words. */
function WallSkeleton() {
  return (
    <div aria-hidden className="grid min-h-0 flex-1 place-content-center justify-items-center gap-4 px-(--page-gutter) pb-10" data-testid="multiview-loading">
      <Skeleton className="size-16 rounded-full" />
      <Skeleton className="h-7 w-72 max-w-full rounded-md" />
      <Skeleton className="h-4 w-96 max-w-full rounded-sm" />
      <Skeleton className="mt-2 h-12 w-48 rounded-control" />
    </div>
  );
}

/**
 * `/multiview`: up to four live channels at once.
 *
 * On top the title, how the channels are laid out, and Add a channel; then the wall (Wall and Tile);
 * at its foot what it takes of each account's connections and the sound of the whole wall. In full
 * screen, and in a window too short for all that, the wall has the whole room and its controls lie
 * over it. The channel picker is a dialog.
 *
 * Sound: exactly one tile holds it (the store's `audioKey`); clicking a tile or pressing its
 * number moves it there. The wall's mute silences all of them; the main player playing does
 * too, until the user stops it.
 */
export function MultiviewPage() {
  const { t } = useTranslation(['multiview', 'common']);
  const tiles = useMultiviewStore((s) => s.tiles);
  const layout = useMultiviewStore((s) => s.layout);
  const audioKey = useMultiviewStore((s) => s.audioKey);
  const muted = useMultiviewAudio((s) => s.muted);
  const volume = useMultiviewAudio((s) => s.volume);

  const [picker, setPicker] = useState<PickerMode | null>(null);
  const [swapFrom, setSwapFrom] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const title = t('title');
  // Opened from a link with nothing before it, the page leads back to Live TV.
  const [lastSource] = useState(readLastSource);
  const stageRef = useRef<HTMLDivElement>(null);
  const wallRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);

  const count = tiles.length;
  const { active: fsActive, supported: fsSupported, toggle: fsToggle, exit: fsExit } = useWallFullscreen(stageRef);
  const shortStage = useMediaQuery(SHORT_STAGE_QUERY);
  const phone = useMediaQuery(PHONE_QUERY);
  // The controls lie over the wall: in full screen, and in a short window once channels are up.
  const floating = fsActive || (shortStage && count > 0);
  const chrome = useIdleChrome(floating);
  const { mainPlaying, stopMain } = useMainPlayerHandoff(count > 0);
  const sources = useSources();
  // The no-source state stays while its add dialog is open: the new source is listed before its
  // import runs, and the wall taking over then would close the dialog mid-import.
  const adding = useNoSourcesAdding();
  const parental = useParentalState();
  const loads = useSourceLoads(tiles, sources.byId, parental.active);
  const over = useMemo(() => overLimit(loads), [loads]);
  const overSet = useMemo(() => new Set(over.map((l) => l.sourceId)), [over]);
  // Accounts with every stream in use: a quick pick from one may not play (as the picker warns).
  const atLimit = useMemo(() => new Set(loads.filter((l) => l.max > 0 && inUse(l) >= l.max).map((l) => l.sourceId)), [loads]);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  const shownOver = over.filter((l) => !dismissed.has(loadKey(l)));
  const missingSources = useMemo(
    () => (sources.loaded ? new Set(tiles.map((x) => x.ref.sourceId).filter((id) => !sources.byId.has(id))) : new Set<string>()),
    [sources.loaded, sources.byId, tiles],
  );
  const quick = useQuickPicks(tiles);
  const [pendingPick, setPendingPick] = useState<string | null>(null);
  const programmes = useNowPlaying(tiles);
  useTileLogoBackfill(tiles);
  useTileMoves(wallRef);
  const silent = muted || mainPlaying;

  // A swap whose tile went away (closed, cleared, replaced from elsewhere) ends.
  useEffect(() => {
    if (swapFrom && !tiles.some((x) => x.key === swapFrom)) setSwapFrom(null);
  }, [tiles, swapFrom]);
  // An empty wall has nothing to show full screen.
  useEffect(() => {
    if (count === 0 && fsActive) void fsExit();
  }, [count, fsActive, fsExit]);
  // Full screen moves the controls between the page and the overlay, so the button that was
  // focused unmounts and focus falls to the body. Put it on the full screen button again; a
  // focused tile stays mounted and keeps focus. In full screen that focus must not hold the
  // overlay up for good (a mouse click focuses the button too): it still fades when idle,
  // and any key brings it back.
  const fsBefore = useRef(fsActive);
  const { hold: holdChrome, poke: pokeChrome } = chrome;
  useEffect(() => {
    if (fsBefore.current === fsActive) return;
    fsBefore.current = fsActive;
    const focused = document.activeElement;
    if (focused && focused !== document.body && focused.isConnected) return;
    stageRef.current?.querySelector<HTMLElement>('[data-testid="multiview-fullscreen"]')?.focus({ preventScroll: true });
    if (!fsActive) return;
    holdChrome(false);
    pokeChrome();
  }, [fsActive, holdChrome, pokeChrome]);
  // Arriving from "Add to multi-view": focus lands on the tile just added, not on the page body.
  const location = useLocation();
  useEffect(() => {
    const key = focusTileOf(location.state);
    if (!key) return;
    const index = useMultiviewStore.getState().tiles.findIndex((x) => x.key === key);
    if (index >= 0) focusSlot(wallRef.current, index);
  }, [location.key, location.state]);

  // A tile's name as announcements and toasts say it: "ESPN HD (US)", not "US| ESPN HD".
  const nameOf = useCallback((key: string) => plainChannelName(useMultiviewStore.getState().tiles.find((x) => x.key === key)?.title, false), []);

  const openPicker = useCallback(
    (mode: PickerMode) => {
      // The picker would show in full screen too (dialogs portal into the fullscreen element,
      // ui/portal.ts); full screen is for watching, so changing the wall's channels leaves it.
      if (fsActive) void fsExit();
      setSwapFrom(null);
      setPicker(mode);
    },
    [fsActive, fsExit],
  );

  const add = useCallback(() => openPicker(ADD), [openPicker]);

  const listen = useCallback(
    (key: string) => {
      const s = useMultiviewStore.getState();
      if (!s.tiles.some((x) => x.key === key)) return;
      s.setAudio(key);
      // Choosing a tile to hear is a request to hear it.
      if (useMultiviewAudio.getState().muted) useMultiviewAudio.getState().setMuted(false);
      setAnnouncement(t('announceSound', { name: nameOf(key) }));
    },
    [nameOf, t],
  );

  const close = useCallback(
    (key: string) => {
      const s = useMultiviewStore.getState();
      const index = s.tiles.findIndex((x) => x.key === key);
      const tile = s.tiles[index];
      if (!tile) return;
      const hadSound = s.audioKey === key;
      s.remove(key);
      setAnnouncement(t('announceClosed', { name: plainChannelName(tile.title, false) }));
      // Focus stays where the tile was: the next tile, the free place now there, or an empty wall's one button.
      focusSlot(wallRef.current, index);
      toast({
        id: `multiview-closed-${key}`,
        title: t('toastClosed', { name: plainChannelName(tile.title, false) }),
        action: {
          label: t('undo'),
          onClick: () => {
            if (!reinsertTile(tile, index, hadSound)) toast({ title: t('toastUndoFull') });
          },
        },
      });
    },
    [t],
  );

  const clear = useCallback(() => {
    const before = snapshotWall();
    if (before.tiles.length === 0) return;
    useMultiviewStore.getState().clear();
    setAnnouncement(t('announceCleared'));
    // The menu that was used is gone with the channels.
    focusSlot(wallRef.current, 0);
    toast({
      id: 'multiview-cleared',
      title: t('toastCleared'),
      action: { label: t('undo'), onClick: () => restoreClearedWall(before) },
    });
  }, [t]);

  const swapStart = useCallback(
    (key: string) => {
      setSwapFrom(key);
      setAnnouncement(t('announceSwapStart', { name: nameOf(key) }));
    },
    [nameOf, t],
  );
  const swapCancel = useCallback(() => {
    setSwapFrom(null);
    setAnnouncement(t('announceSwapCancelled'));
  }, [t]);
  const swapWith = useCallback(
    (from: string, to: string) => {
      const s = useMultiviewStore.getState();
      const target = s.tiles.findIndex((x) => x.key === to);
      if (from === to || target < 0) return;
      s.swap(from, to);
      setSwapFrom(null);
      setAnnouncement(t('announceSwapped', { a: nameOf(from), b: nameOf(to) }));
      // Focus follows the moved tile to its new slot.
      focusSlot(wallRef.current, target);
    },
    [nameOf, t],
  );
  const swapTarget = useCallback(
    (to: string) => {
      if (swapFrom) swapWith(swapFrom, to);
    },
    [swapFrom, swapWith],
  );

  const replace = useCallback((key: string) => openPicker({ kind: 'replace', key }), [openPicker]);

  // "Watch in the player": Live TV of the tile's source, playing its channel. Leaving the page
  // closes the wall's streams, and only then does the main player ask for the account's connection.
  const navigate = useNavigate();
  const startThere = useStartOnNextPage();
  const watch = useCallback(
    (key: string) => {
      const tile = useMultiviewStore.getState().tiles.find((x) => x.key === key);
      const source = tile && sources.byId.get(tile.ref.sourceId);
      if (!tile || !source) return;
      if (fsActive) void fsExit();
      startThere(() => {
        playItem({
          ref: tile.ref,
          title: tile.title,
          isLive: true,
          isRadio: false,
          sourceKind: source.kind,
          fill: true,
          ...(tile.logo ? { posterUrl: tile.logo } : {}),
          ...(tile.categoryId ? { categoryId: tile.categoryId } : {}),
        }).catch(() => toast({ variant: 'error', title: t('errorGenericTitle'), description: t('errorGeneric') }));
      });
      void navigate(liveTvPath(source.id));
    },
    [fsActive, fsExit, navigate, sources.byId, startThere, t],
  );

  // A quick pick goes up in the slot that offered it (the next free one), through the same checks
  // and parental gate as the picker; focus follows it, since the button that was pressed is gone.
  const pickBusy = useRef(false);
  const quickAdd = useCallback(
    async (p: QuickPick, slot: number) => {
      if (pickBusy.current) return;
      pickBusy.current = true;
      setPendingPick(itemKey(p.ref));
      try {
        const ch: MultiviewChannelInput = p.logo ? { ref: p.ref, title: p.title, logo: p.logo } : { ref: p.ref, title: p.title };
        const r = await addToWall(ch);
        if (r === 'added') focusSlot(wallRef.current, slot);
        else if (r === 'gateFailed') toast({ variant: 'error', title: t('toastGateFailed'), description: t('toastGateFailedHint') });
      } finally {
        pickBusy.current = false;
        setPendingPick(null);
      }
    },
    [t],
  );

  const unlock = useCallback(
    (tile: MultiviewTile) => {
      if (fsActive) void fsExit();
      if (parental.mode === 'hide') {
        // Hide mode has no gate (the core hides locked channels): unlocking is the session's PIN.
        void requestPin({
          title: t('unlockTitle'),
          description: t('unlockBody', { name: plainChannelName(tile.title, false) }),
          confirmLabel: t('unlock'),
          submit: async (pin) => {
            await rpc('parental.unlock', { pin });
          },
        }).then((ok) => ok && void invalidate('parental.'));
        return;
      }
      void ensureUnlocked([{ ...gateItem(tile), title: tile.title }]).then((ok) => ok && void invalidate('parental.'));
    },
    [fsActive, fsExit, parental.mode, t],
  );

  const setLayout = useCallback(
    (l: MultiviewLayout) => {
      const s = useMultiviewStore.getState();
      if (l === s.layout) return;
      s.setLayout(l);
      if (useMultiviewStore.getState().layout === l) setAnnouncement(t('announceLayout', { layout: t(LAYOUT_LABEL_KEYS[l]) }));
    },
    [t],
  );

  // "Make large": the tile goes to the large slot of 1+3; doing it again puts the wall back as it
  // was (the layout, and the tile in its slot). Only the last one is remembered.
  const [enlarged, setEnlarged] = useState<{ key: string; layout: MultiviewLayout; slot: number } | null>(null);
  const enlargedKey = enlarged && layout === '1+3' && tiles[0]?.key === enlarged.key ? enlarged.key : null;
  const enlarge = useCallback(
    (key: string) => {
      const s = useMultiviewStore.getState();
      const index = s.tiles.findIndex((x) => x.key === key);
      if (index < 0) return;
      if (key === enlargedKey && enlarged) {
        const back = s.tiles[enlarged.slot];
        if (back && back.key !== key) s.swap(key, back.key);
        setLayout(enlarged.layout);
        setEnlarged(null);
        focusSlot(wallRef.current, Math.min(enlarged.slot, useMultiviewStore.getState().tiles.length - 1));
        return;
      }
      // Another tile made large while one already is keeps the layout to go back to.
      setEnlarged({ key, layout: enlargedKey && enlarged ? enlarged.layout : s.layout, slot: index });
      if (index > 0) s.swap(key, s.tiles[0]!.key);
      s.setLayout('1+3');
      setAnnouncement(t('announceEnlarged', { name: nameOf(key) }));
      focusSlot(wallRef.current, 0);
    },
    [enlarged, enlargedKey, nameOf, t, setLayout],
  );

  const toggleMute = useCallback(() => {
    const a = useMultiviewAudio.getState();
    a.toggleMuted();
    setAnnouncement(a.muted ? t('announceUnmuted') : t('announceMuted'));
  }, [t]);

  const onWallKeyDown = useWallKeyboard({
    wallRef,
    tiles,
    swapFrom,
    onClose: close,
    onReplace: replace,
    onSwapStart: swapStart,
    onSwapTarget: swapTarget,
    onSwapCancel: swapCancel,
    onEnlarge: enlarge,
  });

  // Page-wide keys. Keys that act on the focused slot live on the wall (useWallKeyboard).
  const area = t('shortcutArea');
  const hasTiles = count > 0;
  useShortcut(
    '1-4',
    (e) => {
      const n = Number(e.key);
      const tile = useMultiviewStore.getState().tiles[n - 1];
      if (tile) listen(tile.key);
    },
    { description: t('shortcutSound'), area, enabled: hasTiles },
  );
  // The wall's F, M and L beat the playback keys of the same letters, which register again
  // (as newer) whenever main playback starts while this page is open.
  const wallKey = 1;
  useShortcut('f', fsToggle, { description: t('shortcutFullscreen'), area, enabled: hasTiles && fsSupported, priority: wallKey });
  useShortcut('m', toggleMute, { description: t('shortcutMute'), area, enabled: hasTiles, priority: wallKey });
  useShortcut(
    'l',
    () => {
      const s = useMultiviewStore.getState();
      setLayout(nextLayout(s.layout, s.tiles.length));
    },
    { description: t('shortcutLayout'), area, priority: wallKey },
  );
  useShortcut('a', add, { description: t('shortcutAdd'), area, enabled: count < MAX_TILES && picker === null });
  useShortcut('escape', swapCancel, { description: t('shortcutSwapCancel'), area, enabled: swapFrom !== null });

  const onOverlayFocus = () => chrome.hold(true);
  const onOverlayBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (overlayRef.current?.contains(e.relatedTarget as Node | null)) return;
    chrome.hold(false);
    chrome.poke();
  };

  const layoutSwitch = (tone: ControlTone) => <LayoutSwitch layout={layout} count={count} tone={tone} onLayout={setLayout} />;
  const wallMenu = (tone: ControlTone) => <WallMenu layout={layout} count={count} tone={tone} onLayout={setLayout} onClear={clear} />;
  const wallSound = (tone: ControlTone) => (
    <WallSound
      muted={muted}
      volume={volume}
      fullscreen={fsActive}
      fullscreenSupported={fsSupported}
      tone={tone}
      onToggleMute={toggleMute}
      onVolume={(v) => useMultiviewAudio.getState().setVolume(v)}
      onToggleFullscreen={fsToggle}
    />
  );

  // An empty wall has its own way to the picker, and nothing to lay out.
  const headControls = hasTiles && !floating;
  const goBack = useGoBack(lastSource ? liveTvPath(lastSource) : '/dashboard');
  // A phone's bar has the title and the page's keys; a wider window has them at the top of the page.
  const barActions =
    phone && headControls ? (
      <>
        {wallMenu('page')}
        <AddChannel count={count} tone="page" icon onAdd={add} />
      </>
    ) : undefined;
  // In a short window the bar steps aside too: the wall gets its height.
  const barAside = shortStage && hasTiles;
  useShellHeader({ title, bare: !phone, back: { onClick: goBack }, actions: barActions, stepAside: barAside }, [
    title,
    phone,
    barAside,
    headControls,
    count,
    layout,
    setLayout,
    clear,
    add,
    location.key,
  ]);

  const warned = useMemo(() => new Set(shownOver.map((l) => l.sourceId)), [shownOver]);
  /** What is wrong with the wall and how to put it right, announced as it comes up. */
  const notices = (className: string) => (
    <div role="status" data-testid="multiview-banners" className={className}>
      {mainPlaying ? <MainPlayingBanner over={floating} onStop={stopMain} /> : null}
      <LimitBanners
        shown={shownOver}
        over={floating}
        lastTileOf={(id) => tiles.filter((x) => x.ref.sourceId === id).at(-1)}
        onCloseTile={close}
        onDismiss={(l) => setDismissed((d) => new Set(d).add(loadKey(l)))}
      />
    </div>
  );

  const wall = (
    <Wall
      ref={wallRef}
      tiles={tiles}
      layout={layout}
      audioKey={audioKey}
      silent={silent}
      volume={volume}
      parentalActive={parental.active}
      parentalMode={parental.mode}
      overLimitSources={overSet}
      missingSources={missingSources}
      programmes={programmes}
      swapFrom={swapFrom}
      enlargedKey={enlargedKey}
      picks={quick.picks}
      limitedSources={atLimit}
      picksLoading={quick.loading}
      pendingPick={pendingPick}
      onAdd={add}
      onPick={(p, slot) => void quickAdd(p, slot)}
      onListen={listen}
      onMute={toggleMute}
      onClose={close}
      onReplace={replace}
      onSwapStart={swapStart}
      onSwapTarget={swapTarget}
      onSwapCancel={swapCancel}
      onUnlock={unlock}
      onDropTile={swapWith}
      onEnlarge={enlarge}
      onWatch={watch}
      onKeyDown={onWallKeyDown}
    />
  );

  let body;
  if (!hasTiles && !sources.loaded && !sources.error) {
    body = <WallSkeleton />;
  } else if (!hasTiles && sources.error) {
    body = <ErrorState error={sources.error} onRetry={sources.refetch} />;
  } else if (!hasTiles && (sources.byId.size === 0 || adding)) {
    body = <NoSourcesState icon={<LayoutGrid />} title={t('noSourcesTitle')} description={t('noSources')} stay />;
  } else {
    body = (
      <div
        ref={stageRef}
        data-testid="multiview-stage"
        data-fullscreen={fsActive ? 'true' : 'false'}
        data-floating={floating ? '' : undefined}
        data-idle={floating && !chrome.visible ? '' : undefined}
        onPointerMove={floating ? chrome.poke : undefined}
        onPointerDown={floating ? chrome.poke : undefined}
        onKeyDownCapture={floating ? chrome.poke : undefined}
        className={cn('@container/stage relative flex min-h-0 flex-1 flex-col', floating && 'bg-black', floating && !chrome.visible && 'cursor-none')}
      >
        <div
          data-testid="multiview-wall-host"
          // The padding is room for the frame of the tile with the sound, which stands outside its picture.
          className={cn('wall-room relative flex min-h-0 flex-1 overflow-x-hidden overflow-y-auto', floating ? '[--wall-drop:100vh]' : 'px-(--page-gutter) py-1')}
        >
          {wall}
        </div>
        {floating ? (
          <div
            ref={overlayRef}
            onFocus={onOverlayFocus}
            onBlur={onOverlayBlur}
            onPointerEnter={() => chrome.hold(true)}
            onPointerLeave={() => {
              chrome.hold(false);
              chrome.poke();
            }}
            data-testid="multiview-overlay"
            className={cn(
              // Each control has its own dark ground, so nothing shades the tiles beside them.
              'pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-col items-start gap-2 px-3 pt-3',
              // In a short window the shell's round Menu button has the corner.
              !fsActive && 'ps-[calc(env(safe-area-inset-left,0px)+4rem)] pt-2',
              'motion-safe:transition-opacity motion-safe:duration-(--duration-base)',
              chrome.visible ? 'opacity-100 *:pointer-events-auto' : 'opacity-0',
            )}
          >
            <div role="group" aria-label={t('toolbarLabel')} className="flex max-w-full flex-wrap items-center gap-2">
              {layoutSwitch('picture')}
              {wallMenu('picture')}
              <AddChannel count={count} tone="picture" onAdd={add} />
              {wallSound('picture')}
            </div>
            {notices('flex w-full max-w-3xl flex-col gap-2 empty:pointer-events-none!')}
          </div>
        ) : hasTiles ? (
          <div data-testid="multiview-foot" className="flex min-h-18 shrink-0 flex-wrap items-center gap-x-7 gap-y-2 px-(--page-gutter) py-2.5 text-ui text-fg-muted">
            <div className="min-w-0 flex-1 basis-80">
              {notices('flex flex-col gap-2 [&:not(:empty):not(:last-child)]:mb-2')}
              {/* A line of each account's own, side by side where they fit. */}
              <div className="flex flex-wrap items-center gap-x-7 gap-y-1 empty:hidden">
                <ConnectionFigures loads={loads} warned={warned} count={count} />
              </div>
            </div>
            {wallSound('page')}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="multiview-page">
      {phone || barAside ? (
        <>
          <h1 className="sr-only">{title}</h1>
          {headControls && count > 1 ? <div className="shrink-0 px-(--page-gutter) pt-1 pb-3">{layoutSwitch('page')}</div> : null}
        </>
      ) : (
        <div data-testid="multiview-head" className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-3 px-(--page-gutter) pt-4 pb-5">
          <h1 className="text-page">{title}</h1>
          {headControls ? (
            <>
              {layoutSwitch('page')}
              <div className="ms-auto flex items-center gap-2">
                {wallMenu('page')}
                <AddChannel count={count} tone="page" onAdd={add} />
              </div>
            </>
          ) : null}
        </div>
      )}
      <p role="status" aria-live="polite" className="sr-only" data-testid="multiview-announcer">
        {announcement}
      </p>
      {body}
      <ChannelPicker open={picker !== null} mode={picker ?? ADD} onClose={() => setPicker(null)} />
    </div>
  );
}
