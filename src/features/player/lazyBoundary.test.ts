// @vitest-environment node
/**
 * Player parts that show only on demand (zap banner, sleep timer UI, screenshot button and capture
 * code, subtitle menu, loader and overlay) are imported statically only by other lazy parts, so they
 * stay out of the player's main chunk. The Z shortcut's modules never reach the sleep timer UI or
 * the zap banner statically, so the shortcut works without loading them.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..', '..');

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

const PLAYER = 'src/features/player';
const COMPONENTS = `${PLAYER}/components`;
const ZAP_BANNER = `${COMPONENTS}/ZapBanner`;
const SLEEP_TIMER = `${COMPONENTS}/SleepTimer`;
const VIDEO_MENU = `${COMPONENTS}/VideoContextMenu`;
/** The full window's panels: one chunk, loaded when the first of them opens. */
const PANELS = `${COMPONENTS}/cinema/PanelSheet`;
const MORE_PANEL = `${COMPONENTS}/cinema/MorePanel`;
const SOUND_PANEL = `${COMPONENTS}/cinema/SoundPanel`;

/** What the shell mounts: the surfaces, the strip and every control come with the dock. */
const DOCK = [`${COMPONENTS}/PlayerDock`, `${COMPONENTS}/PlayerSurface`, `${COMPONENTS}/Controls`];

const SHORTCUT_PATH = [`${PLAYER}/usePlaybackShortcuts`, `${PLAYER}/sleepReadout`, `${PLAYER}/sleepTimer`, `${PLAYER}/zapBanner`];
const SHORTCUT_FORBIDDEN = [SLEEP_TIMER, ZAP_BANNER];

/** Each chain of static imports from `roots` to one of `forbidden`, as `a -> b -> c`. */
function staticChains(graph: Graph, roots: readonly string[], forbidden: readonly string[]): string[] {
  const parent = new Map<string, string | null>(roots.map((r) => [r, null]));
  const queue = [...roots];
  const chains: string[] = [];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    if (forbidden.includes(next)) {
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

interface Boundary {
  name: string;
  /** Modules that load only on demand. */
  guarded: readonly string[];
  /** Lazy parts that may import a guarded module statically. */
  importers: readonly string[];
  /** What components/lazyParts.tsx must load with import(). */
  lazyParts: readonly string[];
}

const BOUNDARIES: readonly Boundary[] = [
  { name: 'the zap banner', guarded: [ZAP_BANNER], importers: [`${COMPONENTS}/ChannelHistory`], lazyParts: [ZAP_BANNER, `${COMPONENTS}/ChannelHistory`] },
  { name: "the sleep timer's chip, menu and prompt", guarded: [SLEEP_TIMER], importers: [VIDEO_MENU, MORE_PANEL, PANELS], lazyParts: [SLEEP_TIMER, VIDEO_MENU, PANELS] },
  {
    name: 'the screenshot button and capture code',
    guarded: [`${PLAYER}/screenshot`, `${COMPONENTS}/ScreenshotButton`],
    importers: [VIDEO_MENU],
    lazyParts: [`${COMPONENTS}/ScreenshotButton`, VIDEO_MENU],
  },
  {
    name: 'the subtitle menu, file loader and overlay',
    guarded: [`${COMPONENTS}/SubtitleMenu`, `${PLAYER}/subtitles/load`, `${PLAYER}/subtitles/inline`],
    importers: [VIDEO_MENU, SOUND_PANEL, PANELS],
    lazyParts: [`${COMPONENTS}/SubtitleMenu`, VIDEO_MENU, PANELS],
  },
];

/** Static imports into the boundary from outside it, and lazy parts lazyParts.tsx does not load. */
function boundaryProblems(graph: Graph, b: Boundary): string[] {
  const inside = new Set([...b.guarded, ...b.importers]);
  const problems: string[] = [];
  for (const id of inside) if (!graph.has(id)) problems.push(`${id} not found; update BOUNDARIES if it moved`);
  for (const [from, imports] of graph) {
    if (inside.has(from)) continue;
    for (const i of imports) if (!i.dynamic && inside.has(i.target)) problems.push(`${from} statically imports ${i.target}`);
  }
  const loaded = new Set(graph.get(`${COMPONENTS}/lazyParts`)?.filter((i) => i.dynamic).map((i) => i.target));
  for (const id of b.lazyParts) if (!loaded.has(id)) problems.push(`lazyParts.tsx does not load ${id} with import()`);
  return problems;
}

describe('player parts that load on demand', () => {
  it('flags a shortcut module that reaches the sleep timer UI or the zap banner through static imports', () => {
    const graph = graphOf({
      'src/features/player/sleepReadout.ts': "import { x } from './helper';",
      'src/features/player/helper.ts': "export { SleepChip } from '@/features/player/components/SleepTimer';",
      'src/features/player/zapBanner.ts': "export const later = () => import('./components/ZapBanner');",
      'src/features/player/sleepTimer.ts': "import type { Props } from './components/SleepTimer';",
      'src/features/player/usePlaybackShortcuts.ts': "// import { ZapBanner } from './components/ZapBanner';",
    });
    expect(staticChains(graph, SHORTCUT_PATH, SHORTCUT_FORBIDDEN)).toEqual([
      'src/features/player/sleepReadout -> src/features/player/helper -> src/features/player/components/SleepTimer',
    ]);
  });

  it('the Z shortcut path never statically reaches the sleep timer UI or the zap banner', () => {
    const graph = repoGraph();
    for (const id of SHORTCUT_PATH) expect(graph.has(id), `${id} not found; update SHORTCUT_PATH if it moved`).toBe(true);
    expect(staticChains(graph, SHORTCUT_PATH, SHORTCUT_FORBIDDEN)).toEqual([]);
  });

  it('flags a static import of a lazy part from code that is not itself a lazy part', () => {
    const graph = graphOf({
      'src/features/player/components/lazyParts.tsx': "export const A = () => import('./ChannelHistory');",
      'src/features/player/components/ChannelHistory.tsx': "import { PlayerChannelName } from './ZapBanner';",
      'src/features/player/components/ZapBanner.tsx': '',
      'src/features/player/components/Controls.tsx': "import { ZapBanner } from './ZapBanner';\nimport type { P } from './ZapBanner';",
      'src/features/player/components/PlayerDock.tsx': "import { ChannelHistory } from './ChannelHistory';",
    });
    expect(boundaryProblems(graph, BOUNDARIES[0]!).sort()).toEqual([
      'lazyParts.tsx does not load src/features/player/components/ZapBanner with import()',
      'src/features/player/components/Controls statically imports src/features/player/components/ZapBanner',
      'src/features/player/components/PlayerDock statically imports src/features/player/components/ChannelHistory',
    ]);
  });

  it.each(BOUNDARIES)('$name: only lazy parts import it statically', (boundary) => {
    expect(boundaryProblems(repoGraph(), boundary)).toEqual([]);
  });

  // A page imports the barrel for the store and the stage; the dock behind it is the shell's to mount.
  it("the feature's barrel reaches neither the dock nor the controls", () => {
    const barrel = graphOf({ 'src/features/player/index.ts': "export { PlayerDock } from './components/PlayerDock';" });
    expect(staticChains(barrel, [PLAYER], DOCK)).toEqual([`${PLAYER} -> ${COMPONENTS}/PlayerDock`]);
    expect(staticChains(repoGraph(), [PLAYER, `${PLAYER}/menuDismiss`], DOCK)).toEqual([]);
    expect(repoGraph().get(`${COMPONENTS}/lazyParts`)).toContainEqual({ target: `${COMPONENTS}/PlayerDock`, dynamic: true });
  });
});
