// @vitest-environment node
/**
 * A stream or archive link starts playback, so only files reviewed to pass the parental gate before
 * playback may ask for one (directly, through a resolver that asks no PIN, or by handing a link to an
 * external player). Inside the player, parentalHook.ts is the one place that prompts or checks Hide
 * mode, and only the store's passGate and the parental guard call its ensurePlaybackAllowed.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..', '..');

interface Source {
  /** Repo-relative, forward slashes. */
  path: string;
  /** Comments blanked, CRLF normalised. */
  code: string;
}

const stripComments = (text: string) =>
  text.replace(/\r\n?/g, '\n').replace(/\/\*[\s\S]*?\*\/|(?<![:\\'"`/])\/\/[^\n]*/g, (m) => m.replace(/[^\n]/g, ' '));

/** Non-test .ts/.tsx files under `dir`. */
function sources(dir: string): Source[] {
  return readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' })
    .map((p) => `${dir}/${p.split(sep).join('/')}`)
    .filter((p) => /\.tsx?$/.test(p) && !/\.test\.tsx?$|\/test\//.test(p))
    .map((path) => ({ path, code: stripComments(readFileSync(join(ROOT, path), 'utf8')) }));
}

const fake = (path: string, code: string): Source => ({ path, code: stripComments(code) });

// ---------------------------------------------------------------------------
// Who asks for a stream link. The scan holds who asks, not in which order: startItem, playCatchup
// and failover look the link up alongside or before passGate, which still runs before it plays.
// ---------------------------------------------------------------------------

/** A link command (also built as `${kind}.streamUrl`) or the external-player command, as a string literal. */
const LINK_COMMAND = /(['"`])(?:[^'"`\n]*\.(?:streamUrl|catchupUrl)|player\.openExternal)\1/;
/** Exported functions that hand back a link without asking the gate: calling one is asking for a link. */
const RESOLVERS = ['resolveSource', 'resolveChannelSource', 'catchupSource', 'resolveEpisode', 'resolveQueue', 'resolveTileSource'];
const RESOLVER = new RegExp(String.raw`\b(?:${RESOLVERS.join('|')})\b`);
const asksForLink = (code: string) => LINK_COMMAND.test(code) || RESOLVER.test(code);

/** The command map: types only. */
const TYPE_MAP = 'src/api/rpc.ts';

/** Files reviewed to gate what they resolve before it plays, with their exported link askers that are not resolvers. */
const REVIEWED: Readonly<Record<string, { why: string; exports?: readonly string[] }>> = {
  'src/features/player/store.ts': {
    exports: ['playUpNextNow', 'startItem', 'usePlayerStore', 'zap'],
    why: 'startItem and a queue advance run passGate before playing; play() asks it for any item but the one last allowed; a zap looks up only channels its lock check found open',
  },
  'src/features/live/lib/playback.ts': {
    exports: ['catchupDownloadArgs', 'openCatchupSource', 'openChannelSource', 'playCatchup'],
    why: "the open* functions and catchupDownloadArgs call ensureUnlocked first; playCatchup plays through playSource's passGate",
  },
  'src/features/live/index.ts': { why: 're-exports resolveChannelSource under its own name, so its importers stay under this scan' },
  'src/features/live/hooks/useProgrammeActions.ts': {
    exports: ['useProgrammeActions'],
    why: 'Copy link puts the archive link on the clipboard and plays nothing (it asks no PIN: a known gap outside this rule)',
  },
  'src/features/vod/hooks/usePlayback.ts': {
    exports: ['usePlayback'],
    why: "download links for the detail page's title, whose actions show only once useOpenGate finds it open",
  },
  'src/features/vod/lib/episodeQueue.ts': {
    exports: ['startEpisodeQueue'],
    why: 'resolves the rest of a series after one episode passed the gate; advancing to another item asks passGate',
  },
  'src/features/player/tsSeek.ts': { exports: ['tsSeekerFor'], why: 're-asks the archive of the item already playing, which passed the gate' },
  'src/features/player/reconnect.ts': { exports: ['bindRecovery'], why: 'a fresh link for the item already playing' },
  'src/features/player/failover.ts': {
    exports: ['trackAlternates', 'tryFailover', 'tryLiveFailover'],
    why: "another copy of the failing item, switched to through play(), which asks the gate for any item but the one last allowed",
  },
  'src/features/player/components/InlinePlayer.tsx': {
    exports: ['InlinePlayer'],
    why: 'Open in VLC/mpv hands over the source already playing, which passed the gate',
  },
  'src/features/multiview/stream.ts': { why: 'defines resolveTileSource' },
  'src/features/multiview/useTilePlayback.ts': {
    exports: ['useTilePlayback'],
    why: 'a tile resolves its channel only while its lock check is open',
  },
};

/** Files that ask for a link without being reviewed. */
function ungatedLinkAskers(files: readonly Source[]): string[] {
  return files
    .filter((f) => f.path !== TYPE_MAP && !(f.path in REVIEWED) && asksForLink(f.code))
    .map((f) => f.path)
    .sort();
}

/** A top-level declaration (prettier puts each at column 0) and its name. */
const DECLARATION = /^(export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?\s+|const\s+|let\s+|var\s+|class\s+)([\w$]+)/;

/**
 * The file's exports that ask for a link: their text names a link command or another resolver, or
 * calls, renders or passes on an unexported helper that does. A declaration runs to the next line
 * that starts at column 0.
 */
function linkAskingExports(f: Source): string[] {
  const decls: { name: string; exported: boolean; text: string }[] = [];
  let cur: (typeof decls)[number] | undefined;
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
  const usesHelper = (text: string, h: string) => new RegExp(String.raw`(?<![\w$.])${h}\s*(?:<[^>]*>)?\(|\(\s*${h}\s*\)|<${h}[\s/>]`).test(text);
  const asks = new Set<string>();
  for (let grew = true; grew; ) {
    grew = false;
    for (const d of decls) {
      if (asks.has(d.name)) continue;
      const direct = LINK_COMMAND.test(d.text) || RESOLVERS.some((r) => r !== d.name && new RegExp(String.raw`\b${r}\b`).test(d.text));
      if (direct || [...asks].some((h) => !exported.has(h) && usesHelper(d.text, h))) {
        asks.add(d.name);
        grew = true;
      }
    }
  }
  return [...exported].filter((n) => asks.has(n)).sort();
}

/** In reviewed files: link-asking exports that are neither resolvers nor listed, listed ones that no longer ask, and renamed resolvers. */
function unreviewedExports(files: readonly Source[], reviewed: typeof REVIEWED): string[] {
  const out: string[] = [];
  for (const f of files) {
    if (!(f.path in reviewed)) continue;
    const listed = reviewed[f.path]!.exports ?? [];
    const found = linkAskingExports(f);
    for (const n of found) if (!RESOLVERS.includes(n) && !listed.includes(n)) out.push(`${f.path}: ${n} asks for a link (make it a resolver or review it)`);
    for (const n of listed) if (!found.includes(n)) out.push(`${f.path}: ${n} no longer asks for a link`);
    for (const m of f.code.matchAll(new RegExp(String.raw`\bexport\s*\{[^}]*\b(${RESOLVERS.join('|')})\s+as\s+([\w$]+)`, 'g'))) {
      if (m[1] !== m[2]) out.push(`${f.path}: re-exports ${m[1]} as ${m[2]} (its callers would go unseen)`);
    }
  }
  return out.sort();
}

describe('stream links are asked for only by files that pass the parental gate before playback', () => {
  it('flags a new file that asks for a link or hands one to an external player', () => {
    const files = [
      fake('src/features/live/lib/playback.ts', "await rpc('xtream.streamUrl', { ref });"),
      fake(TYPE_MAP, "'xtream.streamUrl': Cmd<A, B>;\n'player.openExternal': Cmd<C, D>;"),
      fake('src/features/newthing/note.ts', "// rpc('m3u.streamUrl') is not called here\nexport const x = 1;"),
      fake('src/features/newthing/quickPlay.ts', "const s = await rpc('stalker.streamUrl', { ref });"),
      fake('src/features/newthing/archive.ts', 'const s = await rpc(`${kind}.catchupUrl`, args);'),
      fake('src/features/newthing/tile.ts', "import { resolveTileSource } from '@/features/multiview/stream';"),
      fake('src/features/newthing/m3uPlay.ts', "await rpc('player.openExternal', { player: 'mpv', source: { url: item.url } });"),
    ];
    expect(ungatedLinkAskers(files)).toEqual([
      'src/features/newthing/archive.ts',
      'src/features/newthing/m3uPlay.ts',
      'src/features/newthing/quickPlay.ts',
      'src/features/newthing/tile.ts',
    ]);
  });

  it('flags a new link-asking export in a reviewed file, through its private helpers too', () => {
    const path = 'src/features/live/lib/playback.ts';
    const reviewed = { [path]: { why: 'test', exports: ['openChannelSource'] } };
    const base = [
      "function streamCommand(kind) {\n  return kind === 'xtream' ? 'xtream.streamUrl' : 'stalker.streamUrl';\n}",
      'export async function resolveChannelSource(ch, kind) {\n  return rpc(streamCommand(kind), { ref: ch.ref });\n}',
      'export async function openChannelSource(ch, kind) {\n  if (!(await ensureUnlocked([ch]))) return null;\n  return resolveChannelSource(ch, kind);\n}',
      'export function canDownloadCatchup(ch) {\n  return ch.tvArchive === true;\n}',
    ].join('\n\n');
    expect(unreviewedExports([fake(path, base)], reviewed)).toEqual([]);
    // Through a private helper, a rendered component, a passed-on callback, and a renamed re-export.
    const added = [
      'function fetchLink(ch) {\n  return rpc(`stalker.streamUrl`, { ref: ch.ref });\n}',
      'export const linkFor = async (ch) => (await fetchLink(ch)).url;',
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
    expect(unreviewedExports([fake(path, base.replace('return resolveChannelSource(ch, kind);', 'return null;'))], reviewed)).toEqual([
      `${path}: openChannelSource no longer asks for a link`,
    ]);
  });

  it('only reviewed files ask, their link-asking exports are resolvers or reviewed, and no entry is stale', () => {
    const files = sources('src');
    expect(ungatedLinkAskers(files)).toEqual([]);
    expect(unreviewedExports(files, REVIEWED)).toEqual([]);
    expect(Object.keys(REVIEWED).filter((p) => !files.some((f) => f.path === p && asksForLink(f.code)))).toEqual([]);
    const defined = files.filter((f) => f.path in REVIEWED).flatMap(linkAskingExports);
    expect(RESOLVERS.filter((r) => !defined.includes(r))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The one gate point inside the player
// ---------------------------------------------------------------------------

const PLAYER = 'src/features/player/';
const GATE = String.raw`['"]@\/features\/parental\/gate['"]`;

/** Gate-point rule breaks among the player's sources, as `file: what`. */
function gatePointViolations(files: readonly Source[]): string[] {
  const out: string[] = [];
  for (const f of files) {
    const name = f.path.slice(PLAYER.length);
    if (name === 'parentalHook.ts') continue;
    if (/\bensureUnlocked\b/.test(f.code)) out.push(`${name}: uses ensureUnlocked (only parentalHook.ts asks for the PIN)`);
    if (/(?<!function\s+)\bhiddenNow\b/.test(f.code)) out.push(`${name}: uses hiddenNow (only parentalHook.ts checks Hide mode)`);
    if (name !== 'store.ts' && name !== 'parentalGuard.ts' && /\bensurePlaybackAllowed\b/.test(f.code)) {
      out.push(`${name}: uses ensurePlaybackAllowed (only store.ts passGate and parentalGuard.ts call it)`);
    }
    // Other player modules may take only the gate's lock lookup, which never prompts.
    for (const m of f.code.matchAll(new RegExp(String.raw`\b(?:import|export)\s+(?:type\s+)?\{([^}]*)\}\s*from\s*${GATE}`, 'g'))) {
      for (const spec of m[1]!.split(',')) {
        const n = spec.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0];
        if (n && n !== 'lockedRefs') out.push(`${name}: imports ${n} from the gate (only lockedRefs outside parentalHook.ts)`);
      }
    }
    if (new RegExp(String.raw`\*\s*(?:as\s+[\w$]+\s+)?from\s*${GATE}|\bimport\(\s*${GATE}`).test(f.code)) out.push(`${name}: reaches the whole gate module`);
  }
  return out.sort();
}

describe('parentalHook.ts is the one parental gate point in the player', () => {
  it('flags a player module that prompts, checks Hide mode or calls the hook itself', () => {
    const files = [
      fake(`${PLAYER}parentalHook.ts`, "import { ensureUnlocked } from '@/features/parental/gate';\nexport async function ensurePlaybackAllowed(i) { if (await hiddenNow(i)) return false; return ensureUnlocked([i]); }"),
      fake(`${PLAYER}parentalLocks.ts`, "import { lockedRefs } from '@/features/parental/gate';\nexport async function hiddenNow(item) { return lockedRefs([item]); }"),
      fake(`${PLAYER}store.ts`, 'const ok = await ensurePlaybackAllowed(item);'),
      fake(`${PLAYER}zap.ts`, "import { ensureUnlocked as unlock, lockedRefs } from '@/features/parental/gate';\nawait unlock([item]);"),
      fake(`${PLAYER}reconnect.ts`, "import { hiddenNow as isHidden } from './parentalLocks';\nimport { ensurePlaybackAllowed as allow } from './parentalHook';"),
      fake(`${PLAYER}lazy.ts`, "const gate = await import('@/features/parental/gate');"),
      fake(`${PLAYER}pin.ts`, "import { requestPin } from '@/features/parental/gate';"),
    ];
    expect(gatePointViolations(files)).toEqual([
      'lazy.ts: reaches the whole gate module',
      'pin.ts: imports requestPin from the gate (only lockedRefs outside parentalHook.ts)',
      'reconnect.ts: uses ensurePlaybackAllowed (only store.ts passGate and parentalGuard.ts call it)',
      'reconnect.ts: uses hiddenNow (only parentalHook.ts checks Hide mode)',
      'zap.ts: imports ensureUnlocked from the gate (only lockedRefs outside parentalHook.ts)',
      'zap.ts: uses ensureUnlocked (only parentalHook.ts asks for the PIN)',
    ]);
  });

  it('holds in the player sources', () => {
    expect(gatePointViolations(sources('src/features/player'))).toEqual([]);
  });
});
