import { useQuery } from '@tanstack/react-query';

import { batchedItemQuery } from '@/api/query';
import type { ItemRef } from '@/api/types';

const NO_REF: ItemRef = { sourceId: '', contentType: 'live', itemId: '' };

/**
 * A channel's logo as the catalog has it: read from the app's own database and kept, so that all lines of one channel ask
 * once. The channels of lines that mount together go out as one `catalog.items` call.
 */
export function useChannelLogo(ref: ItemRef | undefined): string | undefined {
  // Not the batch's `retry: false`: nothing here stands in for a logo that a dropped connection lost.
  const { queryKey, queryFn, staleTime } = batchedItemQuery(ref ?? NO_REF, 10 * 60_000);
  const item = useQuery({ queryKey, queryFn, staleTime, enabled: !!ref });
  const data = ref ? item.data : undefined;
  return data && 'logoUrl' in data ? data.logoUrl || undefined : undefined;
}
