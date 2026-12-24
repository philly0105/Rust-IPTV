/** Where the dock should put the player: the most recently mounted <PlayerStage />, or the hero that shows the item. */

import { useSyncExternalStore } from 'react';

import type { ItemRef, PlayerSource, ServiceId } from '@/api/types';
import { sameRef } from '@/api/types';
import { archivePath } from '@/features/live/lib/archive';
import { serviceTitlePath } from '@/features/streaming/nav';
import { useShellStore } from '@/shell/store';

import { usePlayerStore, type ZapContext } from './store';

const targets: HTMLElement[] = [];
const listeners = new Set<() => void>();
/** The page that last showed the player in a stage, and the stream it showed there. */
let lastStage: { path: string; url: string } | null = null;
let rehome: ((removed: HTMLElement, next: HTMLElement | null) => void) | null = null;

/**
 * The dock registers a synchronous mover. A stage's layout cleanup runs before React
 * removes its DOM, so the player node is moved out first and the media element never
 * leaves the document (which would pause it).
 */
export function setRehome(fn: typeof rehome): void {
  rehome = fn;
}

function emit(): void {
  for (const l of listeners) l();
}

export function pushStageTarget(el: HTMLElement): () => void {
  targets.push(el);
  emit();
  return () => {
    const i = targets.lastIndexOf(el);
    if (i >= 0) targets.splice(i, 1);
    rehome?.(el, current());
    emit();
  };
}

function current(): HTMLElement | null {
  return targets[targets.length - 1] ?? null;
}

/**
 * Slots in the heroes of pages about the item that plays (HeroStage). Not a stage: the picture has no
 * controls there, so the strip stays and keeps them, and a stage on the page still comes first.
 */
const heroTargets: HTMLElement[] = [];

export function pushHeroTarget(el: HTMLElement): () => void {
  heroTargets.push(el);
  emit();
  return () => {
    const i = heroTargets.lastIndexOf(el);
    if (i >= 0) heroTargets.splice(i, 1);
    rehome?.(el, null);
    emit();
  };
}

const currentHero = (): HTMLElement | null => heroTargets[heroTargets.length - 1] ?? null;

export function useHeroTarget(): HTMLElement | null {
  return useSyncExternalStore(subscribe, currentHero, () => null);
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useStageTarget(): HTMLElement | null {
  return useSyncExternalStore(subscribe, current, () => null);
}

/** What a stage offers once its item has finished, beside Replay (a detail page: back to its hero). */
export interface StageEndedAction {
  label: string;
  onClick(): void;
}

const endedActions = new WeakMap<HTMLElement, StageEndedAction>();

/** Set before the stage is pushed, so the dock's first render there already finds it. */
export function setStageEndedAction(el: HTMLElement, action: StageEndedAction | undefined): void {
  if (action) endedActions.set(el, action);
  else endedActions.delete(el);
}

/** The ended action of the stage the player is in, if it has one. */
export function useStageEndedAction(): StageEndedAction | undefined {
  const target = useStageTarget();
  const inStage = usePlayerStore((s) => s.dock === 'stage');
  return inStage && target ? endedActions.get(target) : undefined;
}

/**
 * The dock showed `url` in a stage: the player moved into one, or a new stream started in one. A
 * stream with no page of its own goes back to the first page that showed it on Expand, and only
 * that stream, since the next one has another URL. A stage it moved into later (the picture
 * at the top of the guide, which shows whatever plays) does not take its place.
 */
export function noteStageShown(url: string): void {
  if (typeof window === 'undefined' || lastStage?.url === url) return;
  lastStage = { path: window.location.pathname + window.location.search, url };
}

/**
 * The Streaming tab the playing title was started in (null: started outside the tabs). Read when
 * a play is committed, since the tab on show at Expand may be another service's, which may not
 * even hold the title. Keyed by the title's ref, so the next episode of the same series, a
 * recovery or a Start over keeps it.
 */
let startedIn: { ref: ItemRef; service: ServiceId | null } | null = null;

/** A movie's or a series' page in the app, outside the tabs. */
function appTitlePath(ref: ItemRef): string {
  return `/s/${encodeURIComponent(ref.sourceId)}/${ref.contentType}/${encodeURIComponent(ref.itemId)}`;
}

/**
 * Records where a new play started. A play of the same title again only moves the record when it
 * starts on that title's own page (in a tab, or the app's): the user started it there on purpose.
 * Anything else that restarts the same title (a recovery, the next episode, Resume from a row)
 * leaves the record alone.
 */
function notePlayStarted(ref: ItemRef | undefined): void {
  if (!ref) {
    startedIn = null;
    return;
  }
  const takeover = useShellStore.getState().takeover;
  if (startedIn && sameRef(startedIn.ref, ref)) {
    if (startedIn.service === takeover || typeof window === 'undefined') return;
    const ownPage = takeover ? serviceTitlePath(takeover, ref) : appTitlePath(ref);
    if (window.location.pathname !== ownPage) return;
  }
  startedIn = { ref, service: takeover };
}

usePlayerStore.subscribe((s, prev) => {
  if (s.playGeneration !== prev.playGeneration) notePlayStarted(s.source?.ref);
});

/** The tab `ref` was started in, when it is the title that last started playing. */
function tabOf(ref: ItemRef): ServiceId | null {
  return startedIn && sameRef(startedIn.ref, ref) ? startedIn.service : null;
}

/** The page that first showed `source` in a stage, if one did. */
function stagePathOf(source: PlayerSource): string | null {
  return lastStage?.url === source.url ? lastStage.path : null;
}

/**
 * Where the mini player's Expand goes: the playing item's own page, which shows it in its stage,
 * not whichever page showed a stage last (that was often another title's, or the guide's preview
 * band). A live channel or station opens its source's Live TV (or Radio) in the group or Recently
 * watched view it was played from, so its row is marked and the ribbon describes it (LG-05); a
 * list play opens the list, a favorites play the source's Favorites view. A movie or an episode
 * (a download too, by its catalog ref) opens its detail page, catch-up its channel's archive. A
 * stream with no ref (a recording file) goes back to the page that first showed it in a stage, if
 * one did; otherwise null, and Expand goes fullscreen.
 *
 * A movie or a series started inside a Streaming tab opens that tab's own title page, whichever
 * tab is on show when Expand is pressed, so the title keeps the look it was opened in. One started
 * outside the tabs opens the app's page, which leaves any tab open now.
 */
export function expandPath(source: PlayerSource | undefined, ctx: ZapContext | undefined): string | null {
  if (!source) return null;
  const ref = source.ref;
  if (!ref) return stagePathOf(source);
  const base = `/s/${encodeURIComponent(ref.sourceId)}`;
  if (ref.contentType === 'movie' || ref.contentType === 'series') {
    const tab = tabOf(ref);
    return (tab && serviceTitlePath(tab, ref)) || appTitlePath(ref);
  }
  // Catch-up plays its channel's ref as a recording.
  if (!source.isLive) return ref.contentType === 'live' ? archivePath(ref) : stagePathOf(source);
  if (ctx?.listId) return `/lists/${encodeURIComponent(ctx.listId)}`;
  // The context's group belongs to its own source: a channel of another source opens its source's top.
  const own = ctx?.sourceId === ref.sourceId;
  const group = ctx?.favorites ? '@favorites' : own && ctx.view === 'recent' ? '@recent' : own ? ctx.categoryId : undefined;
  if (ref.contentType === 'radio') return `${base}/radio${group ? `?category=${encodeURIComponent(group)}` : ''}`;
  return `${base}/live${group ? `/${encodeURIComponent(group)}` : ''}`;
}
