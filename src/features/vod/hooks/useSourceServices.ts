import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';

import { rpcKey } from '@/api/query';
import { rpc } from '@/api/transport';
import { SERVICE_NAMES, type Category, type ServiceGroup, type ServiceId } from '@/api/types';
import { useVisibleServices } from '@/features/streaming/hooks/queries';

import { serviceOfCategory } from '../lib/service';
import type { VodKind } from '../lib/paging';
import { useSourcesList } from './queries';

const STALE = 5 * 60_000;

const groupsQuery = (service: ServiceId) => ({
  queryKey: rpcKey('services.groups', { service }),
  queryFn: () => rpc('services.groups', { service }),
  staleTime: STALE,
});

/** The groups of a service that one source files its films (or its series) under, those the user hid or left out not counted. */
export function serviceGroupIds(groups: readonly ServiceGroup[], sourceId: string, kind: VodKind): string[] {
  return groups.filter((g) => g.sourceId === sourceId && g.contentType === kind && !g.hidden && !g.excluded).map((g) => g.categoryId);
}

export interface SourceServices {
  /** The services this source has titles of, most titles first. Fewer than two are nothing to choose from: none then. */
  services: readonly ServiceId[];
  /** The service a category belongs to, as far as the app has read it. */
  serviceOf(categoryId: string, name: string | undefined): ServiceId | undefined;
  /** A service's categories in this source. */
  groupsOf(service: ServiceId): Promise<string[]>;
}

/**
 * The streaming services among one source's groups, for the Service pick of the Movies and Series
 * tools: what the Streaming page reads from the local catalog, narrowed to this source. The list of
 * services covers every source, so only where there are several are their groups read up front.
 */
export function useSourceServices(sourceId: string, kind: VodKind): SourceServices {
  const qc = useQueryClient();
  const { services } = useVisibleServices();
  const several = (useSourcesList().data?.length ?? 0) > 1;
  const named = useMemo(() => services.filter((s) => (kind === 'movie' ? s.movies : s.series) > 0).map((s) => s.id), [services, kind]);
  // Switched off, they still give what a pick has read.
  const answers = useQueries({
    queries: named.map((id) => ({ ...groupsQuery(id), enabled: several && !!sourceId })),
    combine: (all) => all.map((q) => q.data),
  });
  const known = useMemo(() => new Map(named.flatMap((id, i) => (answers[i] ? [[id, serviceGroupIds(answers[i], sourceId, kind)] as const] : []))), [named, answers, sourceId, kind]);
  const here = useMemo(() => named.filter((id) => (known.has(id) ? known.get(id)!.length > 0 : !several)), [named, known, several]);
  const serviceOf = useCallback(
    (categoryId: string, name: string | undefined) => {
      for (const [id, groups] of known) if (groups.includes(categoryId)) return id;
      const by = serviceOfCategory(name, kind);
      return here.find((id) => SERVICE_NAMES[id] === by);
    },
    [known, here, kind],
  );
  const groupsOf = useCallback(async (service: ServiceId) => serviceGroupIds(await qc.fetchQuery(groupsQuery(service)), sourceId, kind), [qc, sourceId, kind]);
  return useMemo(() => ({ services: here.length > 1 ? here : [], serviceOf, groupsOf }), [here, serviceOf, groupsOf]);
}

/**
 * The categories of one service, in the provider's order, for a page that shows only those. Undefined
 * while they are being read, and where the page shows them all; one that has none here gives none.
 */
export function useServiceCategories(service: ServiceId | undefined, shown: readonly Category[] | undefined, sourceId: string, kind: VodKind): Category[] | undefined {
  // Its key needs a name even while nothing is asked for.
  const { data, isError } = useQuery({ ...groupsQuery(service ?? 'netflix'), enabled: !!service });
  return useMemo(() => {
    if (!service || !shown) return undefined;
    if (!data) return isError ? [] : undefined;
    const ids = new Set(serviceGroupIds(data, sourceId, kind));
    return shown.filter((c) => ids.has(c.id));
  }, [service, shown, data, isError, sourceId, kind]);
}
