/**
 * Whether the Streaming row shows in the rail, the phone's More sheet and the palette, and which
 * tabs the palette offers. The row shows while the page is on in Settings and at least one service
 * with titles is not hidden. Until both answers are in, the value remembered from last time stands
 * in (hidden when never known), so the rail does not grow a row a moment after it draws.
 */

import { useEffect, useMemo } from 'react';

import { useRpcQuery } from '@/api/query';
import type { ServiceSummary, Settings, StreamingSettings } from '@/api/types';
import { visibleServices } from '@/features/streaming/hooks/queries';
import { readNavVisible, rememberNavVisible } from '@/features/streaming/nav';

import { useSettingsValue } from './useSettings';

const selectStreaming = (s: Settings): StreamingSettings | undefined => s.streaming;

export interface StreamingNav {
  /** The row shows. */
  visible: boolean;
  /** The tabs, in the user's order; empty until known. */
  services: ServiceSummary[];
}

/** Pure rule, for tests: undefined while either answer is still out. */
export function streamingNavVisible(streaming: StreamingSettings | undefined, list: readonly ServiceSummary[] | undefined): boolean | undefined {
  if (streaming && !streaming.enabled) return false;
  if (!streaming || !list) return undefined;
  return visibleServices(list, streaming).length > 0;
}

export function useStreamingNav(): StreamingNav {
  const settings = useSettingsValue(selectStreaming);
  const streaming = settings.data;
  // Asked once settings say the page is on; turned off, the core is asked nothing.
  const list = useRpcQuery('services.list', undefined, { enabled: streaming?.enabled === true });
  const known = streamingNavVisible(streaming, list.data);
  useEffect(() => {
    if (known !== undefined) rememberNavVisible(known);
  }, [known]);
  const services = useMemo(() => (streaming && list.data ? visibleServices(list.data, streaming) : []), [streaming, list.data]);
  return { visible: known ?? readNavVisible() ?? false, services };
}
