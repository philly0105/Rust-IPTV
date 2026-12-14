// Runs tests/*.test.brs against app/components/lib/Logic.brs in the BrightScript interpreter
// (@rokucommunity/brs), which needs no Roku. The interpreter exits 0 even on a runtime error, so a
// test file passes only when its output ends with "ALL PASSED" and holds no "FAIL" line.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const brs = join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'brs.cmd' : 'brs');
const logic = join(root, 'app', 'components', 'lib', 'Logic.brs');
const tests = readdirSync(join(root, 'tests')).filter((f) => f.endsWith('.test.brs'));

let failed = false;
for (const test of tests) {
  const run = spawnSync(brs, [logic, join(root, 'tests', test)], { encoding: 'utf8' });
  const out = `${run.stdout ?? ''}${run.stderr ?? ''}`;
  const lines = out.trim().split('\n');
  const ok = run.status === 0 && lines.at(-1) === 'ALL PASSED' && !lines.some((l) => l.startsWith('FAIL'));
  process.stdout.write(`${ok ? 'ok  ' : 'FAIL'} ${test}\n`);
  if (!ok) {
    failed = true;
    process.stdout.write(`${out}\n`);
  }
}
if (tests.length === 0) {
  process.stdout.write('No tests found\n');
  failed = true;
}
process.exit(failed ? 1 : 0);
