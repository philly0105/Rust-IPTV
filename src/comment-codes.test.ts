// @vitest-environment node
/**
 * Comments say why in plain words, not with the codes of past audits, runs and spec contracts
 * ("LG-13", "Run 2 C8", "contract C4", "check 10"): the documents behind those codes are gone, so a
 * code tells the next reader nothing. Older comments still carry some, so this is a ratchet: the
 * count may only go down. When you remove codes, lower MAX_CODES to the new count.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const MAX_CODES = 1489;

const ROOT = join(__dirname, '..');
const SCAN = ['src', 'crates', 'e2e', 'tools'];
const SKIP_DIRS = new Set(['node_modules', 'target', 'dist', 'vendor', 'fixtures']);
const SELF = 'src/comment-codes.test.ts';
const CODE_FILE = /\.(rs|ts|tsx|mjs|js|css)$/;

const CODES = [
  // LG-13, SS-4, EPGRS-2; not encodings, hashes or time zones.
  /(?<![\w-])(?!(?:UTF|SHA|GMT|ISO|MAG|CP|AES|RFC|MPEG)-)[A-Z][A-Z0-9]{1,5}-\d+[a-z]?(?![\w-])/g,
  /\bRun \d+\b/g,
  /\b(?:contract|amendment) [A-Z]\d+\b/g,
  /\bcheck \d+\b/gi,
  /\bSPEC\b(?!_)/g,
  /(?<![\w-])(?:C|SC)\d{1,2}(?![\w-])/g,
];

/** The comment text of a source file: whole comment lines and the tail after a trailing `//`. */
function commentText(src: string): string {
  const out: string[] = [];
  for (const line of src.split(/\r?\n/)) {
    const t = line.trim();
    if (/^(\/\/|\/\*|\*|\{\/\*)/.test(t)) out.push(t);
    else {
      const m = /(?:^|[^:"'`\\])\/\/(.*)$/.exec(line);
      if (m) out.push(m[1]!);
    }
  }
  return out.join('\n');
}

const codesIn = (src: string): string[] => {
  const text = commentText(src);
  return CODES.flatMap((re) => text.match(re) ?? []);
};

function walk(rel: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(ROOT, rel))) {
    const child = `${rel}/${name}`;
    if (statSync(join(ROOT, child)).isDirectory()) {
      if (!SKIP_DIRS.has(name)) walk(child, out);
    } else if (CODE_FILE.test(name) && child !== SELF) out.push(child);
  }
  return out;
}

describe('audit and run codes in comments', () => {
  it('finds codes in comments only', () => {
    const src = [
      '//! Backup import (Run 2 contract C8).',
      'const url = "http://example.com/LG-1"; // LG-13: same group',
      ' * the UTF-8 and SHA-256 paths, Etc/GMT-2 (check 4)',
      'let id = "SS-4";',
    ].join('\n');
    expect(codesIn(src).sort()).toEqual(['C8', 'LG-13', 'Run 2', 'check 4', 'contract C8'].sort());
  });

  it('the repository adds none', () => {
    const counts = SCAN.flatMap((d) => walk(d)).map((f) => [f, codesIn(readFileSync(join(ROOT, f), 'utf8')).length] as const);
    const total = counts.reduce((n, [, c]) => n + c, 0);
    const top = counts.filter(([, c]) => c > 0).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([f, c]) => `${f}: ${c}`);
    expect(total, `Comments carry ${total} audit or run codes (most in ${top.join(', ')}). Say the reason in plain words instead; if you removed some, lower MAX_CODES to ${total}.`).toBeLessThanOrEqual(MAX_CODES);
    // It reads every file under src, crates, e2e and tools: seconds, more on a busy machine.
  }, 30_000);
});
