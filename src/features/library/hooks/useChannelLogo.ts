import { useRpcQuery } from '@/api/query';
import type { ItemRef } from '@/api/types';

const NO_REF: ItemRef = { sourceId: '', contentType: 'live', itemId: '' };

/** A channel's logo as the catalog has it: read from the app's own database and kept, so that all lines of one channel ask once. */
export function useChannelLogo(ref: ItemRef | undefined): string | undefined {
  const item = useRpcQuery('catalog.item', { ref: ref ?? NO_REF }, { enabled: !!ref, staleTime: 10 * 60_000 });
  const data = ref ? item.data : undefined;
  return data && 'logoUrl' in data ? data.logoUrl || undefined : undefined;
}
