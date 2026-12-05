/**
 * Names and numbers the Rust core and the TypeScript UI must agree on. The core's Rust source is
 * read as text and compared with what the UI uses, so a change made on one side only fails here
 * instead of misbehaving at run time.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { IMAGE_WIDTH_BUCKETS } from '@/api/images';
import { k } from '@/features/library/lib/keys';
import { MAX_SCREENSHOT_BYTES } from '@/features/player/screenshot';
import { WRONG_URL } from '@/features/sources/lib/errors';
import { DETAIL_SEPARATOR } from '@/features/sources/lib/sourceError';
import { PAGE_READS } from '@/features/sports/hooks/sportsRead';
import { FALLBACK_CONCURRENCY } from '@/features/sports/hooks/useGameStreams';
import { MAX_RECORD_SECONDS, MAX_TITLE_CHARS as STATS_MAX_TITLE_CHARS } from '@/features/stats/reporter';
import { MAX_YEAR, MIN_YEAR } from '@/features/vod/lib/years';

const ROOT = join(__dirname, '..');

/** A repo file as text, LF line endings. */
function read(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8').replace(/\r\n/g, '\n');
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The problems a bite's change adds to those of the unchanged source. */
const added = (after: readonly string[], before: readonly string[]) => after.filter((problem) => !before.includes(problem));

// ---------------------------------------------------------------------------------------------
// Rust source as text

interface RustFile {
  /** Repo-relative, forward slashes. */
  path: string;
  /** The source with comments and `#[cfg(test)] mod … { … }` blocks blanked; string literals kept. */
  code: string;
  /** `code` with the contents of string and char literals blanked too, for bracket matching. */
  shape: string;
  /** The non-test string literals: where each starts, and its contents with `\` line continuations joined. */
  literals: { at: number; value: string }[];
}

const RAW_STRING = /(?<![\w])[bc]?r(#*)"/y;
const CHAR_LITERAL = /'(?:\\(?:u\{[0-9a-fA-F]{1,6}\}|x[0-9a-fA-F]{2}|.)|[^\\'\n])'/y;
const TEST_MODULE = /#\[cfg\(test\)\]\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))?\s+)?mod\s+\w+\s*\{/g;

/** Lexes Rust source just enough to tell code, comments, string and char literals apart. */
function lexRust(path: string, text: string): RustFile {
  const src = text.replace(/\r\n/g, '\n');
  const code = src.split('');
  const shape = src.split('');
  const literals: { at: number; value: string }[] = [];
  const blank = (chars: string[], from: number, to: number) => {
    for (let k = from; k < to; k++) if (chars[k] !== '\n') chars[k] = ' ';
  };
  /** Blanks a comment in both texts and returns its end. */
  const comment = (from: number, to: number) => {
    blank(code, from, to);
    blank(shape, from, to);
    return to;
  };
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i);
      i = comment(i, nl < 0 ? src.length : nl);
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      // Rust block comments nest.
      let depth = 1;
      let j = i + 2;
      while (j < src.length && depth > 0) {
        const step = src.startsWith('/*', j) ? 1 : src.startsWith('*/', j) ? -1 : 0;
        depth += step;
        j += step ? 2 : 1;
      }
      i = comment(i, j);
      continue;
    }
    RAW_STRING.lastIndex = i;
    const raw = (c === 'r' || c === 'b' || c === 'c') && RAW_STRING.exec(src);
    if (raw) {
      const open = i + raw[0].length;
      const close = src.indexOf(`"${raw[1] ?? ''}`, open);
      const end = close < 0 ? src.length : close;
      literals.push({ at: i, value: src.slice(open, end) });
      blank(shape, open, end);
      i = end + 1 + (raw[1] ?? '').length;
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== '"') j += src[j] === '\\' ? 2 : 1;
      literals.push({ at: i, value: src.slice(i + 1, j).replace(/\\\n\s*/g, '') });
      blank(shape, i + 1, j);
      i = j + 1;
      continue;
    }
    CHAR_LITERAL.lastIndex = i;
    const ch = c === "'" && CHAR_LITERAL.exec(src);
    if (ch) {
      blank(shape, i + 1, i + ch[0].length - 1);
      i += ch[0].length;
      continue;
    }
    i++;
  }
  const outline = shape.join('');
  const cut: [number, number][] = [];
  for (const m of outline.matchAll(TEST_MODULE)) {
    const end = closing(outline, m.index + m[0].length - 1);
    cut.push([m.index, end]);
    blank(code, m.index, end);
    blank(shape, m.index, end);
  }
  const kept = literals.filter((l) => !cut.some(([from, to]) => l.at >= from && l.at < to));
  return { path, code: code.join(''), shape: shape.join(''), literals: kept };
}

/** Code of one Rust source text (comments and test modules blanked). */
const rustCode = (text: string) => lexRust('', text).code;

function rustPaths(path: string): string[] {
  if (statSync(join(ROOT, path)).isFile()) return [path];
  return readdirSync(join(ROOT, path), { withFileTypes: true }).flatMap((entry) => {
    const child = `${path}/${entry.name}`;
    if (entry.isDirectory()) return rustPaths(child);
    return entry.name.endsWith('.rs') ? [child] : [];
  });
}

/** Non-test Rust files under the given repo paths: in-file test modules blanked, `#[cfg(test)] mod x;` files left out. */
function rustTree(...paths: string[]): RustFile[] {
  const files = paths.flatMap(rustPaths).map((path) => lexRust(path, read(path)));
  const testPrefixes: string[] = [];
  for (const file of files) {
    for (const m of file.code.matchAll(/#\[cfg\(test\)\]\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;/g)) {
      const dir = /(?:^|\/)(?:mod|lib|main)\.rs$/.test(file.path) ? file.path.replace(/[^/]+$/, '') : file.path.replace(/\.rs$/, '/');
      testPrefixes.push(`${dir}${m[1]!}.rs`, `${dir}${m[1]!}/`);
    }
  }
  return files.filter((file) => !testPrefixes.some((prefix) => file.path === prefix || (prefix.endsWith('/') && file.path.startsWith(prefix))));
}

/** Index just past the bracket that closes the one at `open` (in a `shape`). */
function closing(shape: string, open: number): number {
  let depth = 0;
  for (let j = open; j < shape.length; j++) {
    const c = shape[j];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if ((c === ')' || c === ']' || c === '}') && --depth === 0) return j + 1;
  }
  return shape.length;
}

/** `[from, to)` ranges of the comma-separated items in `shape.slice(from, to)`; with `angles`, `<…>` nests too. */
function topLevelItems(shape: string, from: number, to: number, angles: boolean): [number, number][] {
  const items: [number, number][] = [];
  let depth = 0;
  let start = from;
  for (let j = from; j < to; j++) {
    const c = shape[j];
    if (c === '(' || c === '[' || c === '{' || (angles && c === '<')) depth++;
    // `->` in a `Fn(…) -> T` parameter type is no closing angle.
    else if (c === ')' || c === ']' || c === '}' || (angles && c === '>' && shape[j - 1] !== '-')) depth--;
    else if (c === ',' && depth === 0) {
      items.push([start, j]);
      start = j + 1;
    }
  }
  if (shape.slice(start, to).trim()) items.push([start, to]);
  return items;
}

interface RustFn {
  name: string;
  /** Parameters other than `self`, in order. */
  params: { name: string; type: string }[];
  /** `[{, }]` of the body. */
  body: [number, number];
}

/** Every `fn` with a body in a file, nested ones included. */
function rustFns(file: RustFile): RustFn[] {
  const fns: RustFn[] = [];
  const { shape, code } = file;
  for (const m of shape.matchAll(/\bfn\s+(\w+)\s*/g)) {
    let i = m.index + m[0].length;
    if (shape[i] === '<') {
      for (let depth = 0; i < shape.length; i++) {
        if (shape[i] === '<') depth++;
        else if (shape[i] === '>' && shape[i - 1] !== '-' && --depth === 0) break;
      }
      i = shape.slice(i + 1).search(/\S/) + i + 1;
    }
    if (shape[i] !== '(') continue;
    const close = closing(shape, i);
    const params = topLevelItems(shape, i + 1, close - 1, true)
      .map(([from, to]) => code.slice(from, to).trim())
      .filter((param) => !/^(?:&(?:'\w+\s+)?)?(?:mut\s+)?self\b/.test(param))
      .map((param) => {
        const colon = param.indexOf(':');
        return { name: param.slice(0, colon).replace(/^mut\s+/, '').trim(), type: param.slice(colon + 1).trim() };
      });
    const next = shape.slice(close).search(/[{;]/);
    if (next < 0 || shape[close + next] !== '{') continue;
    fns.push({ name: m[1]!, params, body: [close + next, closing(shape, close + next)] });
  }
  return fns;
}

/** The initializer of `const NAME: Type = …;`. */
function rustConst(code: string, name: string): string {
  const m = new RegExp(`\\bconst\\s+${name}\\s*:[^=]+=\\s*([^;]+);`).exec(code);
  if (!m) throw new Error(`no \`const ${name}\` in the core source`);
  return m[1]!.trim();
}

/** Replaces the initializer of `const NAME` (for the bite cases). */
function withConst(text: string, name: string, value: string): string {
  const re = new RegExp(`(\\bconst\\s+${name}\\s*:[^=]+=\\s*)[^;]+;`);
  if (!re.test(text)) throw new Error(`no \`const ${name}\``);
  return text.replace(re, `$1${value};`);
}

/** `300`, `1_000`, `25 * 1024 * 1024`; anything else throws, so a new form gets noticed. */
function int(expr: string): number {
  const factors = expr.split('*').map((f) => f.trim().replace(/_/g, ''));
  if (!factors.every((f) => /^\d+$/.test(f))) throw new Error(`not a whole-number product: ${expr}`);
  return factors.reduce((product, f) => product * Number(f), 1);
}

/** String literal contents in a Rust expression such as `&["a", "b"]`. */
function rustStrings(expr: string): string[] {
  return [...expr.matchAll(/"((?:\\.|[^"\\])*)"/g)].map((m) => m[1]!);
}

/** The value of `const NAME = …;` in TypeScript source, as a whole-number product. */
function tsConst(text: string, name: string): number {
  const m = new RegExp(`\\bconst\\s+${name}\\s*(?::[^=]+)?=\\s*([^;\\n]+);`).exec(text);
  if (!m) throw new Error(`no \`const ${name}\` in the UI source`);
  return int(m[1]!);
}

function differ(label: string, core: unknown, ui: unknown): string[] {
  return JSON.stringify(core) === JSON.stringify(ui) ? [] : [`${label}: core ${JSON.stringify(core)}, UI ${JSON.stringify(ui)}`];
}

/** `src` of every crate: the core and the hosts around it. */
const CRATES = readdirSync(join(ROOT, 'crates'))
  .map((name) => `crates/${name}/src`)
  .filter((path) => existsSync(join(ROOT, path)));

const STR_CONST = /\bconst\s+([A-Z][A-Z0-9_]*)\s*:\s*&(?:'static\s+)?str\s*=\s*"((?:\\.|[^"\\])*)"/g;

/** `&str` constants: the values a name can have in a file (its own, else each value it has anywhere in `files`). */
function strConsts(files: readonly RustFile[]): (path: string, name: string) => string[] {
  const byName = new Map<string, Map<string, string>>();
  for (const file of files) {
    for (const m of file.code.matchAll(STR_CONST)) byName.set(m[1]!, (byName.get(m[1]!) ?? new Map<string, string>()).set(file.path, m[2]!));
  }
  return (path, name) => {
    const values = byName.get(name) ?? new Map<string, string>();
    const own = values.get(path);
    return own === undefined ? [...new Set(values.values())] : [own];
  };
}

// ---------------------------------------------------------------------------------------------
// Every event kind the core or a host (desktop, server) emits has a key in `AppEventMap`
// (src/api/types.ts); without one the UI cannot subscribe to it with a typed payload.

/** Calls whose argument at the given positions (a method's receiver not counted) is an event kind. */
const KIND_CALLS: Record<string, number[]> = { emit: [0], emit_with: [0], 'AppEvent::new': [0] };

/** The text, and where it starts, of the arguments at `positions` of every call to `callee` in a file. */
function callArgs(file: RustFile, callee: string, positions: Iterable<number>): { text: string; at: number }[] {
  const call = new RegExp(`(?<![\\w$])${escapeRegex(callee)}\\s*\\(`, 'g');
  const out: { text: string; at: number }[] = [];
  for (const m of file.shape.matchAll(call)) {
    if (/\bfn\s+$/.test(file.shape.slice(Math.max(0, m.index - 8), m.index))) continue;
    const open = m.index + m[0].length - 1;
    const args = topLevelItems(file.shape, open + 1, closing(file.shape, open) - 1, false);
    for (const position of positions) {
      const range = args[position];
      if (range) out.push({ text: file.code.slice(range[0], range[1]).trim(), at: range[0] });
    }
  }
  return out;
}

/**
 * `KIND_CALLS` plus every function that passes one of its `&str` parameters on as a kind (a
 * `changed(state, event: &str)` helper), with the positions of those parameters.
 */
function kindCallees(files: readonly RustFile[]): Map<string, Set<number>> {
  const callees = new Map(Object.entries(KIND_CALLS).map(([name, positions]) => [name, new Set(positions)]));
  const fns = new Map(files.map((file) => [file, rustFns(file)]));
  for (let grew = true; grew; ) {
    grew = false;
    for (const file of files) {
      for (const [callee, positions] of [...callees]) {
        for (const arg of callArgs(file, callee, positions)) {
          const around = (fns.get(file) ?? []).filter((fn) => arg.at > fn.body[0] && arg.at < fn.body[1]).sort((a, b) => b.body[0] - a.body[0])[0];
          const index = around?.params.findIndex((p) => p.name === arg.text && /^&(?:'\w+\s+)?str$/.test(p.type)) ?? -1;
          if (!around || index < 0 || callees.get(around.name)?.has(index)) continue;
          callees.set(around.name, (callees.get(around.name) ?? new Set()).add(index));
          grew = true;
        }
      }
    }
  }
  return callees;
}

/**
 * Event kinds in Rust code, each with where it was found: the literal or constant kind argument
 * of every call in `kindCallees`, and every `&str` constant whose name contains `EVENT`.
 */
function rustEventKinds(files: RustFile[]): Map<string, string[]> {
  const consts = strConsts(files);
  const kinds = new Map<string, string[]>();
  const add = (kind: string, where: string) => kinds.set(kind, [...new Set([...(kinds.get(kind) ?? []), where])]);
  const callees = kindCallees(files);
  for (const file of files) {
    for (const [callee, positions] of callees) {
      for (const { text } of callArgs(file, callee, positions)) {
        const literal = /^"((?:\\.|[^"\\])*)"$/.exec(text);
        const name = /^(?:\w+::)*([A-Z][A-Z0-9_]*)$/.exec(text)?.[1];
        const values = literal ? [literal[1]!] : name ? consts(file.path, name) : [];
        if (name && !values.length) values.push(`<no &str const ${name}>`);
        for (const value of values) add(value, file.path);
      }
    }
    for (const m of file.code.matchAll(STR_CONST)) if (m[1]!.includes('EVENT')) add(m[2]!, `${file.path} (${m[1]!})`);
  }
  return kinds;
}

/** Keys of `interface AppEventMap` in src/api/types.ts. */
function appEventMapKeys(typesTs: string): string[] {
  const start = typesTs.indexOf('export interface AppEventMap {');
  if (start < 0) throw new Error('no AppEventMap in src/api/types.ts');
  const body = typesTs.slice(start, typesTs.indexOf('\n}', start));
  return [...body.matchAll(/^\s*'([^']+)'\s*\??:/gm)].map((m) => m[1]!);
}

/** Strings the event scan finds that are not event kinds, with why. */
const NOT_EVENT_KINDS: Record<string, string> = {
  fetching: 'an import.progress phase, passed to the Stalker sync\'s local `emit` closure',
  parsing: 'an import.progress phase, passed to the Stalker sync\'s local `emit` closure',
  saving: 'an import.progress phase, passed to the Stalker sync\'s local `emit` closure',
  'app-event': '`APP_EVENT`, the one Tauri channel every app event travels on',
  'Tao Thread Event Target': '`TAO_EVENT_TARGET`, the window class of a tao helper window',
};

function eventKindProblems(kinds: Map<string, string[]>, keys: readonly string[]): string[] {
  const typed = new Set(keys);
  return [...kinds]
    .filter(([kind]) => !typed.has(kind) && !Object.hasOwn(NOT_EVENT_KINDS, kind))
    .map(([kind, where]) => `"${kind}" (${where.join(', ')}) has no AppEventMap key`);
}

describe('every event kind the core or a host emits has a typed AppEventMap key', () => {
  const tree = rustTree(...CRATES);
  const kinds = rustEventKinds(tree);
  const keys = appEventMapKeys(read('src/api/types.ts'));

  it('has a key for each', () => {
    expect(eventKindProblems(kinds, keys)).toEqual([]);
  });

  it('the scan finds every AppEventMap key the Rust code spells out', () => {
    const spelled = new Set(tree.flatMap((file) => file.literals.map((l) => l.value)));
    expect(keys.filter((key) => spelled.has(key) && !kinds.has(key))).toEqual([]);
  });

  it('each non-event exception is still found by the scan', () => {
    expect(Object.keys(NOT_EVENT_KINDS).filter((kind) => !kinds.has(kind))).toEqual([]);
  });

  it('bites: flags kinds with no key, follows helpers that pass a kind on, and skips comments and test modules', () => {
    const synthetic = lexRust(
      'crates/x/src/lib.rs',
      [
        'pub const FOO_EVENT: &str = "foo.changed";',
        'const OTHER: &str = "baz.fire";',
        'const TICK: &str = "tick.fired";',
        'fn run(state: &AppState) {',
        '    state.emit(',
        '        "bar.update",',
        '        json!({}),',
        '    );',
        '    state.emit(OTHER, json!({}));',
        '    // state.emit("in.comment", json!({}));',
        '    changed(state, "fwd.literal");',
        '    changed(state, TICK);',
        '    twice("fwd.twice", 2);',
        '    labelled(state, "not.a.kind");',
        '    stop.changed();',
        '}',
        'fn changed(state: &AppState, event: &str) {',
        '    state.emit(event, serde_json::json!({}));',
        '}',
        'fn twice<F: Fn(&str) -> bool>(kind: &\'static str, n: u32) { changed(&STATE, kind); }',
        'fn labelled(state: &AppState, label: &str) { tracing::info!("{label}"); state.emit("labelled.done", 1); }',
        '#[cfg(test)]',
        'mod tests {',
        '    fn t(state: &AppState) { state.emit("only.test", json!({ "a": "}" })); changed(state, "only.test.fwd"); }',
        '}',
        'fn after_tests(state: &AppState) { state.emit(crate::x::FOO_EVENT, 1); }',
      ].join('\n'),
    );
    const found = rustEventKinds([synthetic]);
    expect([...found.keys()].sort()).toEqual(['bar.update', 'baz.fire', 'foo.changed', 'fwd.literal', 'fwd.twice', 'labelled.done', 'tick.fired']);
    expect(eventKindProblems(found, ['bar.update', 'fwd.literal', 'fwd.twice', 'labelled.done', 'tick.fired'])).toEqual([
      '"baz.fire" (crates/x/src/lib.rs) has no AppEventMap key',
      '"foo.changed" (crates/x/src/lib.rs, crates/x/src/lib.rs (FOO_EVENT)) has no AppEventMap key',
    ]);
  });
});

// ---------------------------------------------------------------------------------------------
// The fixed phrases `classifySourceError` looks for (src/features/sources/lib/sourceError.ts) still
// occur in the core's source-error messages, and `splitErrorText` splits on the core's
// `DETAIL_SEPARATOR`. A reworded core message would otherwise turn the source card's plain
// explanation into "unknown" without any other test failing.

/** Core files whose messages become a source's `lastError`. */
const SOURCE_ERROR_CORE = [
  'crates/iptv-core/src/http.rs',
  'crates/iptv-core/src/error.rs',
  'crates/iptv-core/src/m3u',
  'crates/iptv-core/src/xtream',
  'crates/iptv-core/src/stalker',
  'crates/iptv-core/src/sources',
];

interface PhraseException {
  reason: string;
  /** Literal pieces the core must still contain instead, for a message it builds from parts. */
  parts?: string[];
}

const UPSTREAM_STATUS: PhraseException = {
  reason: 'the upstream status code, which `http::status_error_with_hint` writes after "HTTP"',
  parts: ['{context}: HTTP {status}'],
};
const OS_TEXT = (what: string): PhraseException => ({ reason: `${what}, inside the transport error's detail; not core wording` });

/** Alternatives of the patterns that do not match core wording, keyed by their regex source. */
const NOT_CORE_PHRASES: Record<string, PhraseException> = {
  '^[\\w.\\-:[\\]]+$': { reason: 'the shape of a host name, not a phrase' },
  '^the$': { reason: 'drops the "The" of the core\'s "The server …" fallback when it is read as a host' },
  '^(\\S+?) answered the playlist download: HTTP': {
    reason: '`playlist_status_error` passes the first part as the context `status_error_with_hint` prefixes to ": HTTP {status}"',
    parts: ['{host} answered the playlist download', '{context}: HTTP {status}'],
  },
  'HTTP 40[13]\\b': UPSTREAM_STATUS,
  'HTTP 404\\b': UPSTREAM_STATUS,
  'HTTP 410\\b': UPSTREAM_STATUS,
  'HTTP 408\\b': UPSTREAM_STATUS,
  'HTTP 504\\b': UPSTREAM_STATUS,
  'HTTP 429\\b': UPSTREAM_STATUS,
  'HTTP 5\\d\\d\\b': UPSTREAM_STATUS,
  'HTTP (?:429|5(?!04)\\d\\d)\\b': UPSTREAM_STATUS,
  'timed out': OS_TEXT('reqwest\'s "operation timed out"'),
  'connection refused': OS_TEXT('the OS refusal text (Linux, macOS)'),
  'actively refused': OS_TEXT('the Windows refusal text'),
  'os error 10061': OS_TEXT('the Windows refusal code'),
  'os error 111\\b': OS_TEXT('the Linux refusal code'),
  ECONNREFUSED: OS_TEXT('the errno name some network stacks print'),
  'dns error': OS_TEXT('hyper-util\'s resolver failure, which `http::connect_failure` only looks for'),
  'failed to lookup address': OS_TEXT('the Rust standard library\'s name lookup failure'),
  'No such host': OS_TEXT('the Windows unknown-host text'),
  'os error 11001': OS_TEXT('the Windows unknown-host code'),
  'Name or service not known': OS_TEXT('the glibc unknown-host text'),
  'nodename nor servname': OS_TEXT('the macOS unknown-host text'),
  'error sending request': OS_TEXT('reqwest\'s request failure'),
  'connection (reset|closed|aborted)': OS_TEXT('the OS or hyper connection-loss text'),
  'os error 1005[34]': OS_TEXT('the Windows reset and abort codes'),
};

/**
 * Alternatives that messages in more than one core area carry, with those areas. Each area must
 * keep a matching message: otherwise one area's wording would hide another area's rewording.
 */
const SHARED_PHRASES: Record<string, string[]> = {
  '^Could not reach ': ['crates/iptv-core/src/http.rs', 'crates/iptv-core/src/xtream', 'crates/iptv-core/src/stalker'],
  'rejected the username or password': ['crates/iptv-core/src/xtream', 'crates/iptv-core/src/stalker'],
  '\\bfile not found\\b': ['crates/iptv-core/src/m3u', 'crates/iptv-core/src/sources'],
  'not an M3U playlist': ['crates/iptv-core/src/m3u', 'crates/iptv-core/src/sources'],
  'web page instead of': ['crates/iptv-core/src/m3u', 'crates/iptv-core/src/xtream'],
};

/** Regex literals in TypeScript source (block comments and whole-line comments ignored). */
function regexLiterals(ts: string): RegExp[] {
  const code = ts.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const literal = /(?:^|[=(,:[!&|?{};])\s*\/((?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+)\/([dgimsuvy]*)/gm;
  return [...code.matchAll(literal)].map((m) => new RegExp(m[1]!, m[2]));
}

/** The top-level `|` alternatives of a regex source. */
function alternatives(source: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let inClass = false;
  let cur = '';
  for (let i = 0; i < source.length; i++) {
    const c = source[i]!;
    if (c === '\\') {
      cur += c + (source[i + 1] ?? '');
      i++;
      continue;
    }
    if (inClass) {
      if (c === ']') inClass = false;
    } else if (c === '[') inClass = true;
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === '|' && depth === 0) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += c;
  }
  out.push(cur);
  return out;
}

/**
 * The alternative, then one copy per optional group with that group required and one with it left
 * out, and one copy per branch of an inner `(a|b)` group. Each must match a core message, so an
 * optional part (Stalker's "the portal at ") or one branch cannot go stale behind the others.
 */
function forms(alt: string): string[] {
  const out = [alt];
  const open: number[] = [];
  let inClass = false;
  for (let i = 0; i < alt.length; i++) {
    const c = alt[i];
    if (c === '\\') {
      i++;
      continue;
    }
    if (inClass) {
      if (c === ']') inClass = false;
      continue;
    }
    if (c === '[') inClass = true;
    else if (c === '(') open.push(i);
    else if (c === ')') {
      const o = open.pop();
      if (o === undefined || /^\(\?<?[=!]/.test(alt.slice(o, o + 4))) continue;
      if (alt[i + 1] === '?') {
        const after = i + 2 + (alt[i + 2] === '?' ? 1 : 0);
        out.push(alt.slice(0, i + 1) + alt.slice(after), alt.slice(0, o) + alt.slice(after));
      }
      const head = /^\((?:\?:|\?<\w+>)?/.exec(alt.slice(o))![0];
      const branches = alternatives(alt.slice(o + head.length, i));
      if (branches.length > 1) out.push(...branches.map((branch) => `${alt.slice(0, o)}(?:${branch})${alt.slice(i + 1)}`));
    }
  }
  return [...new Set(out)];
}

interface CoreText {
  /** Every non-test string literal the core writes, with its `{…}` format arguments filled in, and its file. */
  messages: { path: string; text: string }[];
  /** The same literals as written. */
  literals: string[];
}

/** Code just before a literal the core looks for in a text (`m.starts_with("Could not reach ")`) rather than writes. */
const LOOKED_FOR = /(?:\.(?:starts_with|ends_with|contains|strip_prefix|strip_suffix|find|rfind|split_once|rsplit_once|matches|trim_start_matches|trim_end_matches)\(\s*&?|[!=]=\s*)$/;

/**
 * The core's string literals, with `{CONST}` format arguments filled from the `&str` constant and
 * any other argument as a host, so `^(\S+?) did not …` can match a `"{host} did not …"` message.
 */
function coreText(files: readonly RustFile[]): CoreText {
  const consts = strConsts(files);
  const render = (path: string, message: string) =>
    message.replace(/\{\{|\}\}|\{([^{}]*)\}/g, (m, inner?: string) => {
      if (m === '{{' || m === '}}') return m[0]!;
      const values = consts(path, /^([A-Z][A-Z0-9_]*)(?::.*)?$/.exec(inner ?? '')?.[1] ?? '');
      return values.length === 1 ? values[0]! : 'host.example';
    });
  const written = files.flatMap((file) =>
    file.literals.filter((l) => !LOOKED_FOR.test(file.code.slice(Math.max(0, l.at - 24), l.at))).map((l) => ({ path: file.path, value: l.value })),
  );
  return { messages: written.map((l) => ({ path: l.path, text: render(l.path, l.value) })), literals: written.map((l) => l.value) };
}

const inArea = (path: string, area: string) => path === area || path.startsWith(`${area}/`);

/**
 * Each form of each alternative of each pattern must match a core message, an alternative in
 * `shared` must match a message in each of its areas, and an exception's `parts` must still be in
 * the core's literals.
 */
function sourcePhraseProblems(patterns: readonly RegExp[], core: CoreText, shared: Record<string, string[]> = SHARED_PHRASES): string[] {
  const problems: string[] = [];
  for (const re of patterns) {
    const flags = re.flags.replace(/[gy]/g, '');
    for (const alt of alternatives(re.source)) {
      if (Object.hasOwn(NOT_CORE_PHRASES, alt)) {
        for (const part of NOT_CORE_PHRASES[alt]!.parts ?? []) {
          if (!core.literals.some((s) => s.includes(part))) problems.push(`"${part}" (for /${alt}/) is no longer in the core`);
        }
        continue;
      }
      for (const form of forms(alt)) {
        const one = new RegExp(form, flags);
        if (!core.messages.some((m) => one.test(m.text))) {
          problems.push(form === alt ? `/${alt}/ matches no core source-error message` : `/${form}/ (from /${alt}/) matches no core source-error message`);
        }
      }
      const one = new RegExp(alt, flags);
      for (const area of Object.hasOwn(shared, alt) ? shared[alt]! : []) {
        if (!core.messages.some((m) => inArea(m.path, area) && one.test(m.text))) problems.push(`/${alt}/ matches no message in ${area}, one of the areas that share it`);
      }
    }
  }
  return problems;
}

/** The core's one `const DETAIL_SEPARATOR: &str`, unescaped. */
function coreDetailSeparator(files: readonly RustFile[]): string {
  const values = files.flatMap((file) => [...file.code.matchAll(STR_CONST)].filter((m) => m[1] === 'DETAIL_SEPARATOR').map((m) => m[2]!));
  if (values.length !== 1) throw new Error(`expected one \`const DETAIL_SEPARATOR: &str\` in the core, found ${values.length}`);
  const simple: Record<string, string> = { n: '\n', r: '\r', t: '\t', '0': '\0' };
  return values[0]!.replace(/\\(?:u\{([0-9a-fA-F]+)\}|(.))/g, (_, u?: string, c?: string) => (u ? String.fromCodePoint(parseInt(u, 16)) : (simple[c!] ?? c!)));
}

describe('the phrases sourceError.ts matches still appear in the core\'s source-error messages', () => {
  const sourceErrorTs = read('src/features/sources/lib/sourceError.ts');
  const patterns = [...regexLiterals(sourceErrorTs), WRONG_URL];
  const files = rustTree(...SOURCE_ERROR_CORE);

  it('every phrase is in a core message', () => {
    expect(sourcePhraseProblems(patterns, coreText(files))).toEqual([]);
  });

  it('the technical-detail separator equals the core\'s', () => {
    expect(coreDetailSeparator(files)).toBe(DETAIL_SEPARATOR);
  });

  it('reads every regex the classifier defines', () => {
    // A line that is only a regex, as a `const` or an array entry: a simpler reading to compare with.
    const defined = [...sourceErrorTs.matchAll(/^\s*(?:(?:export\s+)?const\s+\w+\s*(?::[^=]+)?=\s*)?\/(.+)\/[dgimsuvy]*[,;]$/gm)].map((m) => m[1]!);
    expect(defined.length).toBeGreaterThan(0);
    const sources = new Set(patterns.map((re) => re.source));
    expect(defined.filter((source) => !sources.has(source))).toEqual([]);
  });

  it('each exception and shared phrase is still one of the classifier\'s alternatives', () => {
    const all = new Set(patterns.flatMap((re) => alternatives(re.source)));
    expect([...Object.keys(NOT_CORE_PHRASES), ...Object.keys(SHARED_PHRASES)].filter((alt) => !all.has(alt))).toEqual([]);
  });

  it('bites: flags a phrase the core never writes, a stale optional part, a lost shared phrase and a lost exception part', () => {
    const core = (portalPrefix: string) =>
      coreText([
        lexRust('crates/iptv-core/src/http.rs', 'fn a(host: &str) -> String { format!("Could not reach {host}. Check it.") }'),
        lexRust('crates/iptv-core/src/xtream/client.rs', 'const AUTH: &str = "The server rejected the username or password.";\nfn b(m: &str) -> bool { m.starts_with("h exploded.") }'),
        lexRust(
          'crates/iptv-core/src/stalker/session.rs',
          `const PREFIX: &str = "${portalPrefix}";\nfn c(h: &str) -> String { format!("{PREFIX}{h}. Try again.") }\nconst AUTH: &str = "The portal did not accept the login.";`,
        ),
      ]);
    const patterns = [/^Could not reach (?:the portal at )?(\S+?)\. |^Could not reach |rejected the username or password|^(\S+?) exploded\./i, /HTTP 404\b/];
    const shared = {
      '^Could not reach ': ['crates/iptv-core/src/http.rs', 'crates/iptv-core/src/stalker'],
      'rejected the username or password': ['crates/iptv-core/src/xtream', 'crates/iptv-core/src/stalker'],
    };
    const before = sourcePhraseProblems(patterns, core('Could not reach the portal at '), shared);
    expect(before).toEqual([
      '/rejected the username or password/ matches no message in crates/iptv-core/src/stalker, one of the areas that share it',
      '/^(\\S+?) exploded\\./ matches no core source-error message',
      '"{context}: HTTP {status}" (for /HTTP 404\\b/) is no longer in the core',
    ]);
    expect(added(sourcePhraseProblems(patterns, core('Could not connect to the portal at '), shared), before)).toEqual([
      '/^Could not reach (?:the portal at )(\\S+?)\\. / (from /^Could not reach (?:the portal at )?(\\S+?)\\. /) matches no core source-error message',
      '/^Could not reach / matches no message in crates/iptv-core/src/stalker, one of the areas that share it',
    ]);
    expect(forms('connection (reset|closed)')).toEqual(['connection (reset|closed)', 'connection (?:reset)', 'connection (?:closed)']);
    expect(coreDetailSeparator([lexRust('x.rs', 'pub const DETAIL_SEPARATOR: &str = "\\n\\nMore: ";')])).toBe('\n\nMore: ');
  });
});

// ---------------------------------------------------------------------------------------------
// Values the UI mirrors from the core: the image cache's width buckets (the UI asks only for widths
// the cache keeps), the screenshot, watch-stats and VOD year limits (the core refuses a value past
// them or cuts a title there), the database pool sports' reads must leave 3 connections of, and
// the default a blank source name gets (the add dialog suggests the same one).

const RESIZE_RS = 'crates/iptv-core/src/imagecache/resize.rs';
const SCREENSHOT_RS = 'crates/iptv-core/src/screenshot/mod.rs';
const SCREENSHOT_TS = 'src/features/player/screenshot.ts';
const STATS_RS = 'crates/iptv-core/src/stats/mod.rs';
const VODFILTER_RS = 'crates/iptv-core/src/catalog/vodfilter.rs';
const DB_RS = 'crates/iptv-core/src/db/mod.rs';
const SOURCES_RS = 'crates/iptv-core/src/sources/mod.rs';
const VALIDATE_TS = 'src/features/sources/lib/validate.ts';

function widthBuckets(resizeRs: string): number[] {
  const list = /^\[([^\]]*)\]$/.exec(rustConst(rustCode(resizeRs), 'WIDTH_BUCKETS'));
  if (!list) throw new Error('WIDTH_BUCKETS is not an array literal');
  return list[1]!.split(',').map((s) => s.trim()).filter(Boolean).map(int);
}

function screenshotProblems(screenshotRs: string, screenshotTs: string): string[] {
  const core = rustCode(screenshotRs);
  return [
    ...differ('MAX_SCREENSHOT_BYTES', int(rustConst(core, 'MAX_SCREENSHOT_BYTES')), MAX_SCREENSHOT_BYTES),
    // Not exported, so read from the text.
    ...differ('MAX_TITLE_CHARS (screenshot)', int(rustConst(core, 'MAX_TITLE_CHARS')), tsConst(screenshotTs, 'MAX_TITLE_CHARS')),
  ];
}

function statsProblems(statsRs: string): string[] {
  const core = rustCode(statsRs);
  return [
    ...differ('MAX_RECORD_SECONDS', int(rustConst(core, 'MAX_RECORD_SECONDS')), MAX_RECORD_SECONDS),
    ...differ('MAX_TITLE_CHARS (stats)', int(rustConst(core, 'MAX_TITLE_CHARS')), STATS_MAX_TITLE_CHARS),
  ];
}

function yearProblems(vodfilterRs: string): string[] {
  const range = /^(\d[\d_]*)\.\.=(\d[\d_]*)$/.exec(rustConst(rustCode(vodfilterRs), 'YEAR_RANGE'));
  if (!range) throw new Error('YEAR_RANGE is not an `a..=b` literal');
  return differ('YEAR_RANGE / MIN_YEAR..MAX_YEAR', [int(range[1]!), int(range[2]!)], [MIN_YEAR, MAX_YEAR]);
}

/** Database connections sports' page reads must leave to the rest of the app. */
const FREE_CONNECTIONS = 3;

function poolProblems(dbRs: string, pageReads: number, fallback: number): string[] {
  const pool = int(rustConst(rustCode(dbRs), 'POOL_MAX'));
  const problems: string[] = [];
  if (pageReads > pool - FREE_CONNECTIONS) problems.push(`PAGE_READS ${pageReads} leaves fewer than ${FREE_CONNECTIONS} of POOL_MAX ${pool} connections free`);
  if (fallback >= pageReads) problems.push(`FALLBACK_CONCURRENCY ${fallback} is not below PAGE_READS ${pageReads}`);
  return problems;
}

/** `m3u8?|php|txt` -> m3u, m3u8, php, txt. Only words with an optional last letter are understood. */
function expandAlternatives(group: string): string[] {
  return group.split('|').flatMap((alt) => {
    const m = /^(\w*?)(\w)(\?)?$/.exec(alt);
    if (!m) throw new Error(`unsupported alternative /${alt}/ in validate.ts`);
    return m[3] ? [m[1]!, m[1]! + m[2]!] : [alt];
  });
}

const sortedLower = (values: readonly string[]) => [...new Set(values.map((v) => v.toLowerCase()))].sort();

/** `.replace(/\.(m3u8?|txt)$/i, …)`: the case-insensitive extension regex of a suggestName branch. */
const EXT_REPLACE = /\.replace\(\/\\\.\(([^)]*)\)\$\/i,/;
/** `hostname.replace(/^www\./, '')`: a host prefix suggestName drops. */
const HOST_PREFIX_REPLACE = /\bhostname\.replace\(\/\^((?:\\.|[^/\\])*)\/[a-z]*,\s*(['"])\2\)/g;

/**
 * Compares the core's `GENERIC_STEMS`, `strip_playlist_ext` lists and `name_from_url` host prefixes
 * with suggestName's `GENERIC_STEM`, its URL (`try`) and file (`catch`) branch extensions and its
 * `hostname.replace` prefixes.
 */
function defaultNameProblems(sourcesRs: string, validateTs: string): string[] {
  const file = lexRust(SOURCES_RS, sourcesRs);
  const stems = rustStrings(rustConst(file.code, 'GENERIC_STEMS'));
  const ext = /\bfn strip_playlist_ext\b[\s\S]*?\bif php \{\s*&\[([^\]]*)\]\s*\}\s*else\s*\{\s*&\[([^\]]*)\]/.exec(file.code);
  if (!ext) throw new Error('strip_playlist_ext no longer has the `if php { &[…] } else { &[…] }` lists');
  const coreExts = (list: string) => sortedLower(rustStrings(list).map((e) => e.replace(/^\./, '')));
  const nameFromUrl = rustFns(file).find((fn) => fn.name === 'name_from_url');
  if (!nameFromUrl) throw new Error('sources/mod.rs has no `fn name_from_url`');
  const coreHostPrefixes = [...file.code.slice(...nameFromUrl.body).matchAll(/\.strip_prefix\(\s*"((?:\\.|[^"\\])*)"\s*\)/g)].map((m) => m[1]!);

  const stemRe = /\bconst GENERIC_STEM = \/\^\(([^)]*)\)\$\/i;/.exec(validateTs);
  if (!stemRe) throw new Error('validate.ts has no case-insensitive `const GENERIC_STEM = /^(…)$/i;`');
  const start = validateTs.indexOf('export function suggestName(');
  const fileAt = validateTs.indexOf('} catch', start);
  if (start < 0 || fileAt < 0) throw new Error('validate.ts has no suggestName with a `catch` (file) branch');
  const uiExts = (branch: string, which: string) => {
    const m = EXT_REPLACE.exec(branch);
    if (!m) throw new Error(`suggestName's ${which} branch has no case-insensitive extension regex`);
    return sortedLower(expandAlternatives(m[1]!));
  };
  const uiHostPrefixes = [...validateTs.slice(start, fileAt).matchAll(HOST_PREFIX_REPLACE)].map((m) => {
    if (/(?<!\\)[[\](){}|?*+$^.]/.test(m[1]!)) throw new Error(`suggestName drops a host prefix that is not a plain text: /^${m[1]!}/`);
    return m[1]!.replace(/\\(.)/g, '$1');
  });

  return [
    ...differ('generic last-path names', sortedLower(stems), sortedLower(expandAlternatives(stemRe[1]!))),
    ...differ('URL playlist extensions', coreExts(ext[1]!), uiExts(validateTs.slice(start, fileAt), 'URL')),
    ...differ('file playlist extensions', coreExts(ext[2]!), uiExts(validateTs.slice(fileAt), 'file')),
    ...differ('host prefixes dropped', coreHostPrefixes.sort(), uiHostPrefixes.sort()),
  ];
}

describe('UI constants equal the core\'s', () => {
  it('IMAGE_WIDTH_BUCKETS equals the image cache\'s WIDTH_BUCKETS', () => {
    expect(widthBuckets(read(RESIZE_RS))).toEqual(IMAGE_WIDTH_BUCKETS);
  });

  it('screenshot size and title limits equal the core\'s', () => {
    expect(screenshotProblems(read(SCREENSHOT_RS), read(SCREENSHOT_TS))).toEqual([]);
  });

  it('watch-stats reporter limits equal stats.record\'s', () => {
    expect(statsProblems(read(STATS_RS))).toEqual([]);
  });

  it('VOD year bounds equal the core\'s YEAR_RANGE', () => {
    expect(yearProblems(read(VODFILTER_RS))).toEqual([]);
  });

  it('sports reads leave 3 database connections free and fallbacks stay below page reads', () => {
    expect(poolProblems(read(DB_RS), PAGE_READS, FALLBACK_CONCURRENCY)).toEqual([]);
  });

  it('a blank source name defaults like the add dialog suggests', () => {
    expect(defaultNameProblems(read(SOURCES_RS), read(VALIDATE_TS))).toEqual([]);
  });

  // Each bite changes one value of the real source, derived from the current one so a change made
  // on both sides keeps them working, and expects a problem the unchanged source does not have.
  describe('bites', () => {
    it('reads the width buckets, screenshot, stats and year limits from the core', () => {
      const resizeRs = read(RESIZE_RS);
      const buckets = widthBuckets(resizeRs);
      expect(widthBuckets(withConst(resizeRs, 'WIDTH_BUCKETS', `[${[...buckets.slice(0, -1), buckets.at(-1)! * 2].join(', ')}]`)).at(-1)).toBe(buckets.at(-1)! * 2);

      const screenshotRs = read(SCREENSHOT_RS);
      const screenshotTs = read(SCREENSHOT_TS);
      const shots = screenshotProblems(screenshotRs, screenshotTs);
      expect(added(screenshotProblems(withConst(screenshotRs, 'MAX_SCREENSHOT_BYTES', `${MAX_SCREENSHOT_BYTES * 2}`), screenshotTs), shots)).toEqual([
        `MAX_SCREENSHOT_BYTES: core ${MAX_SCREENSHOT_BYTES * 2}, UI ${MAX_SCREENSHOT_BYTES}`,
      ]);
      const uiTitle = tsConst(screenshotTs, 'MAX_TITLE_CHARS');
      const longerTitle = screenshotTs.replace(/(\bconst\s+MAX_TITLE_CHARS\s*=\s*)[^;\n]+;/, `$1${uiTitle + 1};`);
      expect(added(screenshotProblems(screenshotRs, longerTitle), shots)).toEqual([expect.stringMatching(/^MAX_TITLE_CHARS \(screenshot\): /)]);

      const statsRs = read(STATS_RS);
      const stats = withConst(withConst(statsRs, 'MAX_RECORD_SECONDS', `${MAX_RECORD_SECONDS + 1}`), 'MAX_TITLE_CHARS', `${STATS_MAX_TITLE_CHARS + 1}`);
      expect(added(statsProblems(stats), statsProblems(statsRs))).toHaveLength(2);

      const vodfilterRs = read(VODFILTER_RS);
      expect(added(yearProblems(withConst(vodfilterRs, 'YEAR_RANGE', `${MIN_YEAR}..=${MAX_YEAR - 1}`)), yearProblems(vodfilterRs))).toHaveLength(1);
    });

    it('flags a smaller pool and too many fallback searches', () => {
      const dbRs = read(DB_RS);
      const before = poolProblems(dbRs, PAGE_READS, FALLBACK_CONCURRENCY);
      const smaller = withConst(dbRs, 'POOL_MAX', `${PAGE_READS + FREE_CONNECTIONS - 1}`);
      expect(added(poolProblems(smaller, PAGE_READS, FALLBACK_CONCURRENCY), before)).toEqual([expect.stringMatching(/^PAGE_READS \d+ leaves fewer than /)]);
      expect(added(poolProblems(dbRs, PAGE_READS, PAGE_READS), before)).toEqual([expect.stringMatching(/^FALLBACK_CONCURRENCY \d+ is not below /)]);
    });

    it('flags a generic name, an extension or a host prefix only one side knows', () => {
      const sourcesRs = read(SOURCES_RS);
      const validateTs = read(VALIDATE_TS);
      const before = defaultNameProblems(sourcesRs, validateTs);
      const bite = (rs: string, ts: string, label: string) => expect(added(defaultNameProblems(rs, ts), before)).toEqual([expect.stringMatching(new RegExp(`^${label}: `))]);

      const stems = rustStrings(rustConst(rustCode(sourcesRs), 'GENERIC_STEMS'));
      bite(withConst(sourcesRs, 'GENERIC_STEMS', `&[${[...stems, 'zzz'].map((s) => `"${s}"`).join(', ')}]`), validateTs, 'generic last-path names');
      // An extension only the file branch (after `} catch`) knows.
      const fileAt = validateTs.indexOf('} catch', validateTs.indexOf('export function suggestName('));
      bite(sourcesRs, validateTs.slice(0, fileAt) + validateTs.slice(fileAt).replace(EXT_REPLACE, (m, group: string) => m.replace(group, `${group}|zzz`)), 'file playlist extensions');
      // A different host prefix dropped, first by the core's name_from_url, then by suggestName.
      const [from, to] = rustFns(lexRust(SOURCES_RS, sourcesRs)).find((fn) => fn.name === 'name_from_url')!.body;
      bite(sourcesRs.slice(0, from) + sourcesRs.slice(from, to).replace(/\.strip_prefix\(\s*"/, '$&x') + sourcesRs.slice(to), validateTs, 'host prefixes dropped');
      bite(sourcesRs, validateTs.replace(/\bhostname\.replace\(\/\^/, '$&x'), 'host prefixes dropped');
    });
  });
});

// ---------------------------------------------------------------------------------------------
// Every code `recording::error_code` returns has a `RecordingErrorCode` member (src/api/types.ts),
// so the union does not drift from what the core sends, and a `library:recError<Code>` string in
// English. recordingNote shows the core's English note for a code with no string, so a missing one
// stays English in every locale; i18n-parity compares the other locales with English, so it cannot
// see a key English lacks.

const RECORDING_RS = 'crates/iptv-core/src/recording/mod.rs';
const TYPES_TS = 'src/api/types.ts';
const LIBRARY_EN = 'src/i18n/en/library.json';
const RECORDING_NOTE_TS = 'src/features/library/lib/recordingNote.ts';

/** Codes recordingNote shows another `library:` string for instead of `recError<Code>`, with that key. */
const SHOWN_INSTEAD: Record<string, string> = { reconnecting: 'scheduledReconnecting' };

/**
 * Problems the code has today, each with the bug it leaves. Fix one, then delete its entry: an entry
 * that no longer occurs fails too, so the list can only shrink.
 */
const RECORDING_CODE_GAPS: Record<string, string> = {
  '"serverHttpOnly" has no RecordingErrorCode member': 'the server\'s refusal to record an HLS or DASH stream reaches the UI as an untyped code',
  '"serverHttpOnly" has no library:recErrorServerHttpOnly string': 'that refusal shows the core\'s English note in every locale',
};

/** A string literal that is a match pattern (`"a" =>`, `"a" | "b"`), not a value. */
const PATTERN_LITERAL = /"(?:\\.|[^"\\])*"\s*(?:=>|\|)/y;

/** The string literals `fn error_code` returns, leaving out those it compares the message with. */
function recordingErrorCodes(recordingRs: string): string[] {
  const file = lexRust(RECORDING_RS, recordingRs);
  const fns = rustFns(file).filter((fn) => fn.name === 'error_code');
  if (fns.length !== 1) throw new Error(`expected one \`fn error_code\` in ${RECORDING_RS}, found ${fns.length}`);
  const [from, to] = fns[0]!.body;
  return file.literals
    .filter((l) => l.at > from && l.at < to && !LOOKED_FOR.test(file.code.slice(Math.max(0, l.at - 24), l.at)))
    .filter((l) => {
      PATTERN_LITERAL.lastIndex = l.at;
      return !PATTERN_LITERAL.test(file.code);
    })
    .map((l) => l.value);
}

/** Members of `type RecordingErrorCode`; anything but quoted members throws, so a new form gets noticed. */
function recordingErrorCodeMembers(typesTs: string): string[] {
  const union = /\bexport type RecordingErrorCode =([^;]*);/.exec(typesTs);
  if (!union) throw new Error('no `export type RecordingErrorCode = …;` in src/api/types.ts');
  if (union[1]!.replace(/'[^']*'|\|/g, '').trim()) throw new Error(`RecordingErrorCode is not a union of quoted codes: ${union[1]!.trim()}`);
  return [...union[1]!.matchAll(/'([^']*)'/g)].map((m) => m[1]!);
}

function recordingCodeProblems(recordingRs: string, typesTs: string, libraryEn: string, noteTs: string): string[] {
  const codes = recordingErrorCodes(recordingRs);
  const members = recordingErrorCodeMembers(typesTs);
  const strings = JSON.parse(libraryEn) as Record<string, unknown>;
  const has = (key: string) => typeof strings[key] === 'string';
  const problems: string[] = [];
  for (const code of codes) {
    if (!members.includes(code)) problems.push(`"${code}" has no RecordingErrorCode member`);
    if (!Object.hasOwn(SHOWN_INSTEAD, code) && !has(k('recError', code))) problems.push(`"${code}" has no library:${k('recError', code)} string`);
  }
  // The other way round too, so a renamed code, or a scan that stops finding codes, fails here.
  for (const member of members) if (!codes.includes(member)) problems.push(`RecordingErrorCode member "${member}" is no code error_code returns`);
  for (const key of Object.keys(strings)) {
    if (/^recError[A-Z]/.test(key) && !codes.some((code) => k('recError', code) === key)) problems.push(`library:${key} is the string of no code error_code returns`);
  }
  for (const [code, key] of Object.entries(SHOWN_INSTEAD)) {
    if (!codes.includes(code)) problems.push(`SHOWN_INSTEAD lists "${code}", which error_code no longer returns`);
    if (!has(key)) problems.push(`library:${key}, shown for "${code}", is not in English`);
    if (!noteTs.includes(`'${code}'`) || !noteTs.includes(`'${key}'`)) problems.push(`recordingNote.ts no longer shows library:${key} for "${code}"`);
  }
  return problems;
}

describe('every code recording::error_code returns is typed and has an English string', () => {
  const recordingRs = read(RECORDING_RS);
  const typesTs = read(TYPES_TS);
  const libraryEn = read(LIBRARY_EN);
  const noteTs = read(RECORDING_NOTE_TS);
  const before = recordingCodeProblems(recordingRs, typesTs, libraryEn, noteTs);

  it('has a RecordingErrorCode member and a library:recError<Code> string for each', () => {
    expect(before.filter((problem) => !Object.hasOwn(RECORDING_CODE_GAPS, problem))).toEqual([]);
  });

  it('keeps RECORDING_CODE_GAPS current (delete an entry once it is fixed)', () => {
    expect(Object.keys(RECORDING_CODE_GAPS).filter((gap) => !before.includes(gap))).toEqual([]);
  });

  it('bites: flags a new code, a lost or stale member or string, and a lost substitute', () => {
    const bite = (problems: string[], expected: string[]) => expect(added(problems, before)).toEqual(expected);
    const editStrings = (edit: (strings: Record<string, unknown>) => void) => {
      const strings = JSON.parse(libraryEn) as Record<string, unknown>;
      edit(strings);
      return JSON.stringify(strings);
    };

    // New codes, behind literals the function only compares the message with.
    const open = rustFns(lexRust(RECORDING_RS, recordingRs)).find((fn) => fn.name === 'error_code')!.body[0] + 1;
    const newCodes = [
      '    match message {',
      '        "zz" | "zy" => return Some("zzArm"),',
      '        _ => {}',
      '    }',
      '    if message.ends_with("zz.") {',
      '        return Some("zzNew");',
      '    }',
    ].join('\n');
    bite(recordingCodeProblems(`${recordingRs.slice(0, open)}\n${newCodes}${recordingRs.slice(open)}`, typesTs, libraryEn, noteTs), [
      '"zzArm" has no RecordingErrorCode member',
      '"zzArm" has no library:recErrorZzArm string',
      '"zzNew" has no RecordingErrorCode member',
      '"zzNew" has no library:recErrorZzNew string',
    ]);

    // A code with no problem today loses its member, then its string.
    const code = recordingErrorCodes(recordingRs).find((c) => !Object.hasOwn(SHOWN_INSTEAD, c) && !before.some((p) => p.startsWith(`"${c}" `)))!;
    bite(recordingCodeProblems(recordingRs, typesTs.replace(new RegExp(`\\s*\\|\\s*'${code}'`), ''), libraryEn, noteTs), [`"${code}" has no RecordingErrorCode member`]);
    const lostString = editStrings((strings) => delete strings[k('recError', code)]);
    bite(recordingCodeProblems(recordingRs, typesTs, lostString, noteTs), [`"${code}" has no library:${k('recError', code)} string`]);

    // A member and a string for a code the core never sends.
    const staleMember = typesTs.replace('export type RecordingErrorCode =', "$& | 'zzGone'");
    bite(recordingCodeProblems(recordingRs, staleMember, libraryEn, noteTs), ['RecordingErrorCode member "zzGone" is no code error_code returns']);
    const staleString = editStrings((strings) => (strings.recErrorZzGone = 'Gone.'));
    bite(recordingCodeProblems(recordingRs, typesTs, staleString, noteTs), ['library:recErrorZzGone is the string of no code error_code returns']);

    // The string shown instead of recError<Code> goes missing, or recordingNote stops showing it.
    const [exempt, instead] = Object.entries(SHOWN_INSTEAD)[0]!;
    bite(recordingCodeProblems(recordingRs, typesTs, editStrings((strings) => delete strings[instead]), noteTs), [`library:${instead}, shown for "${exempt}", is not in English`]);
    bite(recordingCodeProblems(recordingRs, typesTs, libraryEn, noteTs.replaceAll(`'${instead}'`, "'zz'")), [`recordingNote.ts no longer shows library:${instead} for "${exempt}"`]);
  });
});
