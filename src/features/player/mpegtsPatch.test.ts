/**
 * The app loads mpegts.js from its prebuilt bundle (`dist/mpegts.js`, the package's `main`), not
 * from its source tree. The committed patch (pnpm `patchedDependencies` in package.json) therefore
 * has to change the bundle as well as the source: a source-only change still passes review and the
 * worker-factory test (mpegtsWorker.test.ts loads the source), but never reaches the player.
 *
 * Checked against the committed patch and the installed, patched package:
 * - any change to the patched source bumps `iptvPatchRevision`: the patch's source changes are
 *   pinned (a hash) together with their revision, so a source-only edit that keeps the revision
 *   fails, and a bump has to be pinned on purpose;
 * - the patch's bundle section, and the installed bundle, report the same `iptvPatchRevision` as
 *   the patched source, so the bump (and the rebuild that comes with it) reached the bundle;
 * - every string and property name the patch adds to the source is in the bundle (the bundler
 *   shortens local names, but keeps strings and property names);
 * - the worker factory's spare-worker hand-off, which has only local names, has its minified shape.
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
 * The patch's source changes when `iptvPatchRevision` was last bumped. A change to the patched
 * source must bump the revision in the source and the bundle, then update this pin with the values
 * the failing test prints.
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

/** What the patch changes in the source: each file's name and the code lines it adds or removes (comment lines left out). */
function sourceChange(patch: string): string {
  return sourceSections(patch)
    .map((section) => {
      const [header = '', ...lines] = section.split('\n');
      const code = lines.filter((line) => /^[+-](?!\+\+ |-- )/.test(line) && !/^[+-]\s*(?:\/\/|\/\*|\*)/.test(line));
      return [header, ...code].join('\n');
    })
    .join('\n');
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/** The revision and source-change hash a patch would be pinned with. */
function pinOf(patch: string): { revision: string; sha256: string } {
  const revision = REVISION.exec(sourceSections(patch).flatMap(addedLines).join('\n'))?.[2] ?? 'none';
  return { revision, sha256: sha256(sourceChange(patch)) };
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

/** Problems when the patch's bundle section does not set the revision its source sections set. */
function patchRevisionProblems(patch: string): string[] {
  const bundle = sections(patch).find((file) => file.startsWith('a/dist/mpegts.js b/dist/mpegts.js'));
  if (!bundle) return ['the patch does not change dist/mpegts.js'];
  return revisionProblems(sourceSections(patch).flatMap(addedLines).join('\n'), addedLines(bundle).join('\n'));
}

/** Problems when the bundle does not carry the patched source's `iptvPatchRevision`. */
function revisionProblems(source: string, bundle: string): string[] {
  const want = REVISION.exec(source)?.[2];
  if (!want) return ['the patched source sets no iptvPatchRevision'];
  const got = REVISION.exec(bundle)?.[2];
  return got === want ? [] : [`bundle iptvPatchRevision is ${got ?? 'missing'}, source says ${want}`];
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
 * 6 characters) on the lines a patch adds under `src/`. Comment lines are skipped.
 */
function addedSourceMarkers(patch: string): string[] {
  const markers = new Set<string>();
  for (const file of sourceSections(patch)) {
    for (const added of addedLines(file)) {
      const line = added.replace(/\s\/\/.*$/, '');
      if (/^\s*(?:\/\/|\/\*|\*)/.test(line)) continue;
      for (const chunk of stringChunks(line)) if (chunk.trim().length >= 6) markers.add(chunk);
      const code = line.replace(/(['"`])(?:\\.|(?!\1)[^\\])*\1/g, '""');
      for (const m of code.matchAll(/\.([A-Za-z_$][\w$]{5,})\b/g)) markers.add(m[1]!);
      // An object key (`name: value`) or a method definition (`name(args) {`).
      const member = /^\s*(?:(?:async|static|get|set)\s+)*([A-Za-z_$][\w$]{5,})\s*(?::(?!:)|\([^)]*\)\s*(?::[^{]*)?\{\s*$)/.exec(code);
      if (member) markers.add(member[1]!);
    }
  }
  return [...markers];
}

/**
 * Markers of the patch's source changes that the bundle lacks. A name must be a whole name there,
 * so a name shortened to the start of another (`archiveStall`) is not found in `archiveStallTimeout`.
 */
function missingFromBundle(patch: string, bundle: string): string[] {
  const has = (marker: string) => (isName(marker) ? wholeName(marker).test(bundle) : bundle.includes(marker));
  return addedSourceMarkers(patch).filter((marker) => !has(marker));
}

/** A marker that is a property, method or key name rather than string text. */
const isName = (marker: string) => /^[A-Za-z_$][\w$]*$/.test(marker);

/** The name as a whole name, not part of a longer one. */
const wholeName = (name: string, flags = '') => new RegExp(`(?<![\\w$])${name.replace(/\$/g, '\\$')}(?![\\w$])`, flags);

/**
 * The patched worker factory hands the waiting spare worker to the next player
 * (`if (!options.all && !options.bare && workerUrls[moduleId])`), minified.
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

  it('bundle reports the same iptvPatchRevision as the patched source', () => {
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
    it('flags a bundle built before the revision bump', () => {
      const source = "mpegts.iptvPatchRevision = 'archive-seek-15';";
      expect(revisionProblems(source, 'B.iptvPatchRevision="archive-seek-14",')).toEqual([
        'bundle iptvPatchRevision is archive-seek-14, source says archive-seek-15',
      ]);
      expect(revisionProblems(source, 'B.iptvPatchRevision="archive-seek-15",')).toEqual([]);
    });

    describe('source pin', () => {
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
      const pin = pinOf(synthetic);

      it('passes an unchanged source, a comment-only change and a bundle-only change', () => {
        expect(pin.revision).toBe('r1');
        expect(sourcePinProblems(synthetic, pin)).toEqual([]);
        expect(sourcePinProblems(synthetic.replace('+mpegts.iptvPatchRevision', '+// Says which patch is loaded.\n+mpegts.iptvPatchRevision'), pin)).toEqual([]);
        expect(sourcePinProblems(synthetic.replace('B.x=1e4', 'B.x=2e4'), pin)).toEqual([]);
        expect(patchRevisionProblems(synthetic)).toEqual([]);
      });

      it('flags a source change that keeps the revision, and asks to pin a bump', () => {
        const stillR1 = ["the patch changes mpegts.js's source, but iptvPatchRevision is still r1: bump it in the source and the bundle"];
        expect(sourcePinProblems(synthetic.replace('10000', '20000'), pin)).toEqual(stillR1);
        expect(sourcePinProblems(synthetic.replace('dts <= dts', 'dts < dts'), pin)).toEqual(stillR1);
        const bumped = synthetic.replace('10000', '20000').replace("'r1'", "'r2'");
        expect(sourcePinProblems(bumped, pin)).toEqual([`the patched source is now revision r2: set SOURCE_PIN to { revision: 'r2', sha256: '${pinOf(bumped).sha256}' }`]);
        // The bump has to reach the patch's bundle section too.
        expect(patchRevisionProblems(bumped)).toEqual(['bundle iptvPatchRevision is r1, source says r2']);
        const sourceOnly = sourceSections(synthetic)
          .map((file) => `diff --git ${file}`)
          .join('');
        expect(patchRevisionProblems(sourceOnly)).toEqual(['the patch does not change dist/mpegts.js']);
      });

      it('flags an edit to the real patch\'s source that keeps its revision', () => {
        // The first number on an added source code line, one higher.
        const at = patch.search(/^diff --git a\/src\//m);
        const edited =
          patch.slice(0, at) +
          patch.slice(at).replace(/^(\+(?!\+\+ )(?!\s*(?:\/\/|\/\*|\*))(?!.*iptvPatchRevision)\D*)(\d+)/m, (_, head: string, n: string) => `${head}${Number(n) + 1}`);
        expect(edited).not.toBe(patch);
        const current = pinOf(patch);
        expect(sourcePinProblems(edited, current)).toEqual([
          `the patch changes mpegts.js's source, but iptvPatchRevision is still ${current.revision}: bump it in the source and the bundle`,
        ]);
      });
    });

    it('flags source additions the bundle lacks', () => {
      const synthetic = [
        'diff --git a/src/core/thing.js b/src/core/thing.js',
        '+++ b/src/core/thing.js',
        '+    // a comment mentioning someOptionInAComment',
        "+    if (this._config.brandNewOption) Log.v(this.TAG, `[IPTV-TS] skipped ${n} at ${pos}`);",
        '+    reopenArchive(from) {',
        '+    localName = 1;',
        'diff --git a/d.ts/src/thing.d.ts b/d.ts/src/thing.d.ts',
        '+    typeOnlyName: number;',
      ].join('\n');
      expect(addedSourceMarkers(synthetic).sort()).toEqual(['[IPTV-TS] skipped ', '_config', 'brandNewOption', 'reopenArchive'].sort());
      expect(missingFromBundle(synthetic, 'e._config.brandNewOption&&t.v(this.TAG,"[IPTV-TS] skipped "+n)')).toEqual(['reopenArchive']);
      // A name is matched whole: brandNewOption is not in brandNewOptionMs.
      expect(missingFromBundle(synthetic, 'e._config.brandNewOptionMs&&t.v(this.TAG,"[IPTV-TS] skipped "+n),e.reopenArchive()')).toEqual(['brandNewOption']);
      // The real patch against a bundle that missed one of its names, then one of its strings.
      const markers = addedSourceMarkers(patch);
      const name = markers.find(isName) ?? '';
      const text = markers.find((marker) => !isName(marker)) ?? '';
      expect(missingFromBundle(patch, bundle.replace(wholeName(name, 'g'), 'x'))).toContain(name);
      expect(missingFromBundle(patch, bundle.replaceAll(text, 'x'))).toContain(text);
    });

    it('flags a bundle without the spare-worker hand-off', () => {
      expect('return function(e,t){if(t=t||{},!t.all&&!t.bare&&c[e]){var r=p[e]||new self.Worker(c[e]);').toMatch(SPARE_WORKER_HANDOFF);
      expect('return function(e,t){t=t||{};var n={main:i.m}').not.toMatch(SPARE_WORKER_HANDOFF);
    });
  });
});
