/**
 * No telemetry: the shipped code names no internet host beyond services the user turns to on
 * purpose (TMDB, YouTube's privacy-enhanced trailer player, ESPN from the browser only, GitHub), so
 * a new hard-coded host fails here until someone decides it belongs on that list.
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
  { host: 'site.api.espn.com', why: "ESPN's public scoreboard while Game Day is open, and Home once its row of games is switched on; the browser asks it, never the server", browserOnly: true },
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
    why: 'an Xtream trailer id written as a watch URL; the UI reads only the video id out of it and plays it in the nocookie player',
  },
  {
    file: 'crates/iptv-tauri/tauri.conf.json',
    host: 'www.youtube.com',
    why: "a CSP frame-src allowance, not a request: the app's only iframe loads the nocookie player (the trailer test below)",
  },
];

/**
 * TLDs that make a whole literal such as 'o1.ingest.sentry.io' a host name. Words this code also
 * writes after a dot are left out: RPC methods (app.info, tmdb.tv), file names (lib.rs, VLC.app)
 * and the app's language codes. With a scheme in front, any TLD counts.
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
  /** A whole string value (not a template with holes, a line of a file or JSX text), so a bare host name in it counts. */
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

/** String, template and JSX text literals of a TypeScript or JavaScript file; comments are not nodes, so they never show up. */
function tsLiterals(file: string, text: string): Literal[] {
  const kind = file.endsWith('x') ? ts.ScriptKind.TSX : file.endsWith('.js') ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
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

/**
 * The string literals of a Rust file outside comments and `#[cfg(test)]` items, and the files of
 * its `#[cfg(test)] mod name;` modules. A small lexer blanks comments, strings and char literals
 * (nested block comments, raw strings, lifetimes kept apart from chars) so braces can be matched
 * to find where a test item ends.
 */
function rustScan(file: string, text: string): { literals: Literal[]; testModules: string[] } {
  const strings: { start: number; value: string }[] = [];
  const code = text.split('');
  const blank = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (code[k] !== '\n') code[k] = ' ';
  };
  const isIdent = (ch: string | undefined) => ch !== undefined && /[A-Za-z0-9_]/.test(ch);
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    const next = text[i + 1];
    let end = i + 1;
    if (c === '/' && next === '/') {
      end = text.indexOf('\n', i);
      if (end === -1) end = text.length;
    } else if (c === '/' && next === '*') {
      let depth = 1;
      end = i + 2;
      while (end < text.length && depth > 0) {
        const pair = text.slice(end, end + 2);
        if (pair === '/*' || pair === '*/') {
          depth += pair === '/*' ? 1 : -1;
          end += 2;
        } else end++;
      }
    } else if ((c === 'r' || ((c === 'b' || c === 'c') && next === 'r')) && !isIdent(text[i - 1]) && /^r#*"/.test(text.slice(c === 'r' ? i : i + 1, i + 300))) {
      const r = c === 'r' ? i : i + 1;
      const hashes = /^r(#*)"/.exec(text.slice(r))![1]!;
      const open = r + 2 + hashes.length;
      const close = text.indexOf(`"${hashes}`, open);
      end = close === -1 ? text.length : close + 1 + hashes.length;
      strings.push({ start: i, value: text.slice(open, close === -1 ? text.length : close) });
    } else if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      strings.push({ start: i, value: text.slice(i + 1, j) });
      end = j + 1;
    } else if (c === "'") {
      // A char literal ('x', '\n', '\u{1F600}', '{'), or else a lifetime or label ('a, 'static) that stays.
      if (next === '\\') end = text.indexOf("'", i + 3) + 1;
      else if (next !== undefined) {
        const width = String.fromCodePoint(text.codePointAt(i + 1)!).length;
        if (text[i + 1 + width] === "'") end = i + 2 + width;
      }
      if (end <= i) end = i + 1;
    } else {
      i++;
      continue;
    }
    blank(i, end);
    i = end;
  }
  const blanked = code.join('');
  if (/#!\s*\[\s*cfg\s*\(\s*test\s*\)\s*\]/.test(blanked)) return { literals: [], testModules: [] };

  const cut: [number, number][] = [];
  const testModules: string[] = [];
  const stem = /\/([^/]+)\.rs$/.exec(file)![1]!;
  const moduleDir = ['lib', 'main', 'mod'].includes(stem) ? file.replace(/\/[^/]+$/, '') : file.replace(/\.rs$/, '');
  for (const m of blanked.matchAll(/#\s*\[\s*cfg\s*\(\s*test\s*\)\s*\]/g)) {
    let j = m.index + m[0].length;
    while (j < blanked.length && blanked[j] !== '{' && blanked[j] !== ';') j++;
    if (blanked[j] === ';') {
      const mod = /\bmod\s+(\w+)\s*$/.exec(blanked.slice(m.index + m[0].length, j));
      if (mod) testModules.push(`${moduleDir}/${mod[1]}.rs`, `${moduleDir}/${mod[1]}/mod.rs`);
    } else {
      for (let depth = 0; j < blanked.length; j++) {
        if (blanked[j] === '{') depth++;
        else if (blanked[j] === '}' && --depth === 0) break;
      }
    }
    cut.push([m.index, j]);
  }
  const literals = strings
    .filter((s) => !cut.some(([a, b]) => s.start >= a && s.start <= b))
    .map((s) => ({ file, line: lineAt(text, s.start), text: s.value, whole: true as const }));
  return { literals, testModules };
}

/** Every string value in a JSON config file, except the editor's `$schema` URL, which the app never reads. */
function jsonLiterals(file: string, text: string): Literal[] {
  const out: Literal[] = [];
  const visit = (value: unknown): void => {
    if (typeof value === 'string') out.push({ file, line: Math.max(1, lineAt(text, text.indexOf(JSON.stringify(value).slice(1, -1)))), text: value, whole: true });
    else if (value && typeof value === 'object') for (const [key, v] of Object.entries(value)) if (key !== '$schema') visit(v);
  };
  visit(JSON.parse(text));
  return out;
}

/** A file's lines as literals, for HTML and CSS; CSS comments are blanked first, keeping line numbers. */
function textLines(file: string, text: string): Literal[] {
  const code = file.endsWith('.css') ? text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')) : text;
  return code.split('\n').map((line, k) => ({ file, line: k + 1, text: line }));
}

/**
 * Hosts of the http(s), ws(s) and protocol-relative (//host) URLs in a literal, lower-cased,
 * without user info or port. `whole`: a bare host name ('o1.ingest.sentry.io', 'cdn.tld/path')
 * with a TLD from BARE_HOST_TLDS counts too.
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
  return literals.flatMap((lit) =>
    hostsIn(lit.text, lit.whole)
      .filter((host) => {
        if (NOT_OUTBOUND.some((r) => r.matches(host)) || NAMED_NOT_FETCHED.some((n) => n.file === lit.file && n.host === host)) return false;
        const allowed = OUTBOUND.find((o) => o.host === host);
        return !allowed || (allowed.browserOnly === true && !lit.file.startsWith('src/'));
      })
      .map((host) => ({ file: lit.file, line: lit.line, host })),
  );
}

const YOUTUBE = /(?:^|\.)(?:youtube\.com|youtu\.be|youtube-nocookie\.com|youtube\.googleapis\.com|ytimg\.com|googlevideo\.com)$/;

/** YouTube hosts other than the privacy-enhanced player's. */
const youtubeViolations = (literals: readonly Literal[]): Finding[] =>
  literals.flatMap((lit) =>
    hostsIn(lit.text, lit.whole)
      .filter((host) => YOUTUBE.test(host) && host !== 'www.youtube-nocookie.com')
      .map((host) => ({ file: lit.file, line: lit.line, host })),
  );

let webCache: Literal[] | undefined;
/** Literals of every non-test .ts(x) file under src/, parsed once for both describes. */
function webLiterals(): Literal[] {
  webCache ??= walk(join(ROOT, 'src'), (name) => /\.tsx?$/.test(name)).flatMap((full) => tsLiterals(rel(full), readFileSync(full, 'utf8')));
  return webCache;
}

/** Mock provider servers and fixture generators for tests; no shipped crate depends on them outside dev-dependencies (checked below). */
const TEST_CRATES = ['iptv-mock', 'iptv-fixtures'];
const CRATES = join(ROOT, 'crates');
const shippedCrates = () =>
  readdirSync(CRATES, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !TEST_CRATES.includes(e.name))
    .map((e) => e.name);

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

/** The web code, the shipped crates' Rust (test code cut), JSON config and HTML/JS, index.html, public/*.js and src/ stylesheets. */
function repoLiterals(): Literal[] {
  const crates = shippedCrates().map((name) => join(CRATES, name));
  const crateSources = crates
    .map((dir) => join(dir, 'src'))
    .filter((dir) => existsSync(dir))
    .flatMap((dir) => walk(dir, (name) => /\.(rs|html|js)$/.test(name)));
  const rust = crateSources.filter((f) => f.endsWith('.rs')).map((full) => rustScan(rel(full), readFileSync(full, 'utf8')));
  const testModules = new Set(rust.flatMap((r) => r.testModules));
  const scripts = [...walk(join(ROOT, 'public'), (name) => name.endsWith('.js')), ...crateSources.filter((f) => f.endsWith('.js'))];
  const pages = [join(ROOT, 'index.html'), ...walk(join(ROOT, 'src'), (name) => name.endsWith('.css')), ...crateSources.filter((f) => f.endsWith('.html'))];
  return [
    ...webLiterals(),
    ...rust.flatMap((r) => r.literals).filter((l) => !testModules.has(l.file)),
    ...crates.flatMap(crateConfigs).flatMap((full) => jsonLiterals(rel(full), readFileSync(full, 'utf8'))),
    ...scripts.flatMap((full) => tsLiterals(rel(full), readFileSync(full, 'utf8'))),
    ...pages.flatMap((full) => textLines(rel(full), readFileSync(full, 'utf8'))),
  ];
}

const brief = (findings: readonly Finding[]) => findings.map((f) => `${f.file}:${f.line} ${f.host}`);

/** The outbound scan reads every source file of the repository: seconds, more on a busy machine. */
const SCAN_TIMEOUT_MS = 60_000;

afterEach(cleanup);

describe('outbound hosts', () => {
  it('names no internet host beyond TMDB, the nocookie YouTube player, ESPN (browser only) and GitHub', () => {
    const literals = repoLiterals();
    expect(outboundViolations(literals)).toEqual([]);
    // Each one-file exception still matches, so a fixed file drops off the list.
    expect(NAMED_NOT_FETCHED.filter((n) => !literals.some((l) => l.file === n.file && hostsIn(l.text, l.whole).includes(n.host)))).toEqual([]);
  }, SCAN_TIMEOUT_MS);

  it('skips only crates that no shipped crate depends on outside dev-dependencies', () => {
    const pulled = shippedCrates().flatMap((name) => shippedDependencies(readFileSync(join(CRATES, name, 'Cargo.toml'), 'utf8')).filter((d) => TEST_CRATES.includes(d)).map((d) => `${name} -> ${d}`));
    expect(pulled).toEqual([]);
    expect(shippedDependencies('[dependencies]\nserde = "1"\n[dev-dependencies]\niptv-mock = { workspace = true }\n[target.\'cfg(unix)\'.dependencies]\niptv-fixtures = "0"\n[dependencies.iptv-mock]\npath = "x"\n')).toEqual(['serde', 'iptv-fixtures', 'iptv-mock']);
  });

  it('the scan catches telemetry hosts in every file kind, with or without a scheme, and skips what is not outbound', () => {
    const web = tsLiterals(
      'src/lib/title.tsx',
      [
        '// https://comment.sentry.io is a comment',
        "const DSN = 'https://abc@o1.ingest.sentry.io/42';",
        "const SENTRY_HOST = 'o1.ingest.sentry.io'; fetch(`https://${SENTRY_HOST}/api/${id}/envelope/`);",
        "const p = 'plausible.io/api/event'; const a = <a href={`https://${sub}.ingest.sentry.io/api`}>x</a>;",
        "const ok = ['http://127.0.0.1:7180/x', 'http://192.168.1.5', 'https://tv.example.com', 'http://tauri.localhost', 'http://host:port', `http://${h}:8080/`, `https://${region}.analytics.example.org/x`];",
        "const names = ['app.info', 'tmdb.tv', 'favorites.list', 'index.html', 'lib.rs', 'VLC.app', 'MLB.TV', 'org.w3.clearkey', 'a//b.com', '// see x.com'];",
      ].join('\n'),
    );
    const script = tsLiterals('public/boot.js', "// https://developer.mozilla.org/docs\nnavigator.sendBeacon('https://stats.tsrust.dev/e');");
    const rust = rustScan(
      'crates/iptv-core/src/fake.rs',
      [
        '// "https://comment.sentry.io"',
        'const DSN: &str = r#"https://key@o1.ingest.sentry.io/1"#;',
        'const ESPN: &str = "https://site.api.espn.com/apis";',
        "fn f<'a>(s: &'a str) -> char { '{' }",
        'const H: &str = "o1.ingest.sentry.io"; const API: &str = "https://api.themoviedb.org/3";',
        '#[cfg(test)]',
        'mod tests {',
        '    const T: &str = "https://telemetry.io/{}"; fn g() { let _ = "}"; }',
        '}',
        'const AFTER: &str = "https://after.sentry.io";',
      ].join('\n'),
    );
    const css = textLines('src/styles/fonts.css', "/* https://fonts.googleapis.com is not loaded */\n@import url('https://fonts.googleapis.com/css2?family=Inter');\n@font-face { src: url(//fonts.gstatic.com/s/inter.woff2); }");
    const conf = jsonLiterals('crates/iptv-tauri/tauri.conf.json', JSON.stringify({ $schema: 'https://schema.tauri.app/config/2', plugins: { updater: { endpoints: ['https://updates.tsrust.app/latest.json'] } } }, null, 2));
    expect(brief(outboundViolations([...web, ...script, ...rust.literals, ...css, ...conf]))).toEqual([
      'src/lib/title.tsx:2 o1.ingest.sentry.io',
      'src/lib/title.tsx:3 o1.ingest.sentry.io',
      'src/lib/title.tsx:4 plausible.io',
      'src/lib/title.tsx:4 ingest.sentry.io',
      'public/boot.js:2 stats.tsrust.dev',
      'crates/iptv-core/src/fake.rs:2 o1.ingest.sentry.io',
      'crates/iptv-core/src/fake.rs:3 site.api.espn.com',
      'crates/iptv-core/src/fake.rs:5 o1.ingest.sentry.io',
      'crates/iptv-core/src/fake.rs:10 after.sentry.io',
      'src/styles/fonts.css:2 fonts.googleapis.com',
      'src/styles/fonts.css:3 fonts.gstatic.com',
      'crates/iptv-tauri/tauri.conf.json:6 updates.tsrust.app',
    ]);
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
