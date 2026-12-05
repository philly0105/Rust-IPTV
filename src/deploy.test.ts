// @vitest-environment node
/**
 * Server mode puts the app behind Caddy so nothing reaches it without HTTPS and the password: only
 * Caddy publishes a port, both read one TSRUST_HOST (the app refuses other host names), and
 * basic_auth covers every path except the manifest and /icons/*, where every manifest icon lives.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const read = (...parts: string[]) => readFileSync(join(ROOT, ...parts), 'utf8').replace(/\r\n?/g, '\n');

const COMPOSE = read('deploy', 'compose.yaml');
const CADDYFILE = read('deploy', 'Caddyfile');
const MANIFEST = read('public', 'manifest.webmanifest');

const APP = 'tsrust-iptv';
const PROXY = 'caddy';
const SITE = '{$TSRUST_HOST}';
/** What browsers fetch without credentials; everything else needs the password. */
const OPEN_PATHS = ['/manifest.webmanifest', '/icons/*'];

/** compose.yaml's lines without comments, trailing space or blank lines. */
const yamlLines = (yaml: string) =>
  yaml
    .split('\n')
    .map((raw) => raw.replace(/\s+#.*$/, '').trimEnd())
    .filter((line) => line !== '' && !/^\s*#/.test(line));

/** A mapping key, quoted or not, with its indentation and value: `    "ports": x` gives { indent: 4, key: 'ports', value: 'x' }. */
function yamlKey(line: string): { indent: number; key: string; value: string; item: boolean } | undefined {
  const m = /^( *)(-\s+)?(?:"([^"]*)"|'([^']*)'|([^\s"'#:][^:]*?))\s*:(?:\s+(.*))?$/.exec(line);
  return m ? { indent: m[1]!.length, key: m[3] ?? m[4] ?? m[5]!, value: (m[6] ?? '').trim(), item: m[2] !== undefined } : undefined;
}

/** compose.yaml's services: the value written after each name (`app: *anchor`) and the lines under it. */
function composeServices(yaml: string): Map<string, { inline: string; lines: string[] }> {
  const services = new Map<string, { inline: string; lines: string[] }>();
  let inServices = false;
  let current: string[] | null = null;
  for (const line of yamlLines(yaml)) {
    if (/^\S/.test(line)) {
      inServices = line === 'services:';
      current = null;
    } else if (inServices && /^ {2}\S/.test(line) && yamlKey(line)) {
      const key = yamlKey(line)!;
      current = [];
      services.set(key.key, { inline: key.value, lines: current });
    } else current?.push(line);
  }
  return services;
}

/** A key set directly on the service (at its shallowest indentation, quoted or not), with its value. */
function serviceKey(lines: readonly string[], key: string): string | undefined {
  const indent = Math.min(...lines.map((l) => /^ */.exec(l)![0].length));
  return lines.map(yamlKey).find((k) => k && !k.item && k.indent === indent && k.key === key)?.value;
}

/** What a line scan cannot follow, so it fails instead: merge keys, extends, inline services and a top-level include. */
function composeBlindSpots(yaml: string): string[] {
  const problems: string[] = [];
  if (yamlLines(yaml).some((line) => /^\S/.test(line) && yamlKey(line)?.key === 'include')) problems.push('a top-level include: brings in services from another file');
  for (const [name, { inline, lines }] of composeServices(yaml)) {
    if (inline !== '' && !/^&\S+$/.test(inline)) problems.push(`${name} is written inline (${inline}), so its keys cannot be read`);
    for (const key of lines.map(yamlKey)) {
      if (key?.key === '<<' || key?.key === 'extends') problems.push(`${name} takes keys from elsewhere (${key.key}:), so its ports cannot be checked`);
    }
  }
  return problems;
}

/** Files next to compose.yaml that `docker compose up` merges in without being asked. */
const OVERRIDE_FILE = /^(?:docker-)?compose\.override\.ya?ml$/;

/** Services that publish a host port (`ports:`) or share the host's network (`network_mode: host`). */
const publishingServices = (yaml: string) =>
  [...composeServices(yaml)]
    .filter(([, { lines }]) => serviceKey(lines, 'ports') !== undefined || /^["']?host["']?$/.test(serviceKey(lines, 'network_mode') ?? ''))
    .map(([name]) => name);

/** An environment value of a service (`NAME: value` or `- NAME=value`). */
const envValue = (lines: readonly string[], name: string): string | undefined =>
  lines.map((l) => new RegExp(`^\\s+-?\\s*${name}[:=]\\s*(.*)$`).exec(l)).find((m) => m)?.[1]?.replace(/^["']|["']$/g, '');

/** True when a compose value is the TSRUST_HOST variable, with or without a default or error text. */
const isTsrustHost = (value: string | undefined) => value !== undefined && /^\$\{TSRUST_HOST(?:[:?}-]|$)/.test(value);

interface CaddyLine {
  /** The blocks the line sits in, outermost first, each named by the tokens before its `{`. */
  parents: string[];
  tokens: string[];
}

/** The Caddyfile's lines as tokens, nested by `{` and `}` tokens (never by indentation); comments dropped, a quoted string one token. */
function caddyLines(text: string): CaddyLine[] {
  const out: CaddyLine[] = [];
  const stack: string[] = [];
  for (const raw of text.split('\n')) {
    let tokens: string[] = [];
    const flush = () => {
      if (tokens.length > 0) out.push({ parents: [...stack], tokens });
      tokens = [];
    };
    for (const [token] of raw.matchAll(/"(?:\\.|[^"\\])*"|`[^`]*`|\S+/g)) {
      if (token.startsWith('#')) break;
      if (token === '}') {
        flush();
        if (stack.pop() === undefined) throw new Error('the Caddyfile closes a block it never opened');
      } else if (token === '{') {
        const name = tokens.join(' ');
        tokens.push(token);
        flush();
        stack.push(name);
      } else tokens.push(token);
    }
    flush();
  }
  if (stack.length > 0) throw new Error(`the Caddyfile leaves ${stack.length} block(s) open`);
  return out;
}

/** The site addresses: top-level lines that open a block, minus the global options block and snippets (`(name) {`). */
const caddySites = (text: string) =>
  caddyLines(text)
    .filter((l) => l.parents.length === 0 && l.tokens.at(-1) === '{' && l.tokens.length > 1 && !/^\(.*\)$/.test(l.tokens[0]!))
    .map((l) => l.tokens.slice(0, -1).join(' '));

const inSiteBlock = (l: CaddyLine) => l.parents.length === 1 && l.parents[0] === SITE;

/**
 * One basic_auth, directly in the site block, behind a named matcher defined there once as exactly
 * `not path` OPEN_PATHS, and no token naming /api. `import` and the global `order` option could
 * undo that out of the scan's sight, so neither may appear.
 */
function basicAuthProblems(text: string): string[] {
  const lines = caddyLines(text);
  const problems: string[] = [];
  for (const l of lines) {
    if (l.tokens[0] === 'import') problems.push(`import pulls in config the scan cannot check: "${l.tokens.join(' ')}"`);
    if (l.tokens[0] === 'order') problems.push(`the order option can move basic_auth behind the proxy: "${l.tokens.join(' ')}"`);
  }
  const auth = lines.filter((l) => l.tokens[0] === 'basic_auth' || l.tokens[0] === 'basicauth');
  if (auth.length !== 1) return [...problems, `expected one basic_auth directive, found ${auth.length}`];
  const directive = auth[0]!;
  if (!inSiteBlock(directive)) problems.push(`basic_auth must sit directly in the ${SITE} block, not in ${directive.parents.join(' > ') || 'the top level'}`);
  const matcher = directive.tokens[1];
  if (!matcher?.startsWith('@')) {
    problems.push('basic_auth must use a named matcher that leaves only the manifest and icons open');
  } else {
    const defs = lines.filter((l) => l.tokens[0] === matcher);
    if (defs.length !== 1) problems.push(`${matcher} must be defined on exactly one line, found ${defs.length}`);
    else if (!inSiteBlock(defs[0]!)) problems.push(`${matcher} must be defined directly in the ${SITE} block`);
    else if (defs[0]!.tokens.slice(1).join(' ') !== ['not', 'path', ...OPEN_PATHS].join(' ')) {
      problems.push(`${matcher} must be "not path ${OPEN_PATHS.join(' ')}", found "${defs[0]!.tokens.slice(1).join(' ')}"`);
    }
  }
  for (const l of lines) {
    if (l.tokens.some((t) => /\/api(?![\w-])/.test(t))) problems.push(`a line names /api: "${l.tokens.join(' ')}"`);
  }
  return problems;
}

/** Every icon src in a web app manifest: icons, shortcuts' icons and screenshots. */
function manifestIconSources(json: string): string[] {
  const m = JSON.parse(json) as { icons?: { src: string }[]; shortcuts?: { icons?: { src: string }[] }[]; screenshots?: { src: string }[] };
  return [...(m.icons ?? []), ...(m.shortcuts ?? []).flatMap((s) => s.icons ?? []), ...(m.screenshots ?? [])].map((i) => i.src);
}

describe('deploy/compose.yaml', () => {
  it('lets only Caddy publish a port; the app is reachable on the compose network alone', () => {
    expect([...composeServices(COMPOSE).keys()]).toEqual(expect.arrayContaining([APP, PROXY]));
    expect(publishingServices(COMPOSE)).toEqual([PROXY]);
    expect(composeBlindSpots(COMPOSE)).toEqual([]);
    expect(readdirSync(join(ROOT, 'deploy')).filter((name) => OVERRIDE_FILE.test(name))).toEqual([]);
  });

  it('feeds the same TSRUST_HOST to the app (IPTV_ALLOWED_HOSTS) and to Caddy', () => {
    const services = composeServices(COMPOSE);
    expect(isTsrustHost(envValue(services.get(APP)?.lines ?? [], 'IPTV_ALLOWED_HOSTS'))).toBe(true);
    expect(isTsrustHost(envValue(services.get(PROXY)?.lines ?? [], 'TSRUST_HOST'))).toBe(true);
  });

  it('the scan catches a published app port, a host network, a hard-coded host name and what it cannot follow', () => {
    const app = (extra: string, top = '') => `${top}services:\n  ${APP}:\n    image: x\n${extra}  ${PROXY}:\n    ports:\n      - "443:443"\n`;
    expect(publishingServices(app('    ports:\n      - "7180:7180"\n'))).toEqual([APP, PROXY]);
    expect(publishingServices(app('    "ports":\n      - "7180:7180"\n'))).toEqual([APP, PROXY]);
    expect(publishingServices(app('    network_mode: host\n'))).toEqual([APP, PROXY]);
    expect(publishingServices(app('    expose:\n      - "7180"\n    # ports:\n'))).toEqual([PROXY]);
    expect(publishingServices(`services:\n  ${APP}:\n      image: x\n      ports:\n      - "7180:7180"\n`)).toEqual([APP]);
    const env = composeServices(app('    environment:\n      IPTV_ALLOWED_HOSTS: tv.example.com\n'));
    expect(isTsrustHost(envValue(env.get(APP)!.lines, 'IPTV_ALLOWED_HOSTS'))).toBe(false);

    const published = 'x-published: &published\n  ports:\n    - "7180:7180"\n';
    expect(composeBlindSpots(app('    <<: *published\n', published))).toEqual([`${APP} takes keys from elsewhere (<<:), so its ports cannot be checked`]);
    expect(composeBlindSpots(app('    extends:\n      file: other.yaml\n      service: web\n'))).toEqual([`${APP} takes keys from elsewhere (extends:), so its ports cannot be checked`]);
    expect(composeBlindSpots(`services:\n  ${APP}: *app\n  ${PROXY}:\n    image: caddy\n`)).toEqual([`${APP} is written inline (*app), so its keys cannot be read`]);
    expect(composeBlindSpots(app('', 'include:\n  - extra.yaml\n'))).toEqual(['a top-level include: brings in services from another file']);
    expect(composeBlindSpots(app('', 'x-anchor: &a\n  restart: always\n'))).toEqual([]);
  });
});

describe('deploy/Caddyfile', () => {
  it('serves one site, at {$TSRUST_HOST}', () => {
    expect(caddySites(CADDYFILE)).toEqual([SITE]);
  });

  it('keeps every path behind basic_auth except the manifest and its icons, and never exempts /api', () => {
    expect(basicAuthProblems(CADDYFILE)).toEqual([]);
  });

  it('the scan catches an exempted /api, a widened or moved basic_auth, an import, an order option and a second site', () => {
    const matcher = '@locked not path /manifest.webmanifest /icons/*';
    const auth = '\tbasic_auth @locked {\n\t\ttv hash\n\t}\n';
    const site = (body: string) => `${SITE} {\n${body}\treverse_proxy tsrust-iptv:7180\n}\n`;
    expect(basicAuthProblems(site(`\t${matcher}\n${auth}`))).toEqual([]);
    expect(basicAuthProblems(site(`\t${matcher} /api/events\n${auth}`))).toHaveLength(2);
    expect(basicAuthProblems(site(`\t${matcher}\n\t@locked not path /assets/*\n${auth}`))).toHaveLength(1);
    expect(basicAuthProblems(site(`\t${matcher}\n${auth}\thandle /api/events {\n\t\treverse_proxy tsrust-iptv:7180\n\t}\n`))).toHaveLength(1);
    expect(basicAuthProblems(site('\t# basic_auth @locked\n'))).toEqual(['expected one basic_auth directive, found 0']);
    // basic_auth in a snippet imported only under /settings/*: every other path would be open.
    expect(basicAuthProblems(`(auth) {\n${auth}}\n${site(`\t${matcher}\n\thandle /settings/* {\n\t\timport auth\n\t}\n`)}`)).toEqual([
      'import pulls in config the scan cannot check: "import auth"',
      `basic_auth must sit directly in the ${SITE} block, not in (auth)`,
    ]);
    // Nesting comes from braces: two-space indentation with basic_auth inside a handle is caught, and no indentation at all passes.
    expect(basicAuthProblems(`${SITE} {\n  ${matcher}\n  handle /x {\n    basic_auth @locked {\n      tv hash\n    }\n  }\n}\n`)).toEqual([
      `basic_auth must sit directly in the ${SITE} block, not in ${SITE} > handle /x`,
    ]);
    expect(basicAuthProblems(`${SITE} {\n${matcher}\nbasic_auth @locked {\ntv hash\n}\nrespond /teapot "{ not a block" 418\n}\n`)).toEqual([]);
    expect(basicAuthProblems(`{\n\torder reverse_proxy before basic_auth\n}\n${site(`\t${matcher}\n${auth}`)}`)).toEqual([
      'the order option can move basic_auth behind the proxy: "order reverse_proxy before basic_auth"',
    ]);
    expect(() => caddyLines(`${SITE} {\n\trespond ok\n`)).toThrow(/open/);
    expect(caddySites(`{\n\temail a@b.c\n}\n(common) {\n\tencode\n}\n${site('')}:8080 {\n\trespond ok\n}\n`)).toEqual([SITE, ':8080']);
  });
});

describe('public/manifest.webmanifest', () => {
  it('keeps every icon under /icons/, the folder the Caddyfile leaves outside the password', () => {
    const sources = manifestIconSources(MANIFEST);
    expect(sources.length).toBeGreaterThan(0);
    expect(sources.filter((src) => !src.startsWith('/icons/'))).toEqual([]);
  });

  it('the scan sees shortcut and screenshot icons too', () => {
    const json = JSON.stringify({ icons: [{ src: '/icons/a.png' }], shortcuts: [{ icons: [{ src: '/b.png' }] }], screenshots: [{ src: '/shots/c.png' }] });
    expect(manifestIconSources(json).filter((src) => !src.startsWith('/icons/'))).toEqual(['/b.png', '/shots/c.png']);
  });
});
