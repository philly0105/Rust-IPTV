/**
 * The app loads mpegts.js from its prebuilt bundle (`dist/mpegts.js`), so the committed patch
 * (pnpm `patchedDependencies`) must change the bundle as well as the source: a source-only change
 * passes review and the source-based tests but never reaches the player. Any source change must
 * bump `iptvPatchRevision` (the source hunks are pinned with it), the bundle must carry the same
 * revision, and the strings and property names the patch adds to the source must be in the bundle.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..', '..');
const read = (path: string) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');

const BUNDLE_PATH = createRequire(import.meta.url).resolve('mpegts.js');
const PACKAGE_DIR = dirname(dirname(BUNDLE_PATH));

function patchPath(): string {
  const pkg = JSON.parse(read(join(ROOT, 'package.json'))) as { pnpm?: { patchedDependencies?: Record<string, string> } };
  const entry = Object.entries(pkg.pnpm?.patchedDependencies ?? {}).find(([name]) => name.startsWith('mpegts.js@'));
  if (!entry) throw new Error('package.json has no mpegts.js entry in pnpm.patchedDependencies');
  return join(ROOT, entry[1]);
}

const REVISION = /\biptvPatchRevision\s*=\s*(['"])([^'"]+)\1/;

/**
 * The patch's source changes when `iptvPatchRevision` was last bumped. After a source change, bump
 * the revision in the source and the bundle, then set this to the values the failing test prints.
 */
const SOURCE_PIN = { revision: 'archive-seek-14', sha256: '5d69c3ec2aa3e7bd2e420718c863eba34304e2bcbbedea97fde9f06347cd1041' };

/** The patch's per-file sections, each starting after `diff --git `. */
const sections = (patch: string) => patch.split(/^diff --git /m).slice(1);

/** Sections for the package's source (`src/…`), not its type declarations or bundle. */
const sourceSections = (patch: string) => sections(patch).filter((file) => / b\/src\/\S+\.(?:js|ts)$/.test(file.slice(0, file.indexOf('\n'))));

/** The lines a section adds, without the `+`. */
const addedLines = (section: string) =>
  section
    .split('\n')
    .filter((line) => line.startsWith('+') && !line.startsWith('+++'))
    .map((line) => line.slice(1));

/** The revision a patch's source sets, and a hash of each source file's name and the code lines it adds or removes (comment lines left out). */
function pinOf(patch: string): { revision: string; sha256: string } {
  const change = sourceSections(patch)
    .map((section) => {
      const [header = '', ...lines] = section.split('\n');
      return [header, ...lines.filter((line) => /^[+-](?!\+\+ |-- )/.test(line) && !/^[+-]\s*(?:\/\/|\/\*|\*)/.test(line))].join('\n');
    })
    .join('\n');
  const revision = REVISION.exec(sourceSections(patch).flatMap(addedLines).join('\n'))?.[2] ?? 'none';
  return { revision, sha256: createHash('sha256').update(change).digest('hex') };
}

/** Problems when the patched source changed without a revision bump, or a bump was not pinned. */
function sourcePinProblems(patch: string, pin: { revision: string; sha256: string }): string[] {
  const now = pinOf(patch);
  if (now.sha256 === pin.sha256) return now.revision === pin.revision ? [] : [`SOURCE_PIN names revision ${pin.revision}, the patch sets ${now.revision}`];
  if (now.revision === pin.revision) {
    return [`the patch changes mpegts.js's source, but iptvPatchRevision is still ${pin.revision}: bump it in the source and the bundle`];
  }
  return [`the patched source is now revision ${now.revision}: set SOURCE_PIN to { revision: '${now.revision}', sha256: '${now.sha256}' }`];
}

/** Problems when the bundle does not carry the patched source's `iptvPatchRevision`. */
function revisionProblems(source: string, bundle: string): string[] {
  const want = REVISION.exec(source)?.[2];
  if (!want) return ['the patched source sets no iptvPatchRevision'];
  const got = REVISION.exec(bundle)?.[2];
  return got === want ? [] : [`bundle iptvPatchRevision is ${got ?? 'missing'}, source says ${want}`];
}

/** `revisionProblems` between the patch's source sections and its bundle section. */
function patchRevisionProblems(patch: string): string[] {
  const bundle = sections(patch).find((file) => file.startsWith('a/dist/mpegts.js b/dist/mpegts.js'));
  if (!bundle) return ['the patch does not change dist/mpegts.js'];
  return revisionProblems(sourceSections(patch).flatMap(addedLines).join('\n'), addedLines(bundle).join('\n'));
}

/** Static text of the string literals on a line; template literals are cut at each `${…}`. */
function stringChunks(line: string): string[] {
  const out: string[] = [];
  for (const m of line.matchAll(/(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)) {
    const body = m[2] ?? '';
    if (m[1] !== '`') {
      out.push(body);
      continue;
    }
    let depth = 0;
    let chunk = '';
    for (let i = 0; i < body.length; i++) {
      const c = body[i];
      if (depth === 0 && c === '$' && body[i + 1] === '{') {
        out.push(chunk);
        chunk = '';
        depth = 1;
        i++;
      } else if (depth > 0) {
        if (c === '{') depth++;
        else if (c === '}') depth--;
      } else {
        chunk += c;
      }
    }
    out.push(chunk);
  }
  return out;
}

/**
 * Strings (at least 6 characters of static text) and property, method and key names (at least
 * 6 characters) on the code lines a patch adds under `src/`. The bundler shortens local names but
 * keeps these.
 */
function addedSourceMarkers(patch: string): string[] {
  const markers = new Set<string>();
  for (const added of sourceSections(patch).flatMap(addedLines)) {
    const line = added.replace(/\s\/\/.*$/, '');
    if (/^\s*(?:\/\/|\/\*|\*)/.test(line)) continue;
    for (const chunk of stringChunks(line)) if (chunk.trim().length >= 6) markers.add(chunk);
    const code = line.replace(/(['"`])(?:\\.|(?!\1)[^\\])*\1/g, '""');
    for (const m of code.matchAll(/\.([A-Za-z_$][\w$]{5,})\b/g)) markers.add(m[1]!);
    // An object key (`name: value`) or a method definition (`name(args) {`).
    const member = /^\s*(?:(?:async|static|get|set)\s+)*([A-Za-z_$][\w$]{5,})\s*(?::(?!:)|\([^)]*\)\s*(?::[^{]*)?\{\s*$)/.exec(code);
    if (member) markers.add(member[1]!);
  }
  return [...markers];
}

/** A marker that is a property, method or key name rather than string text. */
const isName = (marker: string) => /^[A-Za-z_$][\w$]*$/.test(marker);

/** Markers the bundle lacks. A name must be a whole name there: `archiveStall` is not in `archiveStallTimeout`. */
function missingFromBundle(patch: string, bundle: string): string[] {
  const has = (marker: string) => (isName(marker) ? new RegExp(`(?<![\\w$])${marker.replace(/\$/g, '\\$')}(?![\\w$])`).test(bundle) : bundle.includes(marker));
  return addedSourceMarkers(patch).filter((marker) => !has(marker));
}

/**
 * The patched worker factory hands the waiting spare worker to the next player
 * (`if (!options.all && !options.bare && workerUrls[moduleId])`), minified. It has only local names.
 */
const SPARE_WORKER_HANDOFF = /!\w+\.all&&!\w+\.bare&&\w+\[\w+\]\)\{var \w+=\w+\[\w+\]\|\|new self\.Worker\(/;

describe('the mpegts.js patch reaches the bundle the app loads', () => {
  const bundle = read(BUNDLE_PATH);
  const patch = read(patchPath());

  it('loads the dist bundle', () => {
    expect(BUNDLE_PATH.replace(/\\/g, '/')).toMatch(/\/mpegts\.js\/dist\/mpegts\.js$/);
  });

  it('a change to the patched source bumps iptvPatchRevision', () => {
    expect(sourcePinProblems(patch, SOURCE_PIN)).toEqual([]);
  });

  it('the patch\'s bundle section sets the same iptvPatchRevision as its source', () => {
    expect(patchRevisionProblems(patch)).toEqual([]);
  });

  it('the installed bundle reports the same iptvPatchRevision as the installed source', () => {
    expect(revisionProblems(read(join(PACKAGE_DIR, 'src', 'mpegts.js')), bundle)).toEqual([]);
  });

  it('every string and property name the patch adds to the source is in the bundle', () => {
    const markers = addedSourceMarkers(patch);
    // Both kinds are read: names (the archive seek options) and string text (the [IPTV-TS] trace).
    expect(markers.filter(isName).length).toBeGreaterThan(0);
    expect(markers.filter((marker) => !isName(marker)).length).toBeGreaterThan(0);
    expect(missingFromBundle(patch, bundle)).toEqual([]);
  });

  it('bundle hands a spare transmuxing worker to the next player', () => {
    expect(bundle).toMatch(SPARE_WORKER_HANDOFF);
  });

  describe('bites', () => {
    const synthetic = [
      'diff --git a/dist/mpegts.js b/dist/mpegts.js',
      '--- a/dist/mpegts.js',
      '+++ b/dist/mpegts.js',
      '-!function(){}',
      '+!function(){B.iptvPatchRevision="r1",B.x=1e4}',
      'diff --git a/src/mpegts.js b/src/mpegts.js',
      '--- a/src/mpegts.js',
      '+++ b/src/mpegts.js',
      ' mpegts.version = 1;',
      "+mpegts.iptvPatchRevision = 'r1';",
      '+    archiveStallTimeout: 10000,',
      '+            if (list[middle].dts <= dts) lower = middle + 1;',
      '',
    ].join('\n');

    it('flags a source change that keeps the revision, a bump not pinned, and a bump the bundle lacks', () => {
      const pin = pinOf(synthetic);
      expect(pin.revision).toBe('r1');
      // A comment-only or bundle-only change needs no bump.
      expect(sourcePinProblems(synthetic.replace('+mpegts.iptvPatchRevision', '+// Says which patch is loaded.\n+mpegts.iptvPatchRevision'), pin)).toEqual([]);
      expect(sourcePinProblems(synthetic.replace('B.x=1e4', 'B.x=2e4'), pin)).toEqual([]);
      expect(sourcePinProblems(synthetic.replace('dts <= dts', 'dts < dts'), pin)).toEqual([
        "the patch changes mpegts.js's source, but iptvPatchRevision is still r1: bump it in the source and the bundle",
      ]);
      const bumped = synthetic.replace('10000', '20000').replace("'r1'", "'r2'");
      expect(sourcePinProblems(bumped, pin)).toEqual([`the patched source is now revision r2: set SOURCE_PIN to { revision: 'r2', sha256: '${pinOf(bumped).sha256}' }`]);
      expect(patchRevisionProblems(synthetic)).toEqual([]);
      expect(patchRevisionProblems(bumped)).toEqual(['bundle iptvPatchRevision is r1, source says r2']);
      expect(patchRevisionProblems(sourceSections(synthetic).map((file) => `diff --git ${file}`).join(''))).toEqual(['the patch does not change dist/mpegts.js']);
    });

    it('flags source additions the bundle lacks', () => {
      const additions = [
        'diff --git a/src/core/thing.js b/src/core/thing.js',
        '+++ b/src/core/thing.js',
        '+    // a comment mentioning someOptionInAComment',
        "+    if (this._config.brandNewOption) Log.v(this.TAG, `[IPTV-TS] skipped ${n} at ${pos}`);",
        '+    reopenArchive(from) {',
        '+    localName = 1;',
        'diff --git a/d.ts/src/thing.d.ts b/d.ts/src/thing.d.ts',
        '+    typeOnlyName: number;',
      ].join('\n');
      expect(addedSourceMarkers(additions).sort()).toEqual(['[IPTV-TS] skipped ', '_config', 'brandNewOption', 'reopenArchive'].sort());
      expect(missingFromBundle(additions, 'e._config.brandNewOptionMs&&t.v(this.TAG,"[IPTV-TS] skipped "+n),e.reopenArchive()')).toEqual(['brandNewOption']);
      expect('return function(e,t){t=t||{};var n={main:i.m}').not.toMatch(SPARE_WORKER_HANDOFF);
    });
  });
});
