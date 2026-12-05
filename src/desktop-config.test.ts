// @vitest-environment node
/**
 * Desktop (Tauri) config and shell code that the rest of the app silently depends on.
 *
 * - macOS: with the hardened runtime on, the app may load only libraries signed by the same team,
 *   so embedded mpv could not load Homebrew's libmpv unless the entitlements turn library
 *   validation off.
 * - The bundle identifier names the per-user data folder and the single-instance mutex; changing
 *   it moves every user's data out from under the app.
 * - The main window may set its theme: syncWindowTheme swallows a refused call, so a dropped
 *   permission would only show up as a title bar in the wrong colours.
 * - Both content security policies (desktop and server) let the players start their workers
 *   (hls.js from the app's own origin, mpegts.js from a blob: URL) and let Sports fetch ESPN's
 *   scoreboard and team logos over https.
 * - Exit cleanup cancels running imports before any write (a catalog save holds the write lock),
 *   stops recordings, checkpoints the WAL, and only then marks the shutdown clean.
 * - The loopback media proxy carries a per-launch token but no other access control, so its
 *   listeners bind to 127.0.0.1 only.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const TAURI_DIR = join(ROOT, 'crates', 'iptv-tauri');
/** A file with line endings normalised to `\n`. */
const read = (path: string): string => readFileSync(path, 'utf8').replace(/\r\n?/g, '\n');

interface MacBundle {
  hardenedRuntime?: boolean;
  entitlements?: string | null;
}
type CspSetting = string | Record<string, string | string[]> | null;
interface TauriConf {
  identifier?: string;
  app?: { security?: { csp?: CspSetting } };
  bundle?: { macOS?: MacBundle };
}
const json = <T>(path: string): T => JSON.parse(read(path)) as T;

// ---- macOS hardened runtime ------------------------------------------------------------------

/**
 * Why a macOS bundle config would stop embedded mpv from loading Homebrew's libmpv. Tauri turns
 * the hardened runtime on unless `hardenedRuntime` is false; then the entitlements plist must
 * set com.apple.security.cs.disable-library-validation. `readFile` gets the path as written in
 * the config (relative to the crate) and returns undefined for a missing file.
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
  const entitled = '<plist><dict><key>com.apple.security.cs.disable-library-validation</key><true/></dict></plist>';
  const files: Record<string, string> = { 'ok.plist': entitled, 'bare.plist': '<plist><dict></dict></plist>' };
  const fake = (path: string): string | undefined => files[path];

  it('flags the hardened runtime without the library-validation entitlement', () => {
    expect(macHardeningProblems({ hardenedRuntime: true }, fake)).toHaveLength(1);
    expect(macHardeningProblems({}, fake), 'Tauri turns the hardened runtime on by default').toHaveLength(1);
    expect(macHardeningProblems({ hardenedRuntime: true, entitlements: 'missing.plist' }, fake)).toHaveLength(1);
    expect(macHardeningProblems({ hardenedRuntime: true, entitlements: 'bare.plist' }, fake)).toHaveLength(1);
    expect(macHardeningProblems({ hardenedRuntime: true, entitlements: 'ok.plist' }, fake)).toEqual([]);
    expect(macHardeningProblems({ hardenedRuntime: false }, fake)).toEqual([]);
  });

  it('tauri.macos.conf.json either keeps the hardened runtime off or allows unsigned libraries', () => {
    const base = json<TauriConf>(join(TAURI_DIR, 'tauri.conf.json')).bundle?.macOS;
    const mac = json<TauriConf>(join(TAURI_DIR, 'tauri.macos.conf.json')).bundle?.macOS;
    const readFile = (path: string): string | undefined => (existsSync(join(TAURI_DIR, path)) ? read(join(TAURI_DIR, path)) : undefined);
    expect(macHardeningProblems({ ...base, ...mac }, readFile), "embedded mpv loads Homebrew's libmpv, which the hardened runtime refuses without this entitlement").toEqual([]);
  });
});

// ---- Bundle identifier -----------------------------------------------------------------------

const IDENTIFIER = 'com.philly.tsrustiptv';

/**
 * Tauri config files (file name -> parsed JSON) that would give the app another identifier:
 * tauri.conf.json must set IDENTIFIER, and the files merged over it (tauri.<platform>.conf.json,
 * or one passed with --config) may only repeat it.
 */
function identifierProblems(configs: Readonly<Record<string, TauriConf>>): string[] {
  return Object.entries(configs).flatMap(([file, conf]) => {
    const ok = conf.identifier === IDENTIFIER || (file !== 'tauri.conf.json' && conf.identifier === undefined);
    return ok ? [] : [`${file} sets identifier ${JSON.stringify(conf.identifier)}`];
  });
}

describe('bundle identifier', () => {
  it('flags a base or overlay config that changes the identifier', () => {
    expect(identifierProblems({ 'tauri.conf.json': { identifier: IDENTIFIER }, 'tauri.macos.conf.json': { identifier: `${IDENTIFIER}.mac` } })).toEqual([
      'tauri.macos.conf.json sets identifier "com.philly.tsrustiptv.mac"',
    ]);
    expect(identifierProblems({ 'tauri.conf.json': {} })).toEqual(['tauri.conf.json sets identifier undefined']);
    expect(identifierProblems({ 'tauri.conf.json': { identifier: IDENTIFIER }, 'tauri.mpv.conf.json': {}, 'tauri.windows.conf.json': { identifier: IDENTIFIER } })).toEqual([]);
  });

  it('stays com.philly.tsrustiptv in tauri.conf.json and every config merged over it', () => {
    const files = readdirSync(TAURI_DIR).filter((f) => /^tauri(\.[\w-]+)?\.conf\.json$/i.test(f));
    expect(files).toContain('tauri.conf.json');
    const configs = Object.fromEntries(files.map((f) => [f, json<TauriConf>(join(TAURI_DIR, f))]));
    expect(
      identifierProblems(configs),
      'the identifier names the per-user data folder and the single-instance mutex: changing it moves every ' +
        "user's data folder, so an update would start empty and run beside the old version",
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

/** Sources each directive must list: player workers, and Sports' ESPN scoreboard and team logos. */
const CSP_NEEDS: Readonly<Record<string, readonly string[]>> = {
  'worker-src': ["'self'", 'blob:'],
  'connect-src': ['https:'],
  'img-src': ['https:'],
};
const CSP_WHY = 'without these sources the hls.js and mpegts.js workers do not start, and Sports loses the ESPN scoreboard and team logos';

/** Directive name -> source list; the first of a repeated directive wins, as in browsers. */
function parseCsp(policy: string): Map<string, string[]> {
  const directives = new Map<string, string[]>();
  for (const part of policy.split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name && !directives.has(name.toLowerCase())) directives.set(name.toLowerCase(), sources.map((s) => s.toLowerCase()));
  }
  return directives;
}

/** Sources from CSP_NEEDS that a policy does not list explicitly, as `directive source`. */
function cspGaps(policy: string): string[] {
  const csp = parseCsp(policy);
  return Object.entries(CSP_NEEDS).flatMap(([directive, needed]) =>
    needed.filter((source) => !csp.get(directive)?.includes(source)).map((source) => `${directive} ${source}`),
  );
}

/** tauri.conf.json app.security.csp as one policy string (Tauri takes a string or a directive object). */
function tauriCsp(setting: CspSetting | undefined): string {
  if (setting == null) return '';
  if (typeof setting === 'string') return setting;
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

  it('the desktop CSP in tauri.conf.json', () => {
    const policy = tauriCsp(json<TauriConf>(join(TAURI_DIR, 'tauri.conf.json')).app?.security?.csp);
    expect(policy, 'tauri.conf.json has no app.security.csp').not.toBe('');
    expect(cspGaps(policy), CSP_WHY).toEqual([]);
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

/** Rust source with comments and string/char literals blanked out; same length and line breaks, so offsets still index the source. */
const rustCode = (src: string): string => src.replace(RUST_NON_CODE, (m) => m.replace(/[^\n]/g, ' '));

/** Offset just past the bracket that closes the one at `open` (`{` or `(`) in blanked code, or -1. */
function closing(code: string, open: number): number {
  const [o, c] = code[open] === '(' ? ['(', ')'] : ['{', '}'];
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === o) depth++;
    else if (code[i] === c && --depth === 0) return i + 1;
  }
  return -1;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The order exit cleanup must keep inside `fn shutdown`, each step a call. */
const SHUTDOWN_ORDER = ['cancel_all_imports', 'recording::shutdown', 'checkpoint_wal', 'note_clean_shutdown'] as const;

/** Calls that may come before cancel_all_imports (last path segment): the state lookup and the deadline setup. */
const SHUTDOWN_SETUP_CALLS = new Set(['try_state', 'clone', 'now', 'saturating_duration_since']);
const TRACING_MACRO = /^(?:tracing::)?(?:trace|debug|info|warn|error)$/;
const RUST_KEYWORDS = new Set(['if', 'while', 'match', 'return', 'for', 'in', 'loop', 'let', 'else', 'move', 'as', 'break', 'fn', 'impl', 'dyn', 'mut', 'ref']);

/**
 * Function, method and macro calls in blanked Rust code, as `path(` or `path!(`. Tuple-struct and
 * enum-variant constructors and patterns (`Some(x)`, `Ok(v)`) are not calls and are left out.
 */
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

/**
 * How `fn shutdown` in a Rust file breaks SHUTDOWN_ORDER: missing steps, a call after one that must
 * follow it, work before cancel_all_imports other than the setup, or anything but logging after
 * note_clean_shutdown.
 */
function shutdownOrderProblems(src: string): string[] {
  const code = rustCode(src);
  const fn = /\bfn\s+shutdown\s*[(<]/.exec(code);
  const open = fn ? code.indexOf('{', fn.index) : -1;
  const end = open < 0 ? -1 : closing(code, open);
  if (end < 0) return ['fn shutdown not found'];
  const body = code.slice(open, end);
  const calls = SHUTDOWN_ORDER.map((step) => [...body.matchAll(new RegExp(`\\b${escapeRe(step)}\\s*\\(`, 'g'))].map((m) => m.index));
  const problems = SHUTDOWN_ORDER.filter((_, i) => calls[i]?.length === 0).map((step) => `fn shutdown no longer calls ${step}`);
  for (let i = 1; i < SHUTDOWN_ORDER.length; i++) {
    const before = calls[i - 1] ?? [];
    const after = calls[i] ?? [];
    if (before.length && after.length && Math.max(...before) > Math.min(...after)) {
      problems.push(`${SHUTDOWN_ORDER[i - 1]} must run before ${SHUTDOWN_ORDER[i]}`);
    }
  }
  const firstCancel = calls[0]?.[0];
  if (firstCancel !== undefined) {
    for (const call of rustCalls(body.slice(0, firstCancel))) {
      const name = call.replace(/!?\($/, '');
      const allowed = call.endsWith('!(') ? TRACING_MACRO.test(name) : SHUTDOWN_SETUP_CALLS.has(name.slice(name.lastIndexOf(':') + 1));
      if (!allowed) problems.push(`${call} runs before cancel_all_imports`);
    }
  }
  const firstNote = calls[3]?.[0];
  if (firstNote !== undefined) {
    const noteEnd = closing(body, body.indexOf('(', firstNote));
    for (const call of rustCalls(noteEnd < 0 ? '' : body.slice(noteEnd))) {
      if (!(call.endsWith('!(') && TRACING_MACRO.test(call.slice(0, -2)))) problems.push(`${call} runs after note_clean_shutdown`);
    }
  }
  return problems;
}

/** Addresses that listen beyond loopback when bound: IPv4 and IPv6 "any". */
const ANY_ADDRESS = /0\.0\.0\.0|\bUNSPECIFIED\b|\[::\]/g;

/**
 * Arguments of every `bind(...)` and `try_bind(...)` call outside `#[cfg(test)] mod` blocks, whatever
 * builds the listener (`TcpListener::bind`, an aliased import, `TcpSocket` or socket2's `.bind`), and
 * the problems: binds whose argument is not a literal 127.0.0.1 address, and any "any" address
 * (0.0.0.0, UNSPECIFIED, [::]) written in that code.
 */
function listenerBinds(src: string): { binds: string[]; problems: string[] } {
  const blank = (s: string): string => s.replace(/[^\n]/g, ' ');
  const tests: [number, number][] = [];
  let code = rustCode(src);
  for (const m of code.matchAll(/#\[cfg\(test\)\]\s*mod\s+\w+\s*\{/g)) {
    const end = closing(code, m.index + m[0].length - 1);
    if (end > 0) tests.push([m.index, end]);
  }
  const withoutTests = (s: string): string => tests.reduce((acc, [a, b]) => acc.slice(0, a) + blank(acc.slice(a, b)) + acc.slice(b), s);
  code = withoutTests(code);
  // Comments blanked, string literals kept, so an address in a string still shows.
  const literals = withoutTests(src.replace(RUST_NON_CODE, (m) => (m.startsWith('//') || m.startsWith('/*') ? blank(m) : m)));
  const binds: string[] = [];
  for (const m of code.matchAll(/(?<!\w)(?<!\bfn\s+)(?:try_)?bind\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    const end = closing(code, open);
    binds.push(src.slice(open + 1, end < 0 ? undefined : end - 1).replace(/\s+/g, ' ').trim());
  }
  const loopback = (arg: string): boolean => /^\(\s*"127\.0\.0\.1"\s*,[^()]*\)$/.test(arg) || /^"127\.0\.0\.1:\d+"$/.test(arg);
  const anyAddresses = [...literals.matchAll(ANY_ADDRESS)].map((m) => `line ${literals.slice(0, m.index).split('\n').length} uses ${m[0]}`);
  return { binds, problems: [...binds.filter((arg) => !loopback(arg)), ...anyAddresses] };
}

describe('exit cleanup order', () => {
  it('flags a shutdown that checkpoints before recordings stop or marks itself clean too early', () => {
    const src = [
      'fn shutdown(app: &AppHandle) {',
      '    // note_clean_shutdown( in a comment does not count',
      '    let n = iptv_core::sources::cancel_all_imports(&state);',
      '    checkpoint_wal(&state, left());',
      '    tracing::info!("{}", "recording::shutdown(");',
      '    block_on(iptv_core::recording::shutdown(&state));',
      '    iptv_core::db::note_clean_shutdown(&state.db_path());',
      '    checkpoint_wal(&state, left());',
      '}',
      'fn other() { note_clean_shutdown(p); }',
    ].join('\n');
    expect(shutdownOrderProblems(src)).toEqual([
      'recording::shutdown must run before checkpoint_wal',
      'checkpoint_wal must run before note_clean_shutdown',
      'checkpoint_wal( runs after note_clean_shutdown',
      'left( runs after note_clean_shutdown',
    ]);
    expect(shutdownOrderProblems('fn shutdown() { cancel_all_imports(s); recording::shutdown(s); }')).toEqual([
      'fn shutdown no longer calls checkpoint_wal',
      'fn shutdown no longer calls note_clean_shutdown',
    ]);
  });

  const inOrder = (head: string, tail: string): string =>
    [
      'fn shutdown(app: &AppHandle) {',
      '    let Some(state) = app.try_state::<Arc<AppState>>() else {',
      '        return;',
      '    };',
      '    let state = Arc::clone(&state);',
      '    let deadline = std::time::Instant::now() + SHUTDOWN_BUDGET;',
      '    let left = || deadline.saturating_duration_since(std::time::Instant::now());',
      '    tracing::debug!("exit cleanup");',
      head,
      '    let cancelled = iptv_core::sources::cancel_all_imports(&state);',
      '    if !(cancelled == 0) { tracing::info!(cancelled, "imports cancelled for exit"); }',
      '    let recorded = block_on(async { timeout(left(), iptv_core::recording::shutdown(&state)).await });',
      '    if let Ok(conn) = state.db.get() { save(&conn); }',
      '    checkpoint_wal(&state, left());',
      '    iptv_core::db::note_clean_shutdown(&state.db_path());',
      '    tracing::info!("shutdown complete");',
      tail,
      '}',
    ].join('\n');

  it('flags work before the imports are cancelled or after the exit is marked clean', () => {
    expect(shutdownOrderProblems(inOrder('', ''))).toEqual([]);
    const write = '    if let Ok(conn) = state.db.get() { let _ = iptv_core::downloads::store::save_queue_order(&conn, &[]); }';
    expect(shutdownOrderProblems(inOrder(write, write))).toEqual([
      'get( runs before cancel_all_imports',
      'iptv_core::downloads::store::save_queue_order( runs before cancel_all_imports',
      'get( runs after note_clean_shutdown',
      'iptv_core::downloads::store::save_queue_order( runs after note_clean_shutdown',
    ]);
    expect(shutdownOrderProblems(inOrder('    iptv_core::player::kill_embedded(&state);', '    sqlx::query!("PRAGMA optimize");'))).toEqual([
      'iptv_core::player::kill_embedded( runs before cancel_all_imports',
      'sqlx::query!( runs after note_clean_shutdown',
    ]);
  });

  it('desktop shutdown cancels imports, stops recordings, checkpoints the WAL, then marks the exit clean', () => {
    expect(
      shutdownOrderProblems(read(join(TAURI_DIR, 'src', 'lib.rs'))),
      'a running import holds the write lock, so it is cancelled before any write; the clean-shutdown mark comes after the last write',
    ).toEqual([]);
  });
});

describe('loopback proxy listeners', () => {
  it('flags a listener bound beyond 127.0.0.1 and ignores test modules', () => {
    const src = [
      'fn a() { std::net::TcpListener::bind(("127.0.0.1", 0)) }',
      'fn b() { tokio::net::TcpListener::bind("0.0.0.0:0").await }',
      'fn c(addr: SocketAddr) { TcpListener::bind(addr) }',
      '#[cfg(test)]',
      'mod tests {',
      '    fn t() { TcpListener::bind("0.0.0.0:0") }',
      '}',
    ].join('\n');
    expect(listenerBinds(src)).toEqual({
      binds: ['("127.0.0.1", 0)', '"0.0.0.0:0"', 'addr'],
      problems: ['"0.0.0.0:0"', 'addr', 'line 2 uses 0.0.0.0'],
    });
  });

  it('flags listeners built without TcpListener::bind and "any" addresses held elsewhere', () => {
    const src = [
      'use std::net::TcpListener as L;',
      'fn bind_loopback() -> L { L::bind(("127.0.0.1", 0)).unwrap() }',
      'fn s() -> std::io::Result<tokio::net::TcpListener> {',
      '    let socket = tokio::net::TcpSocket::new_v4()?;',
      '    socket.bind("0.0.0.0:0".parse().unwrap())?;',
      '    socket.listen(16)',
      '}',
      'fn k(s: socket2::Socket, a: socket2::SockAddr) { s.bind(&a).unwrap(); }',
      'fn h() { L::bind(("127.0.0.1", 0)); let any = std::net::Ipv6Addr::UNSPECIFIED; let v6 = "[::]:0"; }',
      'fn n() { hyper::Server::try_bind(&addr); bind_loopback(); } // 0.0.0.0 in a comment',
    ].join('\n');
    expect(listenerBinds(src)).toEqual({
      binds: ['("127.0.0.1", 0)', '"0.0.0.0:0".parse().unwrap()', '&a', '("127.0.0.1", 0)', '&addr'],
      problems: ['"0.0.0.0:0".parse().unwrap()', '&a', '&addr', 'line 5 uses 0.0.0.0', 'line 9 uses UNSPECIFIED', 'line 9 uses [::]'],
    });
  });

  it('the desktop proxy binds only to 127.0.0.1', () => {
    const { binds, problems } = listenerBinds(read(join(TAURI_DIR, 'src', 'proxy.rs')));
    expect(binds.length, 'no bind( call left in proxy.rs; point this check at the new listener').toBeGreaterThan(0);
    expect(problems, 'the proxy has only a per-launch token for access control, so it must stay on loopback').toEqual([]);
  });
});
