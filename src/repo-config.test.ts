// @vitest-environment node
/**
 * Release and repository config that has to agree across files. Without these checks the drift
 * shows up only when a tag is pushed, or never.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const TAURI_DIR = 'crates/iptv-tauri';
/** A repository file with line endings normalised to `\n`. */
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8').replace(/\r\n?/g, '\n');

interface TauriConf {
  version?: string;
  build?: { features?: string[] };
  bundle?: { resources?: unknown };
}
const tauriConf = (file = 'tauri.conf.json'): TauriConf => JSON.parse(read(`${TAURI_DIR}/${file}`)) as TauriConf;

// ---- Minimal TOML reading: string arrays and strings in one table -----------------------------

/** The body of TOML table `name` (`''` is the root table), with `#` comments removed. */
function tomlTable(text: string, name: string): string {
  const body: string[] = [];
  let current = '';
  for (const raw of text.split('\n')) {
    const line = raw.replace(/^((?:[^#"']|"(?:[^"\\]|\\.)*"|'[^']*')*)#.*$/, '$1');
    const header = /^\s*\[\[?\s*([^[\]]+?)\s*\]\]?\s*$/.exec(line);
    if (header) current = header[1] ?? '';
    else if (current === name) body.push(line);
  }
  return body.join('\n');
}

/** The quoted strings in a TOML array body (`"a", 'b'`). */
const tomlStrings = (arrayBody: string): string[] => [...arrayBody.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2] ?? '');

/** `key = [ ... ]` in a table body (the array may span lines), or undefined when the key is absent. */
function tomlStringArray(table: string, key: string): string[] | undefined {
  const m = new RegExp(`^\\s*${key}\\s*=\\s*\\[([^\\]]*)\\]`, 'm').exec(table);
  return m ? tomlStrings(m[1] ?? '') : undefined;
}

// ---- Licence lists ---------------------------------------------------------------------------

// cargo-deny approves Cargo.lock against deny.toml [licenses] allow; cargo-about writes notices only
// for about.toml `accepted`. A licence on one list only fails the release or ships unapproved.
describe('Rust licence lists', () => {
  it('about.toml `accepted` lists exactly the licences in deny.toml [licenses] allow', () => {
    const accepted = tomlStringArray(tomlTable(read('about.toml'), ''), 'accepted');
    const allowed = tomlStringArray(tomlTable(read('deny.toml'), 'licenses'), 'allow');
    expect(accepted, 'about.toml has no `accepted = [...]`').toBeDefined();
    expect(allowed, 'deny.toml [licenses] has no `allow = [...]`').toBeDefined();
    expect(
      [...(accepted ?? [])].sort(),
      'about.toml `accepted` and deny.toml [licenses] `allow` must name the same licences (order in about.toml still picks the licence of an OR)',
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
 * Lines of a release workflow that turn on the `updater` feature or upload updater JSON.
 * tauri-action uploads latest.json unless a step sets `includeUpdaterJson: false`.
 */
function releaseUpdaterProblems(workflow: string): string[] {
  const lines = workflow.split('\n').map((l) => l.replace(/(^|\s)#.*$/, '$1'));
  const problems: string[] = [];
  lines.forEach((line, i) => {
    // Cargo's short flag is -F, the Tauri CLI's (tauri-action `args`) is -f; values come as `-f x`, `-f=x` or `-fx`.
    const flag = /--features\b|(^|[\s'"])-[fF](?=[\s='"]|$|updater\b)/.test(line) && /(?:\b|(?<=-[fF]))updater\b/.test(line);
    if (flag || /--all-features\b/.test(line)) problems.push(`line ${i + 1} turns on the updater feature: ${line.trim()}`);
    const json = /^\s*includeUpdaterJson\s*:\s*(.*?)\s*$/.exec(line);
    if (json && !/^['"]?false['"]?$/.test(json[1] ?? '')) problems.push(`line ${i + 1} uploads updater JSON: ${line.trim()}`);
  });
  // A YAML list item (a step, among others) runs from its `- ` line to the next one.
  const starts = lines.flatMap((l, i) => (/^\s*-\s/.test(l) ? [i] : []));
  starts.forEach((start, k) => {
    const item = lines.slice(start, starts[k + 1]);
    if (item.some((l) => /\buses\s*:\s*['"]?tauri-apps\/tauri-action\b/.test(l)) && !item.some((l) => /^\s*includeUpdaterJson\s*:\s*['"]?false\b/.test(l))) {
      problems.push(`the tauri-action step at line ${start + 1} does not set includeUpdaterJson: false`);
    }
  });
  return problems;
}

// Shipped builds never check for updates: tauri.conf.json has only a placeholder endpoint and an
// empty pubkey, and the owner has not turned the updater on.
describe('shipped builds do not check for updates', () => {
  it('no default feature or Tauri config build.features turns on the updater', () => {
    expect([...defaultFeatures(read(`${TAURI_DIR}/Cargo.toml`))], 'iptv-tauri `updater` is on by default').not.toContain('updater');
    const configs = readdirSync(join(ROOT, TAURI_DIR)).filter((f) => /^tauri(\.[\w-]+)?\.conf\.json$/i.test(f));
    const enabling = configs.filter((f) => (tauriConf(f).build?.features ?? []).some((feature) => /\bupdater$/.test(feature)));
    expect(enabling, 'build.features is passed to every `tauri build`, so the updater would ship').toEqual([]);
  });

  it('flags a release workflow that enables the updater or uploads updater JSON', () => {
    const workflow = [
      'jobs:',
      '  desktop:',
      '    steps:',
      '      - uses: tauri-apps/tauri-action@v0',
      '        with:',
      '          args: --target universal-apple-darwin -f updater',
      '          includeUpdaterJson: true',
      '      - run: cargo build --features iptv-tauri/updater',
      '      - run: pnpm tauri build -Fupdater',
      '      - run: cargo build --all-features',
      '      - run: cargo build -Fother --features="a b" # not --features updater',
      '      - uses: tauri-apps/tauri-action@v0',
      '        with:',
      "          includeUpdaterJson: 'false'",
    ].join('\n');
    expect(releaseUpdaterProblems(workflow)).toEqual([
      'line 6 turns on the updater feature: args: --target universal-apple-darwin -f updater',
      'line 7 uploads updater JSON: includeUpdaterJson: true',
      'line 8 turns on the updater feature: - run: cargo build --features iptv-tauri/updater',
      'line 9 turns on the updater feature: - run: pnpm tauri build -Fupdater',
      'line 10 turns on the updater feature: - run: cargo build --all-features',
      'the tauri-action step at line 4 does not set includeUpdaterJson: false',
    ]);
  });

  it('release.yml never enables the updater or uploads updater JSON', () => {
    expect(releaseUpdaterProblems(read('.github/workflows/release.yml')), 'releases ship without the updater until the owner turns it on').toEqual([]);
  });
});

// ---- LICENSE and NOTICE ship with the app ----------------------------------------------------

// Both MIT licences (this project's and IPTVnator's in NOTICE) ask for their notice in every copy:
// the desktop bundle and the server image.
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
    const args = /^COPY\s+(.*)$/i.exec(line)?.[1]?.split(/\s+/);
    if (!args || args.some((a) => a.startsWith('--from'))) continue;
    const paths = args.filter((a) => !a.startsWith('--'));
    const dest = paths.pop();
    files.push(...paths.filter((src) => dest === `${IMAGE_DOC_DIR}/` || dest === `${IMAGE_DOC_DIR}/${src}`));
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

// The release job compares these three only when a tag is pushed; this fails on the commit that
// lets them drift (a Cargo-only bump also changes app.info).
describe('one app version', () => {
  it('package.json, Cargo.toml [workspace.package] and tauri.conf.json carry the same version', () => {
    const pkg = (JSON.parse(read('package.json')) as { version?: string }).version;
    const cargo = /^\s*version\s*=\s*"([^"]*)"/m.exec(tomlTable(read('Cargo.toml'), 'workspace.package'))?.[1];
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

// ---- Workflow actions run on Node 24 ---------------------------------------------------------

// The first major of each JavaScript action whose action.yml runs on node24. setup-node starts at 6
// because v5 turns on pnpm caching from packageManager before `corepack enable` puts pnpm on PATH.
// Composite and docker actions, Swatinem/rust-cache@v2 and tauri-apps/tauri-action@v0 already run
// without Node 20, so they are not listed.
const NODE24_MAJORS: Record<string, number> = {
  'actions/checkout': 5,
  'actions/setup-node': 6,
  'actions/cache': 5,
  'actions/upload-artifact': 6,
  'actions/download-artifact': 7,
  'docker/setup-buildx-action': 4,
  'docker/build-push-action': 7,
  'docker/login-action': 4,
  'docker/metadata-action': 6,
};

/**
 * `uses:` lines of a workflow that pin an action in NODE24_MAJORS below its first Node 24 major. An
 * action in a folder of the repository (actions/cache/restore) counts as the repository's.
 */
function node20Uses(workflow: string): string[] {
  return workflow.split('\n').flatMap((raw, i) => {
    const m = /^\s*(?:-\s+)?uses\s*:\s*['"]?([\w.-]+\/[\w.-]+)(?:\/[\w./-]+)?@v(\d+)\b/.exec(raw.replace(/(^|\s)#.*$/, '$1'));
    const action = m?.[1] ?? '';
    const min = NODE24_MAJORS[action];
    return min !== undefined && Number(m?.[2]) < min ? [`line ${i + 1}: ${action}@v${m?.[2] ?? ''} needs v${min} or later`] : [];
  });
}

describe('workflow actions run on Node 24', () => {
  it('flags actions pinned below their first Node 24 major', () => {
    const workflow = [
      'steps:',
      '  - uses: actions/checkout@v4',
      '  - uses: actions/checkout@v7',
      "  - uses: 'actions/setup-node@v5.0.0'",
      '    uses: docker/build-push-action@v6 # pinned',
      '  - uses: dtolnay/rust-toolchain@stable',
      '  # - uses: actions/cache@v4',
      '  - uses: tauri-apps/tauri-action@v0',
      '  - uses: actions/cache/restore@v4',
      '  - uses: actions/cache/save@v5',
    ].join('\n');
    expect(node20Uses(workflow)).toEqual([
      'line 2: actions/checkout@v4 needs v5 or later',
      'line 4: actions/setup-node@v5 needs v6 or later',
      'line 5: docker/build-push-action@v6 needs v7 or later',
      'line 9: actions/cache@v4 needs v5 or later',
    ]);
  });

  it('no workflow runs an action on Node 20', () => {
    const dir = '.github/workflows';
    const files = readdirSync(join(ROOT, dir)).filter((f) => /\.ya?ml$/.test(f));
    const problems = files.flatMap((f) => node20Uses(read(`${dir}/${f}`)).map((p) => `${f} ${p}`));
    expect(problems, 'GitHub warns on every job that runs a Node 20 action; use the major NODE24_MAJORS names or a later one').toEqual([]);
  });
});
