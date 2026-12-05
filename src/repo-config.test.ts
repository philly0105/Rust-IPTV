// @vitest-environment node
/**
 * Repository and release config that has to stay in step across files.
 *
 * - Rust licences: cargo-deny checks Cargo.lock against deny.toml [licenses] `allow`, and
 *   cargo-about writes the third-party notices from about.toml `accepted`. A licence on only one
 *   list either fails the release (`cargo about generate --fail`) or ships a crate whose licence
 *   cargo-deny never approved.
 * - Shipped builds never check for updates: iptv-tauri's `updater` feature stays out of the
 *   default features, and the release workflow neither turns it on nor uploads updater JSON.
 * - LICENSE and NOTICE ship with the desktop installer and inside the server image: both MIT
 *   licences ask for their notice in every copy.
 * - package.json, the workspace Cargo.toml and tauri.conf.json carry one app version. The release
 *   job compares them only when a tag is pushed; this fails on the commit that lets them drift.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const TAURI_DIR = 'crates/iptv-tauri';
/** A repository file with line endings normalised to `\n`. */
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8').replace(/\r\n?/g, '\n');

interface TauriConf {
  version?: string;
  bundle?: { resources?: unknown };
}
const tauriConf = (): TauriConf => JSON.parse(read(`${TAURI_DIR}/tauri.conf.json`)) as TauriConf;

// ---- Minimal TOML reading (string arrays and strings in named tables) ------------------------

/** One line without its `#` comment; a `#` inside a quoted string stays. */
function stripTomlComment(line: string): string {
  let quote: string | undefined;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === '\\' && quote === '"') i++;
      else if (c === quote) quote = undefined;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '#') return line.slice(0, i);
  }
  return line;
}

/** The body of TOML table `name` (`''` is the root table before the first header), comments removed. */
function tomlTable(text: string, name: string): string {
  const body: string[] = [];
  let current = '';
  for (const raw of text.split('\n')) {
    const line = stripTomlComment(raw);
    const header = /^\s*\[\[?\s*([^[\]]+?)\s*\]\]?\s*$/.exec(line);
    if (header) current = header[1] ?? '';
    else if (current === name) body.push(line);
  }
  return body.join('\n');
}

/** The quoted strings in a TOML array body (`"a", 'b'`). */
const tomlStrings = (arrayBody: string): string[] =>
  [...arrayBody.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2] ?? '');

/** `key = [ ... ]` in a table body (the array may span lines), or undefined when the key is absent. */
function tomlStringArray(table: string, key: string): string[] | undefined {
  const m = new RegExp(`^\\s*${key}\\s*=\\s*\\[([^\\]]*)\\]`, 'm').exec(table);
  return m ? tomlStrings(m[1] ?? '') : undefined;
}

/** `key = "value"` in a table body. */
const tomlString = (table: string, key: string): string | undefined =>
  new RegExp(`^\\s*${key}\\s*=\\s*"([^"]*)"`, 'm').exec(table)?.[1];

// ---- Licence lists ---------------------------------------------------------------------------

describe('Rust licence lists', () => {
  it('about.toml `accepted` lists exactly the licences in deny.toml [licenses] allow', () => {
    const accepted = tomlStringArray(tomlTable(read('about.toml'), ''), 'accepted');
    const allowed = tomlStringArray(tomlTable(read('deny.toml'), 'licenses'), 'allow');
    expect(accepted, 'about.toml has no `accepted = [...]`').toBeDefined();
    expect(allowed, 'deny.toml [licenses] has no `allow = [...]`').toBeDefined();
    expect(
      [...(accepted ?? [])].sort(),
      'about.toml `accepted` and deny.toml [licenses] `allow` must name the same licences: cargo-deny approves ' +
        'what deny.toml allows, cargo-about writes notices only for what about.toml accepts. Order in about.toml ' +
        'still matters (cargo-about picks the first match for an OR licence); only the set is compared here.',
    ).toEqual([...(allowed ?? [])].sort());
  });
});

// ---- No updater in shipped builds ------------------------------------------------------------

/** Features `default` turns on, following features that enable other features of the same crate. */
function defaultFeatures(cargoToml: string): Set<string> {
  const features = new Map<string, string[]>();
  for (const m of tomlTable(cargoToml, 'features').matchAll(/^\s*([\w-]+)\s*=\s*\[([^\]]*)\]/gm)) {
    features.set(m[1] ?? '', tomlStrings(m[2] ?? ''));
  }
  const on = new Set<string>();
  const visit = (name: string): void => {
    if (on.has(name)) return;
    on.add(name);
    for (const dep of features.get(name) ?? []) if (features.has(dep)) visit(dep);
  };
  visit('default');
  on.delete('default');
  return on;
}

/**
 * Places where a release workflow turns on iptv-tauri's `updater` feature or uploads updater JSON.
 * tauri-action uploads latest.json unless a step says `includeUpdaterJson: false` (its default is
 * true), so every tauri-action step has to say so.
 */
function releaseUpdaterProblems(workflow: string): string[] {
  const lines = workflow.split('\n').map((l) => l.replace(/(^|\s)#.*$/, '$1'));
  const problems: string[] = [];
  lines.forEach((line, i) => {
    // Cargo's short flag is -F, the Tauri CLI's (tauri-action `args`) is -f; both take `-F x`, `-F=x` and `-Fx`.
    if ((/--features\b|(^|[\s'"])-[fF](?=[\s='"]|$|updater\b)/.test(line) && /(?:\b|(?<=-[fF]))updater\b/.test(line)) || /--all-features\b/.test(line)) {
      problems.push(`line ${i + 1} turns on the updater feature: ${line.trim()}`);
    }
    const json = /^\s*includeUpdaterJson\s*:\s*(.*?)\s*$/.exec(line);
    if (json && !/^['"]?false['"]?$/.test(json[1] ?? '')) {
      problems.push(`line ${i + 1} uploads updater JSON: ${line.trim()}`);
    }
  });
  // Each YAML list item (a step, among others) runs from one `- ` line to the next.
  let start = 0;
  for (let i = 1; i <= lines.length; i++) {
    if (i < lines.length && !/^\s*-\s/.test(lines[i] ?? '')) continue;
    const item = lines.slice(start, i);
    if (item.some((l) => /\buses\s*:\s*['"]?tauri-apps\/tauri-action\b/.test(l)) && !item.some((l) => /^\s*includeUpdaterJson\s*:\s*['"]?false\b/.test(l))) {
      problems.push(`the tauri-action step at line ${start + 1} does not set includeUpdaterJson: false`);
    }
    start = i;
  }
  return problems;
}

describe('shipped builds do not check for updates', () => {
  it('the updater feature is not among the default features of iptv-tauri', () => {
    expect(
      [...defaultFeatures(read(`${TAURI_DIR}/Cargo.toml`))],
      'iptv-tauri `updater` is on by default, so every build would check for updates (tauri.conf.json has only a placeholder endpoint and an empty pubkey)',
    ).not.toContain('updater');
  });

  it('flags a release workflow that enables the updater or uploads updater JSON', () => {
    const workflow = [
      'jobs:',
      '  desktop:',
      '    steps:',
      '      - uses: actions/checkout@v4',
      '      - uses: tauri-apps/tauri-action@v0',
      '        with:',
      '          args: --target universal-apple-darwin --features updater',
      '      - uses: tauri-apps/tauri-action@v0',
      '        with:',
      '          includeUpdaterJson: true',
      '      - run: cargo build --all-features',
    ].join('\n');
    expect(releaseUpdaterProblems(workflow)).toEqual([
      'line 7 turns on the updater feature: args: --target universal-apple-darwin --features updater',
      'line 10 uploads updater JSON: includeUpdaterJson: true',
      'line 11 turns on the updater feature: - run: cargo build --all-features',
      'the tauri-action step at line 5 does not set includeUpdaterJson: false',
      'the tauri-action step at line 8 does not set includeUpdaterJson: false',
    ]);
    // The short flags: Tauri CLI -f (as in a matrix `args` entry), Cargo -F, attached or quoted values.
    const short = [
      '          args: --target universal-apple-darwin -f updater',
      "      - run: cargo build -F 'updater'",
      '      - run: pnpm tauri build -fupdater',
      '      - run: cargo build -F=updater',
      '      - run: cargo build -Fother --features="a b"',
    ].join('\n');
    expect(releaseUpdaterProblems(short)).toEqual([
      'line 1 turns on the updater feature: args: --target universal-apple-darwin -f updater',
      "line 2 turns on the updater feature: - run: cargo build -F 'updater'",
      'line 3 turns on the updater feature: - run: pnpm tauri build -fupdater',
      'line 4 turns on the updater feature: - run: cargo build -F=updater',
    ]);
    // Comments that mention the feature are fine.
    expect(releaseUpdaterProblems('# no --features updater here\n      - uses: tauri-apps/tauri-action@v0\n        with:\n          includeUpdaterJson: false')).toEqual([]);
  });

  it('release.yml never enables the updater or uploads updater JSON', () => {
    expect(releaseUpdaterProblems(read('.github/workflows/release.yml')), 'releases ship without the updater until the owner turns it on').toEqual([]);
  });
});

// ---- LICENSE and NOTICE ship with the app ----------------------------------------------------

const IMAGE_DOC_DIR = '/usr/share/doc/tsrust-iptv';

/** Files the final stage of a Dockerfile copies from the build context into IMAGE_DOC_DIR. */
function imageDocFiles(dockerfile: string): string[] {
  const instructions = dockerfile
    .split('\n')
    .filter((l) => !l.trim().startsWith('#'))
    .join('\n')
    .replace(/\\\n/g, ' ')
    .split('\n')
    .map((l) => l.trim());
  const runtime = instructions.slice(instructions.findLastIndex((l) => /^FROM\s/i.test(l)) + 1);
  const files: string[] = [];
  for (const line of runtime) {
    const copy = /^COPY\s+(.*)$/i.exec(line);
    if (!copy) continue;
    const args = (copy[1] ?? '').split(/\s+/);
    if (args.some((a) => a.startsWith('--from'))) continue;
    const paths = args.filter((a) => !a.startsWith('--'));
    const dest = paths.pop();
    for (const src of paths) {
      if (dest === `${IMAGE_DOC_DIR}/` || dest === `${IMAGE_DOC_DIR}/${src}`) files.push(src);
    }
  }
  return files;
}

describe('LICENSE and NOTICE ship with the app', () => {
  it('the desktop bundle puts LICENSE and NOTICE beside the app', () => {
    expect(tauriConf().bundle?.resources, 'tauri.conf.json bundle.resources must map ../../LICENSE and ../../NOTICE').toMatchObject({
      '../../LICENSE': 'LICENSE',
      '../../NOTICE': 'NOTICE',
    });
    for (const file of ['LICENSE', 'NOTICE']) expect(existsSync(join(ROOT, file)), `${file} is missing at the repository root`).toBe(true);
  });

  it('counts only doc copies made in the final image stage', () => {
    const dockerfile = [
      'FROM node:24 AS web',
      'COPY LICENSE /usr/share/doc/tsrust-iptv/LICENSE',
      'FROM debian:bookworm-slim',
      '# COPY NOTICE /usr/share/doc/tsrust-iptv/',
      'COPY --from=web /src/NOTICE /usr/share/doc/tsrust-iptv/',
      'COPY README.md \\',
      '     /usr/share/doc/tsrust-iptv/',
    ].join('\n');
    expect(imageDocFiles(dockerfile)).toEqual(['README.md']);
  });

  it('the server image keeps LICENSE and NOTICE in /usr/share/doc/tsrust-iptv/', () => {
    expect(imageDocFiles(read('Dockerfile')), 'the final image stage must COPY LICENSE and NOTICE into /usr/share/doc/tsrust-iptv/').toEqual(
      expect.arrayContaining(['LICENSE', 'NOTICE']),
    );
  });
});

// ---- One app version -------------------------------------------------------------------------

describe('one app version', () => {
  it('package.json, Cargo.toml [workspace.package] and tauri.conf.json carry the same version', () => {
    const pkg = (JSON.parse(read('package.json')) as { version?: string }).version;
    const cargo = tomlString(tomlTable(read('Cargo.toml'), 'workspace.package'), 'version');
    // Tauri takes a version literal, a path to a package.json-like file, or nothing (Cargo's version).
    const conf = tauriConf().version;
    const tauri = conf === undefined ? cargo : conf.endsWith('.json') ? (JSON.parse(read(join(TAURI_DIR, conf))) as { version?: string }).version : conf;
    expect(pkg, 'package.json has no version').toBeDefined();
    expect(
      { 'Cargo.toml [workspace.package]': cargo, 'tauri.conf.json': tauri },
      `bump the version everywhere at once: package.json says ${pkg}, and the release job rejects a tag that does not match all three`,
    ).toEqual({ 'Cargo.toml [workspace.package]': pkg, 'tauri.conf.json': pkg });
  });
});
