/**
 * What the shell needs from the Streaming page without loading it: paths, remembered state and
 * the service ids. The entry chunk imports this, so it re-exports nothing that pulls in React
 * components, a look or a font.
 */

export {
  STREAMING_PATH,
  identPlayed,
  isStreamingPath,
  markIdentPlayed,
  parseStreamingPath,
  readLastService,
  readNavVisible,
  readServiceLang,
  rememberLastService,
  rememberNavVisible,
  rememberServiceLang,
  rememberStreamingEntry,
  serviceBrowsePath,
  servicePath,
  serviceTitlePath,
  streamingExitTarget,
} from './nav';
export type { ParsedStreamingPath, ServiceSection } from './nav';

export { BRAND_FACETS, SERVICE_FACETS, SERVICE_IDS, SERVICE_NAMES, isServiceId, serviceGroupKey } from '@/api/types';
export type { ServiceFacet, ServiceId, ServiceKind, StreamingSettings } from '@/api/types';
