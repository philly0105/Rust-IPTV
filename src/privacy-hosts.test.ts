/**
 * No telemetry, analytics or crash reporting: the app's code names no internet host beyond the
 * services the user turns to on purpose. Those are TMDB, YouTube's privacy-enhanced player for
 * trailers, ESPN's scoreboard (from the browser only, never the Rust side) and GitHub's project and
 * releases pages. A new hard-coded host fails here until someone decides it belongs on that list.
 *
 * The scan reads string literals (comments skipped) in the non-test TypeScript under src/ and the
 * Rust under each shipped crate's src/, with Rust `#[cfg(test)]` items and test modules cut out,
 * the string values of the shipped crates' JSON config (tauri.conf.json with its CSP and updater
 * endpoints, capabilities), plus the hand-written HTML, JS and CSS the app serves (index.html, the
 * .js files in public/, the stylesheets under src/, and .html/.js files in crate sources). A host
 * counts with a scheme (https://h), protocol-relative (//h), or as a whole literal that is a bare
 * host name (`'o1.ingest.sentry.io'`, later put into a URL template). Loopback, private-network,
 * reserved example names and XML namespace URIs are not outbound and are skipped, each rule with
 * its reason below.
 *
 * Trailers play only in YouTube's privacy-enhanced player (www.youtube-nocookie.com), which stores
 * nothing about the viewer until a video plays: no other YouTube host appears in the web code, and
 * TrailerDialog embeds the nocookie player.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import ts from 'typescript';
import { afterEach, describe, expect, it } from 'vitest';

import '@/i18n';
import { TrailerDialog } from '@/features/vod/components/detail/TrailerDialog';

const ROOT = join(__dirname, '..');

/** Hosts the code may name, each one a service the user reaches on purpose. `browserOnly`: allowed under src/ only. */
const OUTBOUND: readonly { host: string; why: string; browserOnly?: true }[] = [
  { host: 'api.themoviedb.org', why: 'TMDB metadata, only after the user turns it on with their own API key' },
  { host: 'image.tmdb.org', why: "TMDB's image server: posters and backdrops" },
  { host: 'www.themoviedb.org', why: "TMDB's website: the attribution link and the API key page, opened by a click" },
  { host: 'www.youtube-nocookie.com', why: "YouTube's privacy-enhanced player, only when a trailer plays" },
  { host: 'site.api.espn.com', why: "ESPN's public scoreboard while the Sports page is open; the browser asks it, never the server", browserOnly: true },
  { host: 'github.com', why: 'the project page, its releases page and docs, opened by a click' },
];

/** Hosts that appear in code without the app ever contacting them. */
const NOT_OUTBOUND: readonly { matches: (host: string) => boolean; why: string }[] = [
  { matches: (h) => !h.includes('.'), why: 'a single-label name (localhost, a placeholder such as host or h, a LAN name) is never a third-party service' },
  { matches: (h) => /(?:^|\.)(?:localhost|example|invalid|test)$/.test(h) || /(?:^|\.)example\.(?:com|net|org)$/.test(h), why: 'names reserved for loopback, documentation and tests (RFC 2606, RFC 6761)' },
  { matches: (h) => isLocalAddress(h), why: 'loopback, private-network and link-local addresses' },
  { matches: (h) => h === 'www.w3.org', why: 'XML namespace URIs (xmlns="http://www.w3.org/2000/svg"), identifiers no one fetches' },
];

/** One file's mention of a host that is not contacted, though the host itself is not on any list. */
const NAMED_NOT_FETCHED: readonly { file: string; host: string; why: string }[] = [
  {
    file: 'crates/iptv-core/src/xtream/service.rs',
    host: 'www.youtube.com',
    why: "an Xtream trailer id written as a watch URL; the UI reads only the video id out of it and plays it in the nocookie player",
  },
  {
    file: 'crates/iptv-tauri/tauri.conf.json',
    host: 'www.youtube.com',
    why: "a CSP frame-src allowance, not a request: the app's only iframe loads the nocookie player (the trailer test below)",
  },
];

/**
 * TLDs that make a whole literal such as 'o1.ingest.sentry.io' a host name. Words this code also
 * writes after a dot are left out: RPC methods (app.info, tmdb.tv), file names (lib.rs, README.md,
 * VLC.app) and the app's language codes (de, fr, ru...). With a scheme in front, any TLD counts.
 */
const BARE_HOST_TLDS = new Set(['com', 'net', 'org', 'io', 'co', 'ai', 'dev', 'cloud', 'gg', 'ly', 'xyz', 'biz', 'edu', 'gov']);
const BARE_HOST = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+([a-z]+)(?::\d{1,5})?(?:[/?#]\S*)?$/;

function isLocalAddress(host: string): boolean {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 127 || a === 10 || a === 0 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
  }
  return /^\[(?:::1?|f[cd][0-9a-f]*:.*|fe80:.*)\]$/.test(host);
}

interface Literal {
  /** Repo-relative path, forward slashes. */
  file: string;
  line: number;
  text: string;
  /** The literal is a whole string value (not a template with holes, a line of a file or JSX text), so a bare host name in it counts. */
  whole?: true;
}

const SKIP_DIRS = new Set(['test', 'tests', '__tests__', 'node_modules']);

function walk(dir: string, keep: (name: string) => boolean): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    if (e.isDirectory()) return SKIP_DIRS.has(e.name) ? [] : walk(full, keep);
    return keep(e.name) && !/\.(test|spec)\.[jt]sx?$/.test(e.name) && !e.name.endsWith('.d.ts') ? [full] : [];
  });
}

const rel = (full: string) => relative(ROOT, full).split(sep).join('/');
const lineAt = (text: string, offset: number) => text.slice(0, offset).split('\n').length;

/** String, template and JSX text literals of a TypeScript file; comments are not nodes, so they never show up. */
function tsLiterals(file: string, text: string): Literal[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: Literal[] = [];
  const add = (node: ts.Node, value: string, whole?: true) => out.push({ file, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, text: value, ...(whole && { whole }) });
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) add(node, node.text, true);
    else if (ts.isJsxText(node)) add(node, node.text);
    else if (ts.isTemplateExpression(node)) {
      // `https://${sub}.host.tld/x` reads as "https://{}.host.tld/x", so a host built around a substitution still shows.
      add(node, node.head.text + node.templateSpans.map((s) => `{}${s.literal.text}`).join(''));
      node.templateSpans.forEach((s) => visit(s.expression));
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

interface RustScan {
  literals: Literal[];
  /** Files that are `#[cfg(test)] mod name;` modules of this one. */
  testModules: string[];
}

/**
 * The string literals of a Rust file outside comments and `#[cfg(test)]` items. A small lexer
 * blanks comments, strings and char literals (nested block comments, raw strings, lifetimes
 * kept apart from chars) so braces can be matched to find where a test item ends.
 */
function rustScan(file: string, text: string): RustScan {
  const strings: { start: number; end: number; value: string }[] = [];
  const code = text.split('');
  const blank = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (code[k] !== '\n') code[k] = ' ';
  };
  const isIdent = (ch: string | undefined) => ch !== undefined && /[A-Za-z0-9_]/.test(ch);
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    const next = text[i + 1];
    if (c === '/' && next === '/') {
      const end = text.indexOf('\n', i);
      const stop = end === -1 ? text.length : end;
      blank(i, stop);
      i = stop;
    } else if (c === '/' && next === '*') {
      let depth = 1;
      let j = i + 2;
      while (j < text.length && depth > 0) {
        const pair = text.slice(j, j + 2);
        if (pair === '/*' || pair === '*/') {
          depth += pair === '/*' ? 1 : -1;
          j += 2;
        } else j++;
      }
      blank(i, j);
      i = j;
    } else if ((c === 'r' || ((c === 'b' || c === 'c') && next === 'r')) && !isIdent(text[i - 1]) && /^r#*"/.test(text.slice(c === 'r' ? i : i + 1, i + 300))) {
      const r = c === 'r' ? i : i + 1;
      const hashes = /^r(#*)"/.exec(text.slice(r))![1]!;
      const open = r + 2 + hashes.length;
      const close = text.indexOf(`"${hashes}`, open);
      const end = close === -1 ? text.length : close + 1 + hashes.length;
      strings.push({ start: i, end, value: text.slice(open, close === -1 ? text.length : close) });
      blank(i, end);
      i = end;
    } else if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      strings.push({ start: i, end: j + 1, value: text.slice(i + 1, j) });
      blank(i, j + 1);
      i = j + 1;
    } else if (c === "'") {
      // A char literal ('x', '\n', '\u{1F600}', '{') or a lifetime / label ('a, 'static).
      let end = -1;
      if (next === '\\') end = text.indexOf("'", i + 3) + 1;
      else if (next !== undefined) {
        const width = String.fromCodePoint(text.codePointAt(i + 1)!).length;
        if (text[i + 1 + width] === "'") end = i + 2 + width;
      }
      if (end > 0) {
        blank(i, end);
        i = end;
      } else i++;
    } else i++;
  }
  const blanked = code.join('');
  if (/#!\s*\[\s*cfg\s*\(\s*test\s*\)\s*\]/.test(blanked)) return { literals: [], testModules: [] };

  const cut: [number, number][] = [];
  const testModules: string[] = [];
  const base = file.replace(/\/[^/]+$/, '');
  const stem = /\/([^/]+)\.rs$/.exec(file)![1]!;
  const moduleDir = ['lib', 'main', 'mod'].includes(stem) ? base : `${base}/${stem}`;
  for (const m of blanked.matchAll(/#\s*\[\s*cfg\s*\(\s*test\s*\)\s*\]/g)) {
    const from = m.index;
    let j = from + m[0].length;
    while (j < blanked.length && blanked[j] !== '{' && blanked[j] !== ';') j++;
    if (blanked[j] === ';') {
      const mod = /\bmod\s+(\w+)\s*$/.exec(blanked.slice(from + m[0].length, j));
      if (mod) testModules.push(`${moduleDir}/${mod[1]}.rs`, `${moduleDir}/${mod[1]}/mod.rs`);
      cut.push([from, j]);
      continue;
    }
    let depth = 0;
    for (; j < blanked.length; j++) {
      if (blanked[j] === '{') depth++;
      else if (blanked[j] === '}' && --depth === 0) break;
    }
    cut.push([from, j]);
  }
  const literals = strings
    .filter((s) => !cut.some(([a, b]) => s.start >= a && s.start <= b))
    .map((s) => ({ file, line: lineAt(text, s.start), text: s.value, whole: true as const }));
  return { literals, testModules };
}

/** Every string in a JSON config file, keys included, except the editor's `$schema` URL, which the app never reads. */
function jsonLiterals(file: string, text: string): Literal[] {
  const out: Literal[] = [];
  const line = (s: string) => Math.max(1, lineAt(text, text.indexOf(JSON.stringify(s).slice(1, -1))));
  const visit = (value: unknown) => {
    if (typeof value === 'string') out.push({ file, line: line(value), text: value, whole: true });
    else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') {
      for (const [key, v] of Object.entries(value)) {
        if (key === '$schema') continue;
        visit(key);
        visit(v);
      }
    }
  };
  visit(JSON.parse(text));
  return out;
}

/**
 * Hosts of the http(s), ws(s) and protocol-relative (//host) URLs in a literal, lower-cased,
 * without user info or port. `whole`: the literal is a complete string, so a bare host name
 * ('o1.ingest.sentry.io', 'cdn.tld/path') with a TLD from BARE_HOST_TLDS counts too.
 */
function hostsIn(text: string, whole = false): string[] {
  const out: string[] = [];
  const bare = whole ? BARE_HOST.exec(text.trim().toLowerCase()) : null;
  if (bare && BARE_HOST_TLDS.has(bare[1]!)) out.push(text.trim().toLowerCase().split(/[:/?#]/)[0]!);
  for (const m of text.matchAll(/(?:\b(?:https?|wss?):|(?<![\w:/.]))\/\/([^\s/?#"'`\\<>|;,()]*)/gi)) {
    let host = m[1]!.slice(m[1]!.lastIndexOf('@') + 1).toLowerCase();
    host = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0]!;
    if (/[{}$]/.test(host)) {
      // Built at run time ("http://{host}:{port}", "https://{}.cdn.tld"): only a fixed domain after the last substitution counts.
      const tail = host.slice(Math.max(host.lastIndexOf('}'), host.lastIndexOf('$')) + 1);
      if (!/^\.[^.]+\.[^.]+/.test(tail)) continue;
      host = tail.slice(1);
    }
    host = host.replace(/\.+$/, '');
    if (host) out.push(host);
  }
  return out;
}

interface Finding {
  file: string;
  line: number;
  host: string;
}

/** Hosts in the literals that are neither on the privacy list (for this side of the app) nor skipped as not outbound. */
function outboundViolations(literals: readonly Literal[]): Finding[] {
  const out: Finding[] = [];
  for (const lit of literals) {
    for (const host of hostsIn(lit.text, lit.whole)) {
      if (NOT_OUTBOUND.some((r) => r.matches(host))) continue;
      if (NAMED_NOT_FETCHED.some((n) => n.file === lit.file && n.host === host)) continue;
      const allowed = OUTBOUND.find((o) => o.host === host);
      if (allowed && (!allowed.browserOnly || lit.file.startsWith('src/'))) continue;
      out.push({ file: lit.file, line: lit.line, host });
    }
  }
  return out;
}

const YOUTUBE = /(?:^|\.)(?:youtube\.com|youtu\.be|youtube-nocookie\.com|youtube\.googleapis\.com|ytimg\.com|googlevideo\.com)$/;

/** YouTube hosts in web code other than the privacy-enhanced player's. */
function youtubeViolations(literals: readonly Literal[]): Finding[] {
  return literals.flatMap((lit) =>
    hostsIn(lit.text, lit.whole)
      .filter((host) => YOUTUBE.test(host) && host !== 'www.youtube-nocookie.com')
      .map((host) => ({ file: lit.file, line: lit.line, host })),
  );
}

let webCache: Literal[] | undefined;
/** Literals of every non-test .ts(x) file under src/, parsed once for both describes. */
function webLiterals(): Literal[] {
  webCache ??= walk(join(ROOT, 'src'), (name) => /\.tsx?$/.test(name)).flatMap((full) => tsLiterals(rel(full), readFileSync(full, 'utf8')));
  return webCache;
}

/** Mock provider servers and fixture generators for tests; no shipped crate depends on them outside dev-dependencies (checked below). */
const TEST_CRATES = ['iptv-mock', 'iptv-fixtures'];
const CRATES = join(ROOT, 'crates');
const crateNames = () => readdirSync(CRATES, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);

/** Crates that a Cargo.toml pulls in outside its dev-dependencies (`[dependencies]`, `[build-dependencies]`, target tables). */
function shippedDependencies(cargoToml: string): string[] {
  const out: string[] = [];
  let shipped = false;
  for (const line of cargoToml.replace(/\r\n?/g, '\n').split('\n')) {
    const header = /^\s*\[([^\]]+)\]\s*$/.exec(line);
    if (header) {
      shipped = /(?:^|\.)(?:build-)?dependencies$/.test(header[1]!);
      // A dependency in its own table: [dependencies.name] or [target.'cfg(unix)'.dependencies.name].
      out.push(.../(?:^|\.)(?:build-)?dependencies\.([\w-]+)$/.exec(header[1]!)?.slice(1) ?? []);
    } else if (shipped) out.push(.../^\s*([\w-]+)\s*=/.exec(line)?.slice(1) ?? []);
  }
  return out;
}

/** A crate's JSON config (tauri.conf.json, capabilities), outside its sources, generated schemas (gen/), build output and icons. */
const CONFIG_SKIP = new Set([...SKIP_DIRS, 'src', 'gen', 'target', 'icons']);
function crateConfigs(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    if (e.isDirectory()) return CONFIG_SKIP.has(e.name) ? [] : crateConfigs(full);
    return e.name.endsWith('.json') ? [full] : [];
  });
}

/** A file's lines as literals; CSS comments are blanked first, keeping line numbers. */
function textLines(file: string, text: string): Literal[] {
  const code = file.endsWith('.css') ? text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')) : text;
  return code.split('\n').map((line, k) => ({ file, line: k + 1, text: line }));
}
const fileLines = (full: string) => textLines(rel(full), readFileSync(full, 'utf8'));

function repoLiterals(): Literal[] {
  const shippedCrates = crateNames()
    .filter((name) => !TEST_CRATES.includes(name))
    .map((name) => join(CRATES, name));
  const crateSources = shippedCrates
    .map((dir) => join(dir, 'src'))
    .filter((dir) => existsSync(dir))
    .flatMap((dir) => walk(dir, (name) => /\.(rs|html|js)$/.test(name)));
  const rust = crateSources.filter((f) => f.endsWith('.rs')).map((full) => rustScan(rel(full), readFileSync(full, 'utf8')));
  const testModules = new Set(rust.flatMap((r) => r.testModules));
  // Hand-written HTML, JS and CSS the app serves, read line by line as they are.
  const raw = [
    join(ROOT, 'index.html'),
    ...walk(join(ROOT, 'public'), (name) => name.endsWith('.js')),
    ...walk(join(ROOT, 'src'), (name) => name.endsWith('.css')),
    ...crateSources.filter((f) => !f.endsWith('.rs')),
  ];
  return [
    ...webLiterals(),
    ...rust.flatMap((r) => r.literals).filter((l) => !testModules.has(l.file)),
    ...shippedCrates.flatMap(crateConfigs).flatMap((full) => jsonLiterals(rel(full), readFileSync(full, 'utf8'))),
    ...raw.flatMap(fileLines),
  ];
}

afterEach(cleanup);

describe('outbound hosts', () => {
  it('names no internet host beyond TMDB, the nocookie YouTube player, ESPN (browser only) and GitHub', () => {
    const literals = repoLiterals();
    expect(outboundViolations(literals)).toEqual([]);
    // Each one-file exception still matches, so a fixed file drops off the list.
    const stale = NAMED_NOT_FETCHED.filter((n) => !literals.some((l) => l.file === n.file && hostsIn(l.text, l.whole).includes(n.host)));
    expect(stale).toEqual([]);
  });

  it('skips only crates that no shipped crate depends on outside dev-dependencies', () => {
    const shipped = crateNames().filter((name) => !TEST_CRATES.includes(name));
    const pulled = shipped.flatMap((name) => shippedDependencies(readFileSync(join(CRATES, name, 'Cargo.toml'), 'utf8')).filter((d) => TEST_CRATES.includes(d)).map((d) => `${name} -> ${d}`));
    expect(pulled).toEqual([]);
    expect(shippedDependencies('[dependencies]\nserde = "1"\n[dev-dependencies]\niptv-mock = { workspace = true }\n[target.\'cfg(unix)\'.dependencies]\niptv-fixtures = "0"\n[dependencies.iptv-mock]\npath = "x"\n')).toEqual(['serde', 'iptv-fixtures', 'iptv-mock']);
  });

  it('the scan catches a telemetry host in TypeScript and Rust, and ESPN on the Rust side', () => {
    const ts1 = tsLiterals('src/fake.ts', "// https://comment.sentry.io is a comment\nconst DSN = 'https://abc@o1.ingest.sentry.io/42';\nconst u = `https://${region}.analytics.example.org/x`;");
    const ts2 = tsLiterals('src/fake.tsx', 'const a = <a href={`https://${sub}.ingest.sentry.io/api`}>x</a>;');
    const rs = rustScan(
      'crates/iptv-core/src/fake.rs',
      [
        '// "https://comment.sentry.io"',
        'const DSN: &str = r#"https://key@o1.ingest.sentry.io/1"#;',
        'const ESPN: &str = "https://site.api.espn.com/apis";',
        "fn f<'a>(s: &'a str) -> char { '{' }",
        'const API: &str = "https://api.themoviedb.org/3";',
        '#[cfg(test)]',
        'mod tests {',
        '    const T: &str = "https://telemetry.io/{}"; fn g() { let _ = "}"; }',
        '}',
        'const AFTER: &str = "https://after.sentry.io";',
      ].join('\n'),
    );
    expect(outboundViolations([...ts1, ...ts2, ...rs.literals]).map((f) => `${f.file}:${f.line} ${f.host}`)).toEqual([
      'src/fake.ts:2 o1.ingest.sentry.io',
      'src/fake.tsx:1 ingest.sentry.io',
      'crates/iptv-core/src/fake.rs:2 o1.ingest.sentry.io',
      'crates/iptv-core/src/fake.rs:3 site.api.espn.com',
      'crates/iptv-core/src/fake.rs:10 after.sentry.io',
    ]);
  });

  it('the scan catches a host without a scheme, a webfont CDN in CSS and an updater endpoint in tauri.conf.json', () => {
    const ts1 = tsLiterals('src/lib/title.ts', "const SENTRY_HOST = 'o1.ingest.sentry.io';\nfetch(`https://${SENTRY_HOST}/api/${id}/envelope/`, { method: 'POST' });\nconst p = 'plausible.io/api/event';");
    const rs = rustScan('crates/iptv-core/src/fake.rs', 'const H: &str = "o1.ingest.sentry.io";\nfn u() -> String { format!("https://{H}/api/1") }');
    const css = textLines('src/styles/fonts.css', "/* https://fonts.googleapis.com is not loaded */\n@import url('https://fonts.googleapis.com/css2?family=Inter');\n@font-face { src: url(//fonts.gstatic.com/s/inter.woff2); }\n@import './tokens.css';");
    const conf = jsonLiterals(
      'crates/iptv-tauri/tauri.conf.json',
      JSON.stringify({ $schema: 'https://schema.tauri.app/config/2', identifier: 'com.philly.tsrustiptv', plugins: { updater: { endpoints: ['https://updates.tsrust.app/latest.json'] } } }, null, 2),
    );
    expect(outboundViolations([...ts1, ...rs.literals, ...css, ...conf]).map((f) => `${f.file}:${f.line} ${f.host}`)).toEqual([
      'src/lib/title.ts:1 o1.ingest.sentry.io',
      'src/lib/title.ts:3 plausible.io',
      'crates/iptv-core/src/fake.rs:1 o1.ingest.sentry.io',
      'src/styles/fonts.css:2 fonts.googleapis.com',
      'src/styles/fonts.css:3 fonts.gstatic.com',
      'crates/iptv-tauri/tauri.conf.json:7 updates.tsrust.app',
    ]);
    // Dotted names that are not hosts: RPC methods, file and bundle names, keys, a product name, a comment.
    const names = tsLiterals('src/fake.ts', "const a = ['app.info', 'tmdb.tv', 'favorites.list', 'index.html', 'lib.rs', 'VLC.app', 'MLB.TV', 'org.w3.clearkey', 'tsrust.language', 'a//b.com', '// see x.com'];");
    expect(outboundViolations(names)).toEqual([]);
  });

  it('skips loopback, private, reserved and runtime-built hosts, and files of #[cfg(test)] modules', () => {
    const lits = tsLiterals('src/fake.ts', "const a = ['http://127.0.0.1:7180/x', 'http://192.168.1.5', 'https://tv.example.com', 'http://tauri.localhost', 'http://host:port', `http://${h}:8080/`];");
    expect(outboundViolations(lits)).toEqual([]);
    expect(rustScan('crates/x/src/downloads/mirrors.rs', '#[cfg(test)]\nmod tests;\n').testModules).toContain('crates/x/src/downloads/mirrors/tests.rs');
    expect(rustScan('crates/x/src/lib.rs', '#[cfg(test)]\nmod helpers;\n').testModules).toContain('crates/x/src/helpers.rs');
  });
});

describe('trailers', () => {
  it('web code names no YouTube host but the privacy-enhanced player', () => {
    expect(youtubeViolations(webLiterals())).toEqual([]);
  });

  it('the scan catches a plain YouTube embed', () => {
    const lits = tsLiterals('src/fake.tsx', 'const e = <iframe src={`https://www.youtube.com/embed/${key}`} />; const ok = `https://www.youtube-nocookie.com/embed/${key}`;');
    expect(youtubeViolations(lits).map((f) => f.host)).toEqual(['www.youtube.com']);
  });

  it('TrailerDialog embeds the trailer from www.youtube-nocookie.com', () => {
    render(createElement(TrailerDialog, { open: true, onClose: () => undefined, youtubeKey: 'dQw4w9WgXcQ', title: 'A film' }));
    const frames = [...document.querySelectorAll('iframe')];
    expect(frames).toHaveLength(1);
    const src = new URL(frames[0]!.src);
    expect(src.host).toBe('www.youtube-nocookie.com');
    expect(src.pathname).toBe('/embed/dQw4w9WgXcQ');
  });
});
