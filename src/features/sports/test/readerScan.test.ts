// @vitest-environment node
/**
 * The core applies Live TV's filters (quality, parental hiding, English only, hidden channels and
 * groups) in catalog.categories, catalog.channels and catalog.search, and epg.grid answers only for
 * the channels those return, so a Sports read through any other command could list a channel Live TV
 * hides. Every Sports read goes through sportsRead (hooks/sportsRead.ts) with one of those four as a
 * literal, and nothing else in the feature reaches the core.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..', '..', '..');
const FEATURE = 'src/features/sports';
const READ_MODULE = `${FEATURE}/hooks/sportsRead.ts`;
const FILTERED_READERS = new Set(['catalog.categories', 'catalog.channels', 'catalog.search', 'epg.grid']);

interface Source {
  /** Repo-relative, forward slashes. */
  path: string;
  /** Comments blanked, CRLF normalised. */
  code: string;
}

const blank = (m: string) => m.replace(/[^\n]/g, ' ');
const stripComments = (text: string) => text.replace(/\r\n?/g, '\n').replace(/\/\*[\s\S]*?\*\/|(?<![:\\'"`/])\/\/[^\n]*/g, blank);

/** Non-test .ts/.tsx files of the feature. */
function sources(): Source[] {
  return readdirSync(join(ROOT, FEATURE), { recursive: true, encoding: 'utf8' })
    .map((p) => `${FEATURE}/${p.split(sep).join('/')}`)
    .filter((p) => /\.tsx?$/.test(p) && !/\.test\.tsx?$|\/test\//.test(p))
    .map((path) => ({ path, code: stripComments(readFileSync(join(ROOT, path), 'utf8')) }));
}

const fake = (path: string, code: string): Source => ({ path, code: stripComments(code) });

/** The transport's senders: only sportsRead calls one. */
const SENDERS = ['rpc', 'rpcRaw', 'takeEarlyRpc'];
const API_MODULE = String.raw`['"](?:@\/|(?:\.\.\/)+)api\/(\w+)['"]`;

/** What a Sports file may take from the API layer besides types: cache keys, argument builders, and in sportsRead.ts the senders. */
function apiImportAllowed(mod: string, name: string, path: string): boolean {
  if (mod === 'types' || mod === 'rpc') return true;
  if (mod === 'query') return name === 'rpcKey';
  if (mod === 'bootPrefetch') return name.endsWith('Args');
  return mod === 'transport' && path === READ_MODULE && SENDERS.includes(name);
}

/** API-layer imports that could reach the core outside sportsRead. Senders keep their names, so the module check below can follow them. */
function apiImportViolations(f: Source): string[] {
  const out: string[] = [];
  for (const [, kw, typeOnly, clause, mod] of f.code.matchAll(new RegExp(String.raw`\b(import|export)\s+(type\s+)?([^;]*?)\s*from\s*${API_MODULE}`, 'g'))) {
    if (typeOnly) continue;
    if (kw === 'export') out.push(`${f.path}: re-exports api/${mod}`);
    const braced = /^\{([^}]*)\}$/.exec(clause!.trim())?.[1];
    if (braced === undefined && !apiImportAllowed(mod!, '*', f.path)) out.push(`${f.path}: imports api/${mod} other than by name`);
    for (const spec of braced?.split(',') ?? []) {
      const [name, local] = spec.trim().split(/\s+as\s+/);
      if (!name || name.startsWith('type ')) continue;
      if (!apiImportAllowed(mod!, name, f.path)) out.push(`${f.path}: imports ${name} from api/${mod} (Sports reads go through sportsRead)`);
      else if (mod === 'transport' && local && local !== name) out.push(`${f.path}: imports ${name} as ${local}`);
    }
  }
  for (const m of f.code.matchAll(new RegExp(String.raw`\bimport\(\s*${API_MODULE}`, 'g'))) out.push(`${f.path}: imports api/${m[1]} at run time`);
  return out;
}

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

const withoutImports = (code: string) => code.replace(/\bimport\s+[^;]*?\s+from\s*(['"])[^'"\n]*\1/g, blank);

/** In sportsRead.ts every sender use is a call inside sportsRead's body that passes on its own first parameter. */
function readModuleViolations(f: Source): string[] {
  const def = /\bfunction\s+sportsRead\s*\(\s*([\w$]+)/.exec(f.code);
  if (!def) return [`${f.path}: does not define function sportsRead(cmd, ...)`];
  const bodyStart = f.code.indexOf('{', closing(f.code, f.code.indexOf('(', def.index)));
  const bodyEnd = closing(f.code, bodyStart);
  const passesParam = new RegExp(String.raw`^\s*(?:<[^>]*>)?\s*\(\s*${def[1]}\s*[,)]`);
  const code = withoutImports(f.code);
  const out: string[] = [];
  for (const m of code.matchAll(new RegExp(String.raw`(?<![.\w$])(?:${SENDERS.join('|')})(?![\w$])`, 'g'))) {
    const inside = m.index > bodyStart && m.index < bodyEnd;
    if (!inside || !passesParam.test(code.slice(m.index + m[0].length))) out.push(`${f.path}: uses ${m[0]} other than to send sportsRead's own command (${def[1]})`);
  }
  return out;
}

/** Sports reads that skip the filtered readers, as `path: what`. */
function readerViolations(files: readonly Source[]): string[] {
  const out: string[] = [];
  for (const f of files) {
    out.push(...apiImportViolations(f));
    if (f.path === READ_MODULE) out.push(...readModuleViolations(f));
    else if (/\b(?:rpc|rpcRaw|takeEarlyRpc|useRpcQuery|useRpcMutation|batchedItemQuery|batchedItem)\s*(?:<[^>]*>)?\s*\(/.test(f.code)) {
      out.push(`${f.path}: calls the core directly (Sports reads go through sportsRead)`);
    }
    // An alias would carry any command past the literal check.
    if (/(?<!function\s+)\bsportsRead\b(?!\s*\()/.test(withoutImports(f.code))) out.push(`${f.path}: passes sportsRead around as a value`);
    for (const m of f.code.matchAll(/(?<!function\s+)\bsportsRead\s*\(\s*([^,)]*)/g)) {
      const arg = m[1]!.trim();
      const literal = /^(['"`])([\w.]+)\1$/.exec(arg)?.[2];
      if (literal === undefined) out.push(`${f.path}: sportsRead(${arg}) does not name its command as a literal`);
      else if (!FILTERED_READERS.has(literal)) out.push(`${f.path}: sportsRead('${literal}') is not a filtered catalog reader`);
    }
  }
  return out.sort();
}

describe('Sports reads channels only through the filtered catalog readers', () => {
  it('flags unfiltered, computed and direct reads, and a second reader in sportsRead.ts', () => {
    const reader = "import { rpcRaw } from '@/api/transport';\nexport async function sportsRead(cmd: string, args: unknown, signal?: AbortSignal) {\n  await acquire(signal);\n  try {\n    return await rpcRaw(cmd, args, { signal });\n  } finally {\n    release();\n  }\n}\n";
    const files = [
      fake(READ_MODULE, `${reader}export const sportsItem = (ref: unknown) => rpcRaw('catalog.item', { ref });\nexport function sportsList(cmd: string) { return rpcRaw(cmd, {}); }`),
      fake(`${FEATURE}/hooks/useChannelIndex.ts`, "import { rpcKey } from '@/api/query';\nawait sportsRead('catalog.channels', { sourceId }, signal);\nawait sportsRead('catalog.allLiveChannels', { sourceId }, signal);"),
      fake(`${FEATURE}/hooks/useGuideWindow.ts`, "const cmd = pick();\nawait sportsRead(cmd, args, signal);\nconst read = sportsRead;"),
      fake(`${FEATURE}/hooks/useNetworks.ts`, "import { useRpcQuery as useCoreQuery } from '@/api/query';\nconst q = useCoreQuery('catalog.item', { ref });"),
      fake(`${FEATURE}/hooks/useStreams.ts`, "import { batchedItem } from '@/api/itemBatch';\nconst item = await batchedItem(ref);"),
      fake(`${FEATURE}/lib/note.ts`, "// sportsRead('catalog.item') is not sent here\nexport {};"),
    ];
    expect(readerViolations(files)).toEqual([
      `${FEATURE}/hooks/sportsRead.ts: uses rpcRaw other than to send sportsRead's own command (cmd)`,
      `${FEATURE}/hooks/sportsRead.ts: uses rpcRaw other than to send sportsRead's own command (cmd)`,
      `${FEATURE}/hooks/useChannelIndex.ts: sportsRead('catalog.allLiveChannels') is not a filtered catalog reader`,
      `${FEATURE}/hooks/useGuideWindow.ts: passes sportsRead around as a value`,
      `${FEATURE}/hooks/useGuideWindow.ts: sportsRead(cmd) does not name its command as a literal`,
      `${FEATURE}/hooks/useNetworks.ts: imports useRpcQuery from api/query (Sports reads go through sportsRead)`,
      `${FEATURE}/hooks/useStreams.ts: calls the core directly (Sports reads go through sportsRead)`,
      `${FEATURE}/hooks/useStreams.ts: imports batchedItem from api/itemBatch (Sports reads go through sportsRead)`,
    ]);
    expect(readerViolations([fake(READ_MODULE, `import { rpcRaw as send } from '@/api/transport';\n${reader}export { rpc } from '@/api/transport';`)])).toEqual([
      `${READ_MODULE}: imports rpcRaw as send`,
      `${READ_MODULE}: re-exports api/transport`,
      `${READ_MODULE}: uses rpc other than to send sportsRead's own command (cmd)`,
    ]);
  });

  it('holds in the Sports feature', () => {
    const files = sources();
    expect(files.some((f) => f.path === READ_MODULE)).toBe(true);
    expect(readerViolations(files)).toEqual([]);
  });
});
