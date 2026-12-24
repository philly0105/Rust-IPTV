/**
 * Search result grouping for the global and per-source search pages.
 *
 * `catalog.search` returns `{live, movies, series}` across every source; the
 * per-source page for a Stalker portal adds `stalker.search` pages because
 * Stalker VOD is not synced into SQLite. This module flattens all of it into
 * three groups of display hits, de-duplicated by item ref, each tagged with the
 * owning source for its badge.
 */

import type { CatalogSearchResult } from '@/api/rpc';
import { itemKey, type Channel, type ItemRef, type SeriesItem, type Source, type SourceKind, type VodItem } from '@/api/types';
import { groupRegion, readRegion } from '@/features/live/lib/groupRegion';
import { isSeparatorName, splitPlaceTag } from '@/lib/channelName';

import { itemLanguage, type ItemLanguage } from './language';

export const MIN_QUERY_LENGTH = 2;
/**
 * Per-type result caps the "Show more" control steps through. `catalog.search`
 * applies `limit` to live, movies, and series separately and clamps it to
 * `SEARCH_SERVER_MAX`, so steps above that are skipped (see `searchLimitSteps`).
 */
export const SEARCH_LIMIT_STEPS: readonly number[] = [60, 200, 1000];
/** Server-side clamp on `catalog.search` `limit` (crates/iptv-core/src/catalog/rpc.rs `search`). */
export const SEARCH_SERVER_MAX = 1001;
/** First step: results per type before the user asks for more. */
export const SEARCH_LIMIT = 60;

/**
 * Steps reachable under the server clamp, each with room for its probe row
 * (`n + 1 <= max`); ends at the clamp only when the clamp lies past the last
 * step's probe, so a 1001 clamp gives `[60, 200, 1000]`.
 */
export function searchLimitSteps(max = SEARCH_SERVER_MAX): number[] {
  const steps = SEARCH_LIMIT_STEPS.filter((n) => n + 1 <= max);
  if (steps.length === 0 || (steps[steps.length - 1] ?? 0) < max - 1) steps.push(max);
  return steps;
}

/** The next cap after `limit`, or undefined at the last reachable step. */
export function nextSearchLimit(limit: number, max = SEARCH_SERVER_MAX): number | undefined {
  return searchLimitSteps(max).find((n) => n > limit);
}

/** `limit` to send: one extra row per type reveals whether more exist, within the server clamp. */
export function searchRequestLimit(limit: number, max = SEARCH_SERVER_MAX): number {
  return Math.min(limit + 1, max);
}

export type SearchMore = Record<SearchGroupKind, boolean>;

/**
 * Trims each type to `limit` and reports which types have more matches than
 * shown. Below the clamp the extra probe row decides; at the clamp a full page
 * means "probably more" (the server cannot say).
 */
export function capSearchResult(
  result: CatalogSearchResult | undefined,
  limit: number,
  max = SEARCH_SERVER_MAX,
): { result: CatalogSearchResult | undefined; more: SearchMore } {
  const more: SearchMore = { live: false, movies: false, series: false };
  if (!result) return { result, more };
  const atClamp = limit >= max;
  const cap = <T>(kind: SearchGroupKind, list: T[] | undefined): T[] => {
    const items = list ?? [];
    more[kind] = atClamp ? items.length >= max : items.length > limit;
    return items.length > limit ? items.slice(0, limit) : items;
  };
  return {
    result: { live: cap('live', result.live), movies: cap('movies', result.movies), series: cap('series', result.series) },
    more,
  };
}

/**
 * The result with the channels a typed number names (`catalog.channelByNumber`) first among its
 * channels, each listed once; with none, the result itself.
 */
export function withNumberHits(result: CatalogSearchResult | undefined, numbered: readonly Channel[]): CatalogSearchResult | undefined {
  if (numbered.length === 0) return result;
  const first = new Set(numbered.map((c) => itemKey(c.ref)));
  const live = result?.live ?? [];
  return { live: [...numbered, ...live.filter((c) => !first.has(itemKey(c.ref)))], movies: result?.movies ?? [], series: result?.series ?? [] };
}

/** A channel's place as its provider tags it: the tag on its name ("US" for "US: ESPN2"), else its group's ("US| SPORTS"). */
function channelRegion(c: Channel): string | null {
  const tag = splitPlaceTag(c.name).tag;
  if (tag) return tag.normalize('NFKC');
  return c.categoryName ? groupRegion(c.categoryName) : null;
}

/** The region the browser's language names ("US" for en-US, "UK" for en-GB, as playlists write it), or null. */
function localeRegion(): string | null {
  try {
    const region = new Intl.Locale(navigator.language).maximize().region;
    return region === 'GB' ? 'UK' : (region ?? null);
  } catch {
    return null;
  }
}

/**
 * The region a source's channels are ranked for: the one picked in its Live TV groups, else the
 * browser language's.
 */
function userRegion(sourceId: string): string | null {
  return readRegion(`${sourceId}:live`) ?? localeRegion();
}

/**
 * Channel hits as the searches list them (realdata-08). A provider's heading rows ("####### ESPN+
 * #######") are no channels and drop out. Of the rest, those in the user's region (userRegion) come
 * first, and within each, those holding every typed word whole ("ESPN HD" for "espn", not "ESPN2");
 * otherwise the core's order stays. The core ranks and caps the list before it gets here, so on a
 * huge playlist this orders the first page only: ranking every match needs `catalog.search` itself.
 */
export function rankChannels(channels: readonly Channel[], query: string): Channel[] {
  const terms = searchTerms(query);
  const regions = new Map<string, string | null>();
  const score = (c: Channel) => {
    let region = regions.get(c.ref.sourceId);
    if (region === undefined) {
      region = userRegion(c.ref.sourceId);
      regions.set(c.ref.sourceId, region);
    }
    const words = searchTerms(splitPlaceTag(c.name).name);
    const exact = terms.length > 0 && terms.every((t) => words.includes(t));
    return (region && channelRegion(c) === region ? 2 : 0) + (exact ? 1 : 0);
  };
  return channels
    .filter((c) => !isSeparatorName(c.name))
    .map((c, i) => ({ c, i, s: score(c) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.c);
}

export type SearchGroupKind = 'live' | 'movies' | 'series';
export const SEARCH_GROUP_ORDER: readonly SearchGroupKind[] = ['movies', 'series', 'live'];

export interface SearchHit {
  key: string;
  group: SearchGroupKind;
  ref: ItemRef;
  title: string;
  /** Year for VOD (a channel's card reads its number and group from the channel). */
  meta?: string;
  imageUrl?: string;
  sourceId: string;
  sourceName: string;
  sourceKind?: SourceKind;
  /** Detail route for movies and series; live hits play instead. */
  href?: string;
  item: Channel | VodItem | SeriesItem;
}

export interface SearchGroup {
  kind: SearchGroupKind;
  hits: SearchHit[];
}

export interface SourceFacet {
  sourceId: string;
  sourceName: string;
  count: number;
  /** The source has hits in a type that hit its cap, so `count` is a lower bound ("N+"). */
  partial: boolean;
}

/** Trimmed query, or '' when it is too short to search. */
export function normalizeQuery(q: string | null | undefined): string {
  const t = (q ?? '').trim().replace(/\s+/g, ' ');
  return t.length >= MIN_QUERY_LENGTH ? t : '';
}

/** Lower case without accents, as the core's search index folds text. */
function foldText(s: string): string {
  return s.normalize('NFD').replace(/\p{M}+/gu, '').toLocaleLowerCase();
}

/** The words of a text or query, split where the core splits search terms (`fts_query`: at anything not a letter or digit). */
export function searchTerms(text: string): string[] {
  return foldText(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/**
 * True when every title matching `next` also matches `prev` (L3-vod-5): `next` only adds letters or
 * words to the end of `prev`, so the answer to `prev` can preview the answer to `next`.
 */
export function narrowsQuery(next: string, prev: string): boolean {
  if (!prev || next === prev) return false;
  return foldText(next).startsWith(foldText(prev));
}

/**
 * The core's word-prefix match, on the client: every term starts a word of the title. Stricter
 * than the core (which also matches other fields, and substrings when no word matches), so a
 * preview filtered with it holds only titles the new answer can hold too.
 */
export function previewMatches(title: string, terms: readonly string[]): boolean {
  if (terms.length === 0) return false;
  const words = searchTerms(title);
  return terms.every((term) => words.some((w) => w.startsWith(term)));
}

/**
 * The results on screen narrowed to a longer query while its answer loads (L3-vod-5): typing
 * 'the' after 'th' answers within a frame of the key from what 'th' found. Groups left empty
 * drop out; when nothing is left, the old results stay as they are rather than flash "No results".
 */
export function previewGroups(groups: SearchGroup[], terms: readonly string[]): SearchGroup[] {
  const narrowed = groups
    .map((g) => {
      const hits = g.hits.filter((h) => previewMatches(h.title, terms));
      return hits.length === g.hits.length ? g : { ...g, hits };
    })
    .filter((g) => g.hits.length > 0);
  return narrowed.length > 0 ? narrowed : groups;
}

export function detailHref(ref: ItemRef): string | undefined {
  const sid = encodeURIComponent(ref.sourceId);
  const iid = encodeURIComponent(ref.itemId);
  if (ref.contentType === 'movie') return `/s/${sid}/movie/${iid}`;
  if (ref.contentType === 'series') return `/s/${sid}/series/${iid}`;
  return undefined;
}

function sourceLookup(sources: Source[]): (id: string) => { name: string; kind?: SourceKind } {
  const map = new Map(sources.map((s) => [s.id, s]));
  return (id) => {
    const s = map.get(id);
    return s ? { name: s.name, kind: s.kind } : { name: id };
  };
}

export interface GroupInput {
  result?: CatalogSearchResult;
  /** Extra provider-side results (Stalker portal search). */
  extraMovies?: VodItem[];
  extraSeries?: SeriesItem[];
  sources: Source[];
  /** Restrict to one source (facet filter). */
  sourceFilter?: string;
}

export function groupSearchResults(input: GroupInput): SearchGroup[] {
  const lookup = sourceLookup(input.sources);
  const seen = new Set<string>();
  const groups: Record<SearchGroupKind, SearchHit[]> = { live: [], movies: [], series: [] };

  const push = (group: SearchGroupKind, item: Channel | VodItem | SeriesItem, hit: Omit<SearchHit, 'key' | 'group' | 'sourceId' | 'sourceName' | 'sourceKind' | 'item' | 'ref'>) => {
    const ref = item.ref;
    if (input.sourceFilter && ref.sourceId !== input.sourceFilter) return;
    const key = itemKey(ref);
    if (seen.has(key)) return;
    seen.add(key);
    const src = lookup(ref.sourceId);
    const full: SearchHit = { key, group, ref, item, sourceId: ref.sourceId, sourceName: src.name, ...hit };
    if (src.kind) full.sourceKind = src.kind;
    groups[group].push(full);
  };

  for (const m of [...(input.result?.movies ?? []), ...(input.extraMovies ?? [])]) {
    push('movies', m, compact({ title: m.title, meta: m.year?.toString(), imageUrl: m.posterUrl, href: detailHref(m.ref) }));
  }
  for (const s of [...(input.result?.series ?? []), ...(input.extraSeries ?? [])]) {
    push('series', s, compact({ title: s.title, meta: s.year?.toString(), imageUrl: s.posterUrl, href: detailHref(s.ref) }));
  }
  for (const c of input.result?.live ?? []) {
    // A provider's heading row is no channel to play.
    if (isSeparatorName(c.name)) continue;
    push('live', c, compact({ title: c.name, imageUrl: c.logoUrl }));
  }

  return SEARCH_GROUP_ORDER.map((kind) => ({ kind, hits: groups[kind] })).filter((g) => g.hits.length > 0);
}

/** A poster hit and the other sources that carry the same title. */
export interface GroupedHit {
  hit: SearchHit;
  others: SearchHit[];
}

/** A title as the duplicate check compares it: case, accents and punctuation aside. */
function titleKey(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Folds movie and series hits for the same title from several sources into one (critique: search,
 * the same film twice with two clipped source badges): same kind, the same base title and the same
 * year (or none on both). The first, best-ranked hit leads; its detail page lists the others under
 * "Other sources". Two copies in one source (an HD and a 4K entry) stay apart, and channels are
 * never folded.
 */
export function groupDuplicateHits(hits: readonly SearchHit[]): GroupedHit[] {
  const out: GroupedHit[] = [];
  const byKey = new Map<string, GroupedHit>();
  for (const h of hits) {
    if (h.group === 'live') {
      out.push({ hit: h, others: [] });
      continue;
    }
    const item = h.item as VodItem | SeriesItem;
    const key = `${h.group}|${titleKey(item.titleBase || h.title)}|${item.year ?? ''}`;
    const lead = byKey.get(key);
    if (lead && lead.hit.sourceId !== h.sourceId && !lead.others.some((o) => o.sourceId === h.sourceId)) {
      lead.others.push(h);
      continue;
    }
    const group: GroupedHit = { hit: h, others: [] };
    if (!lead) byKey.set(key, group);
    out.push(group);
  }
  return out;
}

/** What tells one copy of a title from another: the language it is in, its source, or both. */
export interface Apart {
  language?: ItemLanguage;
  sourceName?: string;
}

/**
 * For every title that is there more than once, what sets each copy apart, by the hit's key: posters
 * of one film look the same. The language where each copy has another, else the source, else both.
 * A title that is there once is not in it.
 */
export function tellApart(hits: readonly SearchHit[]): ReadonlyMap<string, Apart> {
  const alike = new Map<string, SearchHit[]>();
  for (const h of hits) {
    if (h.group === 'live') continue;
    const item = h.item as VodItem | SeriesItem;
    const key = `${h.group}|${titleKey(item.titleBase || h.title)}|${item.year ?? ''}`;
    const copies = alike.get(key);
    if (copies) copies.push(h);
    else alike.set(key, [h]);
  }
  const out = new Map<string, Apart>();
  for (const copies of alike.values()) {
    if (copies.length < 2) continue;
    const spoken = copies.map((h) => itemLanguage(h.title, (h.item as VodItem | SeriesItem).categoryName));
    const languages = new Set(spoken.map((l) => l?.code)).size;
    const sources = new Set(copies.map((h) => h.sourceId)).size;
    copies.forEach((h, i) => {
      const language = spoken[i];
      const byLanguage = languages > 1 && language;
      const bySource = sources > 1 && !(languages === copies.length && language);
      if (byLanguage || bySource) out.set(h.key, { ...(byLanguage ? { language } : {}), ...(bySource ? { sourceName: h.sourceName } : {}) });
    });
  }
  return out;
}

/** One source searched on its own: the groups its facet view shows, and which of its types hit the cap. */
export interface SourceSearch {
  groups: SearchGroup[];
  more: SearchMore;
}

/**
 * Per-source hit counts across all groups, largest first, for the source
 * filter chips.
 *
 * Counts come from the global search, whose hits each carry their source. It
 * ranks every source together, so when a type hits its cap (`more`, from
 * `capSearchResult`) a source's share of that list is only a lower bound:
 * every source with hits in a capped type is marked partial ("N+").
 * `perSource` holds sources already searched alone (the search page passes
 * the picked facet, whose own results are on screen; no source is searched
 * just to count it). Where a type is capped, a source with an entry takes its
 * count from it, reading "N+" only when its own search hit the cap (then the
 * larger of the two counts), and a source with no global hits can still get a
 * chip.
 */
export function sourceFacets(groups: SearchGroup[], more?: SearchMore, perSource?: ReadonlyMap<string, SourceSearch>): SourceFacet[] {
  const map = new Map<string, SourceFacet>();
  for (const g of groups) {
    for (const h of g.hits) {
      const f = map.get(h.sourceId) ?? { sourceId: h.sourceId, sourceName: h.sourceName, count: 0, partial: false };
      f.count += 1;
      if (more?.[g.kind]) f.partial = true;
      map.set(h.sourceId, f);
    }
  }
  const anyCapped = !!more && (more.live || more.movies || more.series);
  if (anyCapped && perSource) {
    for (const [sourceId, own] of perSource) {
      const count = own.groups.reduce((n, g) => n + g.hits.length, 0);
      const first = own.groups[0]?.hits[0];
      if (count === 0 || !first) {
        map.delete(sourceId);
        continue;
      }
      const partial = own.groups.some((g) => own.more[g.kind]);
      // A capped own search is a lower bound too; after "Show more" the global share can be the larger one.
      const shared = map.get(sourceId)?.count ?? 0;
      map.set(sourceId, { sourceId, sourceName: first.sourceName, count: partial ? Math.max(count, shared) : count, partial });
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.sourceName.localeCompare(b.sourceName));
}

/** Splits a Stalker search page (VodItem | SeriesItem) by ref content type. */
export function splitStalkerResults(items: (VodItem | SeriesItem)[]): { movies: VodItem[]; series: SeriesItem[] } {
  const movies: VodItem[] = [];
  const series: SeriesItem[] = [];
  for (const it of items) {
    if (it.ref.contentType === 'series') series.push(it as SeriesItem);
    else movies.push(it as VodItem);
  }
  return { movies, series };
}

function compact<T extends object>(o: T): T {
  const out = {} as T;
  for (const [k, v] of Object.entries(o)) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}

interface PageLike {
  items?: unknown;
}

function refsIn(data: unknown): ItemRef[] {
  const list = Array.isArray(data) ? data : Array.isArray((data as PageLike | undefined)?.items) ? ((data as PageLike).items as unknown[]) : [];
  const out: ItemRef[] = [];
  for (const it of list) {
    const ref = (it as { ref?: ItemRef } | null)?.ref;
    if (ref && typeof ref.itemId === 'string') out.push(ref);
  }
  return out;
}

/**
 * Stalker serves VOD-as-series rows (`is_series=1`) from `stalker.movies` with
 * `ref.contentType = 'series'`. Grids route those to the series page; this
 * catches a movie URL reached any other way (typed, stale link) by checking
 * the cached Stalker pages for a series row with the same id.
 */
export function isCachedStalkerSeries(cached: Iterable<unknown>, sourceId: string, itemId: string): boolean {
  for (const data of cached) {
    for (const ref of refsIn(data)) {
      if (ref.sourceId === sourceId && ref.itemId === itemId && ref.contentType === 'series') return true;
    }
  }
  return false;
}
