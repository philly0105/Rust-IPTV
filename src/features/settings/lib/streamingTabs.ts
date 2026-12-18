/**
 * The rows of Settings > Streaming > Tabs and the arrays their controls write. Pure, so the
 * ordering rules are tested without rendering.
 *
 * The rows follow the tab strip: the visible tabs in the strip's order (`visibleServices`), then
 * the hidden ones. A hidden service keeps its place in `order`, so showing it again puts it back
 * where it was rather than at the end.
 */

import { isServiceId, type ServiceId, type ServiceSummary, type StreamingSettings } from '@/api/types';
import { visibleServices } from '@/features/streaming/hooks/queries';

export interface TabEntry {
  id: ServiceId;
  /** `services.list`'s entry; absent for a hidden service that has no titles right now. */
  summary: ServiceSummary | undefined;
  hidden: boolean;
  /** Place in the tab strip, from 1; absent while hidden. */
  position: number | undefined;
}

/**
 * Every known service in its stored place: `order` first (known ids only, once each), then the
 * rest of `services.list` in its order (most titles first), then hidden services the list no
 * longer returns.
 */
export function fullOrder(list: readonly ServiceSummary[], streaming: StreamingSettings): ServiceId[] {
  const listed = new Set<ServiceId>(list.map((s) => s.id));
  const known = (id: string): id is ServiceId => isServiceId(id) && (listed.has(id) || streaming.hidden.includes(id));
  const out: ServiceId[] = [];
  const seen = new Set<ServiceId>();
  const add = (id: ServiceId) => {
    if (seen.has(id)) return;
    seen.add(id);
    out.push(id);
  };
  for (const id of streaming.order) if (known(id)) add(id);
  for (const s of list) add(s.id);
  for (const id of streaming.hidden) if (known(id)) add(id);
  return out;
}

/** The Tabs group's rows: visible tabs in strip order, then the hidden ones. */
export function tabEntries(list: readonly ServiceSummary[], streaming: StreamingSettings): TabEntry[] {
  const byId = new Map(list.map((s) => [s.id, s] as const));
  const hidden = new Set(streaming.hidden);
  const shown: TabEntry[] = visibleServices(list, streaming).map((s, i) => ({ id: s.id, summary: s, hidden: false, position: i + 1 }));
  const rest: TabEntry[] = fullOrder(list, streaming)
    .filter((id) => hidden.has(id))
    .map((id) => ({ id, summary: byId.get(id), hidden: true, position: undefined }));
  return [...shown, ...rest];
}

/**
 * The digit that opens the tab at `position` on the Streaming page: 1 to 9 for the first nine, 0
 * for the tenth (the keyboard's digit row ends in 0), and none past it.
 */
export function tabKey(position: number | undefined): string | undefined {
  if (position === undefined || position < 1 || position > 10) return undefined;
  return position === 10 ? '0' : String(position);
}

export type MoveDirection = 'up' | 'down';

/**
 * The whole `order` after moving visible tab `id` one place up or down the strip, or null when it
 * cannot move (hidden, unknown, or already at that end). Hidden services keep their slots: only the
 * slots that visible tabs hold are refilled.
 */
export function movedOrder(list: readonly ServiceSummary[], streaming: StreamingSettings, id: ServiceId, dir: MoveDirection): ServiceId[] | null {
  const visible = visibleServices(list, streaming).map((s) => s.id);
  const from = visible.indexOf(id);
  const to = dir === 'up' ? from - 1 : from + 1;
  if (from < 0 || to < 0 || to >= visible.length) return null;
  const swapped = [...visible];
  swapped[from] = visible[to]!;
  swapped[to] = id;
  const full = fullOrder(list, streaming);
  const isVisible = new Set(visible);
  let next = 0;
  return full.map((slot) => (isVisible.has(slot) ? swapped[next++]! : slot));
}

/** The whole `hidden` list with `id` shown or hidden. */
export function withHidden(streaming: StreamingSettings, id: ServiceId, hide: boolean): string[] {
  const rest = streaming.hidden.filter((h) => h !== id);
  return hide ? [...rest, id] : rest;
}
