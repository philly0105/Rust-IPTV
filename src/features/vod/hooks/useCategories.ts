import type { UseQueryResult } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';

import { categoriesArgs } from '@/api/bootPrefetch';
import { useRpcQuery } from '@/api/query';
import type { RpcError } from '@/api/transport';
import type { Category, Source } from '@/api/types';
import { groupRegion, groupRegions, readRegion, writeRegion, type GroupRegion } from '@/features/live/lib/groupRegion';

import type { VodKind } from '../lib/paging';

export interface Categories {
  query: UseQueryResult<Category[], RpcError>;
  /** All of them but the hidden ones, in the provider's order; undefined until they are here. */
  shown: Category[] | undefined;
  hiddenCount: number;
  /**
   * How many titles they can open: the shown categories' counts, which leave out hidden categories and
   * what parental Hide mode drops. A child must not read "60,000 titles" over an empty grid. A portal
   * may not count its categories; there the source's count stands in while any category is shown.
   */
  titles: number | undefined;
  /** The language tags the provider files them under ("EN | ACTION"); empty where it has none. */
  regions: GroupRegion[];
  /** The one they picked, kept per source and section. */
  region: string | null;
  pickRegion(tag: string | null): void;
  /** The shown ones under that tag: the tag's own first, then those without one ("NETFLIX MOVIES"). */
  picked: Category[] | undefined;
}

/**
 * The categories of a source's films or series, asked for once: the pages, the picker and Manage
 * categories read the same answer.
 */
export function useCategories(source: Source | undefined, sourceId: string, kind: VodKind): Categories {
  const query = useRpcQuery('catalog.categories', categoriesArgs(sourceId, kind), { enabled: !!sourceId });
  const shown = useMemo(() => query.data?.filter((c) => !c.hidden), [query.data]);
  const hiddenCount = (query.data?.length ?? 0) - (shown?.length ?? 0);
  const titles = useMemo(() => {
    if (!shown || !source) return undefined;
    const sum = shown.reduce((n, c) => n + Math.max(0, c.itemCount), 0);
    return sum === 0 && shown.length > 0 && source.kind === 'stalker' ? (kind === 'movie' ? source.movieCount : source.seriesCount) : sum;
  }, [shown, source, kind]);

  const scope = `${sourceId}:${kind}`;
  const regions = useMemo(() => groupRegions((shown ?? []).map((c) => c.name)), [shown]);
  // The page stays mounted from one source or section to the next, so the stored pick is read again for a new one.
  const [stored, setStored] = useState(() => ({ scope, tag: readRegion(scope) }));
  let tag = stored.tag;
  if (stored.scope !== scope) {
    tag = readRegion(scope);
    setStored({ scope, tag });
  }
  // A tag the provider no longer has narrows nothing.
  const region = tag && regions.some((r) => r.tag === tag) ? tag : null;
  const pickRegion = useCallback(
    (next: string | null) => {
      writeRegion(scope, next);
      setStored({ scope, tag: next });
    },
    [scope],
  );
  const picked = useMemo(() => (shown && region ? inRegion(shown, region) : shown), [shown, region]);
  return { query, shown, hiddenCount, titles, regions, region, pickRegion, picked };
}

/** `list` narrowed to a language tag: its own first, then the untagged ones. */
export function inRegion(list: readonly Category[], region: string): Category[] {
  const tagged = list.map((c) => [c, groupRegion(c.name)] as const);
  return [...tagged.filter(([, tag]) => tag === region), ...tagged.filter(([, tag]) => tag === null)].map(([c]) => c);
}
