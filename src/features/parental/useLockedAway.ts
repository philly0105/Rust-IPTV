import { useRpcQuery } from '@/api/query';
import { isParentalLocked } from '@/api/transport';
import type { ItemRef } from '@/api/types';

import { hidesContent, useParentalStatus } from './status';

const NO_REF: ItemRef = { sourceId: '', contentType: 'live', itemId: '' };
const ROW_STALE_MS = 5 * 60_000;

/**
 * True once Hide mode has closed over something a page still has at hand. A new lock, or an unlock that ends,
 * takes it out of every list, but not out of what is on show; the core refuses the item itself.
 */
export function useLockedAway(ref: ItemRef | undefined): boolean {
  const { data } = useParentalStatus();
  const asks = !!ref && !!data && hidesContent(data);
  const { error } = useRpcQuery('catalog.item', { ref: ref ?? NO_REF }, { enabled: asks, staleTime: ROW_STALE_MS });
  return asks && isParentalLocked(error);
}
