import { lazy, Suspense, useEffect, useState, type ComponentType, type ReactNode } from 'react';

import { cn } from '../cn';

/**
 * Player parts that only show on demand (popovers, sub-menus, the stream info panel, the full
 * window's panels), split out of the main chunk. The first player part that
 * mounts schedules an idle-time preload of all of them, so by the time the user opens one it
 * renders synchronously: no empty frame, no layout shift, and a shortcut works on first press.
 */

type Part<P> = ((props: P) => ReactNode) & { preload(): Promise<unknown> };

const parts: Part<never>[] = [];
let scheduled = false;

function schedulePreload(): void {
  if (scheduled) return;
  scheduled = true;
  const run = () => {
    for (const p of parts) void p.preload().catch(() => undefined);
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 2000 });
  else setTimeout(run, 200);
}

/**
 * A lazily loaded component. Each mounted instance keeps the component it started with, so a
 * load finishing mid-life never remounts it. `fallback` renders while the chunk is still loading.
 */
export function lazyPart<P extends object>(load: () => Promise<ComponentType<P>>, fallback?: (props: P) => ReactNode): Part<P> {
  let loaded: ComponentType<P> | undefined;
  let pending: Promise<ComponentType<P>> | undefined;
  const preload = (): Promise<ComponentType<P>> =>
    (pending ??= load().then(
      (c) => (loaded = c),
      (e: unknown) => {
        pending = undefined;
        throw e;
      },
    ));
  const Lazy = lazy(() => preload().then((c) => ({ default: c })));

  function LazyPart(props: P): ReactNode {
    const [Loaded] = useState(() => loaded);
    useEffect(schedulePreload, []);
    if (Loaded) return <Loaded {...props} />;
    return (
      <Suspense fallback={fallback ? fallback(props) : null}>
        <Lazy {...props} />
      </Suspense>
    );
  }
  const part = Object.assign(LazyPart, { preload });
  parts.push(part as Part<never>);
  return part;
}

/** The dock itself, with the surfaces, the controls and the strip: the shell mounts it, and the pages behind it need only the store and the stage. */
export const PlayerDock = lazyPart(() => import('./PlayerDock').then((m) => m.PlayerDock));
export const ChannelHistory = lazyPart(() => import('./ChannelHistory').then((m) => m.ChannelHistory));
export const AlternatesRow = lazyPart(() => import('./AlternateSources').then((m) => m.AlternatesRow));
export const AlternatesMenu = lazyPart(() => import('./AlternateSources').then((m) => m.AlternatesMenu));
export const StreamInfoPanel = lazyPart(() => import('./StreamInfoPanel').then((m) => m.StreamInfoPanel));
export const VideoContextMenu = lazyPart(() => import('./VideoContextMenu').then((m) => m.VideoContextMenu));
/** Favourite and Add to multi-view for the live channel playing (the options menu's rows; the multi-view store comes with it). */
export const ChannelActions = lazyPart(() => import('./ChannelActions').then((m) => m.ChannelActions));
/** The full window's own actions for the item (favourite, record, My List, start over): the library, the recordings and the guide come with them. */
export const ItemActions = lazyPart(() => import('./cinema/ItemActions').then((m) => m.ItemActions));
export const StartOverLive = lazyPart(() => import('./cinema/ItemActions').then((m) => m.StartOverLive));
/** The full window's panels: the channels, the guide of this one, episodes, titles like it, sound, and the rest. */
export const PanelSheet = lazyPart(() => import('./cinema/PanelSheet').then((m) => m.PanelSheet));
/** Channel numbers typed in the full window; Live's digit entry comes with it. */
export const NumberEntry = lazyPart(() => import('./cinema/NumberEntry').then((m) => m.NumberEntry));
/** The tuner's info banner (C5); mounted with every surface, so it loads right after the player. */
export const ZapBanner = lazyPart(() => import('./ZapBanner').then((m) => m.ZapBanner));
export const ZapAnnouncer = lazyPart(() => import('./ZapBanner').then((m) => m.ZapAnnouncer));
/** The sleep timer's chip, menu, warning toast and in-player prompt (C5). */
export const SleepChip = lazyPart(() => import('./SleepTimer').then((m) => m.SleepChip));
export const SleepMenu = lazyPart(() => import('./SleepTimer').then((m) => m.SleepMenu));
export const SleepRowValue = lazyPart(() => import('./SleepTimer').then((m) => m.SleepRowValue));
export const SleepTimerHost = lazyPart(() => import('./SleepTimer').then((m) => m.SleepTimerHost));
export const SleepPrompt = lazyPart(() => import('./SleepTimer').then((m) => m.SleepPrompt));
/** The radio stage (radio only; the Live page's radio view has its own static import). */
export const RadioPlayer = lazyPart(() => import('./RadioPlayer').then((m) => m.RadioPlayer));
/** The Subtitles submenu and its compact style view (C6). */
export const SubtitleTrackMenu = lazyPart(() => import('./SubtitleMenu').then((m) => m.SubtitleTrackMenu));
export const SubtitleStyleMenu = lazyPart(() => import('./SubtitleMenu').then((m) => m.SubtitleStyleMenu));
/** The camera button (Run 3 C6) and the capture code behind it; a same-size gap while it loads. */
export const ScreenshotButton = lazyPart(
  () => import('./ScreenshotButton').then((m) => m.ScreenshotButton),
  () => <span aria-hidden className="size-10 shrink-0" />,
);
/** The channel's logo in the title bar; a same-size gap while it loads. */
export const TitleLogo = lazyPart(
  () => import('./ZapBanner').then((m) => m.TitleLogo),
  () => <span aria-hidden className="size-10 shrink-0" />,
);
/** What airs now under the channel's name in the title bar; the tuned subtitle until it loads. */
export const LiveProgrammeLine = lazyPart(
  () => import('./ZapBanner').then((m) => m.LiveProgrammeLine),
  (p) =>
    p.fallback ? (
      <p dir="auto" data-testid="player-subtitle" className="mt-0.5 truncate text-body-sm text-on-glass-muted">
        {p.fallback}
      </p>
    ) : null,
);
/** A live channel's name in the player's titles (ChannelName's form); the plain name until it loads. */
export const PlayerChannelName = lazyPart(
  () => import('./ZapBanner').then((m) => m.PlayerChannelName),
  (p) => (
    <span data-testid={p.testId} className={cn('block truncate', p.className)} title={p.title}>
      {p.title}
    </span>
  ),
);
