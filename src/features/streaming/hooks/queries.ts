/**
 * Data hooks of the Streaming page. Keys are `[cmd, args]` through `useRpcQuery`, so the shell's
 * prefix invalidation (`invalidate('services.')`) and the per-command timings reach them.
 *
 * Hooks that build their own arguments hand out one shared object per distinct value and hash it
 * once, so a tab full of rows does not build and hash a fresh key on every render.
 */

import { hashKey, useQuery, type QueryKey, type UseQueryResult } from '@tanstack/react-query';
import { useMemo } from 'react';

import { READ_TIMEOUT_MS, rpcKey, useRpcQuery, type RpcQueryOptions } from '@/api/query';
import type { RpcError } from '@/api/transport';
import { rpcRaw } from '@/api/transport';
import type {
  Page,
  PlaybackPosition,
  ServiceGroup,
  ServiceId,
  ServiceKind,
  ServiceRow,
  ServiceSummary,
  ServiceTitle,
  ServiceTitlesArgs,
  StreamingSettings,
  WatchlistEntry,
} from '@/api/types';
import { DEFAULT_SETTINGS, SERVICE_FACETS, type ServiceFacet } from '@/api/types';

import { serviceArgs as buildServiceArgs, serviceContinueArgs, serviceRowsArgs, serviceTitlesArgs, serviceTitlesPageArgs } from '../args';

// ---------------------------------------------------------------------------
// Shared argument objects
// ---------------------------------------------------------------------------

/** Hashes per argument object, then per command: `services.groups` and `services.myList` share one `{ service }`. */
const keyHashes = new WeakMap<object, Map<unknown, string>>();

/**
 * TanStack's own hash, so every reader of the same arguments shares the cache entry, worked out
 * once per command and argument object. The objects it sees are never changed after they are built.
 */
function sharedKeyHash(key: QueryKey): string {
  const [cmd, args] = key;
  if (typeof args !== 'object' || args === null) return hashKey(key);
  let byCmd = keyHashes.get(args);
  if (!byCmd) keyHashes.set(args, (byCmd = new Map()));
  let hash = byCmd.get(cmd);
  if (hash === undefined) {
    hash = hashKey(key);
    byCmd.set(cmd, hash);
  }
  return hash;
}

/** One frozen object per distinct value of `parts`: the cache key is the parts joined. */
function interned<T extends object>(cache: Map<string, T>, parts: readonly (string | number | undefined)[], build: () => T): T {
  const id = parts.map((p) => (p === undefined ? '' : String(p))).join('\u0000');
  let value = cache.get(id);
  if (!value) cache.set(id, (value = Object.freeze(build())));
  return value;
}

const serviceArgsCache = new Map<string, { service: ServiceId }>();
const rowsArgsCache = new Map<string, { service: ServiceId; kind?: ServiceKind; lang?: string }>();
const continueArgsCache = new Map<string, { service: ServiceId; limit?: number }>();

function serviceArgs(service: ServiceId): { service: ServiceId } {
  return interned(serviceArgsCache, [service], () => buildServiceArgs(service));
}

function withSharedHash(opts: RpcQueryOptions | undefined): RpcQueryOptions {
  return { queryKeyHashFn: sharedKeyHash, ...opts };
}

// ---------------------------------------------------------------------------
// Services and tabs
// ---------------------------------------------------------------------------

/** `services.list`: every service with titles, most titles first. */
export function useServices(opts?: RpcQueryOptions): UseQueryResult<ServiceSummary[], RpcError> {
  return useRpcQuery('services.list', undefined, opts);
}

/**
 * `list` minus hidden services, in the user's order first, then as returned. An answer that is not
 * a list (a mismatched or broken server) gives no tabs instead of throwing in every reader: the
 * frame and the shell's sidebar row both call this while they render.
 */
export function visibleServices(list: readonly ServiceSummary[] | undefined, streaming: StreamingSettings): ServiceSummary[] {
  if (!Array.isArray(list) || list.length === 0) return [];
  const hidden = new Set(streaming.hidden);
  const byId = new Map<string, ServiceSummary>();
  for (const s of list) if (!hidden.has(s.id) && !byId.has(s.id)) byId.set(s.id, s);
  const out: ServiceSummary[] = [];
  for (const id of streaming.order) {
    const s = byId.get(id);
    if (s) {
      out.push(s);
      byId.delete(id);
    }
  }
  // What is left keeps the core's order (most titles first).
  for (const s of byId.values()) out.push(s);
  return out;
}

/**
 * The tabs to show. `ready` turns true once both `services.list` and the settings have answered;
 * until then `services` is empty, and a failed `services.list` keeps it false so a passing error
 * is never taken for "no tabs". An answer that is not a list counts as failed.
 */
export function useVisibleServices(): { services: ServiceSummary[]; ready: boolean } {
  const list = useServices();
  const settings = useRpcQuery('settings.get', undefined);
  const streaming = settings.data?.streaming ?? DEFAULT_SETTINGS.streaming;
  const services = useMemo(() => visibleServices(list.data, streaming), [list.data, streaming]);
  return { services, ready: Array.isArray(list.data) && settings.data !== undefined };
}

/** `services.groups`: the groups feeding a tab, hidden and left-out ones flagged. */
export function useServiceGroups(service: ServiceId, opts?: RpcQueryOptions): UseQueryResult<ServiceGroup[], RpcError> {
  return useRpcQuery('services.groups', serviceArgs(service), withSharedHash(opts));
}

/** `services.rows`: the rows a tab shows under a kind and language. */
export function useServiceRows(
  service: ServiceId,
  scope?: { kind?: ServiceKind; lang?: string },
  opts?: RpcQueryOptions,
): UseQueryResult<ServiceRow[], RpcError> {
  const kind = scope?.kind;
  const lang = scope?.lang;
  const args = interned(rowsArgsCache, [service, kind, lang], () => serviceRowsArgs(service, kind, lang));
  return useRpcQuery('services.rows', args, withSharedHash(opts));
}

// ---------------------------------------------------------------------------
// Titles
// ---------------------------------------------------------------------------

/**
 * `services.titles` for one row or list. Pass the same object while the arguments stay the same
 * (from {@link rowTitlesArgs} in a `useMemo`, say): its key is then hashed once.
 */
export function useServiceTitles(args: ServiceTitlesArgs, opts?: RpcQueryOptions): UseQueryResult<Page<ServiceTitle>, RpcError> {
  return useRpcQuery('services.titles', args, withSharedHash(opts));
}

const pageArgsCache = new WeakMap<ServiceTitlesArgs, Map<string, ServiceTitlesArgs>>();

/** The arguments of one grid page, shared by every cell of that page. */
function pageArgs(args: ServiceTitlesArgs, pageIndex: number, pageSize: number): ServiceTitlesArgs {
  let byPage = pageArgsCache.get(args);
  if (!byPage) pageArgsCache.set(args, (byPage = new Map()));
  return interned(byPage, [pageIndex, pageSize], () => serviceTitlesPageArgs(args, pageIndex, pageSize));
}

/** Same grid slot: the same service, kind and facet at the same offset and size. Sort, search, language or years may differ. */
function sameSlot(a: QueryKey, b: QueryKey): boolean {
  const x = a[1] as ServiceTitlesArgs | null | undefined;
  const y = b[1] as ServiceTitlesArgs | null | undefined;
  if (a[0] !== b[0] || !x || !y) return false;
  return x.service === y.service && x.kind === y.kind && x.facet === y.facet && x.offset === y.offset && x.limit === y.limit;
}

/**
 * Sparse paging for grids, one query per page, like `useVodPage`: cells subscribe to the page that
 * holds them. A new sort, search, language or year range keeps the slot's previous titles on screen
 * until the new page answers, so the grid refills in place instead of dropping to skeletons.
 * `fetchNow` false holds the request (a page the user is flinging past); cached data still shows.
 * `args.offset` and `args.limit` are replaced by the page's own.
 */
export function useServiceTitlesPage(
  args: ServiceTitlesArgs,
  pageIndex: number,
  pageSize: number,
  fetchNow = true,
): UseQueryResult<Page<ServiceTitle>, RpcError> {
  const req = pageArgs(args, pageIndex, pageSize);
  const queryKey = rpcKey('services.titles', req);
  return useQuery<Page<ServiceTitle>, RpcError>({
    queryKey,
    queryKeyHashFn: sharedKeyHash,
    queryFn: async ({ signal }) => (await rpcRaw('services.titles', req, { signal, timeoutMs: READ_TIMEOUT_MS })) as Page<ServiceTitle>,
    enabled: fetchNow,
    placeholderData: (prev, prevQuery) => (prev && prevQuery && sameSlot(prevQuery.queryKey, queryKey) ? prev : undefined),
  });
}

// ---------------------------------------------------------------------------
// Continue watching and My List
// ---------------------------------------------------------------------------

/** `services.continueWatching`: resume points of the service's titles, newest first. */
export function useServiceContinue(service: ServiceId, limit?: number): UseQueryResult<PlaybackPosition[], RpcError> {
  const args = interned(continueArgsCache, [service, limit], () => serviceContinueArgs(service, limit));
  return useRpcQuery('services.continueWatching', args, withSharedHash(undefined));
}

/** `services.myList`: My List entries of the service's titles, in My List order. */
export function useServiceMyList(service: ServiceId): UseQueryResult<WatchlistEntry[], RpcError> {
  return useRpcQuery('services.myList', serviceArgs(service), withSharedHash(undefined));
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

type RowShape = Pick<ServiceRow, 'id' | 'kind' | 'facet' | 'year' | 'sort'>;

/** The `services.titles` arguments of a row under a scope. A row's own kind wins over the scope's. */
export function rowTitlesArgs(row: RowShape, scope: { service: ServiceId; kind?: ServiceKind; lang?: string }): ServiceTitlesArgs {
  return serviceTitlesArgs({
    service: scope.service,
    kind: row.kind ?? scope.kind,
    facet: row.facet,
    lang: scope.lang,
    yearFrom: row.year,
    yearTo: row.year,
    sort: row.sort,
  });
}

/** Facets that never get a row of their own: `dolby-vision` joins the `uhd` row, `hevc` and `dolby-audio` none. */
const ROWLESS_FACETS: ReadonlySet<string> = new Set<ServiceFacet>(['dolby-vision', 'hevc', 'dolby-audio']);
const FACET_SET: ReadonlySet<string> = new Set(SERVICE_FACETS);

function isRowFacet(value: string): value is ServiceFacet {
  return FACET_SET.has(value) && !ROWLESS_FACETS.has(value);
}

const YEAR_ROW = /^year-(\d{4})$/;
const YEAR_MIN = 1900;
const YEAR_MAX = 2100;

/** Parses a :rowId back into the row's shape, or null for an id `services.rows` never gives. */
export function rowFromId(rowId: string): RowShape | null {
  switch (rowId) {
    case 'new':
      return { id: rowId, sort: 'added' };
    case 'top':
      return { id: rowId, sort: 'rating' };
    case 'new-series':
      return { id: rowId, kind: 'series', sort: 'added' };
    case 'new-movies':
      return { id: rowId, kind: 'movie', sort: 'added' };
  }
  if (rowId.startsWith('facet-')) {
    const facet = rowId.slice('facet-'.length);
    return isRowFacet(facet) ? { id: rowId, facet, sort: 'added' } : null;
  }
  const year = YEAR_ROW.exec(rowId);
  if (year) {
    const n = Number(year[1]);
    return n >= YEAR_MIN && n <= YEAR_MAX ? { id: rowId, year: n, sort: 'added' } : null;
  }
  return null;
}
