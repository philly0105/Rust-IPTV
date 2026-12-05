// @vitest-environment node
/**
 * Player parts that load on demand stay out of the player's main chunk.
 *
 * The zap banner, the sleep timer's chip, menu and prompt, the screenshot button with its capture
 * code, and the subtitle menu with its file loader and overlay are fetched only when they are
 * needed: through a `lazyPart` in components/lazyParts.tsx or an `import()`. One static import from
 * eagerly loaded player code would put that part, and everything it imports, in front of the
 * player's first frame. The Z shortcut must also work without loading the sleep timer UI, so the
 * modules on its path never reach those components through static imports at all.
 *
 * The scan parses every non-test module under src/ with the TypeScript parser, so comments and
 * strings never count as imports. `import type` and `export type` are skipped (the compiler erases
 * them); `import()` is the lazy way in. A module that may import a part statically is listed in
 * BOUNDARIES with the reason, and must itself be a lazy part that lazyParts.tsx loads with
 * import(); nothing else may import it statically either.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..', '..');

interface ModuleImport {
  /** Module id (see `moduleId`) for `@/` and relative specifiers; the specifier itself for packages. */
  target: string;
  dynamic: boolean;
}
/** Module id -> the imports that survive compilation. */
type Graph = ReadonlyMap<string, readonly ModuleImport[]>;

/** Repo path without its extension or a trailing `/index`, forward slashes: what an import of it resolves to. */
function moduleId(path: string): string {
  return path
    .replace(/\\/g, '/')
    .replace(/\.(?:tsx?|jsx?|mjs)$/, '')
    .replace(/\/index$/, '');
}

/** What `spec` names when the repo file `from` imports it. */
function resolveSpec(from: string, spec: string): string {
  const path = spec.replace(/[?#].*$/, '');
  if (path.startsWith('@/')) return moduleId(`src/${path.slice(2)}`);
  if (path.startsWith('.')) return moduleId(posix.normalize(posix.join(posix.dirname(from.replace(/\\/g, '/')), path)));
  return path;
}

/** Static and dynamic imports of `source` (the repo file `file`), without type-only ones. */
function importsOf(file: string, source: string): ModuleImport[] {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false, kind);
  const out: ModuleImport[] = [];
  const add = (spec: ts.Expression | undefined, dynamic: boolean) => {
    if (spec && ts.isStringLiteralLike(spec)) out.push({ target: resolveSpec(file, spec.text), dynamic });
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

function graphOf(files: Readonly<Record<string, string>>): Graph {
  return new Map(Object.entries(files).map(([file, source]) => [moduleId(file), importsOf(file, source)]));
}

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'test' && entry.name !== '__tests__') sourceFiles(full, out);
    } else if (/\.tsx?$/.test(entry.name) && !/\.(?:test|spec)\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      out.push(full);
    }
  }
  return out;
}

let repo: Graph | undefined;
function repoGraph(): Graph {
  repo ??= graphOf(
    Object.fromEntries(sourceFiles(join(ROOT, 'src')).map((full) => [relative(ROOT, full).split(sep).join('/'), readFileSync(full, 'utf8')])),
  );
  return repo;
}

const PLAYER = 'src/features/player';
const COMPONENTS = `${PLAYER}/components`;
const LAZY_PARTS = `${COMPONENTS}/lazyParts`;
const ZAP_BANNER = `${COMPONENTS}/ZapBanner`;
const SLEEP_TIMER = `${COMPONENTS}/SleepTimer`;
const VIDEO_MENU = `${COMPONENTS}/VideoContextMenu`;

/** The modules the Z shortcut runs through, and the components they must never reach statically. */
const SHORTCUT_PATH = [`${PLAYER}/usePlaybackShortcuts`, `${PLAYER}/sleepReadout`, `${PLAYER}/sleepTimer`, `${PLAYER}/zapBanner`];
const SHORTCUT_FORBIDDEN = [SLEEP_TIMER, ZAP_BANNER];

/** Each chain of static imports from `roots` that ends at one of `forbidden`, as `a -> b -> c`. */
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
  /** What the parts are, for test names and messages. */
  name: string;
  /** The modules that load only on demand. */
  guarded: readonly string[];
  /** Modules that may import a guarded one statically, each a lazy part itself, with the reason. */
  importers: Readonly<Record<string, string>>;
  /** What lazyParts.tsx must load with import(). */
  lazyParts: readonly string[];
}

const BOUNDARIES: readonly Boundary[] = [
  {
    name: 'the zap banner',
    guarded: [ZAP_BANNER],
    importers: { [`${COMPONENTS}/ChannelHistory`]: "the channel list shows names in the banner's form; ChannelHistory is a lazy part" },
    lazyParts: [ZAP_BANNER, `${COMPONENTS}/ChannelHistory`],
  },
  {
    name: "the sleep timer's chip, menu and prompt",
    guarded: [SLEEP_TIMER],
    importers: { [VIDEO_MENU]: "the right-click menu's sleep row; VideoContextMenu is a lazy part" },
    lazyParts: [SLEEP_TIMER, VIDEO_MENU],
  },
  {
    name: 'the screenshot button and capture code',
    guarded: [`${PLAYER}/screenshot`, `${COMPONENTS}/ScreenshotButton`],
    importers: { [VIDEO_MENU]: "the right-click menu's Screenshot item; VideoContextMenu is a lazy part" },
    lazyParts: [`${COMPONENTS}/ScreenshotButton`, VIDEO_MENU],
  },
  {
    name: 'the subtitle menu, file loader and overlay',
    guarded: [`${COMPONENTS}/SubtitleMenu`, `${PLAYER}/subtitles/load`, `${PLAYER}/subtitles/inline`],
    importers: { [VIDEO_MENU]: "the right-click menu's Subtitles submenu; VideoContextMenu is a lazy part" },
    lazyParts: [`${COMPONENTS}/SubtitleMenu`, VIDEO_MENU],
  },
];

/** Everything that keeps `b`'s parts from loading only on demand. */
function boundaryProblems(graph: Graph, b: Boundary): string[] {
  const inside = new Set([...b.guarded, ...Object.keys(b.importers)]);
  const problems: string[] = [];
  for (const id of inside) if (!graph.has(id)) problems.push(`${id} not found; update BOUNDARIES if it moved`);
  for (const [from, imports] of graph) {
    if (inside.has(from)) continue;
    for (const i of imports) if (!i.dynamic && inside.has(i.target)) problems.push(`${from} statically imports ${i.target}`);
  }
  for (const id of Object.keys(b.importers)) {
    const stillNeeded = graph.get(id)?.some((i) => !i.dynamic && b.guarded.includes(i.target));
    if (graph.has(id) && !stillNeeded) problems.push(`${id} no longer imports ${b.name}; drop it from the allowlist`);
  }
  const loaded = new Set(graph.get(LAZY_PARTS)?.filter((i) => i.dynamic).map((i) => i.target));
  for (const id of b.lazyParts) if (!loaded.has(id)) problems.push(`lazyParts.tsx does not load ${id} with import()`);
  return problems;
}

describe('player parts that load on demand', () => {
  it('reads static imports and re-exports, and skips import(), type-only imports and comments', () => {
    const imports = importsOf(
      'src/features/player/components/Example.tsx',
      [
        "import { a } from './ZapBanner';",
        "import type { B } from './SleepTimer';",
        "import { type C } from '../screenshot';",
        "export { d } from '@/features/player/subtitles/load';",
        "export type { E } from './SubtitleMenu';",
        "// import { f } from './ScreenshotButton';",
        "/* import { g } from './ScreenshotButton'; */",
        "const s = \"import { h } from './ScreenshotButton'\";",
        "const later = () => import('./SleepTimer');",
        "import 'zustand';",
      ].join('\n'),
    );
    expect(imports).toEqual([
      { target: ZAP_BANNER, dynamic: false },
      // Kept: with verbatimModuleSyntax an inline `type` leaves `import {} from` behind.
      { target: `${PLAYER}/screenshot`, dynamic: false },
      { target: `${PLAYER}/subtitles/load`, dynamic: false },
      { target: SLEEP_TIMER, dynamic: true },
      { target: 'zustand', dynamic: false },
    ]);
  });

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
    const zap = BOUNDARIES[0]!;
    const graph = graphOf({
      'src/features/player/components/lazyParts.tsx': "export const A = () => import('./ChannelHistory');",
      'src/features/player/components/ChannelHistory.tsx': "import { PlayerChannelName } from './ZapBanner';",
      'src/features/player/components/ZapBanner.tsx': 'export const ZapBanner = 1;',
      'src/features/player/components/Controls.tsx': [
        "import { ZapBanner } from './ZapBanner';",
        "import type { Props } from './ZapBanner';",
        "const later = () => import('./ZapBanner');",
      ].join('\n'),
      'src/features/player/components/PlayerDock.tsx': "import { ChannelHistory } from './ChannelHistory';",
    });
    expect(boundaryProblems(graph, zap).sort()).toEqual([
      'lazyParts.tsx does not load src/features/player/components/ZapBanner with import()',
      'src/features/player/components/Controls statically imports src/features/player/components/ZapBanner',
      'src/features/player/components/PlayerDock statically imports src/features/player/components/ChannelHistory',
    ]);

    const subtitles = BOUNDARIES[3]!;
    const stale = graphOf({
      'src/features/player/components/lazyParts.tsx': "const a = () => import('./SubtitleMenu');\nconst b = () => import('./VideoContextMenu');",
      'src/features/player/components/VideoContextMenu.tsx': "const m = () => import('./SubtitleMenu');",
      'src/features/player/components/SubtitleMenu.tsx': "const l = () => import('../subtitles/load');",
      'src/features/player/subtitles/load.ts': "import { parse } from './parse';",
      'src/features/player/subtitles/inline.ts': '',
      'src/features/player/subtitles/tracks.ts': "import { loadFile } from './load';",
    });
    expect(boundaryProblems(stale, subtitles).sort()).toEqual([
      'src/features/player/components/VideoContextMenu no longer imports the subtitle menu, file loader and overlay; drop it from the allowlist',
      'src/features/player/subtitles/tracks statically imports src/features/player/subtitles/load',
    ]);
  });

  it.each(BOUNDARIES)('$name: only lazy parts import it statically', (boundary) => {
    expect(boundaryProblems(repoGraph(), boundary)).toEqual([]);
  });
});
