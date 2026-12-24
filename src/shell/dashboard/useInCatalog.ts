import { useRpcQuery } from '@/api/query';
import type { ItemRef } from '@/api/types';

/**
 * Whether the catalog can have a row of `ref`. It holds every channel, but a portal keeps its movies and
 * shows to itself: asking the catalog for one gets an error for an answer.
 */
export function useInCatalog(ref: ItemRef | undefined): boolean {
  const sources = useRpcQuery('sources.list', undefined).data;
  if (!ref) return false;
  if (ref.contentType === 'live' || ref.contentType === 'radio') return true;
  const source = sources?.find((s) => s.id === ref.sourceId);
  return !!source && source.kind !== 'stalker';
}
