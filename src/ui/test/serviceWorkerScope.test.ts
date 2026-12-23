// @vitest-environment node
/**
 * The service worker is a web-build feature: it is registered once, behind both
 * `!('__TAURI_INTERNALS__' in window)` and `import.meta.env.PROD` (the Tauri app runs a production
 * build too), and it leaves /api/* and other origins to the network, where a cached copy of a live
 * answer would be stale or wrong.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const ROOT = join(__dirname, '..', '..', '..');
const SW_SOURCE = readFileSync(join(ROOT, 'public', 'sw.js'), 'utf8');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    if (e.isDirectory()) return e.name === 'test' || e.name === '__tests__' ? [] : sources(full);
    return /\.tsx?$/.test(e.name) && !/\.(test|spec)\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts') ? [full] : [];
  });
}

/** The two guards, whitespace removed. */
const NOT_TAURI = ["!('__TAURI_INTERNALS__'inwindow)", '!("__TAURI_INTERNALS__"inwindow)'];
const PROD = 'import.meta.env.PROD';
/** Identifiers and strings that reach a service worker: navigator.serviceWorker or an alias, workbox-window, vite-plugin-pwa, the worker's URL. */
const SW_NAME = /serviceworker|workbox/i;
const SW_TEXT = /serviceworker|service-worker|workbox|pwa-register|(?:^|\/)sw\.js\b/i;

const squash = (node: ts.Node, file: ts.SourceFile) => node.getText(file).replace(/\s+/g, '');

/** `a && b && c` as [a, b, c]; anything else as itself. */
function conjuncts(node: ts.Expression): ts.Expression[] {
  if (ts.isParenthesizedExpression(node)) return conjuncts(node.expression);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return [...conjuncts(node.left), ...conjuncts(node.right)];
  return [node];
}

/** The conditions that must hold for `node` to run, up to the enclosing function: `if` tests, `&&` left sides and `?:` tests. */
function guards(node: ts.Node, file: ts.SourceFile): string[] {
  const out: string[] = [];
  for (let child = node, parent = node.parent; parent && !ts.isFunctionLike(parent); child = parent, parent = parent.parent) {
    const test =
      ts.isIfStatement(parent) && parent.thenStatement === child ? parent.expression
      : ts.isConditionalExpression(parent) && parent.whenTrue === child ? parent.condition
      : ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && parent.right === child ? parent.left
      : undefined;
    if (test) out.push(...conjuncts(test).map((c) => squash(c, file)));
  }
  return out;
}

/** A file's `serviceWorker.register(...)` calls (their lines) and its service worker mentions that both guards do not cover. */
function workerUse(path: string, text: string): { registers: number[]; unguarded: string[] } {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out = { registers: [] as number[], unguarded: [] as string[] };
  const lineOf = (node: ts.Node) => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && /serviceWorker\W*register\W*$/.test(squash(node.expression, file))) out.registers.push(lineOf(node));
    if ((ts.isIdentifier(node) && SW_NAME.test(node.text)) || ((ts.isStringLiteral(node) || ts.isTemplateLiteralToken(node)) && SW_TEXT.test(node.text))) {
      const g = guards(node, file);
      if (!(g.some((c) => NOT_TAURI.includes(c)) && g.includes(PROD))) out.unguarded.push(`${path}:${lineOf(node)} ${node.getText(file)}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return out;
}

/** Parsing every source file under src takes several seconds on a busy machine, past the 5 s default. */
const SCAN_TIMEOUT_MS = 60_000;

describe('service worker registration', () => {
  it('happens once, in src/main.tsx behind both guards, and nothing else in src/ or the boot pages reaches the worker', () => {
    const found = sources(join(ROOT, 'src')).map((full) => {
      const path = relative(ROOT, full).split(sep).join('/');
      return { path, ...workerUse(path, readFileSync(full, 'utf8')) };
    });
    expect(found.flatMap((f) => f.registers.map(() => f.path))).toEqual(['src/main.tsx']);
    expect(found.flatMap((f) => f.unguarded)).toEqual([]);
    // index.html and its boot scripts run in the Tauri app too, before main.tsx and its guards.
    const boot = ['index.html', ...readdirSync(join(ROOT, 'public')).filter((n) => n.endsWith('.js') && n !== 'sw.js').map((n) => `public/${n}`)];
    expect(boot.filter((p) => SW_TEXT.test(readFileSync(join(ROOT, p), 'utf8')))).toEqual([]);
  }, SCAN_TIMEOUT_MS);

  it('the scan catches a missing or weakened guard, an alias, workbox-window and a bare worker URL', () => {
    const scan = (code: string) => workerUse('src/x.ts', code).unguarded;
    const both = "!('__TAURI_INTERNALS__' in window) && import.meta.env.PROD";
    expect(scan(`if (${both} && 'serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js');`)).toEqual([]);
    expect(scan(`import.meta.env.PROD && !('__TAURI_INTERNALS__' in window) && navigator.serviceWorker.register('/sw.js');`)).toEqual([]);
    expect(scan(`if (import.meta.env.PROD) { navigator.serviceWorker.register('/sw.js'); }`)).toEqual(['src/x.ts:1 serviceWorker', "src/x.ts:1 '/sw.js'"]);
    expect(scan(`if (!('__TAURI_INTERNALS__' in window)) navigator.serviceWorker.register('/sw.js');`)).toHaveLength(2);
    expect(scan(`if (!('__TAURI_INTERNALS__' in window) || import.meta.env.PROD) navigator.serviceWorker.register('/sw.js');`)).toHaveLength(2);
    expect(scan(`if (import.meta.env.PROD) {} else navigator.serviceWorker?.register('/sw.js');`)).toHaveLength(2);
    expect(scan(`const r = () => navigator.serviceWorker.register('/sw.js'); if (${both}) r();`)).toHaveLength(2);
    expect(scan(`const container = navigator.serviceWorker; void container.register('/sw.js');`)).toHaveLength(2);
    expect(scan(`import { Workbox } from 'workbox-window'; void new Workbox(\`\${base}/sw.js\`).register();`)).toHaveLength(4);
    expect(scan(`const s = 'swatch.json'; const t = 'assets/sw.json';`)).toEqual([]);
    expect(workerUse('src/x.ts', `navigator.serviceWorker?.register('/a'); window.navigator.serviceWorker['register']('/b');`).registers).toEqual([1, 1]);
  });
});

interface FetchProbe {
  url: string;
  mode?: string;
}

const ORIGIN = 'https://tv.example';

type Listener = ((event: unknown) => void) | { handleEvent: (event: unknown) => void };

/**
 * Runs a worker script against a fake worker scope and returns the fetches it answered. As in a
 * browser, every fetch handler hears every probe: each addEventListener listener, `self.onfetch`
 * and a bare `onfetch`, including ones added while install and activate run.
 */
async function answered(probes: FetchProbe[], source = SW_SOURCE): Promise<string[]> {
  const listeners = new Map<string, Listener[]>();
  const self: Record<string, unknown> = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: Listener) => void listeners.set(type, [...(listeners.get(type) ?? []), fn]),
    skipWaiting: async () => undefined,
    clients: { claim: async () => undefined },
  };
  const cache = { match: async () => undefined, put: async () => undefined, add: async () => undefined, keys: async () => [], delete: async () => true };
  const caches = { open: async () => cache, match: async () => undefined, has: async () => false, keys: async () => [], delete: async () => true };
  const bare = new Function('self', 'globalThis', 'addEventListener', 'oninstall', 'onactivate', 'onfetch', 'caches', 'fetch', `${source}\n;return { oninstall, onactivate, onfetch };`).call(
    self,
    self,
    self,
    self.addEventListener,
    undefined,
    undefined,
    undefined,
    caches,
    async () => new Response(''),
  ) as Record<string, unknown>;
  const handlers = (type: string): Listener[] => [
    ...(listeners.get(type) ?? []),
    ...[self[`on${type}`], bare[`on${type}`]].filter((h): h is (event: unknown) => void => typeof h === 'function'),
  ];
  const dispatch = (type: string, event: unknown) => {
    for (const h of handlers(type)) {
      if (typeof h === 'function') h.call(self, event);
      else h.handleEvent(event);
    }
  };
  for (const type of ['install', 'activate']) {
    const waits: Promise<unknown>[] = [];
    dispatch(type, { waitUntil: (p: Promise<unknown>) => void waits.push(p) });
    await Promise.allSettled(waits);
  }
  if (handlers('fetch').length === 0) throw new Error('the worker has no fetch handler');
  const out: string[] = [];
  for (const probe of probes) {
    const respondWith = vi.fn((p: Promise<unknown>) => void Promise.resolve(p).catch(() => undefined));
    dispatch('fetch', { request: { url: probe.url, method: 'GET', mode: probe.mode ?? 'cors' }, respondWith });
    if (respondWith.mock.calls.length > 0) out.push(`${probe.mode ?? 'cors'} ${probe.url}`);
  }
  return out;
}

const API = ['/api', '/api/rpc/sources.list', '/api/proxy?url=https%3A%2F%2Fcdn.example%2Flive.m3u8', '/api/events', '/api/files/rec.ts', '/api/img?u=1'];
/** Every /api path as a fetch and as a page load, and other origins. */
const HANDS_OFF: FetchProbe[] = [
  ...API.flatMap((path) => [{ url: `${ORIGIN}${path}` }, { url: `${ORIGIN}${path}`, mode: 'navigate' }]),
  { url: 'https://cdn.example/assets/index-abc.js' },
  { url: 'https://cdn.example/', mode: 'navigate' },
  { url: 'https://image.tmdb.org/t/p/w342/x.jpg', mode: 'no-cors' },
  { url: 'http://tv.example/assets/index-abc.js' },
];

describe('service worker fetch handler', () => {
  it('never answers /api/* or a cross-origin request, page loads included', async () => {
    expect(await answered(HANDS_OFF)).toEqual([]);
  });

  it('still answers same-origin assets and page loads, so the probes above prove something', async () => {
    const probes: FetchProbe[] = [{ url: `${ORIGIN}/assets/index-abc.js` }, { url: `${ORIGIN}/epg`, mode: 'navigate' }, { url: `${ORIGIN}/` }];
    expect(await answered(probes)).toEqual([`cors ${ORIGIN}/assets/index-abc.js`, `navigate ${ORIGIN}/epg`, `cors ${ORIGIN}/`]);
  });

  it('the harness hears every fetch handler: an earlier listener, self.onfetch, a bare onfetch and one added on activate', async () => {
    // Answers /api/* (not the bare /api) from the cache: 5 paths, each as a fetch and a page load.
    const fromCache = `(event) => { if (new URL(event.request.url).pathname.startsWith('/api/')) event.respondWith(caches.match(event.request).then((r) => r || fetch(event.request))); }`;
    for (const source of [
      `self.addEventListener('fetch', ${fromCache});\n${SW_SOURCE}`,
      `${SW_SOURCE}\nself.onfetch = ${fromCache};`,
      `${SW_SOURCE}\nonfetch = ${fromCache};`,
      `${SW_SOURCE}\naddEventListener('activate', () => addEventListener('fetch', { handleEvent: ${fromCache} }));`,
    ]) {
      expect(await answered(HANDS_OFF, source)).toHaveLength(10);
    }
  });
});
