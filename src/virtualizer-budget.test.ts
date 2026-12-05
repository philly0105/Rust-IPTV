// @vitest-environment node
/**
 * One virtualizer hook (SH-5). react-virtual renders every range change
 * inside the scroll event through `flushSync` unless `useFlushSync: false`.
 * `useListVirtualizer` (src/ui/virtualizer.ts) turns it off; every list and
 * grid goes through it, so no module but the wrapper may import
 * `useVirtualizer` or `useWindowVirtualizer` from `@tanstack/react-virtual`.
 * Scans every non-test `.ts` and `.tsx` file under src/.
 *
 * Row heights follow the UI scale. Most lists do not measure their rows (SearchPage's grid does),
 * so a row is as tall as estimateSize says, while the text, icons and padding inside it are
 * rem-sized and grow with the root font size. A raw px height stays put: at a larger UI scale the
 * rows clip or overlap, and compact density does not tighten them. So a row height comes from
 * useScaledPx or useRowHeight in `@/ui` (VirtualList and VirtualGrid scale the 100 % sizes they
 * are given), and so do the props that VirtualRows and VirtualCardGrid size their rows with
 * unscaled. The scan follows a value through consts, imported numeric consts, `+`, `-`, `??`,
 * conditionals, the function given to useCallback or useMemo, and what functions and hooks
 * declared in src return. It takes those two scale hooks, a parameter, a method call or a product
 * as scaled or measured.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = __dirname;
const ROOT = join(SRC, '..');
const WRAPPER = 'src/ui/virtualizer.ts';

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      walk(full, out);
    } else if (/\.tsx?$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      out.push(full);
    }
  }
  return out;
}

/** Every import or re-export of the react-virtual hooks; `import type` is fine. */
const DIRECT = /(?:import|export)\s+(?!type\b)\{[^}]*\b(?:useVirtualizer|useWindowVirtualizer)\b[^}]*\}\s*from\s*['"]@tanstack\/react-virtual['"]/;
const NAMESPACE = /import\s+\*\s+as\s+\w+\s+from\s*['"]@tanstack\/react-virtual['"]/;

interface Source {
  /** Repo-relative, forward slashes. */
  path: string;
  code: string;
}

/**
 * Wrapper props that size the rows unscaled, so the caller scales them. VirtualCardGrid fits its
 * columns to minColumnWidth, and the card width sets the row height; VirtualGrid scales its own.
 */
const PASS_THROUGH: Readonly<Record<string, readonly string[]>> = {
  VirtualRows: ['rowHeight'],
  VirtualCardGrid: ['captionHeight', 'gap', 'minColumnWidth'],
};

/**
 * Raw row heights in the code today, each with the bug it causes. Scale one and remove its entry:
 * the list may only shrink.
 */
const KNOWN_RAW_ROWS: Readonly<Record<string, string>> = {
  'src/features/library/pages/DownloadsPage.tsx: VirtualRows rowHeight takes raw HEADER_HEIGHT, DOWNLOAD_ROW_HEIGHT, 84, 72, 16, 112, 96':
    'the 52 px section headers and the 72 to 112 px transfer rows from downloadRowHeight and finishedRowHeight stay fixed while the rem text inside grows',
  'src/features/library/pages/FavoritesPage.tsx: VirtualRows rowHeight takes raw FIRST_HEADER_HEIGHT, HEADER_HEIGHT, ENTRY_ROW_HEIGHT':
    'the 36 and 56 px headers and 60 px EntryRow slots stay fixed while the rem-sized art and text inside grow with the UI scale',
  'src/features/library/pages/MyVideoDetailPage.tsx: VirtualRows rowHeight takes raw SEASON_HEADER_HEIGHT, EPISODE_ROW_HEIGHT':
    'the 44 px season headers and 64 px EpisodeRow slots stay fixed while the rem text inside grows with the UI scale',
  'src/features/library/pages/MyVideosPage.tsx: VirtualCardGrid captionHeight takes raw CARD_CAPTION_HEIGHT':
    "the cards' 60 px caption slot stays fixed while its rem text grows; My List scales its caption with useScaledPx",
  'src/features/library/pages/MyVideosPage.tsx: VirtualCardGrid gap takes raw POSTER_GAP':
    'the 16 px poster gap ignores the UI scale and density, which VirtualGrid applies to the VOD poster grids',
  'src/features/library/pages/RecentPage.tsx: VirtualRows rowHeight takes raw FIRST_HEADER_HEIGHT, HEADER_HEIGHT, ENTRY_ROW_HEIGHT':
    'the 36 and 56 px headers and 60 px EntryRow slots stay fixed while the rem-sized art and text inside grow with the UI scale',
  'src/features/live/components/EpgRibbon.tsx: estimateSize takes raw LIST_ROW':
    'programme list rows stay 52 px while the rem-sized time and title inside grow with the UI scale',
  'src/features/live/components/ManageCategoriesDialog.tsx: estimateSize takes raw ROW':
    'rows stay 36 px at every scale and density while the checkbox and rem text inside grow',
  'src/features/mylist/pages/MyListPage.tsx: VirtualCardGrid gap takes raw POSTER_GAP':
    'the 16 px poster gap ignores the UI scale and density, which VirtualGrid applies to the VOD poster grids',
  'src/features/mylist/pages/MyListPage.tsx: VirtualRows rowHeight takes raw ROW_HEIGHT':
    'list rows stay 104 px while the rem-sized poster, two-line title, facts and actions inside grow with the UI scale',
  'src/features/parental/LockGroupsDialog.tsx: estimateSize takes raw ROW':
    'rows stay 40 px at every scale and density while the checkbox, rem text and badges inside grow',
  'src/features/player/components/FullscreenChannelPanel.tsx: estimateSize takes raw ROW':
    'rows stay 52 px (their buttons h-[48px]) while the logo and rem text inside grow with the UI scale',
  'src/features/vod/components/CategoryIndex.tsx: estimateSize takes raw ROW_H':
    'rows stay 48 px while the rem-sized h-11 link and its divider grow: rows overlap above about 110 % UI scale',
  'src/features/vod/components/CategoryPickerDialog.tsx: estimateSize takes raw ROW_H':
    'rows stay 44 px while the rem-sized h-11 link inside grows: links overlap above about 105 % UI scale',
  'src/features/vod/components/HiddenCategoriesDialog.tsx: estimateSize takes raw ROW_H':
    'rows stay 44 px at every scale and density while the checkbox and rem text inside grow',
  'src/features/vod/components/detail/EpisodeList.tsx: estimateSize takes raw ROW_H':
    'from sm up rows stay 112 px while the rem-sized w-40 thumbnail grows: with its padding about 115 px at 125 %',
};

/** A shared px constant, as EntryRow's `export const ENTRY_ROW_HEIGHT = 60;`. */
const EXPORTED_NUMBER = /^export const ([A-Za-z_$][\w$]*)\s*=\s*\d[\d_.]*\s*;/gm;
/** A shared helper or hook, as DownloadRow's `export function downloadRowHeight`. */
const EXPORTED_FUNCTION = /^export function ([A-Za-z_$][\w$]*)/gm;
/** Memo hooks: their value is what the function they are given makes. */
const MEMO = new Set(['useCallback', 'useMemo']);
/** The hooks a row height comes from: what they return is scaled. */
const SCALE_HOOKS = new Set(['useScaledPx', 'useRowHeight']);
const SINK_HINT = new RegExp(`\\bestimateSize\\b|<(?:${Object.keys(PASS_THROUGH).join('|')})\\b`);
const SUMS = new Set([ts.SyntaxKind.PlusToken, ts.SyntaxKind.MinusToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken]);

function bindsName(name: ts.BindingName, text: string): boolean {
  if (ts.isIdentifier(name)) return name.text === text;
  return name.elements.some((e) => !ts.isOmittedExpression(e) && bindsName(e.name, text));
}

type Declaration = ts.VariableDeclaration | ts.FunctionDeclaration | ts.ImportSpecifier;

/** The const, function or import `id` names; undefined for a parameter, a destructured value or a global. */
function declarationOf(id: ts.Identifier): Declaration | undefined {
  for (let n: ts.Node | undefined = id.parent; n; n = n.parent) {
    if (ts.isFunctionLike(n) && n.parameters.some((p) => bindsName(p.name, id.text))) return undefined;
    if (!ts.isBlock(n) && !ts.isSourceFile(n)) continue;
    for (const s of n.statements) {
      if (ts.isVariableStatement(s)) {
        for (const d of s.declarationList.declarations) if (bindsName(d.name, id.text)) return ts.isIdentifier(d.name) ? d : undefined;
      } else if (ts.isFunctionDeclaration(s) && s.name?.text === id.text && s.body) {
        return s;
      } else if (ts.isImportDeclaration(s) && s.importClause?.namedBindings && ts.isNamedImports(s.importClause.namedBindings)) {
        const spec = s.importClause.namedBindings.elements.find((e) => e.name.text === id.text);
        if (spec) return spec;
      }
    }
  }
  return undefined;
}

/** What a function body returns, leaving out functions inside it. */
function returnsOf(body: ts.Block): ts.Expression[] {
  const out: ts.Expression[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isReturnStatement(n) && n.expression) out.push(n.expression);
    else if (!ts.isFunctionLike(n)) ts.forEachChild(n, visit);
  };
  ts.forEachChild(body, visit);
  return out;
}

/** What an import can resolve to, across src/. */
interface Exports {
  /** Names of exported numeric consts. */
  numbers: ReadonlySet<string>;
  /** The exported function of that name, when only one module exports one. */
  fn: (name: string) => ts.FunctionDeclaration | undefined;
}

/** The px literals and numeric consts that can become `node`'s value unscaled. */
function rawPx(node: ts.Node, exports: Exports, seen: Set<ts.Node>): string[] {
  const next = (n: ts.Node) => rawPx(n, exports, seen);
  if (ts.isNumericLiteral(node)) return Number(node.text) === 0 ? [] : [node.text];
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) {
    if (!node.body) return [];
    return ts.isBlock(node.body) ? returnsOf(node.body).flatMap(next) : next(node.body);
  }
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node)) {
    return next(node.expression);
  }
  if (ts.isConditionalExpression(node)) return [...next(node.whenTrue), ...next(node.whenFalse)];
  if (ts.isBinaryExpression(node)) {
    if (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return next(node.right);
    // A product or quotient is a measured width over an aspect ratio, a count, or a scale.
    return SUMS.has(node.operatorToken.kind) ? [...next(node.left), ...next(node.right)] : [];
  }
  if (ts.isCallExpression(node)) {
    const callee = node.expression;
    // Math.round(ROW) is still ROW.
    if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'Math') {
      return node.arguments.flatMap(next);
    }
    // useCallback(() => 44, []) is as raw as () => 44, with or without `React.`.
    const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : '';
    if (MEMO.has(name)) return node.arguments[0] ? next(node.arguments[0]) : [];
    // A helper or hook declared in src gives what it returns; its arguments are not followed.
    return ts.isIdentifier(callee) && !SCALE_HOOKS.has(name) ? next(callee) : [];
  }
  if (!ts.isIdentifier(node)) return [];
  const decl = declarationOf(node);
  if (!decl || seen.has(decl)) return [];
  seen.add(decl);
  if (ts.isImportSpecifier(decl)) {
    const name = (decl.propertyName ?? decl.name).text;
    if (exports.numbers.has(name)) return [node.text];
    const fn = exports.fn(name);
    if (!fn || seen.has(fn)) return [];
    seen.add(fn);
    return next(fn);
  }
  if (ts.isFunctionDeclaration(decl)) return next(decl);
  if (!decl.initializer) return [];
  if (ts.isNumericLiteral(decl.initializer)) return Number(decl.initializer.text) === 0 ? [] : [node.text];
  return next(decl.initializer);
}

/** Where `sf` turns a value into a row height: estimateSize, and the PASS_THROUGH props. */
function sinksOf(sf: ts.SourceFile): Array<[string, ts.Node]> {
  const out: Array<[string, ts.Node]> = [];
  const visit = (n: ts.Node): void => {
    if (ts.isPropertyAssignment(n) && ts.isIdentifier(n.name) && n.name.text === 'estimateSize') out.push(['estimateSize', n.initializer]);
    else if (ts.isMethodDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === 'estimateSize') out.push(['estimateSize', n]);
    else if (ts.isShorthandPropertyAssignment(n) && n.name.text === 'estimateSize') out.push(['estimateSize', n.name]);
    else if (ts.isJsxAttribute(n) && ts.isIdentifier(n.name) && n.initializer && ts.isJsxExpression(n.initializer) && n.initializer.expression) {
      const tag = n.parent.parent.tagName.getText(sf);
      if (PASS_THROUGH[tag]?.includes(n.name.text)) out.push([`${tag} ${n.name.text}`, n.initializer.expression]);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/** Each row height in `files` that takes a raw px, as `path: sink takes raw NAMES`. */
function rawRowHeights(files: readonly Source[]): string[] {
  const trees = new Map<Source, ts.SourceFile>();
  const parse = (f: Source): ts.SourceFile => {
    let sf = trees.get(f);
    if (!sf) {
      sf = ts.createSourceFile(f.path, f.code, ts.ScriptTarget.Latest, true, f.path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      trees.set(f, sf);
    }
    return sf;
  };
  // Imports resolve by name; a function name two modules export resolves to neither.
  const fnModule = new Map<string, Source | null>();
  for (const f of files) {
    for (const [, name] of f.code.matchAll(EXPORTED_FUNCTION)) {
      const prev = fnModule.get(name!);
      fnModule.set(name!, prev === undefined || prev === f ? f : null);
    }
  }
  const exports: Exports = {
    numbers: new Set(files.flatMap((f) => [...f.code.matchAll(EXPORTED_NUMBER)].map((m) => m[1]!))),
    fn: (name) => {
      const f = fnModule.get(name);
      return f ? parse(f).statements.find((s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === name && !!s.body) : undefined;
    },
  };
  const out: string[] = [];
  for (const f of files) {
    if (!SINK_HINT.test(f.code)) continue;
    for (const [sink, value] of sinksOf(parse(f))) {
      const raw = [...new Set(rawPx(value, exports, new Set()))];
      if (raw.length > 0) out.push(`${f.path}: ${sink} takes raw ${raw.join(', ')}`);
    }
  }
  return out.sort();
}

describe('virtualizer budget', () => {
  const files: Source[] = walk(SRC).map((full) => ({ path: relative(ROOT, full).split(sep).join('/'), code: readFileSync(full, 'utf8') }));
  let raw: string[] | undefined;
  const repoRaw = () => (raw ??= rawRowHeights(files));

  it('finds the wrapper', () => {
    const wrapper = files.find((f) => f.path === WRAPPER);
    expect(wrapper, WRAPPER).toBeDefined();
    expect(wrapper!.code).toMatch(DIRECT);
    expect(wrapper!.code).toMatch(/useFlushSync:\s*false/);
  });

  it('imports useVirtualizer only in the wrapper', () => {
    const offenders = files.filter((f) => f.path !== WRAPPER && (DIRECT.test(f.code) || NAMESPACE.test(f.code))).map((f) => f.path);
    expect(offenders, 'use useListVirtualizer from @/ui instead').toEqual([]);
  });

  it('detects a direct import', () => {
    expect(DIRECT.test("import { useVirtualizer } from '@tanstack/react-virtual';")).toBe(true);
    expect(DIRECT.test("import { type VirtualItem, useWindowVirtualizer } from '@tanstack/react-virtual';")).toBe(true);
    expect(DIRECT.test("import type { VirtualItem } from '@tanstack/react-virtual';")).toBe(false);
    expect(NAMESPACE.test("import * as rv from '@tanstack/react-virtual';")).toBe(true);
  });

  it('takes row heights from useScaledPx or useRowHeight', () => {
    const found = repoRaw();
    const known = new Set(Object.keys(KNOWN_RAW_ROWS));
    const unexpected = found.filter((v, i) => !known.has(v) || found.indexOf(v) !== i);
    expect(unexpected, 'a raw px row height ignores the UI scale and density: take it from useScaledPx or useRowHeight in @/ui').toEqual([]);
  });

  it('keeps KNOWN_RAW_ROWS current (remove entries once fixed)', () => {
    const found = new Set(repoRaw());
    expect(Object.keys(KNOWN_RAW_ROWS).filter((k) => !found.has(k)), 'scaled now: remove from KNOWN_RAW_ROWS').toEqual([]);
  });

  it('flags a raw px row height and passes a scaled one', () => {
    const fake = (path: string, ...lines: string[]): Source => ({ path, code: lines.join('\n') });
    const files = [
      fake(
        'src/a/rows.ts',
        'export const ITEM_ROW = 60;',
        'export function itemHeight(wide) { return wide ? ITEM_ROW : 96; }',
        'export function scaledRow(scale) { return Math.round(ITEM_ROW * scale); }',
        'export function useDenseRow(compact) { return compact ? 28 : 32; }',
        'export function useColumn() { return useScaledPx(164, true); }',
      ),
      fake(
        'src/a/Raw.tsx',
        "import { ITEM_ROW, itemHeight, useDenseRow } from './rows';",
        'const ROW = 40;',
        'function headerHeight(open) { return open ? 52 : 0; }',
        'export function Raw({ sm }) {',
        '  const phone = useScaledPx(84);',
        '  const rowH = sm ? ROW : phone;',
        '  const dense = useDenseRow(sm);',
        '  const gap = React.useMemo(() => 12, []);',
        '  useListVirtualizer({ count: 1, estimateSize: () => rowH });',
        '  useListVirtualizer({ count: 1, estimateSize: () => 36 });',
        '  useListVirtualizer({ count: 1, estimateSize: useCallback(() => 44, []) });',
        '  useListVirtualizer({ count: 1, estimateSize: (i) => headerHeight(i === 0) });',
        '  useListVirtualizer({ count: 1, estimateSize: () => dense });',
        '  return (',
        '    <>',
        "      <VirtualRows rowHeight={(r) => (r.kind === 'header' ? ROW : ITEM_ROW)} />",
        '      <VirtualCardGrid minColumnWidth={164} gap={gap} captionHeight={itemHeight(false)} />',
        '    </>',
        '  );',
        '}',
      ),
      fake(
        'src/a/Scaled.tsx',
        "import { ITEM_ROW, scaledRow, useColumn } from './rows';",
        'export function Scaled({ rows, gap, rowHeight, scale }) {',
        '  const h = useRowHeight(ITEM_ROW, 8);',
        '  const rh = useCallback(() => h, [h]);',
        '  const column = useColumn();',
        '  const cardGap = useScaledPx(16, true);',
        '  useListVirtualizer({ count: 1, estimateSize: () => Math.round(h + gap) });',
        '  useListVirtualizer({ count: 1, estimateSize: (i) => { const row = rows[i]; return row ? rowHeight(row) : 0; } });',
        '  useListVirtualizer({ count: 1, estimateSize: rh });',
        '  return (',
        '    <>',
        '      <HitGrid rowHeight={() => ITEM_ROW} />',
        '      <VirtualCardGrid minColumnWidth={column} gap={cardGap} captionHeight={scaledRow(scale)} />',
        '    </>',
        '  );',
        '}',
      ),
    ];
    expect(rawRowHeights(files)).toEqual([
      'src/a/Raw.tsx: VirtualCardGrid captionHeight takes raw ITEM_ROW, 96',
      'src/a/Raw.tsx: VirtualCardGrid gap takes raw 12',
      'src/a/Raw.tsx: VirtualCardGrid minColumnWidth takes raw 164',
      'src/a/Raw.tsx: VirtualRows rowHeight takes raw ROW, ITEM_ROW',
      'src/a/Raw.tsx: estimateSize takes raw 28, 32',
      'src/a/Raw.tsx: estimateSize takes raw 36',
      'src/a/Raw.tsx: estimateSize takes raw 44',
      'src/a/Raw.tsx: estimateSize takes raw 52',
      'src/a/Raw.tsx: estimateSize takes raw ROW',
    ]);
  });
});
