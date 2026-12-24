/**
 * The core as the Live page's tests see it: an answer for each command, and what was asked for.
 * Only types are imported, so that
 * `vi.mock('@/api/transport', async () => (await import('./core')).transport)` waits for no module
 * that itself waits for the transport.
 */
import type { Category, Channel, ItemRef, Page, PageQuery } from '@/api/types';

type Handler = (args: never) => unknown;

/** What each command answers; a test replaces one with its own. */
export const handlers: Record<string, Handler> = {};
/** Every command sent, in order. */
export const calls: { cmd: string; args: unknown }[] = [];
/** What was sent with every `cmd`. */
export const asked = <A = unknown>(cmd: string): A[] => calls.filter((c) => c.cmd === cmd).map((c) => c.args as A);

async function call(cmd: string, args?: unknown): Promise<unknown> {
  calls.push({ cmd, args });
  const answer = handlers[cmd];
  if (!answer) throw new Error(`unmocked rpc ${cmd}`);
  return answer(args as never);
}

export class RpcError extends Error {
  constructor(
    message?: string,
    readonly details?: { parentalLocked?: boolean },
  ) {
    super(message);
  }
  static from(e: unknown): Error {
    return e instanceof Error ? e : new Error(String(e));
  }
}

/** Stands in for `@/api/transport`. */
export const transport = {
  rpc: call,
  rpcRaw: call,
  isDesktop: false,
  RpcError,
  isParentalLocked: (e: unknown) => e instanceof RpcError && e.details?.parentalLocked === true,
  proxiedUrl: (s: { url: string }) => s.url,
};

/** Stands in for `@/api/events`. */
export const events = { onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined };

/** Answers `catalog.channels` as the core does: a group's channels, names that hold the words, a page at a time. */
export function serve(all: readonly Channel[]): Handler {
  return ({ categoryId, query: q }: { categoryId?: string; query: PageQuery }) => {
    const words = q.search?.toLowerCase();
    const hits = all.filter((c) => (!categoryId || c.categoryId === categoryId) && (!words || c.name.toLowerCase().includes(words)));
    return { items: hits.slice(q.offset, q.offset + q.limit), total: hits.length, offset: q.offset, limit: q.limit } satisfies Page<Channel>;
  };
}

/** A command's answers are held back until the returned function is called. */
export function hold(cmd: string): () => void {
  const answer = handlers[cmd]!;
  let release!: () => void;
  const gate = new Promise<void>((done) => (release = done));
  handlers[cmd] = async (args: never) => {
    await gate;
    return answer(args);
  };
  return release;
}

export const group = (id: string, name: string, itemCount: number, more: Partial<Category> = {}): Category => ({
  id,
  sourceId: 'src1',
  contentType: 'live',
  name,
  hidden: false,
  itemCount,
  position: 0,
  ...more,
});

export const refOf = (itemId: string, sourceId = 'src1'): ItemRef => ({ sourceId, contentType: 'live', itemId });

/** A source with `channels` in `groups`, nothing on its guide, no favorites, and nothing locked. */
export function answers(channels: readonly Channel[], groups: readonly Category[], settings: unknown): void {
  for (const cmd of Object.keys(handlers)) delete handlers[cmd];
  calls.length = 0;
  Object.assign(handlers, {
    'sources.get': () => ({ id: 'src1', kind: 'xtream', name: 'Demo portal', channelCount: channels.length, movieCount: 0, seriesCount: 0, radioCount: 0, epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } }),
    'sources.list': () => [(handlers['sources.get'] as () => unknown)()],
    'settings.get': () => settings,
    'settings.update': () => settings,
    'parental.status': () => ({ enabled: false, mode: 'hide', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 }),
    'catalog.categories': () => groups,
    'catalog.channels': serve(channels),
    'catalog.channelByNumber': ({ number }: { number: number }) => channels.find((c) => c.number === number) ?? null,
    'catalog.item': ({ ref }: { ref: ItemRef }) => channels.find((c) => c.ref.itemId === ref.itemId) ?? null,
    'catalog.setCategoriesHidden': () => null,
    'channels.edits': () => [],
    'epg.nowNext': () => ({}),
    'epg.programs': () => [],
    'epg.search': () => [],
    'favorites.contains': () => [],
    'favorites.list': () => [],
    'favorites.toggle': () => ({ isFavorite: true }),
    'recent.list': () => [],
    'lists.list': () => [],
    'reminders.list': () => [],
    'recordings.list': () => [],
    'recordings.capabilities': () => ({ available: false }),
    'remote.status': () => ({ running: false, port: 7310 }),
  } satisfies Record<string, Handler>);
}
