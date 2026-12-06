// @vitest-environment node
/**
 * Vitest fixes a test's timeout when `it()` registers it, from the config at that moment. A
 * `vi.setConfig({ testTimeout })` inside a hook or a test runs after registration and changes
 * nothing: the file's tests keep the 5 s default. Call it at module scope, before the tests.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const TEST_FILE = /\.test\.tsx?$/;
const SELF = 'test-timeouts.test.ts';
const COMMENT = /^\s*(\/\/|\/\*|\*)/;
/** A call that does not start its line is inside a block (or after a hook on the same line). */
const lateCall = (line: string): boolean => !COMMENT.test(line) && /\bvi\.setConfig\(/.test(line) && !/^vi\.setConfig\(/.test(line);

describe('test timeouts', () => {
  it('flags calls inside hooks, on one line or several, and passes module-scope calls', () => {
    expect(lateCall('  vi.setConfig({ testTimeout: 20_000 });')).toBe(true);
    expect(lateCall('beforeAll(() => { vi.setConfig({ testTimeout: 20_000 }); });')).toBe(true);
    expect(lateCall('vi.setConfig({ testTimeout: 20_000 });')).toBe(false);
    expect(lateCall(' * A `vi.setConfig({ testTimeout })` in a hook')).toBe(false);
  });

  it('vi.setConfig is called at module scope, not inside a block', () => {
    const late: string[] = [];
    for (const rel of readdirSync(__dirname, { recursive: true, encoding: 'utf8' })) {
      if (!TEST_FILE.test(rel) || rel === SELF) continue;
      readFileSync(join(__dirname, rel), 'utf8')
        .split(/\r?\n/)
        .forEach((line, i) => {
          if (lateCall(line)) late.push(`src/${rel.replace(/\\/g, '/')}:${i + 1}`);
        });
    }
    expect(late).toEqual([]);
  });
});
