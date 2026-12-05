// @vitest-environment node
/**
 * Home's card components get `navigate` from useStableNavigate, never React Router's useNavigate.
 * useNavigate re-renders its caller on every router state change, so when a click starts loading
 * the next page, every card that called it (continue, channel and On now cards with their artwork
 * and progress bars, hundreds of components) rendered again just before Home went away.
 * useStableNavigate hands out one function that never changes.
 *
 * The scan reads every non-test .ts(x) file under src/shell/dashboard/ and reports one that
 * imports useNavigate from react-router (or react-router-dom) or calls it. The files that may are
 * in ALLOWLIST, each with its reason; every entry must still use it, so a fixed file drops off.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..', '..', '..');
const DASHBOARD = join(ROOT, 'src', 'shell', 'dashboard');

const ALLOWLIST: readonly { file: string; reason: string }[] = [
  { file: 'src/shell/dashboard/stableNavigate.tsx', reason: 'the provider: calls useNavigate once near the root of Home, and falls back to it outside a provider' },
  { file: 'src/shell/dashboard/Welcome.tsx', reason: 'the first-run screen shown instead of the Home rails; it renders no card' },
  { file: 'src/shell/dashboard/ChannelMenuBody.tsx', reason: 'card menus, loaded in their own chunk and mounted only while a menu is open; no card renders inside them' },
];

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    if (e.isDirectory()) return e.name === 'test' || e.name === '__tests__' ? [] : sources(full);
    return /\.tsx?$/.test(e.name) && !/\.(test|spec)\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts') ? [full] : [];
  });
}

/** Source without comments (block comments, and line comments that are not the `//` of a URL or inside a quote). */
const stripComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\'"`/])\/\/[^\n]*/gm, '$1');

/** True when the source imports React Router's useNavigate (named or through a namespace) or calls useNavigate. */
function usesRouterNavigate(text: string): boolean {
  const code = stripComments(text);
  for (const m of code.matchAll(/\bimport\s+([^;'"]*?)\s*from\s*['"]react-router(?:-dom)?['"]/g)) {
    const clause = m[1]!;
    const named = /\{([^}]*)\}/.exec(clause)?.[1] ?? '';
    if (named.split(',').some((n) => /^\s*useNavigate\b/.test(n))) return true;
    const ns = /\*\s*as\s+(\w+)/.exec(clause)?.[1];
    if (ns && new RegExp(`\\b${ns}\\s*\\.\\s*useNavigate\\b`).test(code)) return true;
  }
  return /\buseNavigate\s*\(/.test(code);
}

const rel = (full: string) => relative(ROOT, full).split(sep).join('/');

describe('Home cards and useNavigate', () => {
  const users = sources(DASHBOARD)
    .filter((full) => usesRouterNavigate(readFileSync(full, 'utf8')))
    .map(rel);

  it("Home's components get navigate from useStableNavigate, not React Router's useNavigate", () => {
    expect(users.filter((file) => !ALLOWLIST.some((a) => a.file === file))).toEqual([]);
  });

  it('every allowlisted file still uses useNavigate, so a fixed file drops off the list', () => {
    expect(ALLOWLIST.filter((a) => !users.includes(a.file)).map((a) => a.file)).toEqual([]);
  });

  it('the scan catches named, renamed and namespace imports and bare calls, and ignores comments and types', () => {
    expect(usesRouterNavigate("import { Link, useNavigate } from 'react-router';")).toBe(true);
    expect(usesRouterNavigate("import { useNavigate as go } from 'react-router-dom';")).toBe(true);
    expect(usesRouterNavigate("import * as RR from 'react-router';\nconst n = RR.useNavigate();")).toBe(true);
    expect(usesRouterNavigate("import { useNavigate } from '../routerHooks';\nconst n = useNavigate();")).toBe(true);
    expect(usesRouterNavigate("import { Link, type NavigateFunction } from 'react-router';\n// never useNavigate() here\n/* useNavigate() */")).toBe(false);
    expect(usesRouterNavigate("import { useStableNavigate } from './stableNavigate';\nconst n = useStableNavigate();")).toBe(false);
  });
});
