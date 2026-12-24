/**
 * What the tools of Movies, Series and their categories offer, and how the address of a grid keeps it:
 * the order of the titles (`sort`, `dir`), the years (`yf`, `yt`) and how good they are (`ratings`).
 */

import { SERVICE_IDS, type ServiceId, type SortDir, type SourceKind } from '@/api/types';

import { ALL_RATINGS_PARAM, defaultDir, type GridParams, type VodSortKey } from './paging';
import { YEAR_FROM_PARAM, YEAR_TO_PARAM } from './years';

/** History state of a link from Movies or Series into a category: its Back and Escape step back to that page. */
export const FROM_LANDING = { fromLanding: true } as const;

/** Each order the titles can take, the usual way round first, then the other way round. */
export interface SortPick {
  value: string;
  sort: VodSortKey;
  dir: SortDir;
  /** Its text's key: "Recently added", "A to Z". */
  text: 'sort_added' | `sort_${VodSortKey}_${SortDir}`;
}

const pick = (sort: VodSortKey, dir: SortDir): SortPick => ({
  value: `${sort}-${dir}`,
  sort,
  dir,
  text: sort === 'added' && dir === 'desc' ? 'sort_added' : `sort_${sort}_${dir}`,
});

/** Best first: what people look for. */
const ORDER: readonly VodSortKey[] = ['added', 'rating', 'year', 'name'];
const SORT_PICKS: readonly SortPick[] = [
  ...ORDER.map((s) => pick(s, defaultDir(s))),
  ...ORDER.map((s) => pick(s, defaultDir(s) === 'asc' ? 'desc' : 'asc')),
];
/** A portal sorts its own lists: by when a title was added, or by name, each one way only. */
const PORTAL_PICKS: readonly SortPick[] = [pick('added', 'desc'), pick('name', 'asc')];

export function sortPicks(kind: SourceKind | undefined): readonly SortPick[] {
  return kind === 'stalker' ? PORTAL_PICKS : SORT_PICKS;
}

/** The order a grid is in, as one of `picks`. A link may ask a portal for one it does not have: it answers with the newest. */
export function sortPickOf(picks: readonly SortPick[], { sort, dir }: Pick<GridParams, 'sort' | 'dir'>): SortPick {
  return picks.find((p) => p.sort === sort && p.dir === dir) ?? picks.find((p) => p.sort === sort) ?? picks[0]!;
}

/** "7 and up", as offered. */
const RATINGS: readonly number[] = [6, 7, 8, 9];

/** The ratings to offer: the usual ones, the one from Settings and the one that is on. */
export function ratingSteps(...also: number[]): number[] {
  return [...new Set([...RATINGS, ...also.filter((r) => r > 0)])].sort((a, b) => a - b);
}

/** `params` with this order. */
export function withSort(params: URLSearchParams, { sort, dir }: Pick<SortPick, 'sort' | 'dir'>): URLSearchParams {
  const next = new URLSearchParams(params);
  next.set('sort', sort);
  next.set('dir', dir);
  return next;
}

/** `params` with this lowest rating: 0 for any, the one from Settings needs no word in the address. */
export function withRating(params: URLSearchParams, rating: number, setting: number): URLSearchParams {
  const next = new URLSearchParams(params);
  if (rating === setting) next.delete(ALL_RATINGS_PARAM);
  else next.set(ALL_RATINGS_PARAM, rating > 0 ? String(rating) : 'all');
  return next;
}

/** What goes along from one category to another. Words looked for in one stay with it. */
const KEPT = ['sort', 'dir', YEAR_FROM_PARAM, YEAR_TO_PARAM, ALL_RATINGS_PARAM];

/** The picks of `params` as the end of a grid's address, or ''. */
export function keptPicks(params: URLSearchParams): string {
  const kept = new URLSearchParams();
  for (const name of KEPT) {
    const value = params.get(name);
    if (value) kept.set(name, value);
  }
  const text = kept.toString();
  return text ? `?${text}` : '';
}

/** `params` without what narrows the titles; the order stays. */
export function withoutFilters(params: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const name of ['q', YEAR_FROM_PARAM, YEAR_TO_PARAM, ALL_RATINGS_PARAM]) next.delete(name);
  return next;
}

/** Movies or Series with the categories of one service alone. */
export const serviceHref = (sectionHref: string, service: ServiceId): string => `${sectionHref}?service=${service}`;

/** The service such an address names, or none. */
export const readService = (params: URLSearchParams): ServiceId | undefined => SERVICE_IDS.find((id) => id === params.get('service'));
