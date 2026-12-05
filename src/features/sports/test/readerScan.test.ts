// @vitest-environment node
/**
 * Sports reads channels only through the filtered catalog readers.
 *
 * The core applies Live TV's filters (quality, parental hiding, English only, hidden channels and
 * groups) inside `catalog.categories`, `catalog.channels` and `catalog.search`, and the guide
 * (`epg.grid`) answers only for the channels those return. A Sports read through any other
 * command could list a channel Live TV hides. Every Sports read goes through `sportsRead`
 * (hooks/sportsRead.ts, which also limits how many run at once), so the scan holds three things:
 * nothing else in the feature calls the transport; inside sportsRead.ts the transport is called
 * only from `sportsRead`, with the command it was given (a second reader there would go unseen);
 * and each `sportsRead` call names one of those four commands as a string literal, with
 * `sportsRead` never passed around as a value (an alias would carry any command).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..', '..', '..');
const FEATURE = 'src/features/sports';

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

function sources(): Source[] {
  return walk(join(ROOT, FEATURE)).map((full) => ({
    path: relative(ROOT, full).split(sep).join('/'),
    code: stripComments(readFileSync(full, 'utf8')),
  }));
}

/** The one module that sends Sports reads to the core. */
const READ_MODULE = `${FEATURE}/hooks/sportsRead.ts`;
/** The readers that apply Live TV's filters in the core, and the guide for what they return. */
const FILTERED_READERS = new Set(['catalog.categories', 'catalog.channels', 'catalog.search', 'epg.grid']);

/** Direct ways to reach the core: the transport, and the RPC query and mutation hooks. */
const TRANSPORT = [
  { re: /from\s*['"]@\/api\/transport['"]|import\(\s*['"]@\/api\/transport['"]\s*\)/, what: 'imports the transport' },
  { re: /\b(?:rpc|rpcRaw|useRpcQuery|useRpcMutation|batchedItemQuery)\s*(?:<[^>]*>)?\s*\(/, what: 'calls the core directly' },
];
/** A `sportsRead` call (not its definition) and its first argument. */
const READ_CALL = /(?<!function\s+)\bsportsRead\s*\(\s*([^,)]*)/g;

/** Static import statements (a dynamic `import(` is not one). */
const IMPORT_STATEMENT = /\bimport\s+(?:type\s+)?(?:\{[^}]*\}|[\w$]+(?:\s*,\s*\{[^}]*\})?|\*\s+as\s+[\w$]+)\s+from\s*(['"])[^'"\n]*\1/g;
const withoutImports = (code: string) => code.replace(IMPORT_STATEMENT, blank);

/** The transport's functions that send a command to the core. */
const SENDERS = new Set(['rpc', 'rpcRaw', 'takeEarlyRpc']);
/** The RPC hooks, which send through the transport too. */
const RPC_HOOKS = ['useRpcQuery', 'useRpcMutation', 'batchedItemQuery'];

/** Index of the bracket that closes the one at `open`, or -1. */
function closing(code: string, open: number): number {
  const [o, c] = code[open] === '(' ? ['(', ')'] : ['{', '}'];
  let depth = 0;
  for (let i = open; i >= 0 && i < code.length; i++) {
    if (code[i] === o) depth++;
    else if (code[i] === c && --depth === 0) return i;
  }
  return -1;
}

/**
 * sportsRead.ts may reach the core only inside `sportsRead`, passing on the command it was given:
 * every use of a sending function there must be a call, inside `sportsRead`'s body, whose first
 * argument is `sportsRead`'s first parameter.
 */
function readModuleViolations(f: Source): string[] {
  const def = /\bfunction\s+sportsRead\s*\(\s*([\w$]+)/.exec(f.code);
  if (!def) return [`${f.path}: does not define function sportsRead(cmd, ...) (the scan follows the command through it)`];
  const out: string[] = [];
  const param = def[1]!;
  const bodyStart = f.code.indexOf('{', closing(f.code, f.code.indexOf('(', def.index)));
  const bodyEnd = closing(f.code, bodyStart);

  const names = new Set(RPC_HOOKS);
  for (const m of f.code.matchAll(/\b(import|export)\s+(type\s+)?([^;]*?)\s+from\s*['"]@\/api\/transport['"]/g)) {
    if (m[2]) continue;
    if (m[1] === 'export') out.push(`${f.path}: re-exports the transport (only sportsRead may send)`);
    if (/\*\s+as\b/.test(m[3]!)) out.push(`${f.path}: imports the whole transport (name the senders it uses)`);
    for (const spec of /\{([^}]*)\}/.exec(m[3]!)?.[1]?.split(',') ?? []) {
      const [imported, local] = spec.trim().replace(/^type\s+/, '').split(/\s+as\s+/);
      if (imported && SENDERS.has(imported)) names.add(local ?? imported);
    }
  }
  if (/\bimport\(\s*['"]@\/api\/transport['"]\s*\)/.test(f.code)) out.push(`${f.path}: imports the transport at run time (only sportsRead may send)`);

  const code = withoutImports(f.code);
  const passesParam = new RegExp(String.raw`^\s*(?:<[^>]*>)?\s*\(\s*${param.replace(/\$/g, '\\$')}\s*[,)]`);
  for (const name of names) {
    for (const m of code.matchAll(new RegExp(String.raw`(?<![.\w$])${name.replace(/\$/g, '\\$')}(?![\w$])`, 'g'))) {
      const inside = bodyEnd > 0 && m.index > bodyStart && m.index < bodyEnd;
      if (!inside || !passesParam.test(code.slice(m.index + name.length))) {
        out.push(`${f.path}: uses ${name} other than to send sportsRead's own command (${param})`);
      }
    }
  }
  return out;
}

/** Sports reads that skip the filtered readers, as `path: what`. */
function readerViolations(files: readonly Source[]): string[] {
  const out: string[] = [];
  for (const f of files) {
    if (f.path !== READ_MODULE) {
      for (const t of TRANSPORT) if (t.re.test(f.code)) out.push(`${f.path}: ${t.what} (Sports reads go through sportsRead)`);
    } else {
      out.push(...readModuleViolations(f));
    }
    if (/(?<!function\s+)\bsportsRead\b(?!\s*\()/.test(withoutImports(f.code))) {
      out.push(`${f.path}: passes sportsRead around as a value (its command would go unchecked)`);
    }
    for (const m of f.code.matchAll(READ_CALL)) {
      const arg = m[1]!.trim();
      const literal = /^(['"`])([\w.]+)\1$/.exec(arg)?.[2];
      if (literal === undefined) out.push(`${f.path}: sportsRead(${arg}) does not name its command as a literal`);
      else if (!FILTERED_READERS.has(literal)) out.push(`${f.path}: sportsRead('${literal}') is not a filtered catalog reader`);
    }
  }
  return out.sort();
}

const fake = (path: string, code: string): Source => ({ path, code: stripComments(code) });

describe('Sports reads channels only through the filtered catalog readers', () => {
  it('flags an unfiltered command, a computed command and a direct core call', () => {
    const files = [
      fake(READ_MODULE, "import { rpcRaw } from '@/api/transport';\nexport async function sportsRead(cmd: string, args: unknown) { return rpcRaw(cmd, args); }"),
      fake(`${FEATURE}/hooks/useChannelIndex.ts`, "await sportsRead('catalog.channels', { sourceId }, signal);\nawait sportsRead('catalog.allLiveChannels', { sourceId }, signal);"),
      fake(`${FEATURE}/hooks/useGuideWindow.ts`, 'const cmd = pick();\nawait sportsRead(cmd, args, signal);'),
      fake(`${FEATURE}/hooks/useNetworks.ts`, "import { rpc } from '@/api/transport';\nconst all = await rpc('catalog.item', { ref });"),
      fake(`${FEATURE}/hooks/useStreams.ts`, "const q = useRpcQuery('favorites.list', args);"),
      fake(`${FEATURE}/lib/note.ts`, "// sportsRead('catalog.item') is not sent here\nexport {};"),
    ];
    expect(readerViolations(files)).toEqual([
      `${FEATURE}/hooks/useChannelIndex.ts: sportsRead('catalog.allLiveChannels') is not a filtered catalog reader`,
      `${FEATURE}/hooks/useGuideWindow.ts: sportsRead(cmd) does not name its command as a literal`,
      `${FEATURE}/hooks/useNetworks.ts: calls the core directly (Sports reads go through sportsRead)`,
      `${FEATURE}/hooks/useNetworks.ts: imports the transport (Sports reads go through sportsRead)`,
      `${FEATURE}/hooks/useStreams.ts: calls the core directly (Sports reads go through sportsRead)`,
    ]);
  });

  it('flags a second reader in sportsRead.ts and a sportsRead passed around as a value', () => {
    const reader = "import { rpcRaw } from '@/api/transport';\nexport async function sportsRead(cmd: string, args: unknown, signal?: AbortSignal): Promise<unknown> {\n  await acquire(signal);\n  try {\n    return await rpcRaw(cmd, args, { signal });\n  } finally {\n    release();\n  }\n}\n";
    const only = (extra: string, others: Source[] = []) => readerViolations([fake(READ_MODULE, reader + extra), ...others]);
    // The module as it is: one sender, called with the command sportsRead was given.
    expect(only('')).toEqual([]);
    // A second reader beside it, used from a hook that calls nothing else.
    expect(
      only("export const sportsItem = (ref: unknown) => rpcRaw('catalog.item', { ref });", [
        fake(`${FEATURE}/hooks/useGameStreams.ts`, "import { sportsItem } from './sportsRead';\nconst item = await sportsItem(ref);"),
      ]),
    ).toEqual([`${READ_MODULE}: uses rpcRaw other than to send sportsRead's own command (cmd)`]);
    expect(only('export const send = rpcRaw;')).toEqual([`${READ_MODULE}: uses rpcRaw other than to send sportsRead's own command (cmd)`]);
    expect(only("export function sportsList(cmd: string) { return rpcRaw(cmd, {}); }")).toEqual([
      `${READ_MODULE}: uses rpcRaw other than to send sportsRead's own command (cmd)`,
    ]);
    expect(only("import { rpc as send } from '@/api/transport';\nexport const fav = () => send('favorites.list', {});")).toEqual([
      `${READ_MODULE}: uses send other than to send sportsRead's own command (cmd)`,
    ]);
    expect(only("export { rpcRaw } from '@/api/transport';")).toEqual([
      `${READ_MODULE}: re-exports the transport (only sportsRead may send)`,
      `${READ_MODULE}: uses rpcRaw other than to send sportsRead's own command (cmd)`,
    ]);
    expect(only("export const all = () => sportsRead('catalog.allLiveChannels', {});")).toEqual([
      `${READ_MODULE}: sportsRead('catalog.allLiveChannels') is not a filtered catalog reader`,
    ]);
    expect(readerViolations([fake(READ_MODULE, "import { rpcRaw } from '@/api/transport';\nexport const sportsRead = (cmd: string) => rpcRaw(cmd, {});")])).toEqual([
      `${READ_MODULE}: does not define function sportsRead(cmd, ...) (the scan follows the command through it)`,
      `${READ_MODULE}: passes sportsRead around as a value (its command would go unchecked)`,
    ]);
    // Outside the module: an alias would carry any command past the literal check.
    expect(
      only('', [fake(`${FEATURE}/hooks/useGuideWindow.ts`, "import { sportsRead } from './sportsRead';\nconst read = sportsRead;\nawait read('catalog.item', args);")]),
    ).toEqual([`${FEATURE}/hooks/useGuideWindow.ts: passes sportsRead around as a value (its command would go unchecked)`]);
  });

  it('the Sports feature reads only catalog.categories, catalog.channels, catalog.search and epg.grid, through sportsRead', () => {
    const files = sources();
    expect(files.some((f) => f.path === READ_MODULE)).toBe(true);
    expect(readerViolations(files)).toEqual([]);
  });
});
