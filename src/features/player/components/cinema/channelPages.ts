import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { batchedItemQuery, queryClient, rpcKey } from '@/api/query';
import { rpc } from '@/api/transport';
import type { Category, Channel, CustomListEntry, ItemRef } from '@/api/types';

import { useHistoryStore } from '../../history';
import type { ZapContext } from '../../store';

/*
 * The channels the player's panel can list, a page at a time. A source or one of its groups comes
 * in pages from the core, sorted by number; a channel list, the favorites and the channels watched
 * before are short enough to be read whole, and are searched here. All of it is the app's own database.
 */

export type ChannelScope =
  | { kind: 'all' }
  | { kind: 'group'; id: string }
  | { kind: 'list'; id: string }
  | { kind: 'favorites'; sourceId?: string | undefined }
  | { kind: 'recent' };

/** A scope's name in keys and tests. */
export function scopeKey(s: ChannelScope): string {
  return s.kind === 'group' || s.kind === 'list' ? `${s.kind}:${s.id}` : s.kind === 'favorites' ? `favorites:${s.sourceId ?? ''}` : s.kind;
}

/** What channel up and down walk now, as the scope the panel opens on. */
export function scopeOf(zap: ZapContext | undefined, sourceId: string | undefined): ChannelScope {
  if (zap?.listId) return { kind: 'list', id: zap.listId };
  if (zap?.favorites) return { kind: 'favorites', sourceId: zap.favorites.sourceId };
  if (zap?.categoryId && zap.sourceId === sourceId) return { kind: 'group', id: zap.categoryId };
  return { kind: 'all' };
}

/** What channel up and down walk after a channel was picked from `scope`; undefined keeps what they walk already. */
export function zapContextFor(scope: ChannelScope, sourceId: string): ZapContext | undefined {
  switch (scope.kind) {
    case 'all':
      return { sourceId };
    case 'group':
      return { sourceId, categoryId: scope.id };
    case 'list':
      return { sourceId, listId: scope.id };
    case 'favorites':
      return { sourceId, favorites: scope.sourceId ? { sourceId: scope.sourceId } : {} };
    case 'recent':
      return undefined;
  }
}

export const PAGE = 100;
/** Pages kept around the visible window; everything else is dropped. */
const KEEP_PAGES = 3;

export interface ChannelCache {
  total: number | null;
  pages: Map<number, Channel[]>;
}

const EMPTY: ChannelCache = { total: null, pages: new Map() };

type PageArgs = Parameters<typeof rpc<'catalog.channels'>>[1];

export function pageArgs(sourceId: string, categoryId: string | undefined, search: string, page: number): PageArgs {
  const args: PageArgs = { sourceId, query: { offset: page * PAGE, limit: PAGE, sort: 'number', dir: 'asc', ...(search ? { search } : {}) } };
  if (categoryId) args.categoryId = categoryId;
  return args;
}

/** Keeps `page` and drops pages far from it, so the panel never holds the whole catalog. */
function withPage(c: ChannelCache, page: number, items: Channel[], total: number): ChannelCache {
  const pages = new Map(c.pages);
  pages.set(page, items);
  for (const k of pages.keys()) if (Math.abs(k - page) > KEEP_PAGES) pages.delete(k);
  return { total, pages };
}

/** A source's channels, or a group's, by number. */
export function useChannelPages(sourceId: string | undefined, categoryId: string | undefined, search: string, enabled: boolean) {
  const [cache, setCache] = useState<ChannelCache>(EMPTY);
  const [failed, setFailed] = useState(false);
  const inflight = useRef(new Set<number>());
  const gen = useRef(0);
  useEffect(() => {
    gen.current++;
    inflight.current.clear();
    setCache(EMPTY);
    setFailed(false);
  }, [sourceId, categoryId, search]);
  const ensure = useCallback(
    (page: number) => {
      if (!enabled || !sourceId || inflight.current.has(page)) return;
      inflight.current.add(page);
      const g = gen.current;
      rpc('catalog.channels', pageArgs(sourceId, categoryId, search, page))
        .then((res) => {
          if (g === gen.current) setCache((c) => withPage(c, page, res.items, res.total));
        })
        .catch(() => {
          if (g === gen.current) setFailed(true);
        })
        .finally(() => inflight.current.delete(page));
    },
    [enabled, sourceId, categoryId, search],
  );
  /** A page fetched elsewhere (finding the playing channel) for the current list. */
  const seed = useCallback((page: number, items: Channel[], total: number) => setCache((c) => withPage(c, page, items, total)), []);
  return { cache, failed, ensure, seed };
}

/** The catalog's rows for `refs`, in their order; what the provider dropped is left out, as zapping leaves it out. */
async function channelsOf(refs: readonly ItemRef[]): Promise<Channel[]> {
  const rows = await Promise.all(refs.map((ref) => queryClient.fetchQuery(batchedItemQuery(ref, 5 * 60_000)).catch(() => undefined)));
  return rows.flatMap((r) => (r && 'isRadio' in r ? [r] : []));
}

async function readWhole(scope: ChannelScope): Promise<Channel[]> {
  if (scope.kind === 'list') {
    const rows: CustomListEntry[] = await rpc('lists.items', { id: scope.id });
    return rows.flatMap((r) => (r.available && r.channel ? [r.channel] : []));
  }
  if (scope.kind === 'favorites') {
    const args = scope.sourceId ? { sourceId: scope.sourceId } : {};
    const entries = await queryClient.fetchQuery({ queryKey: rpcKey('favorites.list', args), queryFn: () => rpc('favorites.list', args), staleTime: 30_000, retry: false });
    const live = entries.filter((e) => e.ref.contentType === 'live').sort((a, b) => a.position - b.position || a.addedAt.localeCompare(b.addedAt));
    return channelsOf(live.map((e) => e.ref));
  }
  return channelsOf(useHistoryStore.getState().entries.map((e) => e.ref));
}

/** A channel list, the favorites or the channels watched before, in their own order. `failed`: it cannot be read (deleted meanwhile). */
export function useWholeList(scope: ChannelScope | null, search: string): { cache: ChannelCache; failed: boolean } {
  const key = scope && scopeKey(scope);
  const [read, setRead] = useState<{ key: string; channels: Channel[] | null } | null>(null);
  useEffect(() => {
    if (!scope || !key) return;
    let live = true;
    readWhole(scope).then(
      (channels) => {
        if (live) setRead({ key, channels });
      },
      () => {
        if (live) setRead({ key, channels: null });
      },
    );
    return () => {
      live = false;
    };
    // `scope` is what `key` names.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const mine = read && read.key === key ? read : null;
  const channels = mine?.channels;
  const cache = useMemo<ChannelCache>(() => {
    if (!channels) return EMPTY;
    const q = search.toLocaleLowerCase();
    const rows = q ? channels.filter((c) => c.name.toLocaleLowerCase().includes(q) || String(c.number ?? '') === q) : channels;
    const pages = new Map<number, Channel[]>();
    for (let p = 0; p * PAGE < rows.length; p++) pages.set(p, rows.slice(p * PAGE, (p + 1) * PAGE));
    return { total: rows.length, pages };
  }, [channels, search]);
  return { cache, failed: mine?.channels === null };
}

/** The source's groups of channels, and the name of the channel list being walked. */
export function useScopeNames(sourceId: string | undefined, listId: string | undefined): { groups: Category[]; listName?: string } {
  const [groups, setGroups] = useState<{ sourceId: string; rows: Category[] } | null>(null);
  const [list, setList] = useState<{ id: string; name: string } | null>(null);
  useEffect(() => {
    if (!sourceId) return;
    let live = true;
    const args = { sourceId, contentType: 'live' as const };
    queryClient.fetchQuery({ queryKey: rpcKey('catalog.categories', args), queryFn: () => rpc('catalog.categories', args), staleTime: 60_000, retry: false }).then(
      (rows) => {
        if (live) setGroups({ sourceId, rows });
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [sourceId]);
  useEffect(() => {
    if (!listId) return;
    let live = true;
    queryClient.fetchQuery({ queryKey: rpcKey('lists.list'), queryFn: () => rpc('lists.list'), staleTime: 60_000, retry: false }).then(
      (rows) => {
        const name = rows.find((l) => l.id === listId)?.name;
        if (live && name) setList({ id: listId, name });
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [listId]);
  const out: { groups: Category[]; listName?: string } = { groups: groups && groups.sourceId === sourceId ? groups.rows : [] };
  if (list && list.id === listId) out.listName = list.name;
  return out;
}
