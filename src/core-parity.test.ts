/**
 * Names and numbers the Rust core and the TypeScript UI must agree on. The core's Rust source is
 * read as text (no Rust build needed) and compared with what the UI uses, so a change made on one
 * side and missed on the other fails here instead of misbehaving at run time.
 *
 * - Every event kind the core or a host (desktop, server) emits has a key in `AppEventMap`
 *   (src/api/types.ts); without one the UI cannot subscribe to it with a typed payload.
 * - The fixed phrases `classifySourceError` looks for (src/features/sources/lib/sourceError.ts)
 *   still occur in the core's source-error messages, and `splitErrorText` splits on the core's
 *   `DETAIL_SEPARATOR`. A reworded core message would otherwise turn the source card's plain
 *   explanation into "unknown" without any other test failing.
 * - `IMAGE_WIDTH_BUCKETS` equals the image cache's `resize::WIDTH_BUCKETS`, so the UI only asks
 *   for widths the cache keeps resized copies of.
 * - The UI's screenshot limits equal the core's, so the UI neither sends a picture the core
 *   refuses nor names a file differently from the core.
 * - The watch-stats reporter's per-call limits equal the core's `stats.record` limits, so a
 *   flush is never refused.
 * - The VOD year filter's bounds equal the core's `YEAR_RANGE`.
 * - Sports' concurrent reads leave at least 3 of the core's database connections to the rest of
 *   the app, and its fallback searches run fewer at once than its page reads.
 * - A blank source name gets the same default from the core as the add dialog suggests: the same
 *   generic last-path names, the same playlist extensions and the same host prefix dropped.
 *
 * Each check is a pure function of the source text. The `bites` cases feed it the real source
 * with one value changed (derived from the current value, so a change made on both sides keeps
 * them working) or a small synthetic file, and expect a problem, which shows the check still
 * reads the right thing.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { IMAGE_WIDTH_BUCKETS } from '@/api/images';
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

// ---------------------------------------------------------------------------------------------
// Rust source as text

interface RustFile {
  /** Repo-relative, forward slashes. */
  path: string;
  /** The source with comments and `#[cfg(test)] mod … { … }` blocks blanked; string literals kept. */
  code: string;
  /** `code` with the contents of string and char literals blanked too, for bracket matching. */
  shape: string;
  /** The string literals left in `code`: where each starts, and its contents with `\` line continuations joined. */
  literals: { at: number; value: string }[];
  /** Just their contents. */
  strings: string[];
}

const RAW_STRING = /(?<![\w])[bc]?r(#*)"/y;
const CHAR_LITERAL = /'(?:\\(?:u\{[0-9a-fA-F]{1,6}\}|x[0-9a-fA-F]{2}|.)|[^\\'\n])'/y;
const TEST_MODULE = /#\[cfg\(test\)\]\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))?\s+)?mod\s+\w+\s*\{/g;

/** Lexes Rust source just enough to tell code, comments, string and char literals apart. */
function lexRust(path: string, text: string): RustFile {
  const src = text.replace(/\r\n/g, '\n');
  const code = src.split('');
  // Also blanks literal contents, so a `{` inside a string cannot unbalance brace matching.
  const skeleton = src.split('');
  const literals: { at: number; value: string }[] = [];
  const blank = (chars: string[], from: number, to: number) => {
    for (let k = from; k < to; k++) if (chars[k] !== '\n') chars[k] = ' ';
  };
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i);
      const end = nl < 0 ? src.length : nl;
      blank(code, i, end);
      blank(skeleton, i, end);
      i = end;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      let depth = 1;
      let j = i + 2;
      // Rust block comments nest.
      while (j < src.length && depth > 0) {
        if (src.startsWith('/*', j)) {
          depth++;
          j += 2;
        } else if (src.startsWith('*/', j)) {
          depth--;
          j += 2;
        } else {
          j++;
        }
      }
      blank(code, i, j);
      blank(skeleton, i, j);
      i = j;
      continue;
    }
    if (c === 'r' || c === 'b' || c === 'c') {
      RAW_STRING.lastIndex = i;
      const raw = RAW_STRING.exec(src);
      if (raw) {
        const open = i + raw[0].length;
        const close = src.indexOf(`"${raw[1] ?? ''}`, open);
        const end = close < 0 ? src.length : close;
        literals.push({ at: i, value: src.slice(open, end) });
        blank(skeleton, open, end);
        i = end + 1 + (raw[1] ?? '').length;
        continue;
      }
    }
    if (c === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== '"') j += src[j] === '\\' ? 2 : 1;
      literals.push({ at: i, value: src.slice(i + 1, j).replace(/\\\n\s*/g, '') });
      blank(skeleton, i + 1, j);
      i = j + 1;
      continue;
    }
    if (c === "'") {
      CHAR_LITERAL.lastIndex = i;
      const ch = CHAR_LITERAL.exec(src);
      if (ch) {
        blank(skeleton, i + 1, i + ch[0].length - 1);
        i += ch[0].length;
        continue;
      }
    }
    i++;
  }
  const outline = skeleton.join('');
  const cut: [number, number][] = [];
  for (const m of outline.matchAll(TEST_MODULE)) {
    let depth = 0;
    let j = m.index + m[0].length - 1;
    for (; j < outline.length; j++) {
      if (outline[j] === '{') depth++;
      else if (outline[j] === '}' && --depth === 0) break;
    }
    cut.push([m.index, j + 1]);
    blank(code, m.index, j + 1);
    blank(skeleton, m.index, j + 1);
  }
  const inTest = (at: number) => cut.some(([from, to]) => at >= from && at < to);
  const kept = literals.filter((l) => !inTest(l.at));
  return { path, code: code.join(''), shape: skeleton.join(''), literals: kept, strings: kept.map((l) => l.value) };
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

/** The text a Rust string literal's contents stand for (`\n`, `\u{…}` and the like resolved). */
function unescapeRust(literal: string): string {
  const simple: Record<string, string> = { n: '\n', r: '\r', t: '\t', '0': '\0' };
  return literal.replace(/\\(?:u\{([0-9a-fA-F]+)\}|x([0-9a-fA-F]{2})|(.))/g, (_, u?: string, x?: string, c?: string) =>
    u ? String.fromCodePoint(parseInt(u, 16)) : x ? String.fromCharCode(parseInt(x, 16)) : (simple[c ?? ''] ?? c ?? ''),
  );
}

/** The value of `const NAME = …;` in TypeScript source, as a whole-number product. */
function tsConst(text: string, name: string): number {
  const m = new RegExp(`\\bconst\\s+${name}\\s*(?::[^=]+)?=\\s*([^;\\n]+);`).exec(text);
  if (!m) throw new Error(`no \`const ${name}\` in the UI source`);
  return int(m[1]!);
}

/** Replaces the value of `const NAME = …;` in TypeScript source (for the bite cases). */
function withTsConst(text: string, name: string, value: string): string {
  const re = new RegExp(`(\\bconst\\s+${name}\\s*(?::[^=]+)?=\\s*)[^;\\n]+;`);
  if (!re.test(text)) throw new Error(`no \`const ${name}\``);
  return text.replace(re, `$1${value};`);
}

function differ(label: string, core: unknown, ui: unknown): string[] {
  return JSON.stringify(core) === JSON.stringify(ui) ? [] : [`${label}: core ${JSON.stringify(core)}, UI ${JSON.stringify(ui)}`];
}

/** `src` of every crate: the core and the hosts around it. */
const CRATES = readdirSync(join(ROOT, 'crates'))
  .map((name) => `crates/${name}/src`)
  .filter((path) => existsSync(join(ROOT, path)));

/** `&str` constants by name; a name used in several modules keeps every value. */
const STR_CONST = /\bconst\s+([A-Z][A-Z0-9_]*)\s*:\s*&(?:'static\s+)?str\s*=\s*"((?:\\.|[^"\\])*)"/g;

// ---------------------------------------------------------------------------------------------
// Event kinds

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
  const consts = new Map<string, Set<string>>();
  for (const file of files) {
    for (const m of file.code.matchAll(STR_CONST)) consts.set(m[1]!, (consts.get(m[1]!) ?? new Set()).add(m[2]!));
  }
  const kinds = new Map<string, string[]>();
  const add = (kind: string, where: string) => kinds.set(kind, [...new Set([...(kinds.get(kind) ?? []), where])]);
  const callees = kindCallees(files);
  for (const file of files) {
    for (const [callee, positions] of callees) {
      for (const { text } of callArgs(file, callee, positions)) {
        const literal = /^"((?:\\.|[^"\\])*)"$/.exec(text);
        const constant = /^(?:\w+::)*([A-Z][A-Z0-9_]*)$/.exec(text);
        if (literal) add(literal[1]!, file.path);
        else if (constant) for (const value of consts.get(constant[1]!) ?? [`<no &str const ${constant[1]!}>`]) add(value, file.path);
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
  const types = read('src/api/types.ts');
  const keys = appEventMapKeys(types);

  it('the scan finds every AppEventMap key the Rust code spells out', () => {
    const spelled = new Set(tree.flatMap((file) => file.strings));
    expect(keys.filter((key) => spelled.has(key) && !kinds.has(key))).toEqual([]);
  });

  it('has a key for each', () => {
    expect(eventKindProblems(kinds, keys)).toEqual([]);
  });

  it('each non-event exception is still found by the scan', () => {
    expect(Object.keys(NOT_EVENT_KINDS).filter((kind) => !kinds.has(kind))).toEqual([]);
  });

  describe('bites', () => {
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

    it('flags kinds with no key, follows helpers that pass a kind on, and skips comments and test modules', () => {
      const found = rustEventKinds([synthetic]);
      expect([...found.keys()].sort()).toEqual(['bar.update', 'baz.fire', 'foo.changed', 'fwd.literal', 'fwd.twice', 'labelled.done', 'tick.fired']);
      expect([...kindCallees([synthetic])].map(([name, positions]) => `${name}@${[...positions].join(',')}`).sort()).toEqual([
        'AppEvent::new@0',
        'changed@1',
        'emit@0',
        'emit_with@0',
        'twice@0',
      ]);
      expect(eventKindProblems(found, ['bar.update', 'fwd.literal', 'fwd.twice', 'labelled.done', 'tick.fired'])).toEqual([
        '"baz.fire" (crates/x/src/lib.rs) has no AppEventMap key',
        '"foo.changed" (crates/x/src/lib.rs, crates/x/src/lib.rs (FOO_EVENT)) has no AppEventMap key',
      ]);
    });

    it('flags an AppEventMap that lost any key the scan needs', () => {
      const needed = keys.filter((key) => kinds.has(key));
      expect(needed.length).toBeGreaterThan(0);
      const before = new Set(eventKindProblems(kinds, keys));
      const missed = needed.filter((key) => {
        const without = types.replace(new RegExp(`^(\\s*)'${escapeRegex(key)}'(\\s*\\??:)`, 'm'), "$1'removed.for.bite'$2");
        const added = eventKindProblems(kinds, appEventMapKeys(without)).filter((problem) => !before.has(problem));
        return added.length !== 1 || !added[0]!.startsWith(`"${key}" `);
      });
      expect(missed).toEqual([]);
    });
  });
});

// ---------------------------------------------------------------------------------------------
// Source-error phrases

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

const allAlternatives = (patterns: readonly RegExp[]) => patterns.flatMap((re) => alternatives(re.source));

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

/** A core message with its `{…}` format arguments filled in: `&str` constants by value, anything else as a host. */
function rendered(message: string, constant: (name: string) => string | undefined = () => undefined): string {
  return message.replace(/\{\{|\}\}|\{([^{}]*)\}/g, (m, inner?: string) => {
    if (m === '{{') return '{';
    if (m === '}}') return '}';
    const name = /^([A-Z][A-Z0-9_]*)(?::.*)?$/.exec(inner ?? '')?.[1];
    return (name && constant(name)) ?? 'host.example';
  });
}

interface CoreMessage {
  path: string;
  text: string;
}

interface CoreText {
  /** Every non-test string literal, rendered, with its file. */
  messages: CoreMessage[];
  /** The same literals as written. */
  literals: string[];
}

/** Code just before a literal the core looks for in a text (`m.starts_with("Could not reach ")`) rather than writes. */
const LOOKED_FOR = /(?:\.(?:starts_with|ends_with|contains|strip_prefix|strip_suffix|find|rfind|split_once|rsplit_once|matches|trim_start_matches|trim_end_matches)\(\s*&?|[!=]=\s*)$/;

/**
 * The core's string literals, rendered so `^(\S+?) did not …` can match a `"{host} did not …"`
 * message. A literal the core only looks for in a text is left out: it is no message.
 */
function coreText(files: readonly RustFile[]): CoreText {
  const anywhere = new Map<string, Set<string>>();
  const local = new Map<string, Map<string, string>>();
  for (const file of files) {
    for (const m of file.code.matchAll(STR_CONST)) {
      anywhere.set(m[1]!, (anywhere.get(m[1]!) ?? new Set()).add(m[2]!));
      local.set(file.path, (local.get(file.path) ?? new Map()).set(m[1]!, m[2]!));
    }
  }
  const constant = (path: string) => (name: string) => {
    const values = [...(anywhere.get(name) ?? [])];
    return local.get(path)?.get(name) ?? (values.length === 1 ? values[0] : undefined);
  };
  const written = (file: RustFile) => file.literals.filter((l) => !LOOKED_FOR.test(file.code.slice(Math.max(0, l.at - 24), l.at))).map((l) => l.value);
  return {
    messages: files.flatMap((file) => written(file).map((text) => ({ path: file.path, text: rendered(text, constant(file.path)) }))),
    literals: files.flatMap(written),
  };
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
      const exception = Object.hasOwn(NOT_CORE_PHRASES, alt) ? NOT_CORE_PHRASES[alt] : undefined;
      if (exception) {
        for (const part of exception.parts ?? []) {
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
      for (const area of Object.hasOwn(shared, alt) ? (shared[alt] ?? []) : []) {
        if (!core.messages.some((m) => inArea(m.path, area) && one.test(m.text))) problems.push(`/${alt}/ matches no message in ${area}, one of the areas that share it`);
      }
    }
  }
  return problems;
}

/** `splitErrorText` splits a message where the core's `DETAIL_SEPARATOR` joins its two parts. */
function detailSeparatorProblems(core: readonly RustFile[], ui: string): string[] {
  const values = core.flatMap((file) => [...file.code.matchAll(STR_CONST)].filter((m) => m[1] === 'DETAIL_SEPARATOR').map((m) => unescapeRust(m[2]!)));
  if (values.length !== 1) throw new Error(`expected one \`const DETAIL_SEPARATOR: &str\` in the core, found ${values.length}`);
  return differ('DETAIL_SEPARATOR', values[0], ui);
}

describe('the phrases sourceError.ts matches still appear in the core\'s source-error messages', () => {
  const sourceErrorTs = read('src/features/sources/lib/sourceError.ts');
  const patterns = [...regexLiterals(sourceErrorTs), WRONG_URL];
  const files = rustTree(...SOURCE_ERROR_CORE);
  const core = coreText(files);

  it('reads every regex the classifier defines', () => {
    // A line that is only a regex, as a `const` or an array entry: a simpler reading to compare with.
    const defined = [...sourceErrorTs.matchAll(/^\s*(?:(?:export\s+)?const\s+\w+\s*(?::[^=]+)?=\s*)?\/(.+)\/[dgimsuvy]*[,;]$/gm)].map((m) => m[1]!);
    expect(defined.length).toBeGreaterThan(0);
    const sources = new Set(patterns.map((re) => re.source));
    expect(defined.filter((source) => !sources.has(source))).toEqual([]);
  });

  it('every phrase is in a core message', () => {
    expect(sourcePhraseProblems(patterns, core)).toEqual([]);
  });

  it('the technical-detail separator equals the core\'s', () => {
    expect(detailSeparatorProblems(files, DETAIL_SEPARATOR)).toEqual([]);
  });

  it('each exception and shared phrase is still one of the classifier\'s alternatives', () => {
    const all = new Set(allAlternatives(patterns));
    expect([...Object.keys(NOT_CORE_PHRASES), ...Object.keys(SHARED_PHRASES)].filter((alt) => !all.has(alt))).toEqual([]);
  });

  describe('bites', () => {
    it('flags a phrase the core never says, an optional part it never says, and an area that lost a shared phrase', () => {
      const synthetic: CoreText = {
        messages: [
          { path: 'crates/iptv-core/src/http.rs', text: 'Could not reach h. Check it.' },
          { path: 'crates/iptv-core/src/xtream/client.rs', text: 'The server rejected the username or password.' },
          { path: 'crates/iptv-core/src/stalker/session.rs', text: 'The portal did not accept the login.' },
        ],
        literals: [],
      };
      const shared = { 'rejected the username or password': ['crates/iptv-core/src/xtream', 'crates/iptv-core/src/stalker'] };
      expect(sourcePhraseProblems([/^Could not reach (?:the portal at )?(\S+?)\. |rejected the username or password|^(\S+?) exploded\./i], synthetic, shared)).toEqual([
        '/^Could not reach (?:the portal at )(\\S+?)\\. / (from /^Could not reach (?:the portal at )?(\\S+?)\\. /) matches no core source-error message',
        '/rejected the username or password/ matches no message in crates/iptv-core/src/stalker, one of the areas that share it',
        '/^(\\S+?) exploded\\./ matches no core source-error message',
      ]);
      expect(forms('connection (reset|closed)')).toEqual(['connection (reset|closed)', 'connection (?:reset)', 'connection (?:closed)']);
    });

    it('fills a constant into a core message built from it', () => {
      const file = lexRust(
        'crates/iptv-core/src/stalker/session.rs',
        'const PREFIX: &str = "Could not reach the portal at ";\nfn f(u: &str) -> CoreError { CoreError::network(format!("{PREFIX}{}. Check it.", host(u))) }',
      );
      expect(coreText([file]).messages.map((m) => m.text)).toContain('Could not reach the portal at host.example. Check it.');
    });

    it('flags every checked form when the core stops saying it', () => {
      const missed: string[] = [];
      for (const re of patterns) {
        const flags = re.flags.replace(/[gy]/g, '');
        for (const alt of alternatives(re.source).filter((a) => !Object.hasOwn(NOT_CORE_PHRASES, a))) {
          for (const form of forms(alt)) {
            const gone = new RegExp(form, `${flags}g`);
            const reworded = { ...core, messages: core.messages.map((m) => ({ ...m, text: m.text.replace(gone, '') })) };
            const want = form === alt ? `/${alt}/ matches no core source-error message` : `/${form}/ (from /${alt}/) matches no core source-error message`;
            if (!sourcePhraseProblems([re], reworded).includes(want)) missed.push(form);
          }
        }
      }
      expect(missed).toEqual([]);
    });

    it('flags each area that stops saying a shared phrase', () => {
      const missed: string[] = [];
      for (const [alt, areas] of Object.entries(SHARED_PHRASES)) {
        const re = patterns.find((p) => alternatives(p.source).includes(alt))!;
        const gone = new RegExp(alt, `${re.flags.replace(/[gy]/g, '')}g`);
        for (const area of areas) {
          const reworded = { ...core, messages: core.messages.map((m) => (inArea(m.path, area) ? { ...m, text: m.text.replace(gone, '') } : m)) };
          if (!sourcePhraseProblems([re], reworded).includes(`/${alt}/ matches no message in ${area}, one of the areas that share it`)) missed.push(`${alt} in ${area}`);
        }
      }
      expect(missed).toEqual([]);
    });

    it('flags a core message part an exception depends on', () => {
      const missed: string[] = [];
      for (const [alt, exception] of Object.entries(NOT_CORE_PHRASES)) {
        for (const part of exception.parts ?? []) {
          const reworded = { ...core, literals: core.literals.map((s) => s.split(part).join('')) };
          if (!sourcePhraseProblems(patterns, reworded).includes(`"${part}" (for /${alt}/) is no longer in the core`)) missed.push(part);
        }
      }
      expect(missed).toEqual([]);
    });

    it('flags a technical-detail separator only one side has', () => {
      const changed = files.map((file) => ({ ...file, code: file.code.replace(/(\bconst\s+DETAIL_SEPARATOR\s*:\s*&(?:'static\s+)?str\s*=\s*")/, '$1x') }));
      expect(detailSeparatorProblems(changed, DETAIL_SEPARATOR)).toEqual([expect.stringMatching(/^DETAIL_SEPARATOR: /)]);
      expect(detailSeparatorProblems(files, `${DETAIL_SEPARATOR} `)).toEqual([expect.stringMatching(/^DETAIL_SEPARATOR: /)]);
    });
  });
});

// ---------------------------------------------------------------------------------------------
// Shared constants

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

function widthBucketProblems(resizeRs: string, ui: readonly number[]): string[] {
  return differ('WIDTH_BUCKETS / IMAGE_WIDTH_BUCKETS', widthBuckets(resizeRs), ui);
}

function screenshotProblems(screenshotRs: string, screenshotTs: string, uiMaxBytes: number): string[] {
  const core = rustCode(screenshotRs);
  return [
    ...differ('MAX_SCREENSHOT_BYTES', int(rustConst(core, 'MAX_SCREENSHOT_BYTES')), uiMaxBytes),
    ...differ('MAX_TITLE_CHARS (screenshot)', int(rustConst(core, 'MAX_TITLE_CHARS')), tsConst(screenshotTs, 'MAX_TITLE_CHARS')),
  ];
}

function statsProblems(statsRs: string, ui: { maxRecordSeconds: number; maxTitleChars: number }): string[] {
  const core = rustCode(statsRs);
  return [
    ...differ('MAX_RECORD_SECONDS', int(rustConst(core, 'MAX_RECORD_SECONDS')), ui.maxRecordSeconds),
    ...differ('MAX_TITLE_CHARS (stats)', int(rustConst(core, 'MAX_TITLE_CHARS')), ui.maxTitleChars),
  ];
}

function yearProblems(vodfilterRs: string, ui: { min: number; max: number }): string[] {
  const range = /^(\d[\d_]*)\.\.=(\d[\d_]*)$/.exec(rustConst(rustCode(vodfilterRs), 'YEAR_RANGE'));
  if (!range) throw new Error('YEAR_RANGE is not an `a..=b` literal');
  return differ('YEAR_RANGE / MIN_YEAR..MAX_YEAR', [int(range[1]!), int(range[2]!)], [ui.min, ui.max]);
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

/** suggestName's URL branch (its `try`) and file branch (its `catch`), and where the file branch starts. */
function suggestNameBranches(validateTs: string): { url: string; file: string; fileAt: number } {
  const start = validateTs.indexOf('export function suggestName(');
  if (start < 0) throw new Error('validate.ts has no suggestName');
  const fileAt = validateTs.indexOf('} catch', start);
  if (fileAt < 0) throw new Error('suggestName has no `catch` (file) branch');
  return { url: validateTs.slice(start, fileAt), file: validateTs.slice(fileAt), fileAt };
}

/** `.replace(/\.(m3u8?|txt)$/i, …)`: the case-insensitive extension regex of a suggestName branch. */
const EXT_REPLACE = /\.replace\(\/\\\.\(([^)]*)\)\$\/i,/;
/** `hostname.replace(/^www\./, '')`: a host prefix suggestName drops. */
const HOST_PREFIX_REPLACE = /\bhostname\.replace\(\/\^((?:\\.|[^/\\])*)\/[a-z]*,\s*(['"])\2\)/g;

function defaultNameProblems(sourcesRs: string, validateTs: string): string[] {
  const file = lexRust(SOURCES_RS, sourcesRs);
  const stems = rustStrings(rustConst(file.code, 'GENERIC_STEMS'));
  const ext = /\bfn strip_playlist_ext\b[\s\S]*?\bif php \{\s*&\[([^\]]*)\]\s*\}\s*else\s*\{\s*&\[([^\]]*)\]/.exec(file.code);
  if (!ext) throw new Error('strip_playlist_ext no longer has the `if php { &[…] } else { &[…] }` lists');
  const coreExts = (list: string) => rustStrings(list).map((e) => e.replace(/^\./, ''));
  const nameFromUrl = rustFns(file).find((fn) => fn.name === 'name_from_url');
  if (!nameFromUrl) throw new Error('sources/mod.rs has no `fn name_from_url`');
  const coreHostPrefixes = rustStrings(
    [...file.code.slice(...nameFromUrl.body).matchAll(/\.strip_prefix\(\s*("(?:\\.|[^"\\])*")\s*\)/g)].map((m) => m[1]!).join(' '),
  );

  const stemRe = /\bconst GENERIC_STEM = \/\^\(([^)]*)\)\$\/i;/.exec(validateTs);
  if (!stemRe) throw new Error('validate.ts has no case-insensitive `const GENERIC_STEM = /^(…)$/i;`');
  const branches = suggestNameBranches(validateTs);
  const uiExts = (part: string, which: string) => {
    const m = EXT_REPLACE.exec(part);
    if (!m) throw new Error(`suggestName's ${which} branch has no case-insensitive extension regex`);
    return expandAlternatives(m[1]!);
  };
  const uiHostPrefixes = [...branches.url.matchAll(HOST_PREFIX_REPLACE)].map((m) => {
    if (/(?<!\\)[[\](){}|?*+$^.]/.test(m[1]!)) throw new Error(`suggestName drops a host prefix that is not a plain text: /^${m[1]!}/`);
    return m[1]!.replace(/\\(.)/g, '$1');
  });

  return [
    ...differ('generic last-path names', sortedLower(stems), sortedLower(expandAlternatives(stemRe[1]!))),
    ...differ('URL playlist extensions', sortedLower(coreExts(ext[1]!)), sortedLower(uiExts(branches.url, 'URL'))),
    ...differ('file playlist extensions', sortedLower(coreExts(ext[2]!)), sortedLower(uiExts(branches.file, 'file'))),
    ...differ('host prefixes dropped', [...coreHostPrefixes].sort(), [...uiHostPrefixes].sort()),
  ];
}

describe('UI constants equal the core\'s', () => {
  const stats = { maxRecordSeconds: MAX_RECORD_SECONDS, maxTitleChars: STATS_MAX_TITLE_CHARS };
  const years = { min: MIN_YEAR, max: MAX_YEAR };

  it('IMAGE_WIDTH_BUCKETS equals the image cache\'s WIDTH_BUCKETS', () => {
    expect(widthBucketProblems(read(RESIZE_RS), IMAGE_WIDTH_BUCKETS)).toEqual([]);
  });

  it('screenshot size and title limits equal the core\'s', () => {
    expect(screenshotProblems(read(SCREENSHOT_RS), read(SCREENSHOT_TS), MAX_SCREENSHOT_BYTES)).toEqual([]);
  });

  it('watch-stats reporter limits equal stats.record\'s', () => {
    expect(statsProblems(read(STATS_RS), stats)).toEqual([]);
  });

  it('VOD year bounds equal the core\'s YEAR_RANGE', () => {
    expect(yearProblems(read(VODFILTER_RS), years)).toEqual([]);
  });

  it('sports reads leave 3 database connections free and fallbacks stay below page reads', () => {
    expect(poolProblems(read(DB_RS), PAGE_READS, FALLBACK_CONCURRENCY)).toEqual([]);
  });

  it('a blank source name defaults like the add dialog suggests', () => {
    expect(defaultNameProblems(read(SOURCES_RS), read(VALIDATE_TS))).toEqual([]);
  });

  describe('bites', () => {
    /** The problems a bite's change adds to those of the unchanged source. */
    const added = (after: readonly string[], before: readonly string[]) => after.filter((problem) => !before.includes(problem));

    it('flags a changed width bucket', () => {
      const resizeRs = read(RESIZE_RS);
      const buckets = widthBuckets(resizeRs);
      const changed = withConst(resizeRs, 'WIDTH_BUCKETS', `[${[...buckets.slice(0, -1), (buckets.at(-1) ?? 1) * 2].join(', ')}]`);
      expect(added(widthBucketProblems(changed, IMAGE_WIDTH_BUCKETS), widthBucketProblems(resizeRs, IMAGE_WIDTH_BUCKETS))).toHaveLength(1);
    });

    it('flags changed screenshot limits', () => {
      const [screenshotRs, screenshotTs] = [read(SCREENSHOT_RS), read(SCREENSHOT_TS)];
      const before = screenshotProblems(screenshotRs, screenshotTs, MAX_SCREENSHOT_BYTES);
      const bytes = withConst(screenshotRs, 'MAX_SCREENSHOT_BYTES', `${MAX_SCREENSHOT_BYTES * 2}`);
      expect(added(screenshotProblems(bytes, screenshotTs, MAX_SCREENSHOT_BYTES), before)).toEqual([
        `MAX_SCREENSHOT_BYTES: core ${MAX_SCREENSHOT_BYTES * 2}, UI ${MAX_SCREENSHOT_BYTES}`,
      ]);
      const coreTitle = int(rustConst(rustCode(screenshotRs), 'MAX_TITLE_CHARS'));
      const title = withTsConst(screenshotTs, 'MAX_TITLE_CHARS', `${coreTitle + 1}`);
      expect(added(screenshotProblems(screenshotRs, title, MAX_SCREENSHOT_BYTES), before)).toEqual([
        `MAX_TITLE_CHARS (screenshot): core ${coreTitle}, UI ${coreTitle + 1}`,
      ]);
    });

    it('flags changed stats limits', () => {
      const statsRs = read(STATS_RS);
      const changed = withConst(withConst(statsRs, 'MAX_RECORD_SECONDS', `${MAX_RECORD_SECONDS + 1}`), 'MAX_TITLE_CHARS', `${STATS_MAX_TITLE_CHARS + 1}`);
      expect(added(statsProblems(changed, stats), statsProblems(statsRs, stats))).toHaveLength(2);
    });

    it('flags a changed year range', () => {
      const vodfilterRs = read(VODFILTER_RS);
      const changed = withConst(vodfilterRs, 'YEAR_RANGE', `${MIN_YEAR}..=${MAX_YEAR - 1}`);
      expect(added(yearProblems(changed, years), yearProblems(vodfilterRs, years))).toHaveLength(1);
    });

    it('flags a smaller pool and too many fallback searches', () => {
      const dbRs = read(DB_RS);
      const before = poolProblems(dbRs, PAGE_READS, FALLBACK_CONCURRENCY);
      const smaller = withConst(dbRs, 'POOL_MAX', `${PAGE_READS + FREE_CONNECTIONS - 1}`);
      expect(added(poolProblems(smaller, PAGE_READS, FALLBACK_CONCURRENCY), before)).toEqual([expect.stringMatching(/^PAGE_READS \d+ leaves fewer than /)]);
      expect(added(poolProblems(dbRs, PAGE_READS, PAGE_READS), before)).toEqual([`FALLBACK_CONCURRENCY ${PAGE_READS} is not below PAGE_READS ${PAGE_READS}`]);
    });

    it('flags a generic name, an extension or a host prefix only one side knows', () => {
      const sourcesRs = read(SOURCES_RS);
      const validateTs = read(VALIDATE_TS);
      const before = defaultNameProblems(sourcesRs, validateTs);
      const stems = rustStrings(rustConst(rustCode(sourcesRs), 'GENERIC_STEMS'));
      const fewerStems = stems.length > 1 ? stems.slice(0, -1) : [...stems, 'zzz'];
      const changedStems = withConst(sourcesRs, 'GENERIC_STEMS', `&[${fewerStems.map((s) => `"${s}"`).join(', ')}]`);
      expect(added(defaultNameProblems(changedStems, validateTs), before)).toEqual([expect.stringMatching(/^generic last-path names: /)]);

      // One alternative fewer in the file branch's extension regex.
      const { file, fileAt } = suggestNameBranches(validateTs);
      const ext = EXT_REPLACE.exec(file)!;
      const exts = ext[1]!.split('|');
      const fewerExts = exts.length > 1 ? exts.slice(0, -1) : [...exts, 'zzz'];
      const at = fileAt + ext.index;
      const changedExts = validateTs.slice(0, at) + ext[0].replace(ext[1]!, fewerExts.join('|')) + validateTs.slice(at + ext[0].length);
      expect(added(defaultNameProblems(sourcesRs, changedExts), before)).toEqual([expect.stringMatching(/^file playlist extensions: /)]);

      // A different host prefix dropped, first by the core's name_from_url, then by suggestName.
      const nameFromUrl = rustFns(lexRust(SOURCES_RS, sourcesRs)).find((fn) => fn.name === 'name_from_url')!;
      const [from, to] = nameFromUrl.body;
      const corePrefix = sourcesRs.slice(0, from) + sourcesRs.slice(from, to).replace(/\.strip_prefix\(\s*"/, '$&x') + sourcesRs.slice(to);
      expect(added(defaultNameProblems(corePrefix, validateTs), before)).toEqual([expect.stringMatching(/^host prefixes dropped: /)]);
      const uiPrefix = validateTs.replace(/\bhostname\.replace\(\/\^/, '$&x');
      expect(added(defaultNameProblems(sourcesRs, uiPrefix), before)).toEqual([expect.stringMatching(/^host prefixes dropped: /)]);
    });
  });
});
