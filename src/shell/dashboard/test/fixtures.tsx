import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { RouteObject } from 'react-router';
import { expect } from 'vitest';

import type { Channel, EpgNowNext, FavoriteEntry, ItemRef, ParentalStatus, PlaybackPosition, RecentEntry, SeriesItem, Settings, Source, VodItem, WatchlistEntry } from '@/api/types';

import { makeSource, Page, rpcMock, settings } from '../../test/harness';

export const live = (id: string, sourceId = 's1'): ItemRef => ({ sourceId, contentType: 'live', itemId: id });
export const radio = (id: string, sourceId = 's1'): ItemRef => ({ sourceId, contentType: 'radio', itemId: id });
export const movie = (id: string, sourceId = 's1'): ItemRef => ({ sourceId, contentType: 'movie', itemId: id });
export const series = (id: string, sourceId = 's1'): ItemRef => ({ sourceId, contentType: 'series', itemId: id });

/** A quarter of 80 minutes watched, unless told otherwise. */
export const half = (ref: ItemRef, title: string, over: Partial<PlaybackPosition> = {}): PlaybackPosition => ({
  ref,
  positionSeconds: 1200,
  durationSeconds: 4800,
  updatedAt: '2026-10-12T00:00:00Z',
  watched: false,
  snapshot: { title, contentType: ref.contentType },
  ...over,
});

export const favorite = (ref: ItemRef, title: string, over: Partial<FavoriteEntry> = {}): FavoriteEntry => ({
  ref,
  addedAt: '2026-10-01T00:00:00Z',
  position: 0,
  snapshot: { title, contentType: ref.contentType },
  ...over,
});

export const seen = (ref: ItemRef, title: string, over: Partial<RecentEntry> = {}): RecentEntry => ({
  ref,
  viewedAt: '2026-10-12T00:00:00Z',
  snapshot: { title, contentType: ref.contentType },
  ...over,
});

export const saved = (ref: ItemRef, title: string, over: Partial<WatchlistEntry> = {}): WatchlistEntry =>
  ({ ref, addedAt: '2026-10-01T00:00:00Z', position: 0, snapshot: { title, contentType: ref.contentType }, watched: false, ...over }) as WatchlistEntry;

export const channel = (ref: ItemRef, name: string, over: Partial<Channel> = {}): Channel => ({
  ref,
  name,
  categoryId: 'g',
  categoryName: 'News',
  isRadio: ref.contentType === 'radio',
  ...over,
});

export const film = (ref: ItemRef, title: string, over: Partial<VodItem> = {}): VodItem =>
  ({ ref, title, categoryId: 'g', posterUrl: `https://img.test/${ref.itemId}.jpg`, added: '2026-10-10T00:00:00Z', ...over }) as VodItem;

export const show = (ref: ItemRef, title: string, over: Partial<SeriesItem> = {}): SeriesItem =>
  ({ ref, title, categoryId: 'g', posterUrl: `https://img.test/${ref.itemId}.jpg`, added: '2026-10-09T00:00:00Z', ...over }) as SeriesItem;

/** On air whatever the clock says: half an hour gone, half an hour to go. */
export function onAir(title: string, icon?: string): EpgNowNext {
  const now = Date.now();
  return { now: { channelId: title, title, start: new Date(now - 30 * 60_000).toISOString(), end: new Date(now + 30 * 60_000).toISOString(), ...(icon ? { icon } : {}) } };
}

export const PARENTAL_OFF: ParentalStatus = { enabled: false, mode: 'hide', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 } as ParentalStatus;

export interface HomeData {
  sources?: Source[];
  half?: PlaybackPosition[];
  favorites?: FavoriteEntry[];
  recent?: RecentEntry[];
  saved?: WatchlistEntry[];
  movies?: VodItem[];
  shows?: SeriesItem[];
  /** The first channels of the source. */
  channels?: Channel[];
  /** By `itemKey`. */
  nowNext?: Record<string, EpgNowNext>;
  /** Catalog rows by item id; what is not in it, the catalog does not have. */
  items?: Record<string, unknown>;
  /** Rows of Home switched off. */
  off?: (keyof Settings['dashboardRails'])[];
  settings?: Partial<Settings>;
  parental?: Partial<ParentalStatus>;
}

/** Answers for everything Home asks. Every answer reads `data` anew, so a test changes it and invalidates. */
export function mockHome(data: HomeData = {}): HomeData {
  rpcMock.reset();
  const h = rpcMock.handlers;
  const saved = (): Settings => {
    const base = settings(data.settings);
    return { ...base, dashboardRails: { ...base.dashboardRails, ...Object.fromEntries((data.off ?? []).map((k) => [k, false])) } };
  };
  h['settings.get'] = saved;
  // Answers with all settings: the shell saves the last screen a moment after a page has come.
  h['settings.update'] = (a) => ({ ...saved(), ...(a as { patch: Partial<Settings> }).patch });
  h['sources.list'] = () => data.sources ?? [makeSource('s1', { name: 'Night Portal' })];
  h['parental.status'] = () => ({ ...PARENTAL_OFF, ...data.parental });
  h['parental.check'] = () => [];
  h['positions.continueWatching'] = () => data.half ?? [];
  h['positions.get'] = () => null;
  h['positions.forSeries'] = () => [];
  h['favorites.list'] = () => data.favorites ?? [];
  h['recent.list'] = () => data.recent ?? [];
  h['catalog.recentlyAdded'] = (a) => ((a as { contentType: string }).contentType === 'movie' ? data.movies : data.shows) ?? [];
  h['catalog.channels'] = () => ({ items: data.channels ?? [], total: data.channels?.length ?? 0 });
  h['catalog.item'] = (a) => {
    const row = data.items?.[(a as { ref: ItemRef }).ref.itemId];
    if (!row) throw new Error('not found');
    return row;
  };
  h['epg.nowNext'] = () => data.nowNext ?? {};
  h['epg.programs'] = () => [];
  h['watchlist.list'] = () => data.saved ?? [];
  h['lists.list'] = () => [];
  h['channels.edits'] = () => [];
  // What the shell around it asks. Without an answer a question fails, and is asked again by the next part that wants it.
  for (const cmd of ['services.list', 'downloads.list', 'recordings.list', 'account.statusAll']) h[cmd] = () => [];
  h['app.info'] = () => ({ version: '0.0.0', dataDir: '/data', platform: 'linux', isDesktop: false, logFile: '/data/log', proxyBase: null, updaterAvailable: false });
  return data;
}

/** The calls Home made of one command, their arguments. */
export const asked = (cmd: string): unknown[] => rpcMock.calls.filter((c) => c.cmd === cmd).map((c) => c.args);

/** The shell with Home in it, and pages that only say where one landed. */
export function homeRoutes(layout: RouteObject['element'], shellRoutes: RouteObject[]): RouteObject[] {
  const page = (path: string) => ({ path, element: <Page>{`${path} page`}</Page> });
  return [{ path: '/', element: layout, children: [...shellRoutes, { path: 's/:sourceId/*', element: <Page>source page</Page> }, ...['recent', 'favorites', 'search', 'epg', 'sports', 'my-list', 'sources'].map(page)] }];
}

/**
 * An accessible name as it is heard: without the marks that keep each part of it in its own writing
 * direction (`joinList`).
 */
export const spoken = (name: string | null | undefined): string => (name ?? '').replace(/[\u2066-\u2069]/g, '');

/** For a role query's `name`: the name as it is heard matches. */
export const says = (what: string | RegExp) => (name: string) => (typeof what === 'string' ? spoken(name) === what : what.test(spoken(name)));

/** The names of a row's cards, as they are heard. */
export const cardNames = (row: HTMLElement): string[] => [...row.querySelectorAll('[data-rail-card], [data-now-tile]')].map((c) => spoken(c.getAttribute('aria-label')));

/** One of Home's rows, once its cards have taken the place of its placeholder. */
export async function row(id: string): Promise<HTMLElement> {
  await waitFor(() => expect(cardNames(screen.getByTestId(`dashboard-rail-${id}`))).not.toEqual([]));
  return screen.getByTestId(`dashboard-rail-${id}`);
}

/** Rests the pointer on a poster until its card opens. A test has no layout, so the picture is given a size. */
export async function restOn(poster: HTMLElement): Promise<HTMLElement> {
  const cell = poster.closest<HTMLElement>('[data-open-cell]')!;
  cell.querySelector<HTMLElement>('[data-open-art]')!.getBoundingClientRect = () => ({ left: 100, top: 100, right: 268, bottom: 352, x: 100, y: 100, width: 168, height: 252, toJSON: () => null });
  fireEvent.pointerMove(poster, { clientX: 150, clientY: 150 });
  await waitFor(() => expect(cell.querySelector('[data-open-card]:not([inert])')).toBeTruthy());
  return cell.querySelector<HTMLElement>('[data-open-card]')!;
}

export const hero = (): HTMLElement => screen.getByTestId('home-hero');
/** What the picture is of. */
export const heroTitle = (): string => within(hero()).getByRole('heading', { level: 2 }).textContent ?? '';
/** The stills under it, as they are heard. */
export const stills = (): string[] => within(hero()).queryAllByRole('tab').map((b) => spoken(b.getAttribute('aria-label')));
