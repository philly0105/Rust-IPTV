// @vitest-environment node
/**
 * The server-mode deploy files in deploy/ (compose.yaml, Caddyfile) and the web app manifest.
 *
 * - Only Caddy publishes a port. The app listens on the compose network alone, so every request
 *   from another device passes Caddy's HTTPS and password first.
 * - One TSRUST_HOST feeds both sides: the app's IPTV_ALLOWED_HOSTS (it refuses other host names,
 *   against DNS rebinding) and Caddy's site address. If the two drift apart, the API answers
 *   "This host name is not allowed" to every request.
 * - basic_auth covers every path except the manifest and its icons, which browsers fetch without
 *   credentials and which hold nothing private. /api is never exempt: the app checks Origin only
 *   when a request sends one, so an unlocked /api/events would be open to any non-browser client.
 * - Every icon the manifest names lives under /icons/, the one folder the Caddyfile leaves open,
 *   so an installed app gets its icons through the password.
 *
 * No YAML or Caddyfile parser is installed; both files are small and scanned here. compose.yaml is
 * read line by line, so whatever a line scan cannot follow (merge keys, extends, include, an
 * override file) fails. The Caddyfile's blocks are found by matching braces, and `import` fails.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const read = (...parts: string[]) => readFileSync(join(ROOT, ...parts), 'utf8').replace(/\r\n?/g, '\n');

const COMPOSE = read('deploy', 'compose.yaml');
const CADDYFILE = read('deploy', 'Caddyfile');
const MANIFEST = read('public', 'manifest.webmanifest');

/** The app and the proxy, as compose.yaml names them. */
const APP = 'tsrust-iptv';
const PROXY = 'caddy';
/** What browsers fetch without credentials; everything else needs the password. */
const OPEN_PATHS = ['/manifest.webmanifest', '/icons/*'];

/** compose.yaml's lines without comments, trailing space or blank lines. */
const yamlLines = (yaml: string) =>
  yaml
    .split('\n')
    .map((raw) => raw.replace(/\s+#.*$/, '').replace(/\s+$/, ''))
    .filter((line) => line !== '' && !/^\s*#/.test(line));

/** A mapping key, quoted or not, with its indentation and value: `    "ports": x` gives { indent: 4, key: 'ports', value: 'x' }. */
function yamlKey(line: string): { indent: number; key: string; value: string; item: boolean } | undefined {
  const m = /^( *)(-\s+)?(?:"([^"]*)"|'([^']*)'|([^\s"'#:][^:]*?))\s*:(?:\s+(.*))?$/.exec(line);
  return m ? { indent: m[1]!.length, key: m[3] ?? m[4] ?? m[5]!, value: (m[6] ?? '').trim(), item: m[2] !== undefined } : undefined;
}

/** compose.yaml's services, each with its own lines, and the value written after a service's name (`app: *anchor`). */
function composeServiceTable(yaml: string): Map<string, { inline: string; lines: string[] }> {
  const services = new Map<string, { inline: string; lines: string[] }>();
  let inServices = false;
  let current: string[] | null = null;
  for (const line of yamlLines(yaml)) {
    if (/^\S/.test(line)) {
      inServices = /^services:$/.test(line);
      current = null;
      continue;
    }
    if (!inServices) continue;
    const key = /^ {2}\S/.test(line) ? yamlKey(line) : undefined;
    if (key) {
      current = [];
      services.set(key.key, { inline: key.value, lines: current });
    } else if (current) {
      current.push(line);
    }
  }
  return services;
}

/** compose.yaml's services, each with its own lines (comments and blank lines dropped). */
const composeServices = (yaml: string) => new Map([...composeServiceTable(yaml)].map(([name, s]) => [name, s.lines]));

/** A key set directly on the service (at the service's shallowest indentation, quoted or not), with its value. */
function serviceKey(lines: readonly string[], key: string): string | undefined {
  const indent = Math.min(...lines.map((l) => /^ */.exec(l)![0].length));
  return lines.map(yamlKey).find((k) => k && !k.item && k.indent === indent && k.key === key)?.value;
}

/**
 * What a line scan cannot see through, so the port rule could pass on a file that publishes: a
 * service that merges keys from an anchor (`<<: *shared`) or extends another service or file
 * (`extends:`), a service written inline (`app: *anchor`, `app: {...}`), and a top-level
 * `include:` that brings in another file's services.
 */
function composeBlindSpots(yaml: string): string[] {
  const problems: string[] = [];
  if (yamlLines(yaml).some((line) => /^\S/.test(line) && yamlKey(line)?.key === 'include')) problems.push('a top-level include: brings in services from another file');
  for (const [name, { inline, lines }] of composeServiceTable(yaml)) {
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
function publishingServices(yaml: string): string[] {
  return [...composeServices(yaml)]
    .filter(([, lines]) => serviceKey(lines, 'ports') !== undefined || /^["']?host["']?$/.test(serviceKey(lines, 'network_mode') ?? ''))
    .map(([name]) => name);
}

/** An environment line of a service: `NAME: value`, at any depth under it. */
const envValue = (lines: readonly string[], name: string): string | undefined =>
  lines.map((l) => new RegExp(`^\\s+-?\\s*${name}[:=]\\s*(.*)$`).exec(l)).find((m) => m)?.[1]?.replace(/^["']|["']$/g, '');

/** True when a compose value is the TSRUST_HOST variable (`${TSRUST_HOST}`, with or without a default or error text). */
const isTsrustHost = (value: string | undefined) => value !== undefined && /^\$\{TSRUST_HOST(?:[:?}-]|$)/.test(value);

interface CaddyLine {
  /** The blocks the line sits in, outermost first, each named by the tokens before its `{`. */
  parents: string[];
  tokens: string[];
}

/**
 * The Caddyfile's lines as tokens with the blocks around them, found by matching `{` and `}`
 * tokens, never by indentation. Comments are dropped (a `#` that starts a token begins one), and a
 * quoted string is one token, so a brace inside it opens nothing.
 */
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

/** The site addresses: top-level lines that open a block, minus the global options block (`{`) and snippets (`(name) {`). */
function caddySites(text: string): string[] {
  return caddyLines(text)
    .filter((l) => l.parents.length === 0 && l.tokens.at(-1) === '{' && l.tokens.length > 1 && !/^\(.*\)$/.test(l.tokens[0]!))
    .map((l) => l.tokens.slice(0, -1).join(' '));
}

/** The one site block's address, as compose.yaml's TSRUST_HOST reaches Caddy. */
const SITE = '{$TSRUST_HOST}';

/** True for a line that sits directly in the site block: not in handle, route, a snippet or another site. */
const inSiteBlock = (l: CaddyLine) => l.parents.length === 1 && l.parents[0] === SITE;

/**
 * Problems with the password rule: one basic_auth, a direct child of the {$TSRUST_HOST} block,
 * behind a named matcher defined there once as `not path` plus exactly OPEN_PATHS, and no token
 * anywhere naming /api. Two things could undo that out of the scan's sight, so neither may appear:
 * `import`, which pastes in a snippet or file, and the global `order` option, which can run the
 * proxy before basic_auth.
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
  const [directive] = auth;
  if (!inSiteBlock(directive!)) problems.push(`basic_auth must sit directly in the ${SITE} block, not in ${directive!.parents.join(' > ') || 'the top level'}`);
  const matcher = directive!.tokens[1];
  if (!matcher?.startsWith('@')) {
    problems.push('basic_auth must use a named matcher that leaves only the manifest and icons open');
  } else {
    const defs = lines.filter((l) => l.tokens[0] === matcher);
    if (defs.length !== 1) problems.push(`${matcher} must be defined on exactly one line, found ${defs.length}`);
    else if (!inSiteBlock(defs[0]!)) problems.push(`${matcher} must be defined directly in the ${SITE} block`);
    else if (JSON.stringify(defs[0]!.tokens.slice(1)) !== JSON.stringify(['not', 'path', ...OPEN_PATHS])) {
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
  const m = JSON.parse(json) as {
    icons?: { src: string }[];
    shortcuts?: { icons?: { src: string }[] }[];
    screenshots?: { src: string }[];
  };
  return [...(m.icons ?? []), ...(m.shortcuts ?? []).flatMap((s) => s.icons ?? []), ...(m.screenshots ?? [])].map((i) => i.src);
}

describe('deploy/compose.yaml', () => {
  it('lets only Caddy publish a port; the app is reachable on the compose network alone', () => {
    const services = composeServices(COMPOSE);
    expect([...services.keys()]).toEqual(expect.arrayContaining([APP, PROXY]));
    expect(publishingServices(COMPOSE)).toEqual([PROXY]);
    expect(composeBlindSpots(COMPOSE)).toEqual([]);
    expect(readdirSync(join(ROOT, 'deploy')).filter((name) => OVERRIDE_FILE.test(name))).toEqual([]);
  });

  it('feeds the same TSRUST_HOST to the app (IPTV_ALLOWED_HOSTS) and to Caddy', () => {
    const services = composeServices(COMPOSE);
    expect(isTsrustHost(envValue(services.get(APP) ?? [], 'IPTV_ALLOWED_HOSTS'))).toBe(true);
    expect(isTsrustHost(envValue(services.get(PROXY) ?? [], 'TSRUST_HOST'))).toBe(true);
  });

  it('the scan catches a published app port, a host network and a hard-coded host name', () => {
    const app = (extra: string) => `services:\n  ${APP}:\n    image: x\n${extra}  ${PROXY}:\n    ports:\n      - "443:443"\n`;
    expect(publishingServices(app('    ports:\n      - "7180:7180"\n'))).toEqual([APP, PROXY]);
    expect(publishingServices(app('    network_mode: host\n'))).toEqual([APP, PROXY]);
    expect(publishingServices(app('    expose:\n      - "7180"\n    # ports:\n'))).toEqual([PROXY]);
    const env = composeServices(app('    environment:\n      IPTV_ALLOWED_HOSTS: tv.example.com\n'));
    expect(isTsrustHost(envValue(env.get(APP)!, 'IPTV_ALLOWED_HOSTS'))).toBe(false);
    expect(isTsrustHost('${TSRUST_HOST:?Set TSRUST_HOST in .env}')).toBe(true);
  });

  it('the scan reads quoted keys and deeper indents, and refuses merged, extended, inline and included services', () => {
    const app = (extra: string, top = '') => `${top}services:\n  ${APP}:\n    image: x\n${extra}  ${PROXY}:\n    ports:\n      - "443:443"\n`;
    expect(publishingServices(app('    "ports":\n      - "7180:7180"\n'))).toEqual([APP, PROXY]);
    expect(publishingServices(`services:\n  ${APP}:\n      image: x\n      ports:\n      - "7180:7180"\n`)).toEqual([APP]);
    const published = 'x-published: &published\n  ports:\n    - "7180:7180"\n';
    expect(composeBlindSpots(app('    <<: *published\n', published))).toEqual([`${APP} takes keys from elsewhere (<<:), so its ports cannot be checked`]);
    expect(composeBlindSpots(app('    "<<": *published\n', published))).toHaveLength(1);
    expect(composeBlindSpots(app('    extends:\n      file: other.yaml\n      service: web\n'))).toEqual([`${APP} takes keys from elsewhere (extends:), so its ports cannot be checked`]);
    expect(composeBlindSpots(`services:\n  ${APP}: *app\n  ${PROXY}:\n    image: caddy\n`)).toEqual([`${APP} is written inline (*app), so its keys cannot be read`]);
    expect(composeBlindSpots(app('', 'include:\n  - extra.yaml\n'))).toEqual(['a top-level include: brings in services from another file']);
    expect(composeBlindSpots(app('    expose:\n      - "7180"\n', 'x-anchor: &a\n  restart: always\n'))).toEqual([]);
    expect(['compose.override.yaml', 'docker-compose.override.yml', 'compose.yaml'].filter((n) => OVERRIDE_FILE.test(n))).toEqual(['compose.override.yaml', 'docker-compose.override.yml']);
  });
});

describe('deploy/Caddyfile', () => {
  it('serves one site, at {$TSRUST_HOST}', () => {
    expect(caddySites(CADDYFILE)).toEqual(['{$TSRUST_HOST}']);
  });

  it('keeps every path behind basic_auth except the manifest and its icons, and never exempts /api', () => {
    expect(basicAuthProblems(CADDYFILE)).toEqual([]);
  });

  it('the scan catches an exempted /api/events, a widened matcher and a second site', () => {
    const site = (body: string) => `{$TSRUST_HOST} {\n${body}\treverse_proxy tsrust-iptv:7180\n}\n`;
    const auth = '\tbasic_auth @locked {\n\t\ttv hash\n\t}\n';
    expect(basicAuthProblems(site(`\t@locked not path /manifest.webmanifest /icons/*\n${auth}`))).toEqual([]);
    expect(basicAuthProblems(site(`\t@locked not path /manifest.webmanifest /icons/* /api/events\n${auth}`))).toHaveLength(2);
    expect(basicAuthProblems(site(`\t@locked not path /manifest.webmanifest /icons/*\n\t@locked not path /assets/*\n${auth}`))).toHaveLength(1);
    expect(basicAuthProblems(site(`\t@locked not path /manifest.webmanifest /icons/*\n${auth}\thandle /api/events {\n\t\treverse_proxy tsrust-iptv:7180\n\t}\n`))).toHaveLength(1);
    expect(basicAuthProblems(site('\thandle {\n\t\tbasic_auth {\n\t\t\ttv hash\n\t\t}\n\t}\n'))).not.toEqual([]);
    expect(basicAuthProblems(site('\t# basic_auth @locked\n'))).toEqual(['expected one basic_auth directive, found 0']);
    expect(caddySites(`{\n\temail a@b.c\n}\n(common) {\n\tencode\n}\n${site('')}:8080 {\n\trespond ok\n}\n`)).toEqual(['{$TSRUST_HOST}', ':8080']);
  });

  it('the scan goes by braces, not indentation, and refuses imported snippets and a reordered basic_auth', () => {
    const matcher = '@locked not path /manifest.webmanifest /icons/*';
    // basic_auth in a snippet, imported only under /settings/*: every other path would be open.
    const snippet = `(auth) {\n\tbasic_auth @locked {\n\t\ttv hash\n\t}\n}\n{$TSRUST_HOST} {\n\t${matcher}\n\thandle /settings/* {\n\t\timport auth\n\t}\n\treverse_proxy tsrust-iptv:7180\n}\n`;
    expect(basicAuthProblems(snippet)).toEqual(['import pulls in config the scan cannot check: "import auth"', 'basic_auth must sit directly in the {$TSRUST_HOST} block, not in (auth)']);
    // Two-space indentation, basic_auth nested in a handle four spaces in.
    const nested = `{$TSRUST_HOST} {\n  ${matcher}\n  handle /x {\n    basic_auth @locked {\n      tv hash\n    }\n  }\n  reverse_proxy tsrust-iptv:7180\n}\n`;
    expect(basicAuthProblems(nested)).toEqual(['basic_auth must sit directly in the {$TSRUST_HOST} block, not in {$TSRUST_HOST} > handle /x']);
    // At the site level it passes with no indentation at all, and a brace inside a quoted string opens nothing.
    expect(basicAuthProblems(`{$TSRUST_HOST} {\n${matcher}\nbasic_auth @locked {\ntv hash\n}\nrespond /teapot "{ not a block" 418\nreverse_proxy tsrust-iptv:7180\n}\n`)).toEqual([]);
    expect(basicAuthProblems(`{\n\torder reverse_proxy before basic_auth\n}\n${'{$TSRUST_HOST}'} {\n\t${matcher}\n\tbasic_auth @locked {\n\t\ttv hash\n\t}\n\treverse_proxy tsrust-iptv:7180\n}\n`)).toEqual([
      'the order option can move basic_auth behind the proxy: "order reverse_proxy before basic_auth"',
    ]);
    expect(() => caddyLines('{$TSRUST_HOST} {\n\trespond ok\n')).toThrow(/open/);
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
