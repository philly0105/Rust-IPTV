// @vitest-environment node
/**
 * Where the parental gate sits around stream links.
 *
 * A provider's stream or archive link starts playback (and carries the account's login), so a
 * locked channel or title must pass the gate before anything plays it. Only the files below ask
 * for one: directly (`xtream|stalker|m3u.streamUrl`, `xtream|stalker.catchupUrl`), by handing a
 * link to an external player (`player.openExternal`), or through an exported resolver that asks
 * no PIN itself (`resolveSource`, `resolveChannelSource`, `catchupSource`, ...). Each file is
 * listed with how its links are gated before they play, and so is each of its exported functions
 * that asks for a link (found through the file's private helpers too), so a new wrapper is either
 * named a resolver, which puts its callers under this list, or reviewed here. A new file that asks
 * for a link fails until someone checks that it passes the gate first and adds it with its reason.
 *
 * The gate runs before playback, not always before the link is asked for: startItem looks the
 * stream up in parallel with the gate, and playCatchup and failover resolve the link before the
 * store's passGate runs. The scan holds who asks, not in which order. M3U links also travel inside
 * the channel and catalog records (`url`): a play path that reads one there and plays it outside
 * the store and the external-player command is not seen here.
 *
 * Inside the player there is one gate point: `ensurePlaybackAllowed` in parentalHook.ts is the
 * only place that asks for the PIN (`ensureUnlocked`) or checks Hide mode (`hiddenNow`), and
 * only the store's `passGate` and the parental guard call it. Other player modules may use the
 * gate module's lock lookup (`lockedRefs`), which never prompts.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..', '..');

interface Source {
  /** Repo-relative, forward slashes. */
  path: string;
  /** Contents with comments blanked out and CRLF normalised. */
  code: string;
}

const blank = (m: string) => m.replace(/[^\n]/g, ' ');

/** Blanks block and line comments (not the `//` of `http://` or inside a quote). */
function stripComments(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(/(^|[^:\\'"`/])(\/\/[^\n]*)/gm, (_m, pre: string, c: string) => pre + blank(c));
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'test') walk(full, out);
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function sources(dir: string): Source[] {
  return walk(join(ROOT, dir)).map((full) => ({
    path: relative(ROOT, full).split(sep).join('/'),
    code: stripComments(readFileSync(full, 'utf8')),
  }));
}

// ---------------------------------------------------------------------------
// Who asks for a stream link
// ---------------------------------------------------------------------------

/** The commands that hand out a stream or archive link, and the one that hands a link to an external player, as string literals. */
const LINK_COMMAND = /(['"`])(?:(?:xtream|stalker|m3u)\.(?:streamUrl|catchupUrl)|player\.openExternal)\1/;

/** Exported functions that hand back a stream or archive link without asking the gate: calling one is asking for a link. */
const RESOLVERS = ['resolveSource', 'resolveChannelSource', 'catchupSource', 'resolveEpisode', 'resolveQueue', 'resolveTileSource'];
const word = (name: string) => new RegExp(String.raw`\b${name.replace(/\$/g, '\\$')}\b`);
const RESOLVER = new RegExp(String.raw`\b(?:${RESOLVERS.join('|')})\b`);

const asksForLink = (code: string) => LINK_COMMAND.test(code) || RESOLVER.test(code);

/** The command map and its list of names: types only, nothing is asked there. */
const TYPE_MAPS = new Set(['src/api/rpc.ts']);

interface Reviewed {
  /** How the links the file asks for are gated before they play. */
  why: string;
  /** Its exported functions that ask for a link and are not resolvers; `why` covers each. */
  exports?: readonly string[];
}

/** Files reviewed to pass the parental gate before what they resolve plays, and how. */
const REVIEWED: Readonly<Record<string, Reviewed>> = {
  'src/features/player/store.ts': {
    exports: ['playUpNextNow', 'startItem', 'usePlayerStore', 'zap'],
    why: "startItem (behind playItem, playChannel and restorePlayback) and a queue advance (playUpNextNow) run passGate (ensurePlaybackAllowed) before playing; the store's play() action, an external player included, asks it for any item other than the one last allowed; a zap looks up only channels its lock check found open. Defines resolveSource",
  },
  'src/features/live/lib/playback.ts': {
    exports: ['catchupDownloadArgs', 'openCatchupSource', 'openChannelSource', 'playCatchup'],
    why: 'openChannelSource, openCatchupSource and catchupDownloadArgs call ensureUnlocked first; playCatchup hands the archive to playSource, whose passGate runs before it plays. Defines resolveChannelSource and catchupSource',
  },
  'src/features/live/index.ts': {
    why: 're-exports resolveChannelSource under its own name, so a file that imports it from the barrel names it and is held to this list',
  },
  'src/features/live/hooks/useProgrammeActions.ts': {
    exports: ['useProgrammeActions'],
    why: 'Copy link asks for the archive link only to put it on the clipboard: it starts no playback (and asks no PIN, a known gap outside this rule)',
  },
  'src/features/vod/hooks/usePlayback.ts': {
    exports: ['usePlayback'],
    why: "download links for the detail page's own title: the page shows its actions only once useOpenGate's parental.check finds the title open",
  },
  'src/features/vod/lib/episodeQueue.ts': {
    exports: ['startEpisodeQueue'],
    why: 'resolves the rest of a series after one of its episodes passed the gate; a queue advance to a different item asks passGate in store.ts. Defines resolveEpisode and resolveQueue',
  },
  'src/features/player/tsSeek.ts': {
    exports: ['tsSeekerFor'],
    why: 'asks the archive again from a later minute for the item already playing, which passed the gate when it started',
  },
  'src/features/player/reconnect.ts': { exports: ['bindRecovery'], why: 'fetches a fresh link for the item already playing' },
  'src/features/player/failover.ts': {
    exports: ['trackAlternates', 'tryFailover', 'tryLiveFailover'],
    why: "resolves another copy of the failing item (or of the channel pinned to another source), then switches through the store's play(), which asks the gate for any item other than the one last allowed",
  },
  'src/features/player/components/InlinePlayer.tsx': {
    exports: ['InlinePlayer'],
    why: "the error panel's Open in VLC/mpv hands the source already in the player, which passed the gate when it started, to the external player",
  },
  'src/features/multiview/stream.ts': { why: 'defines resolveTileSource, a resolver: its callers are held to this list' },
  'src/features/multiview/useTilePlayback.ts': {
    exports: ['useTilePlayback'],
    why: 'a tile resolves its channel only while its lock check is open; a locked tile stays dark and asks nothing',
  },
};

/** Files that ask for a stream link without being reviewed for the parental gate. */
function ungatedStreamLookups(files: readonly Source[]): string[] {
  return files
    .filter((f) => !TYPE_MAPS.has(f.path) && !(f.path in REVIEWED) && asksForLink(f.code))
    .map((f) => f.path)
    .sort();
}

/** A top-level declaration (prettier starts each at column 0) and the name it declares. */
const DECLARATION = /^(export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?\s+|const\s+|let\s+|var\s+|class\s+)([\w$]+)/;

/**
 * The file's exported functions (and values) that ask for a link: their own text names a link
 * command or a resolver, or calls, renders or passes on one of the file's unexported helpers that
 * does. A declaration runs until the next line that starts with a name at column 0.
 */
function linkAskingExports(f: Source): string[] {
  const decls: { name: string; exported: boolean; text: string }[] = [];
  let cur: { name: string; exported: boolean; text: string } | undefined;
  for (const line of f.code.split('\n')) {
    const m = DECLARATION.exec(line);
    if (m) decls.push((cur = { name: m[2]!, exported: !!m[1], text: line }));
    else if (/^[\w$@]/.test(line)) cur = undefined;
    else if (cur) cur.text += `\n${line}`;
  }
  const exported = new Set(decls.filter((d) => d.exported).map((d) => d.name));
  for (const m of f.code.matchAll(/^export\s*\{([^}]*)\}\s*;?\s*$/gm)) {
    for (const spec of m[1]!.split(',')) exported.add(spec.trim().split(/\s+as\s+/)[0]!);
  }
  const usesHelper = (text: string, name: string) => {
    const n = name.replace(/\$/g, '\\$');
    return new RegExp(String.raw`(?<![\w$.])${n}\s*(?:<[^>]*>)?\(|\(\s*${n}\s*\)|<${n}[\s/>]`).test(text);
  };
  const asks = new Set<string>();
  for (let grew = true; grew; ) {
    grew = false;
    for (const d of decls) {
      if (asks.has(d.name)) continue;
      const direct = LINK_COMMAND.test(d.text) || RESOLVERS.some((r) => r !== d.name && word(r).test(d.text));
      if (direct || [...asks].some((h) => !exported.has(h) && usesHelper(d.text, h))) {
        asks.add(d.name);
        grew = true;
      }
    }
  }
  return [...new Set(decls.filter((d) => exported.has(d.name) && asks.has(d.name)).map((d) => d.name))].sort();
}

/** Exported link askers in reviewed files that are neither resolvers nor reviewed, and reviewed names that no longer ask, as `path: what`. */
function unreviewedExports(files: readonly Source[], reviewed: Readonly<Record<string, Reviewed>>): string[] {
  const out: string[] = [];
  for (const f of files) {
    const entry = reviewed[f.path];
    if (!entry) continue;
    const found = linkAskingExports(f);
    const listed = new Set(entry.exports ?? []);
    for (const name of found) {
      if (!RESOLVERS.includes(name) && !listed.has(name)) out.push(`${f.path}: ${name} asks for a link (make it a resolver or review it)`);
    }
    for (const name of listed) if (!found.includes(name)) out.push(`${f.path}: ${name} no longer asks for a link`);
    for (const m of f.code.matchAll(new RegExp(String.raw`\bexport\s*\{[^}]*\b(${RESOLVERS.join('|')})\s+as\s+([\w$]+)`, 'g'))) {
      if (m[1] !== m[2]) out.push(`${f.path}: re-exports ${m[1]} as ${m[2]} (its callers would go unseen)`);
    }
  }
  return out.sort();
}

// ---------------------------------------------------------------------------
// The one gate point inside the player
// ---------------------------------------------------------------------------

const PLAYER = 'src/features/player/';
const HOOK = `${PLAYER}parentalHook.ts`;
/** The gate module's lock lookup: it answers what is locked and never opens the PIN prompt. */
const LOOKUP_ONLY = new Set(['lockedRefs']);

/** Gate-point rule breaks among the player's sources, as `path: what`. */
function gatePointViolations(files: readonly Source[]): string[] {
  const out: string[] = [];
  for (const f of files) {
    if (!f.path.startsWith(PLAYER)) continue;
    const name = f.path.slice(PLAYER.length);
    if (f.path !== HOOK) {
      if (/\bensureUnlocked\b/.test(f.code)) out.push(`${name}: uses ensureUnlocked (only parentalHook.ts asks for the PIN)`);
      if (/(?<!function\s+)\bhiddenNow\s*\(/.test(f.code)) out.push(`${name}: calls hiddenNow (only parentalHook.ts checks Hide mode)`);
      for (const m of f.code.matchAll(/\b(?:import|export)\s+(?:type\s+)?\{([^}]*)\}\s*from\s*['"]@\/features\/parental\/gate['"]/g)) {
        const names = m[1]!.split(',').map((s) => s.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]!).filter(Boolean);
        for (const n of names) if (!LOOKUP_ONLY.has(n)) out.push(`${name}: imports ${n} from the gate (only lockedRefs outside parentalHook.ts)`);
      }
      if (/\b(?:import|export)\s+\*(?:\s+as\s+\w+)?\s+from\s*['"]@\/features\/parental\/gate['"]|\bimport\(\s*['"]@\/features\/parental\/gate['"]\s*\)/.test(f.code)) {
        out.push(`${name}: reaches the whole gate module (only parentalHook.ts may)`);
      }
    }
    if (f.path !== `${PLAYER}store.ts` && f.path !== `${PLAYER}parentalGuard.ts` && /(?<!function\s+)\bensurePlaybackAllowed\s*\(/.test(f.code)) {
      out.push(`${name}: calls ensurePlaybackAllowed (only store.ts passGate and parentalGuard.ts do)`);
    }
  }
  return out.sort();
}

const fake = (path: string, code: string): Source => ({ path, code: stripComments(code) });

describe('stream links are asked for only by files that pass the parental gate first', () => {
  it('flags a new file that asks for a stream or archive link, or plays one in an external player', () => {
    const files = [
      fake('src/features/live/lib/playback.ts', "await rpc('xtream.streamUrl', { ref });"),
      fake('src/features/newthing/quickPlay.ts', "const s = await rpc('stalker.streamUrl', { ref });"),
      fake('src/features/newthing/archive.ts', 'const s = await rpc(`xtream.catchupUrl`, args);'),
      fake('src/features/newthing/tile.ts', "import { resolveSource } from '@/features/player/store';"),
      fake(
        'src/features/sports/components/StreamList.tsx',
        "import { resolveChannelSource } from '@/features/live';\nexport async function openInVlc(ch, src) { const s = await resolveChannelSource(ch, src); await rpc('player.openExternal', { player: 'vlc', source: s }); }",
      ),
      fake('src/features/newthing/copy.ts', "import { catchupSource } from '@/features/live/lib/playback';\nconst s = await catchupSource(ch, kind, p);"),
      fake('src/features/newthing/binge.ts', "import { resolveQueue } from '@/features/vod/lib/episodeQueue';\nconst all = await resolveQueue(ctx, eps);"),
      fake('src/features/newthing/m3uPlay.ts', "await rpc('player.openExternal', { player: 'mpv', source: { url: item.url } });"),
      fake('src/features/newthing/note.ts', "// rpc('m3u.streamUrl') is not called here\nexport const x = 1;"),
      fake('src/api/rpc.ts', "'xtream.streamUrl': Cmd<A, B>;\n'player.openExternal': Cmd<C, D>;"),
    ];
    expect(ungatedStreamLookups(files)).toEqual([
      'src/features/newthing/archive.ts',
      'src/features/newthing/binge.ts',
      'src/features/newthing/copy.ts',
      'src/features/newthing/m3uPlay.ts',
      'src/features/newthing/quickPlay.ts',
      'src/features/newthing/tile.ts',
      'src/features/sports/components/StreamList.tsx',
    ]);
  });

  it('no file outside the reviewed list asks for a stream link', () => {
    expect(ungatedStreamLookups(sources('src'))).toEqual([]);
  });

  it('every reviewed file still asks for one (a stale entry would let a new caller through unseen)', () => {
    const files = sources('src');
    const stale = Object.keys(REVIEWED).filter((p) => !files.some((f) => f.path === p && asksForLink(f.code)));
    expect(stale).toEqual([]);
  });

  it('flags a new exported wrapper in a reviewed file, through its private helpers too', () => {
    const path = 'src/features/live/lib/playback.ts';
    const reviewed = { [path]: { why: 'test', exports: ['openChannelSource'] } };
    const base = [
      "function streamCommand(kind) {\n  return kind === 'xtream' ? 'xtream.streamUrl' : 'stalker.streamUrl';\n}",
      'export async function resolveChannelSource(ch, kind) {\n  return rpc(streamCommand(kind), { ref: ch.ref });\n}',
      'export async function openChannelSource(ch, kind) {\n  if (!(await ensureUnlocked([ch]))) return null;\n  return resolveChannelSource(ch, kind);\n}',
      'export function canDownloadCatchup(ch) {\n  return ch.tvArchive === true;\n}',
    ].join('\n\n');
    expect(unreviewedExports([fake(path, base)], reviewed)).toEqual([]);
    // A second resolver behind a private helper, a component rendering one, a subscriber passing one on, an alias.
    const added = [
      'function fetchLink(ch) {\n  return rpc(`stalker.streamUrl`, { ref: ch.ref });\n}',
      'export const linkFor = async (ch) => {\n  const s = await fetchLink(ch);\n  return s.url;\n};',
      "function Panel({ s }) {\n  return <button onClick={() => rpc('player.openExternal', { player: 'vlc', source: s })} />;\n}",
      'export function ChannelPage() {\n  return <Panel s={s} />;\n}',
      'function onChange(s) {\n  void resolveSource(argsOf(s));\n}',
      'export function bindLinks() {\n  return usePlayerStore.subscribe(onChange);\n}',
      'export { resolveChannelSource as channelLink };',
    ].join('\n\n');
    expect(unreviewedExports([fake(path, `${base}\n\n${added}`)], reviewed)).toEqual([
      `${path}: ChannelPage asks for a link (make it a resolver or review it)`,
      `${path}: bindLinks asks for a link (make it a resolver or review it)`,
      `${path}: linkFor asks for a link (make it a resolver or review it)`,
      `${path}: re-exports resolveChannelSource as channelLink (its callers would go unseen)`,
    ]);
    // A reviewed name that stopped asking is stale.
    expect(unreviewedExports([fake(path, base.replace('return resolveChannelSource(ch, kind);', 'return null;'))], reviewed)).toEqual([
      `${path}: openChannelSource no longer asks for a link`,
    ]);
  });

  it("each reviewed file's exported link askers are resolvers or reviewed, and every resolver is defined in one", () => {
    const files = sources('src');
    expect(unreviewedExports(files, REVIEWED)).toEqual([]);
    const defined = files.filter((f) => f.path in REVIEWED).flatMap(linkAskingExports);
    expect(RESOLVERS.filter((r) => !defined.includes(r))).toEqual([]);
  });
});

describe('parentalHook.ts is the one parental gate point in the player', () => {
  it('flags a player module that prompts, checks Hide mode or calls the hook itself', () => {
    const files = [
      fake(HOOK, "import { ensureUnlocked } from '@/features/parental/gate';\nexport async function ensurePlaybackAllowed(i) { if (await hiddenNow(i)) return false; return ensureUnlocked([i]); }"),
      fake(`${PLAYER}parentalLocks.ts`, "import { lockedRefs } from '@/features/parental/gate';\nexport async function hiddenNow(item) { return lockedRefs([item]); }"),
      fake(`${PLAYER}store.ts`, 'const ok = await ensurePlaybackAllowed(item);'),
      fake(`${PLAYER}zap.ts`, "import { ensureUnlocked, lockedRefs } from '@/features/parental/gate';\nawait ensureUnlocked([item]);"),
      fake(`${PLAYER}queue.ts`, 'if (await hiddenNow(item)) return;\nawait ensurePlaybackAllowed(item);'),
      fake(`${PLAYER}lazy.ts`, "const gate = await import('@/features/parental/gate');"),
      fake(`${PLAYER}pin.ts`, "import { requestPin } from '@/features/parental/gate';"),
    ];
    expect(gatePointViolations(files)).toEqual([
      'lazy.ts: reaches the whole gate module (only parentalHook.ts may)',
      'pin.ts: imports requestPin from the gate (only lockedRefs outside parentalHook.ts)',
      'queue.ts: calls ensurePlaybackAllowed (only store.ts passGate and parentalGuard.ts do)',
      'queue.ts: calls hiddenNow (only parentalHook.ts checks Hide mode)',
      'zap.ts: imports ensureUnlocked from the gate (only lockedRefs outside parentalHook.ts)',
      'zap.ts: uses ensureUnlocked (only parentalHook.ts asks for the PIN)',
    ]);
  });

  it('only parentalHook.ts prompts or checks Hide mode, and only passGate and the guard call it', () => {
    expect(gatePointViolations(sources('src/features/player'))).toEqual([]);
  });
});
