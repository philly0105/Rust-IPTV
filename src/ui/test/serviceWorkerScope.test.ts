// @vitest-environment node
/**
 * The service worker (public/sw.js) is a web-build feature, and it keeps out of live data.
 *
 * - It is registered in one place, behind `!('__TAURI_INTERNALS__' in window)` and
 *   `import.meta.env.PROD`. The desktop app runs a production build too, so the PROD check alone
 *   would install a worker in the Tauri webview; dev builds never get one. No other code reaches
 *   the worker: every mention of it in src/ (an alias of navigator.serviceWorker, workbox, the
 *   '/sw.js' URL) sits behind the same two guards, and index.html and its boot scripts name none.
 * - Its fetch handler never answers /api/* (RPC, events, the media proxy, files) or a request to
 *   another origin. Those are live answers or someone else's, and a cached copy would be stale or
 *   wrong; the browser handles them as if no worker were there.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const ROOT = join(__dirname, '..', '..', '..');
const SRC = join(ROOT, 'src');
const SW_SOURCE = readFileSync(join(ROOT, 'public', 'sw.js'), 'utf8');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    if (e.isDirectory()) return e.name === 'test' || e.name === '__tests__' ? [] : sources(full);
    return /\.tsx?$/.test(e.name) && !/\.(test|spec)\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts') ? [full] : [];
  });
}

/** The two conditions every registration must sit behind, whitespace removed. */
const NOT_TAURI = ["!('__TAURI_INTERNALS__'inwindow)", '!("__TAURI_INTERNALS__"inwindow)'];
const PROD = 'import.meta.env.PROD';

const squash = (node: ts.Node, file: ts.SourceFile) => node.getText(file).replace(/\s+/g, '');

/** `a && b && c` as [a, b, c]; anything else as itself. */
function conjuncts(node: ts.Expression): ts.Expression[] {
  if (ts.isParenthesizedExpression(node)) return conjuncts(node.expression);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
    return [...conjuncts(node.left), ...conjuncts(node.right)];
  }
  return [node];
}

/** The conditions that must hold for `node` to run: enclosing `if` tests, `&&` left sides and `?:` tests. */
function guards(node: ts.Node, file: ts.SourceFile): string[] {
  const out: string[] = [];
  for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
    if (ts.isFunctionLike(parent)) break;
    if (ts.isIfStatement(parent) && parent.thenStatement === child) out.push(...conjuncts(parent.expression).map((c) => squash(c, file)));
    if (ts.isConditionalExpression(parent) && parent.whenTrue === child) out.push(...conjuncts(parent.condition).map((c) => squash(c, file)));
    if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && parent.right === child) {
      out.push(...conjuncts(parent.left).map((c) => squash(c, file)));
    }
  }
  return out;
}

interface Registration {
  file: string;
  line: number;
  guarded: boolean;
}

/** Every `serviceWorker.register(...)` call in a source file, and whether both guards cover it. */
function registrations(path: string, text: string): Registration[] {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: Registration[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : ts.isElementAccessExpression(callee) && ts.isStringLiteralLike(callee.argumentExpression) ? callee.argumentExpression.text : '';
      const target = ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee) ? squash(callee.expression, file) : '';
      if (name === 'register' && /serviceWorker$/.test(target)) {
        const g = guards(node, file);
        out.push({ file: path, line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1, guarded: g.some((c) => NOT_TAURI.includes(c)) && g.includes(PROD) });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return out;
}

function repoRegistrations(): Registration[] {
  return sources(SRC).flatMap((full) => registrations(relative(ROOT, full).split(sep).join('/'), readFileSync(full, 'utf8')));
}

/** Names and strings that reach a service worker some other way: an alias of navigator.serviceWorker, workbox-window, vite-plugin-pwa, the worker's URL. */
const SW_NAME = /serviceworker|workbox/i;
const SW_TEXT = /serviceworker|service-worker|workbox|pwa-register|(?:^|\/)sw\.js\b/i;

/** Every mention of the service worker in a source file (identifiers and strings) that the two guards do not cover. */
function unguardedMentions(path: string, text: string): string[] {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: string[] = [];
  const visit = (node: ts.Node) => {
    const mention =
      (ts.isIdentifier(node) && SW_NAME.test(node.text)) ||
      ((ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) && SW_TEXT.test(node.text));
    if (mention) {
      const g = guards(node, file);
      if (!(g.some((c) => NOT_TAURI.includes(c)) && g.includes(PROD))) out.push(`${path}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1} ${node.getText(file)}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return out;
}

describe('service worker registration', () => {
  it('happens once, in the production web build only, never in the Tauri app', () => {
    const found = repoRegistrations();
    expect(found.map((r) => r.file)).toEqual(['src/main.tsx']);
    expect(found.filter((r) => !r.guarded)).toEqual([]);
  });

  it('nothing else reaches the service worker: every mention in src/ sits behind both guards, and the boot pages name none', () => {
    expect(sources(SRC).flatMap((full) => unguardedMentions(relative(ROOT, full).split(sep).join('/'), readFileSync(full, 'utf8')))).toEqual([]);
    // index.html and its boot scripts run in the Tauri app too, before main.tsx and its guards.
    const boot = ['index.html', ...readdirSync(join(ROOT, 'public')).filter((n) => n.endsWith('.js') && n !== 'sw.js').map((n) => `public/${n}`)];
    expect(boot.filter((p) => SW_TEXT.test(readFileSync(join(ROOT, p), 'utf8')))).toEqual([]);
  });

  it('the mention scan catches an alias, workbox-window and a bare worker URL', () => {
    const guarded = `if (!('__TAURI_INTERNALS__' in window) && import.meta.env.PROD && 'serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js');`;
    expect(unguardedMentions('src/main.tsx', guarded)).toEqual([]);
    expect(unguardedMentions('src/lib/swAlias.ts', `const container = navigator.serviceWorker; void container.register('/sw.js');`)).toEqual([
      'src/lib/swAlias.ts:1 serviceWorker',
      "src/lib/swAlias.ts:1 '/sw.js'",
    ]);
    expect(unguardedMentions('src/pwa.ts', `import { Workbox } from 'workbox-window'; void new Workbox(\`\${base}/sw.js\`).register();`)).toHaveLength(4);
    expect(unguardedMentions('src/pwa.ts', `if (import.meta.env.PROD) { const url = '/sw.js'; }`)).toEqual(["src/pwa.ts:1 '/sw.js'"]);
    expect(unguardedMentions('src/x.ts', `const s = 'swatch.json'; const t = 'assets/sw.json';`)).toEqual([]);
  });

  it('the scan catches a registration missing either guard', () => {
    const scan = (code: string) => registrations('fake.ts', code).map((r) => r.guarded);
    expect(scan(`if (!('__TAURI_INTERNALS__' in window) && import.meta.env.PROD && 'serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js');`)).toEqual([true]);
    expect(scan(`if (import.meta.env.PROD) { navigator.serviceWorker.register('/sw.js'); }`)).toEqual([false]);
    expect(scan(`if (!('__TAURI_INTERNALS__' in window)) navigator.serviceWorker.register('/sw.js');`)).toEqual([false]);
    expect(scan(`if (!('__TAURI_INTERNALS__' in window) || import.meta.env.PROD) navigator.serviceWorker.register('/sw.js');`)).toEqual([false]);
    expect(scan(`if (import.meta.env.PROD) {} else navigator.serviceWorker?.register('/sw.js');`)).toEqual([false]);
    expect(scan(`const r = () => navigator.serviceWorker['register']('/sw.js'); if (!('__TAURI_INTERNALS__' in window) && import.meta.env.PROD) r();`)).toEqual([false]);
    expect(scan(`import.meta.env.PROD && !('__TAURI_INTERNALS__' in window) && navigator.serviceWorker.register('/sw.js');`)).toEqual([true]);
  });
});

interface FetchProbe {
  url: string;
  mode?: string;
  method?: string;
}

const ORIGIN = 'https://tv.example';

type Listener = ((event: unknown) => void) | { handleEvent: (event: unknown) => void };

/**
 * Loads a worker script against a fake worker scope and reports which fetches it answered
 * (respondWith). Every fetch handler gets every probe, as in a browser: each addEventListener
 * listener, in order, and `onfetch` whether set on self or as a bare global. Install and activate
 * run first, so a fetch listener added there is seen too.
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
  // `self`, `globalThis` and `this` are the fake scope; bare addEventListener and on<event> globals are parameters read back afterwards.
  const globals = new Function(
    'self',
    'globalThis',
    'addEventListener',
    'oninstall',
    'onactivate',
    'onfetch',
    'caches',
    'fetch',
    `${source}\n;return { oninstall, onactivate, onfetch };`,
  ).call(self, self, self, self.addEventListener, undefined, undefined, undefined, caches, async () => new Response('')) as Record<string, unknown>;
  const handlers = (type: string): Listener[] => {
    const props = [self[`on${type}`], globals[`on${type}`]].filter((h): h is (event: unknown) => void => typeof h === 'function');
    return [...(listeners.get(type) ?? []), ...props];
  };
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
    dispatch('fetch', { request: { url: probe.url, method: probe.method ?? 'GET', mode: probe.mode ?? 'cors' }, respondWith });
    if (respondWith.mock.calls.length > 0) out.push(`${probe.mode ?? 'cors'} ${probe.url}`);
  }
  return out;
}

const API = ['/api', '/api/rpc/sources.list', '/api/proxy?url=https%3A%2F%2Fcdn.example%2Flive.m3u8', '/api/events', '/api/files/rec.ts', '/api/img?u=1'];
/** Requests the worker must leave to the browser: every /api path as a fetch and as a navigation, and other origins. */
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

  it('the harness hears every fetch handler: a second listener, onfetch, a bare global and one added on activate', async () => {
    const fromCache = `(event) => { if (new URL(event.request.url).pathname.startsWith('/api/')) event.respondWith(caches.match(event.request).then((r) => r || fetch(event.request))); }`;
    const apiHits = (await answered(HANDS_OFF, `self.addEventListener('fetch', ${fromCache});\n${SW_SOURCE}`)).length;
    expect(apiHits).toBe(10);
    expect(await answered(HANDS_OFF, `${SW_SOURCE}\nself.onfetch = ${fromCache};`)).toHaveLength(10);
    expect(await answered(HANDS_OFF, `${SW_SOURCE}\nonfetch = ${fromCache};`)).toHaveLength(10);
    expect(await answered(HANDS_OFF, `${SW_SOURCE}\naddEventListener('activate', () => addEventListener('fetch', { handleEvent: ${fromCache} }));`)).toHaveLength(10);
  });
});
