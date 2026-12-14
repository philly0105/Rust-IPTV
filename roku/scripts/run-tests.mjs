// Runs every tests/*.test.brs in the BrightScript interpreter (@rokucommunity/brs), which needs no
// Roku. A test file's first line names the libs it runs against, relative to app/components/lib:
//
//   ' @libs: Util.brs Model.brs
//
// The interpreter exits 0 even on a runtime error, so a file passes only when its output ends with
// "ALL PASSED" and holds no "FAIL" line. tests/support/assert.brs (eq, ok, isInvalid, eqJson,
// finish) is loaded before every test. `npm test -- store` runs only the files whose name holds
// "store".
//
// The interpreter's JS entry runs under this Node (process.execPath): on Windows, Node refuses to
// spawn node_modules/.bin/brs.cmd without a shell (EINVAL).
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'node_modules', '@rokucommunity', 'brs', 'bin', 'cli.js');
const libDir = join(root, 'app', 'components', 'lib');
const testDir = join(root, 'tests');
const assertLib = join(testDir, 'support', 'assert.brs');
const filters = process.argv.slice(2).map((f) => f.toLowerCase());

if (!existsSync(cli)) {
  process.stdout.write('The BrightScript interpreter is missing: run npm ci in roku/ first\n');
  process.exit(1);
}

const tests = readdirSync(testDir)
  .filter((f) => f.endsWith('.test.brs'))
  .filter((f) => filters.length === 0 || filters.some((x) => f.toLowerCase().includes(x)))
  .sort();

/** The libs a test names on its first line, as absolute paths; throws when one is missing. */
function libsOf(test) {
  const first = readFileSync(join(testDir, test), 'utf8').split(/\r?\n/, 1)[0] ?? '';
  const match = /^'\s*@libs:\s*(.*)$/.exec(first.trim());
  if (!match) throw new Error(`its first line must be "' @libs: File.brs ..."`);
  return match[1]
    .split(/\s+/)
    .filter(Boolean)
    .map((name) => {
      const path = join(libDir, name);
      if (!existsSync(path)) throw new Error(`it names ${name}, which is not in app/components/lib`);
      return path;
    });
}

let failed = 0;
for (const test of tests) {
  let libs;
  try {
    libs = libsOf(test);
  } catch (err) {
    failed += 1;
    process.stdout.write(`FAIL ${test}: ${err.message}\n`);
    continue;
  }
  const run = spawnSync(process.execPath, [cli, assertLib, ...libs, join(testDir, test)], {
    encoding: 'utf8',
    cwd: root,
    env: { ...process.env, FORCE_COLOR: '0' },
  });
  const out = `${run.stdout ?? ''}${run.stderr ?? ''}${run.error ? `\n${run.error.message}` : ''}`;
  const lines = out.trim().split(/\r?\n/);
  const checks = lines.map((l) => /^PASSED (\d+) checks/.exec(l.trim())).find(Boolean)?.[1];
  const ok =
    run.status === 0 && lines.at(-1)?.trim() === 'ALL PASSED' && !lines.some((l) => l.startsWith('FAIL'));
  if (ok) {
    process.stdout.write(`ok   ${test}${checks ? ` (${checks} checks)` : ''}\n`);
  } else {
    failed += 1;
    process.stdout.write(`FAIL ${test}\n${out.trim()}\n\n`);
  }
}

if (tests.length === 0) {
  process.stdout.write('No tests found\n');
  process.exit(1);
}
process.stdout.write(`\n${tests.length - failed} of ${tests.length} test files passed\n`);
process.exit(failed > 0 ? 1 : 0);
