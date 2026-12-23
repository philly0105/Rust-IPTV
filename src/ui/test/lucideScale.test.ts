// @vitest-environment node
/**
 * Lucide icons follow the UI scale only through CSS. Lucide writes `size={n}` as px width and
 * height attributes, which the scale never touches, so src/styles/globals.css restates each size in
 * rem with an `svg.lucide[width='n']` rule. An icon at a size with no rule stays n px while the text
 * and buttons around it grow and shrink with the scale.
 *
 * Every JSX element in src with a component tag and a numeric `size` counts as an icon: imported
 * Lucide names, renamed ones, the `Icon` variables that hold one picked at render time, and wrappers
 * that pass the size on (ContentIcon). Components that take a numeric size but draw something else
 * are listed in NOT_LUCIDE. A size is read from a literal, from each arm of a ternary or `??`/`||`,
 * or from the const or default value in scope that holds one; a size passed in as a prop or computed
 * is not checked at the icon, only where a literal is written.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..', '..');
const CSS = 'src/styles/globals.css';

/** Components that take a numeric `size` but render no Lucide icon, and what they render. */
const NOT_LUCIDE: Readonly<Record<string, string>> = {
  ChannelLogo: 'a logo image or monogram on a plate; the size is also the width the image cache resizes to',
  BrandMark: "the app mark's own inline svg, which has no lucide class",
};

/**
 * Icons that broke the rule before this test, as the test reports them, each with its bug. An entry
 * excuses one element. Fix one by adding the rule to globals.css, then delete the entry here: the
 * last test fails while an entry no longer occurs, so the list can only shrink.
 */
const KNOWN_GAPS: Readonly<Record<string, string>> = {};

interface Source {
  /** Repo-relative, forward slashes. */
  path: string;
  code: string;
}

/** Non-test .tsx files under src: JSX lives only there. */
function sources(): Source[] {
  return readdirSync(join(ROOT, 'src'), { recursive: true, encoding: 'utf8' })
    .map((p) => `src/${p.split(sep).join('/')}`)
    .filter((p) => p.endsWith('.tsx') && !/\.test\.tsx$|\/test\//.test(p))
    .map((path) => ({ path, code: readFileSync(join(ROOT, path), 'utf8') }));
}

interface IconRules {
  /** Sizes whose rule sets width and height to n rem over the root size. */
  scaled: Set<number>;
  /** Selectors of size rules that do not, so the icon would not follow the scale. */
  broken: string[];
}

function iconRules(css: string): IconRules {
  const scaled = new Set<number>();
  const broken: string[] = [];
  const code = css.replace(/\/\*[\s\S]*?\*\//g, '');
  // Innermost blocks only, so the rules inside @layer are read on their own.
  for (const [, selectors, body] of code.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const selector of selectors!.split(',').map((s) => s.trim())) {
      const n = /^svg\.lucide\[width=(['"]?)(\d+)\1\]$/.exec(selector)?.[2];
      if (n === undefined) continue;
      const rem = (prop: string) => new RegExp(`(?:^|[;\\s])${prop}\\s*:\\s*calc\\(\\s*${n}rem\\s*/\\s*[\\d.]+\\s*\\)`).test(body!);
      if (rem('width') && rem('height')) scaled.add(Number(n));
      else broken.push(selector);
    }
  }
  return { scaled, broken };
}

/** One parse per file: the repo is walked several times. */
const parsed = new WeakMap<Source, ts.SourceFile>();
function parse(f: Source): ts.SourceFile {
  let sf = parsed.get(f);
  if (!sf) parsed.set(f, (sf = ts.createSourceFile(f.path, f.code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)));
  return sf;
}

/** The numbers a `size` expression can be, or none when it is not a literal this file spells out. */
function sizesOf(expr: ts.Expression, seen = new Set<ts.Node>()): number[] {
  if (ts.isNumericLiteral(expr)) return [Number(expr.text)];
  if (ts.isStringLiteralLike(expr)) return /^\d+(?:\.\d+)?$/.test(expr.text) ? [Number(expr.text)] : [];
  if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr)) return sizesOf(expr.expression, seen);
  if (ts.isConditionalExpression(expr)) return [...sizesOf(expr.whenTrue, seen), ...sizesOf(expr.whenFalse, seen)];
  if (ts.isBinaryExpression(expr) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(expr.operatorToken.kind)) {
    return [...sizesOf(expr.left, seen), ...sizesOf(expr.right, seen)];
  }
  const held = ts.isIdentifier(expr) ? heldBy(expr) : undefined;
  return held && !seen.has(held) ? sizesOf(held, new Set([...seen, held])) : [];
}

type Binder = ts.ParameterDeclaration | ts.VariableDeclaration | ts.BindingElement;

/** The part of a parameter or variable declaration that binds `text`, directly or by destructuring. */
function binderOf(decl: Binder, text: string): Binder | undefined {
  if (ts.isIdentifier(decl.name)) return decl.name.text === text ? decl : undefined;
  for (const el of decl.name.elements) {
    const found = ts.isOmittedExpression(el) ? undefined : binderOf(el, text);
    if (found) return found;
  }
  return undefined;
}

/**
 * What an identifier holds, read from its nearest declaration in the enclosing scopes, so `size={px}`
 * reads the `px` of its own component and not one of the same name elsewhere in the file: a const's
 * value, or the default of a parameter or destructured const. A `let` or a plain parameter holds none.
 */
function heldBy(id: ts.Identifier): ts.Expression | undefined {
  for (let node: ts.Node = id; !ts.isSourceFile(node); ) {
    node = node.parent;
    if (ts.isFunctionLike(node)) {
      for (const p of node.parameters) {
        const b = binderOf(p, id.text);
        if (b) return b.initializer;
      }
    }
    if (!ts.isBlock(node) && !ts.isSourceFile(node) && !ts.isCaseClause(node) && !ts.isDefaultClause(node)) continue;
    for (const st of node.statements) {
      if (!ts.isVariableStatement(st)) continue;
      for (const d of st.declarationList.declarations) {
        const b = binderOf(d, id.text);
        if (b) return st.declarationList.flags & ts.NodeFlags.Const ? b.initializer : undefined;
      }
    }
  }
  return undefined;
}

/** Each component element of one file with a numeric `size`, as tag and size. */
function sizedElements(f: Source): { tag: string; size: number }[] {
  const sf = parse(f);
  const out: { tag: string; size: number }[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      const tag = node.tagName;
      // A lower-case name is an HTML element (`<input size={10}>`), not a component.
      const component = ts.isPropertyAccessExpression(tag) || (ts.isIdentifier(tag) && !/^[a-z]/.test(tag.text));
      for (const attr of node.attributes.properties) {
        if (!component || !ts.isJsxAttribute(attr) || !ts.isIdentifier(attr.name) || attr.name.text !== 'size') continue;
        const value = attr.initializer && ts.isJsxExpression(attr.initializer) ? attr.initializer.expression : attr.initializer;
        if (value && ts.isExpression(value)) for (const size of new Set(sizesOf(value))) out.push({ tag: tag.getText(sf), size });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** Icons sized to a number with no scale rule, as `path: <Tag size={n}>`, sorted, one per element and size. */
function unscaledIcons(files: readonly Source[], scaled: ReadonlySet<number>): string[] {
  const out: string[] = [];
  for (const f of files) {
    for (const { tag, size } of sizedElements(f)) if (!(tag in NOT_LUCIDE) && !scaled.has(size)) out.push(`${f.path}: <${tag} size={${size}}>`);
  }
  return out.sort();
}

/** Local names a file imports as values from lucide-react or one of its per-icon entries. */
function lucideImports(f: Source): string[] {
  const out: string[] = [];
  for (const st of parse(f).statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) || !/^lucide-react(?:\/|$)/.test(st.moduleSpecifier.text)) continue;
    const clause = st.importClause;
    if (!clause || clause.phaseModifier === ts.SyntaxKind.TypeKeyword) continue;
    if (clause.name) out.push(clause.name.text);
    const bound = clause.namedBindings;
    if (bound && ts.isNamespaceImport(bound)) out.push(bound.name.text);
    if (bound && ts.isNamedImports(bound)) for (const el of bound.elements) if (!el.isTypeOnly) out.push(el.name.text);
  }
  return out;
}

const RULE_FIX = "add an svg.lucide[width='n'] rule to src/styles/globals.css (width and height calc(nrem / 15)), or use a size that has one";

/** The scans parse every .tsx file under src: seconds, more on a busy machine. */
const SCAN_TIMEOUT_MS = 60_000;

describe('Lucide icon sizes follow the UI scale', () => {
  const rules = iconRules(readFileSync(join(ROOT, CSS), 'utf8'));
  let repo: Source[] | undefined;
  const files = () => (repo ??= sources());

  it('globals.css restates each icon size in rem', () => {
    expect(rules.broken, 'these size rules must set width and height to n rem over the root').toEqual([]);
    // 24 is the size Lucide draws when none is given.
    expect([...rules.scaled]).toEqual(expect.arrayContaining([12, 14, 16, 18, 24]));
  });

  it('reads size rules and icon sizes, and skips what draws no Lucide icon', () => {
    const css = `
      /* svg.lucide[width='9'] { width: calc(9rem / 15); height: calc(9rem / 15); } */
      @layer base {
        svg.lucide[width='16'] { width: calc(16rem / 15); height: calc(16rem / 15); }
        svg.lucide[width='10'] { width: 10px; height: 10px; }
        svg.lucide[stroke-width='2']:is([width='18'], [width='20']) { stroke-width: 1.75; }
      }`;
    expect(iconRules(css)).toEqual({ scaled: new Set([16]), broken: ["svg.lucide[width='10']"] });
    const imports = "import { Gift } from 'lucide-react/icons/gift';\nimport { Play as P, type LucideIcon } from 'lucide-react';";
    expect(lucideImports({ path: 'src/a.tsx', code: imports })).toEqual(['Gift', 'P']);

    const demo = `
      import { Download as DownloadIcon, Play } from 'lucide-react';
      import Gift from 'lucide-react/icons/gift';
      import * as L from 'lucide-react';
      import { Button, ChannelLogo } from '@/ui';
      const BADGE = 10;
      export function Demo({ saved, size }: { saved: boolean; size: number }) {
        const Icon = saved ? Play : Gift;
        const px = saved ? 16 : 12;
        return (
          <>
            {/* <Play size={11} /> in a comment is no icon */}
            <Play size={16} />
            <DownloadIcon aria-hidden size={10} />
            <Gift size="10" />
            <L.Star size={10} />
            <Icon size={saved ? 16 : 10} />
            <Play size={BADGE} />
            <Gift size={px} />
            <ChannelLogo name="x" size={10} />
            <Button size="sm" icon={<Play size={size} />} />
            <input size={10} />
          </>
        );
      }
      function Other({ BADGE, glyph = 14 }: { BADGE: number; glyph?: number }) {
        const px = 13;
        return <><Play size={px} /><Play size={BADGE} /><Play size={glyph} /><DownloadIcon size={10} /></>;
      }`;
    expect(unscaledIcons([{ path: 'src/Demo.tsx', code: demo }], new Set([16]))).toEqual([
      'src/Demo.tsx: <DownloadIcon size={10}>',
      'src/Demo.tsx: <DownloadIcon size={10}>',
      'src/Demo.tsx: <Gift size={10}>',
      'src/Demo.tsx: <Gift size={12}>',
      'src/Demo.tsx: <Icon size={10}>',
      'src/Demo.tsx: <L.Star size={10}>',
      'src/Demo.tsx: <Play size={10}>',
      'src/Demo.tsx: <Play size={13}>',
      'src/Demo.tsx: <Play size={14}>',
    ]);
  });

  it('every icon size in src has a rule, apart from the known gaps', () => {
    const checked = files().flatMap(sizedElements).length;
    expect(checked, 'the scan found icon sizes to check').toBeGreaterThan(300);
    const fresh = unscaledIcons(files(), rules.scaled);
    // An entry excuses one element, so a second copy of a listed gap in the same file still fails.
    for (const gap of Object.keys(KNOWN_GAPS)) if (fresh.includes(gap)) fresh.splice(fresh.indexOf(gap), 1);
    expect(fresh, `${RULE_FIX}:\n${fresh.join('\n')}`).toEqual([]);
  }, SCAN_TIMEOUT_MS);

  it('keeps KNOWN_GAPS and NOT_LUCIDE current', () => {
    const current = new Set(unscaledIcons(files(), rules.scaled));
    expect(Object.keys(KNOWN_GAPS).filter((gap) => !current.has(gap)), 'fixed or gone: delete from KNOWN_GAPS').toEqual([]);
    const sized = new Set(files().flatMap((f) => sizedElements(f).map((e) => e.tag)));
    expect(Object.keys(NOT_LUCIDE).filter((tag) => !sized.has(tag)), 'no longer sized with a number: delete from NOT_LUCIDE').toEqual([]);
    const icons = new Set(files().flatMap(lucideImports));
    expect(Object.keys(NOT_LUCIDE).filter((tag) => icons.has(tag)), 'a Lucide icon cannot be exempt').toEqual([]);
  }, SCAN_TIMEOUT_MS);
});
