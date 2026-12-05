// @vitest-environment node
/**
 * Pointers into the documentation must resolve: a `docs/….md` path named in code, a relative link
 * in a Markdown file, and the heading anchor either one names. Docs get pruned and split, and a
 * pointer left behind sends the reader (or an in-app link) nowhere.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const SKIP_DIRS = new Set(['node_modules', 'target', 'dist', 'vendor', '.git', '.claude', 'test-results', 'playwright-report']);
const CODE_EXT = /\.(rs|ts|tsx|mjs|js|css|toml|json|html)$|(^|\/)Dockerfile$/;

function walk(rel: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(ROOT, rel))) {
    const child = rel ? `${rel}/${name}` : name;
    if (statSync(join(ROOT, child)).isDirectory()) {
      if (!SKIP_DIRS.has(name)) walk(child, out);
    } else out.push(child);
  }
  return out;
}
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8').replace(/\r\n?/g, '\n');

/** GitHub's anchor for a heading: lower case, punctuation dropped, spaces to hyphens. */
const slug = (heading: string): string =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[`*_~]/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s/g, '-');

function anchorsOf(markdown: string): Set<string> {
  const anchors = new Set<string>();
  let fenced = false;
  for (const line of markdown.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const m = !fenced && /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) anchors.add(slug(m[1]!));
  }
  return anchors;
}

/** What is wrong with a pointer to repo file `target` (posix, from the root) and `anchor`, or null. */
function brokenTarget(target: string, anchor: string | undefined, exists: (p: string) => boolean, text: (p: string) => string): string | null {
  if (!exists(target)) return `${target} does not exist`;
  if (anchor && target.endsWith('.md') && !anchorsOf(text(target)).has(anchor)) return `${target} has no heading #${anchor}`;
  return null;
}

/** `docs/….md[#anchor]` pointers in a code file. */
function codePointers(src: string): { target: string; anchor?: string }[] {
  return [...src.matchAll(/\bdocs\/[\w./-]+?\.md(?:#([\w-]+))?/g)].map((m) => ({ target: m[0].split('#')[0]!, anchor: m[1] }));
}

/** Relative links in a Markdown file, resolved against its folder (code spans and fences ignored). */
function markdownLinks(file: string, markdown: string): { target: string; anchor?: string }[] {
  const prose = markdown.replace(/^\s*(```|~~~)[\s\S]*?^\s*\1/gm, '').replace(/`[^`\n]*`/g, '');
  const links: { target: string; anchor?: string }[] = [];
  for (const m of prose.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
    const href = m[1]!;
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) continue; // https:, mailto:, …
    const [path, anchor] = href.split('#') as [string, string | undefined];
    const target = path ? posix.normalize(posix.join(posix.dirname(file), decodeURI(path))) : file;
    links.push({ target: target.replace(/\/$/, ''), anchor: anchor || undefined });
  }
  return links;
}

const repoExists = (p: string) => existsSync(join(ROOT, p));

describe('documentation pointers', () => {
  it('flags a missing doc, a missing heading and a broken relative link', () => {
    const files: Record<string, string> = { 'docs/a.md': '# A\n\n## Kept section\n', 'docs/b/c.md': '[up](../a.md#kept-section) [gone](../x.md) [bad](../a.md#gone)' };
    const exists = (p: string) => p in files;
    const text = (p: string) => files[p]!;
    const check = (ptrs: { target: string; anchor?: string }[]) => ptrs.map((p) => brokenTarget(p.target, p.anchor, exists, text));

    expect(check(codePointers('// See docs/a.md#kept-section and docs/old.md, docs/a.md#gone.'))).toEqual([
      null,
      'docs/old.md does not exist',
      'docs/a.md has no heading #gone',
    ]);
    expect(check(markdownLinks('docs/b/c.md', files['docs/b/c.md']!))).toEqual([null, 'docs/x.md does not exist', 'docs/a.md has no heading #gone']);
    expect(markdownLinks('README.md', 'Run `[x](nope.md)` or see [site](https://example.com) and [here](#top).')).toEqual([{ target: 'README.md', anchor: 'top' }]);
    expect(slug('HTTPS and secure context')).toBe('https-and-secure-context');
    expect(slug('Server mode (`crates/iptv-server`)')).toBe('server-mode-cratesiptv-server');
  });

  it('every pointer in the repository resolves', () => {
    const problems: string[] = [];
    // This file names made-up docs in its synthetic case.
    for (const file of walk('').filter((f) => f !== 'src/doc-references.test.ts')) {
      const pointers = file.endsWith('.md') ? markdownLinks(file, read(file)) : CODE_EXT.test(file) ? codePointers(read(file)) : [];
      for (const p of pointers) {
        const why = brokenTarget(p.target, p.anchor, repoExists, read);
        if (why) problems.push(`${file}: ${why}`);
      }
    }
    expect(problems, 'Point at a doc and heading that exist, or drop the pointer.').toEqual([]);
  });
});

