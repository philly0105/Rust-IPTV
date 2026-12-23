/**
 * View models for the content parts, built from the data the pages hold. The parts never read
 * RPC answers themselves; the pages turn each answer into these and add the ready text.
 */

import { itemKey, type ItemSnapshot, type PlaybackPosition, type ServiceTitle } from '@/api/types';

import type { TitleView } from './types';

/** The parts of a view the caller adds from its own lookups (watched, My List, locks, text). */
export type TitleViewExtras = Partial<Pick<TitleView, 'progress' | 'watched' | 'onMyList' | 'locked' | 'badges' | 'meta'>>;

/** Strips a trailing `(2024)` the provider left on a title when the year is known separately. */
export function displayTitle(title: string, year: number | undefined): string {
  if (year === undefined) return title;
  const stripped = title.replace(new RegExp(`\\s*[([]${year}[)\\]]\\s*$`), '');
  return stripped || title;
}

/** One `services.titles` entry as a card, banner slide or preview shows it. */
export function titleView(entry: ServiceTitle, extras: TitleViewExtras = {}): TitleView {
  const item = entry.item;
  const view: TitleView = {
    key: itemKey(item.ref),
    ref: item.ref,
    title: item.titleBase?.trim() || displayTitle(item.title, item.year),
    facets: entry.facets,
    ...extras,
  };
  if (item.year !== undefined) view.year = item.year;
  if (item.rating !== undefined && item.rating > 0) view.rating = item.rating;
  if (item.posterUrl) view.posterUrl = item.posterUrl;
  if (item.backdropUrl) view.backdropUrl = item.backdropUrl;
  if (item.plot) view.plot = item.plot;
  if (item.genres?.length) view.genres = item.genres;
  return view;
}

/** How far a playback position got, 0 to 1, or undefined when the duration is unknown. */
export function positionFraction(pos: Pick<PlaybackPosition, 'positionSeconds' | 'durationSeconds'>): number | undefined {
  const d = pos.durationSeconds;
  if (!d || d <= 0) return undefined;
  return Math.min(1, Math.max(0, pos.positionSeconds / d));
}

/** Seconds left of a playback position, or undefined when the duration is unknown. */
export function secondsLeft(pos: Pick<PlaybackPosition, 'positionSeconds' | 'durationSeconds'>): number | undefined {
  const d = pos.durationSeconds;
  if (!d || d <= 0) return undefined;
  return Math.max(0, Math.round(d - pos.positionSeconds));
}

/** One continue-watching entry as a card. The snapshot carries the title and the art. */
export function continueView(pos: PlaybackPosition, extras: TitleViewExtras = {}): TitleView {
  const snap: Partial<ItemSnapshot> = pos.snapshot ?? {};
  const progress = positionFraction(pos);
  const view: TitleView = {
    key: pos.episodeId ? `${itemKey(pos.ref)}|${pos.episodeId}` : itemKey(pos.ref),
    ref: pos.ref,
    title: snap.title ?? '',
    ...(progress !== undefined ? { progress } : {}),
    ...extras,
  };
  if (snap.posterUrl) view.posterUrl = snap.posterUrl;
  return view;
}

/** The title and snapshot My List stores for a view (the same fields a VOD card saves). */
export function viewMyListTarget(view: TitleView): { itemRef: TitleView['ref']; snapshot: ItemSnapshot } {
  const snapshot: ItemSnapshot = { title: view.title, contentType: view.ref.contentType };
  if (view.posterUrl) snapshot.posterUrl = view.posterUrl;
  if (view.year) snapshot.subtitle = String(view.year);
  return { itemRef: view.ref, snapshot };
}
