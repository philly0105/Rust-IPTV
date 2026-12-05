// @vitest-environment node
/**
 * The shell pays only for onboarding's store up front: the host, store, decision and marker writes
 * never statically reach the release notes, the barrel, lucide-react or the overlays, which load
 * through the host's import(), and outside the feature only the store is imported statically.
 * One static import across this line puts the notes, their icons and the overlays in eager chunks.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..', '..', '..');

/** `target`: a repo path without extension or `/index`, or a package name. */
interface ModuleImport {
  target: string;
  dynamic: boolean;
}
type Graph = ReadonlyMap<string, readonly ModuleImport[]>;

const moduleId = (path: string) => path.replace(/\.tsx?$/, '').replace(/\/index$/, '');

/** Imports of the repo file `file` (forward slashes) that survive compilation: no `import type`/`export type`. */
function importsOf(file: string, source: string): ModuleImport[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: ModuleImport[] = [];
  const add = (spec: ts.Expression | undefined, dynamic: boolean) => {
    if (!spec || !ts.isStringLiteralLike(spec)) return;
    const s = spec.text;
    const target = s.startsWith('@/') ? `src/${s.slice(2)}` : s.startsWith('.') ? posix.join(posix.dirname(file), s) : s;
    out.push({ target: moduleId(target), dynamic });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      if (node.importClause?.phaseModifier !== ts.SyntaxKind.TypeKeyword) add(node.moduleSpecifier, false);
    } else if (ts.isExportDeclaration(node)) {
      if (!node.isTypeOnly) add(node.moduleSpecifier, false);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      add(node.arguments[0], true);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

const graphOf = (files: Readonly<Record<string, string>>): Graph =>
  new Map(Object.entries(files).map(([file, source]) => [moduleId(file), importsOf(file, source)]));

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'test') sourceFiles(full, out);
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$|\.d\.ts$/.test(entry.name)) {
      out.push(relative(ROOT, full).split(sep).join('/'));
    }
  }
  return out;
}

let repo: Graph | undefined;
const repoGraph = (): Graph =>
  (repo ??= graphOf(Object.fromEntries(sourceFiles(join(ROOT, 'src')).map((file) => [file, readFileSync(join(ROOT, file), 'utf8')]))));

const FEATURE = 'src/features/onboarding';
const HOST = `${FEATURE}/host`;
const STORE = `${FEATURE}/store`;
const CORE = [HOST, STORE, `${FEATURE}/decide`, `${FEATURE}/persist`];
const OVERLAYS = [`${FEATURE}/tour/Tour`, `${FEATURE}/WhatsNewDialog`];
/** The barrel, the release notes and the overlays. */
const CORE_FORBIDDEN = [FEATURE, `${FEATURE}/notes`, ...OVERLAYS];
const isLucide = (target: string) => target === 'lucide-react' || target.startsWith('lucide-react/');

/** Static chains from `roots` to a module `stop` matches, as `a -> b -> c`. */
function staticChains(graph: Graph, roots: readonly string[], stop: (id: string) => boolean): string[] {
  const parent = new Map<string, string | null>(roots.map((r) => [r, null]));
  const queue = [...roots];
  const chains: string[] = [];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    if (stop(next)) {
      const chain = [next];
      for (let up = parent.get(next); up; up = parent.get(up)) chain.unshift(up);
      chains.push(chain.join(' -> '));
      continue;
    }
    for (const i of graph.get(next) ?? []) {
      if (i.dynamic || parent.has(i.target)) continue;
      parent.set(i.target, next);
      queue.push(i.target);
    }
  }
  return chains.sort();
}

function coreProblems(graph: Graph): string[] {
  const problems: string[] = [];
  for (const id of [...CORE, ...OVERLAYS]) if (!graph.has(id)) problems.push(`${id} not found; update this test if it moved`);
  for (const chain of staticChains(graph, CORE, (id) => CORE_FORBIDDEN.includes(id) || isLucide(id))) problems.push(`static chain ${chain}`);
  for (const i of graph.get(STORE) ?? []) if (i.target !== 'zustand') problems.push(`${STORE} imports ${i.target}`);
  for (const [from, imports] of graph) {
    for (const i of imports) {
      if (OVERLAYS.includes(i.target) && !(i.dynamic && from === HOST)) {
        problems.push(`${from} ${i.dynamic ? 'loads' : 'statically imports'} ${i.target}; only the host may, with import()`);
      }
    }
  }
  const loaded = graph.get(HOST)?.filter((i) => i.dynamic).map((i) => i.target) ?? [];
  for (const id of OVERLAYS) if (!loaded.includes(id)) problems.push(`${HOST} does not load ${id} with import()`);
  return problems;
}

/** Imports of the feature from outside it, other than a static one of the store or an import() of the host. */
function outsideProblems(graph: Graph): string[] {
  const inFeature = (id: string) => id === FEATURE || id.startsWith(`${FEATURE}/`);
  const problems: string[] = [];
  for (const [from, imports] of graph) {
    if (inFeature(from)) continue;
    for (const i of imports) {
      if (inFeature(i.target) && i.target !== (i.dynamic ? HOST : STORE)) {
        problems.push(`${from} ${i.dynamic ? 'loads' : 'statically imports'} ${i.target}`);
      }
    }
  }
  return problems;
}

describe("onboarding's import boundary", () => {
  it('flags notes, the barrel, icons or an overlay reached from the host, store, decision or marker writes', () => {
    const graph = graphOf({
      'src/features/onboarding/host.tsx': [
        "import { RELEASE_NOTES } from './notes';",
        "import { Tour } from './tour/Tour';",
        "const W = () => import('./WhatsNewDialog');",
        "// import { OnboardingHost } from '.';",
      ].join('\n'),
      'src/features/onboarding/store.ts': "import { create } from 'zustand';\nimport { useEffect } from 'react';\nimport type { Settings } from '@/api/types';",
      'src/features/onboarding/decide.ts': "import { helper } from '@/lib/helper';",
      'src/lib/helper.ts': "export { RELEASE_NOTES } from '@/features/onboarding';",
      'src/features/onboarding/persist.ts': "import type { LucideIcon } from 'lucide-react';\nimport { Gift } from 'lucide-react/icons/gift';",
      'src/features/onboarding/notes.ts': '',
      'src/features/onboarding/index.ts': '',
      'src/features/onboarding/tour/Tour.tsx': '',
      'src/features/onboarding/WhatsNewDialog.tsx': "const T = () => import('./tour/Tour');",
    });
    expect(coreProblems(graph).sort()).toEqual([
      'src/features/onboarding/WhatsNewDialog loads src/features/onboarding/tour/Tour; only the host may, with import()',
      'src/features/onboarding/host does not load src/features/onboarding/tour/Tour with import()',
      'src/features/onboarding/host statically imports src/features/onboarding/tour/Tour; only the host may, with import()',
      'src/features/onboarding/store imports react',
      'static chain src/features/onboarding/decide -> src/lib/helper -> src/features/onboarding',
      'static chain src/features/onboarding/host -> src/features/onboarding/notes',
      'static chain src/features/onboarding/host -> src/features/onboarding/tour/Tour',
      'static chain src/features/onboarding/persist -> lucide-react/icons/gift',
    ]);
  });

  it('the host, store, decision and marker writes keep the notes, icons and overlays out of their static imports', () => {
    expect(coreProblems(repoGraph())).toEqual([]);
  });

  it('flags code outside the feature that imports the barrel, the host statically, or another module', () => {
    const graph = graphOf({
      'src/shell/ShellLayout.tsx': [
        "import { OnboardingHost } from '@/features/onboarding/host';",
        "const Host = () => import('@/features/onboarding/host');",
        "import { openTour } from '@/features/onboarding/store';",
        "import type { OnboardingAction } from '@/features/onboarding';",
      ].join('\n'),
      'src/shell/CommandPalette.tsx': "import { openTour } from '@/features/onboarding';",
      'src/features/settings/sections/AboutSection.tsx': [
        "import { RELEASE_NOTES } from '../../onboarding/notes';",
        "const s = () => import('@/features/onboarding/store');",
      ].join('\n'),
      'src/features/onboarding/host.tsx': "import { RELEASE_NOTES } from './notes';",
    });
    expect(outsideProblems(graph).sort()).toEqual([
      'src/features/settings/sections/AboutSection loads src/features/onboarding/store',
      'src/features/settings/sections/AboutSection statically imports src/features/onboarding/notes',
      'src/shell/CommandPalette statically imports src/features/onboarding',
      'src/shell/ShellLayout statically imports src/features/onboarding/host',
    ]);
  });

  it('outside the feature, code imports only the store statically and loads the host with import()', () => {
    const graph = repoGraph();
    expect(outsideProblems(graph)).toEqual([]);
    // Without the shell's import() of the host, the check above would pass for nothing.
    expect(graph.get('src/shell/ShellLayout')).toContainEqual({ target: HOST, dynamic: true });
  });
});
