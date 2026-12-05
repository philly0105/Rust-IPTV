// @vitest-environment node
/**
 * Desktop (Tauri) config and shell code that other parts of the app depend on without any
 * compile-time link, so breaking them fails silently at run time.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const TAURI_DIR = join(ROOT, 'crates', 'iptv-tauri');
/** A file with line endings normalised to `\n`. */
const read = (path: string): string => readFileSync(path, 'utf8').replace(/\r\n?/g, '\n');
const json = <T>(path: string): T => JSON.parse(read(path)) as T;

interface MacBundle {
  hardenedRuntime?: boolean;
  entitlements?: string;
}
type CspSetting = string | Record<string, string | string[]> | null;
interface TauriConf {
  identifier?: string;
  app?: { security?: { csp?: CspSetting } };
  bundle?: { macOS?: MacBundle };
}

// ---- Tauri config overlays -------------------------------------------------------------------

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** RFC 7396 merge patch, which is how Tauri lays tauri.<platform>.conf.json and --config files over tauri.conf.json. */
function mergePatch(base: unknown, patch: unknown): unknown {
  if (!isObject(patch)) return patch;
  const out: Record<string, unknown> = isObject(base) ? { ...base } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete out[key];
    else out[key] = mergePatch(out[key], value);
  }
  return out;
}

/** tauri.conf.json, and each tauri.*.conf.json in the crate merged over it, by file name. */
function tauriBuilds(): Record<string, TauriConf> {
  const base = json<TauriConf>(join(TAURI_DIR, 'tauri.conf.json'));
  const builds: Record<string, TauriConf> = { 'tauri.conf.json': base };
  for (const f of readdirSync(TAURI_DIR)) {
    if (/^tauri\.[\w-]+\.conf\.json$/i.test(f)) builds[f] = mergePatch(base, json(join(TAURI_DIR, f))) as TauriConf;
  }
  return builds;
}

const IDENTIFIER = 'com.philly.tsrustiptv';

describe('Tauri config overlays', () => {
  it('an overlay that changes the identifier, a CSP directive or the hardened runtime shows in the merged config', () => {
    const base = { identifier: IDENTIFIER, app: { security: { csp: { 'worker-src': "'self' blob:", 'img-src': 'https:' } } }, bundle: { macOS: { hardenedRuntime: false } } };
    const overlay = { identifier: `${IDENTIFIER}.mac`, app: { security: { csp: { 'worker-src': "'self'" } } }, bundle: { macOS: { hardenedRuntime: null } } };
    expect(mergePatch(base, overlay)).toEqual({
      identifier: `${IDENTIFIER}.mac`,
      app: { security: { csp: { 'worker-src': "'self'", 'img-src': 'https:' } } },
      bundle: { macOS: {} },
    });
  });
});

// ---- macOS hardened runtime ------------------------------------------------------------------

/**
 * Embedded mpv loads Homebrew's libmpv, which the hardened runtime (on unless `hardenedRuntime` is
 * false) refuses unless the entitlements plist sets com.apple.security.cs.disable-library-validation.
 * `readFile` gets the plist path as written in the config and returns undefined for a missing file.
 */
function macHardeningProblems(mac: MacBundle | undefined, readFile: (path: string) => string | undefined): string[] {
  if (mac?.hardenedRuntime === false) return [];
  if (!mac?.entitlements) return ['the hardened runtime is on but bundle.macOS.entitlements is not set'];
  const plist = readFile(mac.entitlements);
  if (plist === undefined) return [`the entitlements file ${mac.entitlements} does not exist`];
  const body = plist.replace(/<!--[\s\S]*?-->/g, '');
  if (!/<key>\s*com\.apple\.security\.cs\.disable-library-validation\s*<\/key>\s*<true\s*\/>/.test(body)) {
    return [`${mac.entitlements} does not set com.apple.security.cs.disable-library-validation to true`];
  }
  return [];
}

describe('macOS hardened runtime keeps embedded mpv working', () => {
  it('flags the hardened runtime without the library-validation entitlement', () => {
    const files: Record<string, string> = {
      'ok.plist': '<plist><dict><key>com.apple.security.cs.disable-library-validation</key><true/></dict></plist>',
      'bare.plist': '<plist><dict></dict></plist>',
    };
    const fake = (path: string): string | undefined => files[path];
    expect(macHardeningProblems({}, fake), 'Tauri turns the hardened runtime on by default').toHaveLength(1);
    expect(macHardeningProblems({ hardenedRuntime: true, entitlements: 'missing.plist' }, fake)).toHaveLength(1);
    expect(macHardeningProblems({ hardenedRuntime: true, entitlements: 'bare.plist' }, fake)).toHaveLength(1);
    expect(macHardeningProblems({ hardenedRuntime: true, entitlements: 'ok.plist' }, fake)).toEqual([]);
    expect(macHardeningProblems({ hardenedRuntime: false }, fake)).toEqual([]);
  });

  it('the macOS build either keeps the hardened runtime off or allows unsigned libraries', () => {
    const builds = tauriBuilds();
    const mac = (builds['tauri.macos.conf.json'] ?? builds['tauri.conf.json'])?.bundle?.macOS;
    const readFile = (path: string): string | undefined => (existsSync(join(TAURI_DIR, path)) ? read(join(TAURI_DIR, path)) : undefined);
    expect(macHardeningProblems(mac, readFile), "embedded mpv loads Homebrew's libmpv, which the hardened runtime refuses without this entitlement").toEqual([]);
  });
});

// ---- Bundle identifier -----------------------------------------------------------------------

describe('bundle identifier', () => {
  it('every build keeps com.philly.tsrustiptv', () => {
    const wrong = Object.entries(tauriBuilds())
      .filter(([, conf]) => conf.identifier !== IDENTIFIER)
      .map(([file, conf]) => `${file} gives identifier ${JSON.stringify(conf.identifier)}`);
    expect(
      wrong,
      "the identifier names the per-user data folder and the single-instance mutex: changing it moves every user's data folder",
    ).toEqual([]);
  });
});

// ---- Window capability -----------------------------------------------------------------------

describe('main window capability', () => {
  it('allows setting the window theme', () => {
    const capability = json<{ windows?: string[]; permissions?: unknown[] }>(join(TAURI_DIR, 'capabilities', 'default.json'));
    expect(capability.windows).toContain('main');
    expect(
      capability.permissions,
      'syncWindowTheme calls setTheme and ignores a refusal, so without this permission the title bar just stays in the wrong theme',
    ).toContain('core:window:allow-set-theme');
  });
});

// ---- Content security policies ---------------------------------------------------------------

/** Sources each directive must list: hls.js and mpegts.js workers, Sports' ESPN scoreboard and team logos. */
const CSP_NEEDS: Readonly<Record<string, readonly string[]>> = {
  'worker-src': ["'self'", 'blob:'],
  'connect-src': ['https:'],
  'img-src': ['https:'],
};
const CSP_WHY = 'without these sources the hls.js and mpegts.js workers do not start, and Sports loses the ESPN scoreboard and team logos';

/** Sources from CSP_NEEDS a policy does not list, as `directive source`; the first of a repeated directive wins, as in browsers. */
function cspGaps(policy: string): string[] {
  const csp = new Map<string, string[]>();
  for (const part of policy.toLowerCase().split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name && !csp.has(name)) csp.set(name, sources);
  }
  return Object.entries(CSP_NEEDS).flatMap(([directive, needed]) =>
    needed.filter((source) => !csp.get(directive)?.includes(source)).map((source) => `${directive} ${source}`),
  );
}

/** app.security.csp as one policy string (Tauri takes a string or a directive object). */
function tauriCsp(setting: CspSetting | undefined): string {
  if (setting == null || typeof setting === 'string') return setting ?? '';
  return Object.entries(setting)
    .map(([name, sources]) => `${name} ${Array.isArray(sources) ? sources.join(' ') : sources}`)
    .join('; ');
}

/** The `SITE_CSP` string constant of a Rust file, or undefined when it is not one plain literal. */
function siteCsp(rust: string): string | undefined {
  const literal = /\bSITE_CSP\s*:\s*&(?:'static\s+)?str\s*=\s*"((?:[^"\\]|\\[\s\S])*)"\s*;/.exec(rust)?.[1];
  return literal?.replace(/\\\n\s*/g, '').replace(/\\(["\\])/g, '$1');
}

describe('content security policies let players and Sports work', () => {
  it('flags a policy without the worker, scoreboard or logo sources', () => {
    expect(cspGaps("default-src 'self'; worker-src 'self'; connect-src 'self' https:; img-src 'self' data:")).toEqual(['worker-src blob:', 'img-src https:']);
    expect(cspGaps("worker-src 'self' blob:; connect-src https:; img-src HTTPS:")).toEqual([]);
    expect(tauriCsp({ 'worker-src': ["'self'", 'blob:'], 'img-src': 'https:' })).toBe("worker-src 'self' blob:; img-src https:");
    expect(siteCsp('pub const SITE_CSP: &str = "default-src \'self\'; \\\n    img-src https:";')).toBe("default-src 'self'; img-src https:");
  });

  it('the desktop CSP of every build', () => {
    const gaps = Object.entries(tauriBuilds()).flatMap(([file, conf]) => cspGaps(tauriCsp(conf.app?.security?.csp)).map((gap) => `${file}: ${gap}`));
    expect(gaps, CSP_WHY).toEqual([]);
  });

  it("the server's SITE_CSP in iptv-server", () => {
    const policy = siteCsp(read(join(ROOT, 'crates', 'iptv-server', 'src', 'guard.rs')));
    expect(policy, 'SITE_CSP in crates/iptv-server/src/guard.rs is no longer one string literal; update siteCsp() here').toBeDefined();
    expect(cspGaps(policy ?? ''), CSP_WHY).toEqual([]);
  });
});

// ---- Rust source scans -----------------------------------------------------------------------

const RUST_NON_CODE =
  /\/\/[^\n]*|\/\*[\s\S]*?\*\/|(?<!\w)[bc]?r(#*)"[\s\S]*?"\1|(?<!\w)[bc]?"(?:[^"\\]|\\[\s\S])*"|(?<!\w)b?'(?:[^'\\\n]|\\(?:u\{[0-9a-fA-F]{1,6}\}|x[0-9a-fA-F]{2}|[^\n]))'/g;
const blank = (s: string): string => s.replace(/[^\n]/g, ' ');
/** Rust source with comments and string/char literals blanked; offsets and line breaks stay. */
const rustCode = (src: string): string => src.replace(RUST_NON_CODE, blank);

/** Offset just past the bracket that closes the `{` or `(` at `open` in blanked code, or -1. */
function closing(code: string, open: number): number {
  const [o, c] = code[open] === '(' ? ['(', ')'] : ['{', '}'];
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === o) depth++;
    else if (code[i] === c && --depth === 0) return i + 1;
  }
  return -1;
}

// Exit cleanup cancels running imports before any write (a catalog save holds the write lock),
// stops recordings, checkpoints the WAL, and marks the shutdown clean last.
const SHUTDOWN_ORDER = ['cancel_all_imports', 'recording::shutdown', 'checkpoint_wal', 'note_clean_shutdown'] as const;
/** Calls allowed before cancel_all_imports (last path segment): the state lookup and the deadline setup. */
const SHUTDOWN_SETUP_CALLS = new Set(['try_state', 'clone', 'now', 'saturating_duration_since']);
const TRACING_MACRO = /^(?:tracing::)?(?:trace|debug|info|warn|error)!\($/;
const RUST_KEYWORDS = new Set(['if', 'while', 'match', 'return', 'for', 'in', 'let']);

/** Function, method and macro calls in blanked Rust code, as `path(` or `path!(`; `Some(x)`-style constructors are left out. */
function rustCalls(code: string): string[] {
  const calls: string[] = [];
  for (const m of code.matchAll(/(?<![\w:])((?:\w+::)*\w+)(?:\s*::\s*<[^(){};]*>)?\s*(?:(!)\s*[([{]|\()/g)) {
    const path = m[1] ?? '';
    const last = path.slice(path.lastIndexOf(':') + 1);
    if (RUST_KEYWORDS.has(last) || (!m[2] && /^[A-Z]/.test(last))) continue;
    calls.push(m[2] ? `${path}!(` : `${path}(`);
  }
  return calls;
}

/** How `fn shutdown` breaks SHUTDOWN_ORDER, including work before cancel_all_imports or after note_clean_shutdown. */
function shutdownOrderProblems(src: string): string[] {
  const code = rustCode(src);
  const fn = /\bfn\s+shutdown\s*[(<]/.exec(code);
  const open = fn ? code.indexOf('{', fn.index) : -1;
  const end = open < 0 ? -1 : closing(code, open);
  if (end < 0) return ['fn shutdown not found'];
  const body = code.slice(open, end);
  const calls = SHUTDOWN_ORDER.map((step) => [...body.matchAll(new RegExp(`\\b${step}\\s*\\(`, 'g'))].map((m) => m.index));
  const problems = SHUTDOWN_ORDER.filter((_, i) => calls[i]?.length === 0).map((step) => `fn shutdown no longer calls ${step}`);
  for (let i = 1; i < SHUTDOWN_ORDER.length; i++) {
    const [before, after] = [calls[i - 1] ?? [], calls[i] ?? []];
    if (before.length && after.length && Math.max(...before) > Math.min(...after)) problems.push(`${SHUTDOWN_ORDER[i - 1]} must run before ${SHUTDOWN_ORDER[i]}`);
  }
  const firstCancel = calls[0]?.[0];
  for (const call of firstCancel === undefined ? [] : rustCalls(body.slice(0, firstCancel))) {
    const name = call.replace(/\($/, '');
    if (!(TRACING_MACRO.test(call) || SHUTDOWN_SETUP_CALLS.has(name.slice(name.lastIndexOf(':') + 1)))) problems.push(`${call} runs before cancel_all_imports`);
  }
  const firstNote = calls[3]?.[0];
  const noteEnd = firstNote === undefined ? -1 : closing(body, body.indexOf('(', firstNote));
  for (const call of noteEnd < 0 ? [] : rustCalls(body.slice(noteEnd))) {
    if (!TRACING_MACRO.test(call)) problems.push(`${call} runs after note_clean_shutdown`);
  }
  return problems;
}

describe('exit cleanup order', () => {
  it('flags steps out of order, work before the imports are cancelled and work after the exit is marked clean', () => {
    const shutdown = (...lines: string[]): string => ['fn shutdown(app: &AppHandle) {', ...lines, '}', 'fn other() { note_clean_shutdown(p); }'].join('\n');
    const setup = [
      '    let Some(state) = app.try_state::<Arc<AppState>>() else { return; };',
      '    let state = Arc::clone(&state);',
      '    let deadline = std::time::Instant::now() + SHUTDOWN_BUDGET;',
      '    let left = || deadline.saturating_duration_since(std::time::Instant::now());',
      '    tracing::debug!("note_clean_shutdown("); // checkpoint_wal( in a comment',
    ];
    const [cancel, record, checkpoint, note] = [
      '    let n = iptv_core::sources::cancel_all_imports(&state);\n    if !(n == 0) { tracing::info!(n, "imports cancelled"); }',
      '    block_on(async { timeout(left(), iptv_core::recording::shutdown(&state)).await });',
      '    checkpoint_wal(&state, left());',
      '    iptv_core::db::note_clean_shutdown(&state.db_path());\n    tracing::info!("shutdown complete");',
    ];
    expect(shutdownOrderProblems(shutdown(...setup, cancel, record, checkpoint, note))).toEqual([]);
    const write = '    if let Ok(conn) = state.db.get() { iptv_core::downloads::store::save_queue_order(&conn, &[]); }';
    expect(shutdownOrderProblems(shutdown(...setup, write, cancel, record, checkpoint, note, write))).toEqual([
      'get( runs before cancel_all_imports',
      'iptv_core::downloads::store::save_queue_order( runs before cancel_all_imports',
      'get( runs after note_clean_shutdown',
      'iptv_core::downloads::store::save_queue_order( runs after note_clean_shutdown',
    ]);
    expect(shutdownOrderProblems(shutdown(cancel, checkpoint, record, note))).toEqual(['recording::shutdown must run before checkpoint_wal']);
    expect(shutdownOrderProblems(shutdown(cancel, record))).toEqual(['fn shutdown no longer calls checkpoint_wal', 'fn shutdown no longer calls note_clean_shutdown']);
  });

  it('desktop shutdown cancels imports, stops recordings, checkpoints the WAL, then marks the exit clean', () => {
    expect(
      shutdownOrderProblems(read(join(TAURI_DIR, 'src', 'lib.rs'))),
      'a running import holds the write lock, so it is cancelled before any write; the clean-shutdown mark comes after the last write',
    ).toEqual([]);
  });
});

// The loopback media proxy has only a per-launch token for access control, so its listeners bind
// to 127.0.0.1 only.
const LOOPBACK_ARG = /^(?:\(\s*(?:"127\.0\.0\.1"|(?:std::net::)?Ipv4Addr::LOCALHOST)\s*,[^()]*\)|"127\.0\.0\.1:\d+")$/;
const ANY_ADDRESS = /(?<![\d.])0\.0\.0\.0(?![\d.])|\bUNSPECIFIED\b|\[::\]/g;

/**
 * Arguments of every `bind(` and `try_bind(` call outside `#[cfg(test)] mod` blocks, as a path, an
 * alias or a method (TcpListener, TcpSocket, socket2), and the problems: non-loopback arguments,
 * and "any" addresses (0.0.0.0, UNSPECIFIED, [::]) written anywhere in that code.
 */
function listenerBinds(src: string): { binds: string[]; problems: string[] } {
  const blanked = rustCode(src);
  const tests = [...blanked.matchAll(/#\[cfg\(test\)\]\s*mod\s+\w+\s*\{/g)].map((m) => [m.index, closing(blanked, m.index + m[0].length - 1)] as const);
  const withoutTests = (s: string): string => tests.reduce((acc, [a, b]) => (b < 0 ? acc : acc.slice(0, a) + blank(acc.slice(a, b)) + acc.slice(b)), s);
  const code = withoutTests(blanked);
  // Comments blanked but string literals kept, so an address in a string still shows.
  const literals = withoutTests(src.replace(RUST_NON_CODE, (m) => (m.startsWith('//') || m.startsWith('/*') ? blank(m) : m)));
  const binds = [...code.matchAll(/(?<!\w)(?<!\bfn\s+)(?:try_)?bind\s*\(/g)].map((m) => {
    const open = m.index + m[0].length - 1;
    const end = closing(code, open);
    return src.slice(open + 1, end < 0 ? undefined : end - 1).replace(/\s+/g, ' ').trim();
  });
  const anyAddresses = [...literals.matchAll(ANY_ADDRESS)].map((m) => `line ${literals.slice(0, m.index).split('\n').length} uses ${m[0]}`);
  return { binds, problems: [...binds.filter((arg) => !LOOPBACK_ARG.test(arg)), ...anyAddresses] };
}

describe('loopback proxy listeners', () => {
  it('flags binds beyond 127.0.0.1 and "any" addresses outside test modules', () => {
    const src = [
      'use std::net::TcpListener as L;',
      'fn bind(port: u16) -> L { L::bind(("127.0.0.1", port)).unwrap() }',
      'fn a() { tokio::net::TcpListener::bind("127.0.0.1:0"); std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)); }',
      'fn b() { tokio::net::TcpListener::bind("0.0.0.0:0") }',
      'fn c(s: tokio::net::TcpSocket, addr: SocketAddr) { s.bind(addr); hyper::Server::try_bind(&addr); }',
      'fn d() { let any = std::net::Ipv6Addr::UNSPECIFIED; let v6 = "[::]:0"; let lan = "10.0.0.0/8"; } // 0.0.0.0 in a comment',
      '#[cfg(test)]',
      'mod tests {',
      '    fn t() { TcpListener::bind("0.0.0.0:0") }',
      '}',
    ].join('\n');
    expect(listenerBinds(src)).toEqual({
      binds: ['("127.0.0.1", port)', '"127.0.0.1:0"', '(Ipv4Addr::LOCALHOST, 0)', '"0.0.0.0:0"', 'addr', '&addr'],
      problems: ['"0.0.0.0:0"', 'addr', '&addr', 'line 4 uses 0.0.0.0', 'line 6 uses UNSPECIFIED', 'line 6 uses [::]'],
    });
  });

  it('the desktop proxy binds only to 127.0.0.1', () => {
    const { binds, problems } = listenerBinds(read(join(TAURI_DIR, 'src', 'proxy.rs')));
    expect(binds.length, 'no bind( call left in proxy.rs; point this check at the new listener').toBeGreaterThan(0);
    expect(problems, 'the proxy has only a per-launch token for access control, so it must stay on loopback').toEqual([]);
  });
});
