import type { PagedChannels } from '../hooks/usePagedChannels';

/** Two lists as one: `first`'s channels, then `rest`'s. Both are read as the rows of the one list come into view. */
export function joinChannels(first: PagedChannels, rest: PagedChannels): PagedChannels {
  const n = first.total ?? 0;
  if (n === 0) return rest;
  const at = <T>(of: (list: PagedChannels, i: number) => T) => (i: number) => (i < n ? of(first, i) : of(rest, i - n));
  return {
    ...rest,
    total: rest.total === undefined ? undefined : n + rest.total,
    getChannel: at((l, i) => l.getChannel(i)),
    getNowNext: at((l, i) => l.getNowNext(i)),
    isFavorite: at((l, i) => l.isFavorite(i)),
    setVisibleRange(start, end) {
      first.setVisibleRange(Math.min(start, n - 1), Math.min(end, n - 1));
      rest.setVisibleRange(Math.max(0, start - n), Math.max(0, end - n));
    },
    loaded: [...first.loaded, ...rest.loaded.map((l) => ({ ...l, index: l.index + n }))],
    guidePending: !!first.guidePending || !!rest.guidePending,
    guidePendingAt: at((l, i) => l.guidePendingAt?.(i) ?? false),
    ...(rest.locate ? { locate: async (ref, number) => rest.locate!(ref, number).then((i) => (i === undefined ? undefined : i + n)) } : {}),
  };
}
