// @vitest-environment node
/**
 * Every Intl formatter takes its locale from intlLocale(), never the raw i18next language. The
 * app's language codes are its translation folder names, and some are not tags Intl knows:
 * Moroccan Arabic is `ary`, Belarusian `by`, traditional Chinese `zhtw`. Given one of those, Intl
 * quietly falls back to the machine's locale, so dates and numbers come out in English on one PC
 * and in French on another while the rest of the screen is in the language picked in Settings.
 *
 * The scan reads the non-test TypeScript under src/ for `new Intl.<Formatter>(locale, ...)`,
 * `x.toLocaleString / toLocaleDateString / toLocaleTimeString(locale, ...)` and the cached
 * helpers numberFormat, dateTimeFormat and relativeTimeFormat. The locale argument passes when it
 * is one of these:
 * - an intlLocale(...) call, or a const in scope initialised from one;
 * - a tag literal that intlLocale leaves as it is ('en', 'en-US');
 * - an array or a ?: whose every value passes;
 * - a parameter of a function private to its file, when every call to it in the file passes;
 * - a parameter of an exported function, when every call to it passes, in its own file and in
 *   every file that imports it (renamed, through a namespace or a re-export). Any other use of
 *   it there (passed as a value, a dynamic import) is reported, since the locale can't be followed;
 * - missing or `undefined` inside the catch block of a try that builds a formatter from
 *   intlLocale(): the last resort after the mapped tag threw.
 * Anything else is reported, unless ALLOWLIST names it with a reason.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { intlLocale } from './intl';

const ROOT = join(__dirname, '..', '..');

interface Allowed {
  /** Repo-relative path, forward slashes. */
  file: string;
  /** The locale argument as written, whitespace removed; `<none>` when the call has none. */
  arg: string;
  reason: string;
}

const ALLOWLIST: readonly Allowed[] = [
  { file: 'src/features/sports/lib/match.ts', arg: 'undefined', reason: 'a collator that only breaks ties between channel names in the match order; nothing it formats is shown' },
];

const FORMATTERS = new Set(['Collator', 'DateTimeFormat', 'DisplayNames', 'DurationFormat', 'ListFormat', 'NumberFormat', 'PluralRules', 'RelativeTimeFormat', 'Segmenter']);
const TO_LOCALE = new Set(['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']);
const HELPERS = new Set(['numberFormat', 'dateTimeFormat', 'relativeTimeFormat']);

interface Finding {
  file: string;
  line: number;
  arg: string;
  why: string;
}

type Binding = { kind: 'const' | 'let'; decl: ts.VariableDeclaration } | { kind: 'param'; param: ts.ParameterDeclaration; fn: ts.SignatureDeclaration } | { kind: 'destructured' };

const squash = (node: ts.Node, file: ts.SourceFile) => node.getText(file).replace(/\s+/g, '');

const bindsName = (name: ts.BindingName, wanted: string): boolean =>
  ts.isIdentifier(name) ? name.text === wanted : name.elements.some((e) => !ts.isOmittedExpression(e) && bindsName(e.name, wanted));

/** The nearest declaration of `name` seen from `from`, walking out through blocks and functions. */
function findBinding(name: string, from: ts.Node): Binding | undefined {
  for (let node: ts.Node | undefined = from.parent; node; node = node.parent) {
    if (ts.isFunctionLike(node)) {
      for (const param of node.parameters) {
        if (!bindsName(param.name, name)) continue;
        return ts.isIdentifier(param.name) ? { kind: 'param', param, fn: node } : { kind: 'destructured' };
      }
    }
    const statements = ts.isBlock(node) || ts.isSourceFile(node) || ts.isModuleBlock(node) || ts.isCaseClause(node) || ts.isDefaultClause(node) ? node.statements : [];
    for (const statement of statements) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const decl of statement.declarationList.declarations) {
        if (!bindsName(decl.name, name)) continue;
        if (!ts.isIdentifier(decl.name)) return { kind: 'destructured' };
        return { kind: statement.declarationList.flags & ts.NodeFlags.Const ? 'const' : 'let', decl };
      }
    }
  }
  return undefined;
}

interface Site {
  node: ts.CallExpression | ts.NewExpression;
  arg: ts.Expression | undefined;
}

/** An exported function whose parameter reaches a formatter: its callers in other files are checked too. */
interface Follow {
  /** The file that exports it and the names importers use (`default` for a default export). */
  file: string;
  names: string[];
  index: number;
  /** The parameter's default value, for a call that leaves the argument out. */
  fallback?: { expr: ts.Expression; ctx: FileContext };
}

interface FileContext {
  file: string;
  source: ts.SourceFile;
  /** Calls by plain callee name, for following a parameter back to its callers. */
  calls: Map<string, ts.CallExpression[]>;
  /** Local names exported under a name of their own: `export { a as b }`, `export default a`. */
  exportAliases: Map<string, string[]>;
  sites: Site[];
  /** Shared by every file of one scan. */
  follow: Follow[];
}

function functionName(fn: ts.SignatureDeclaration): string | undefined {
  if (ts.isFunctionDeclaration(fn)) return fn.name?.text;
  if ((ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name)) return fn.parent.name.text;
  return undefined;
}

/** The names other files import the function by; none when it is private to its file. */
function exportNames(fn: ts.SignatureDeclaration, name: string, ctx: FileContext): string[] {
  const names = [...(ctx.exportAliases.get(name) ?? [])];
  const holder = ts.isFunctionDeclaration(fn) ? fn : fn.parent.parent?.parent;
  const modifiers = holder && ts.canHaveModifiers(holder) ? (ts.getModifiers(holder) ?? []) : [];
  if (modifiers.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) names.push(modifiers.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword) ? 'default' : name);
  return names;
}

const isUndefined = (arg: ts.Expression) => ts.isIdentifier(arg) && arg.text === 'undefined';

/** True when `node` lies inside `block` without a function boundary between them. */
function runsIn(node: ts.Node, block: ts.Node): boolean {
  for (let n = node.parent; n; n = n.parent) {
    if (n === block) return true;
    if (ts.isFunctionLike(n)) return false;
  }
  return false;
}

/**
 * True when `node` runs in a catch block whose try builds a formatter from intlLocale(), so the
 * machine locale is the last resort after the mapped tag threw, not the first choice.
 */
function inFallbackCatch(node: ts.Node, ctx: FileContext, depth: number): boolean {
  for (let n = node.parent; n && !ts.isFunctionLike(n); n = n.parent) {
    if (!ts.isCatchClause(n)) continue;
    const tryBlock = n.parent.tryBlock;
    return ctx.sites.some((s) => s.arg !== undefined && !isUndefined(s.arg) && runsIn(s.node, tryBlock) && localeProblem(s.arg, s.node, ctx, depth + 1) === null);
  }
  return false;
}

/** Why a locale argument does not come from intlLocale(), or null when it does. `site`: the call, for a missing argument. */
function localeProblem(arg: ts.Expression | undefined, site: ts.Node, ctx: FileContext, depth = 0): string | null {
  if (depth > 6) return 'too many hops back to the locale';
  if (!arg || isUndefined(arg)) return inFallbackCatch(site, ctx, depth) ? null : "no locale: Intl takes the machine's, not the app's";
  if (ts.isParenthesizedExpression(arg) || ts.isAsExpression(arg) || ts.isNonNullExpression(arg) || ts.isSatisfiesExpression(arg)) return localeProblem(arg.expression, site, ctx, depth);
  if (ts.isCallExpression(arg) && ts.isIdentifier(arg.expression) && arg.expression.text === 'intlLocale') return null;
  if (ts.isStringLiteralLike(arg)) return intlLocale(arg.text) === arg.text ? null : `'${arg.text}' is not a tag Intl uses as it is (intlLocale gives '${intlLocale(arg.text)}')`;
  if (ts.isArrayLiteralExpression(arg)) {
    for (const el of arg.elements) {
      const p = localeProblem(el, site, ctx, depth + 1);
      if (p) return p;
    }
    return null;
  }
  if (ts.isConditionalExpression(arg)) return localeProblem(arg.whenTrue, site, ctx, depth + 1) ?? localeProblem(arg.whenFalse, site, ctx, depth + 1);
  if (ts.isPropertyAccessExpression(arg)) return `${squash(arg, ctx.source)} is a raw language tag`;
  if (!ts.isIdentifier(arg)) return `${squash(arg, ctx.source)} is not intlLocale(...)`;

  const name = arg.text;
  const binding = findBinding(name, arg);
  if (!binding) return `${name} is not declared in this file`;
  if (binding.kind === 'destructured') return `${name} is destructured, not intlLocale(...)`;
  if (binding.kind !== 'param') {
    if (binding.kind === 'let') return `${name} is a let; only a const from intlLocale(...) is followed`;
    return binding.decl.initializer ? localeProblem(binding.decl.initializer, binding.decl, ctx, depth + 1) : `${name} has no value`;
  }
  const fnName = functionName(binding.fn);
  if (!fnName) return `${name} is a parameter of an unnamed function`;
  const exported = exportNames(binding.fn, fnName, ctx);
  const index = binding.fn.parameters.indexOf(binding.param);
  const calls = ctx.calls.get(fnName) ?? [];
  if (calls.length === 0 && exported.length === 0) return `${name} is a parameter of ${fnName}(), which this file never calls`;
  for (const call of calls) {
    const passed = call.arguments[index] ?? binding.param.initializer;
    const p = localeProblem(passed, call, ctx, depth + 1);
    if (p) return `${fnName}(${passed ? squash(passed, ctx.source) : ''}): ${p}`;
  }
  if (exported.length > 0) ctx.follow.push({ file: ctx.file, names: exported, index, ...(binding.param.initializer && { fallback: { expr: binding.param.initializer, ctx } }) });
  return null;
}

/** A file's formatter sites, calls and exports. */
function fileContext(file: string, text: string, follow: Follow[]): FileContext {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const ctx: FileContext = { file, source, calls: new Map(), exportAliases: new Map(), sites: [], follow };
  const alias = (local: string, exported: string) => ctx.exportAliases.set(local, [...(ctx.exportAliases.get(local) ?? []), exported]);
  const visit = (node: ts.Node) => {
    if (ts.isExportDeclaration(node) && !node.moduleSpecifier && node.exportClause && ts.isNamedExports(node.exportClause)) {
      for (const e of node.exportClause.elements) alias((e.propertyName ?? e.name).text, e.name.text);
    }
    if (ts.isExportAssignment(node) && ts.isIdentifier(node.expression)) alias(node.expression.text, 'default');
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const list = ctx.calls.get(node.expression.text) ?? [];
      list.push(node);
      ctx.calls.set(node.expression.text, list);
      if (HELPERS.has(node.expression.text)) ctx.sites.push({ node, arg: node.arguments[0] });
    }
    if ((ts.isNewExpression(node) || ts.isCallExpression(node)) && ts.isPropertyAccessExpression(node.expression)) {
      const callee = node.expression;
      const intl = ts.isIdentifier(callee.expression) && callee.expression.text === 'Intl' && FORMATTERS.has(callee.name.text);
      const toLocale = ts.isCallExpression(node) && TO_LOCALE.has(callee.name.text);
      if (intl || toLocale) ctx.sites.push({ node, arg: node.arguments?.[0] });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return ctx;
}

const lineOf = (node: ts.Node, ctx: FileContext) => ctx.source.getLineAndCharacterOfPosition(node.getStart(ctx.source)).line + 1;

/** True when an import specifier written in `from` names the module file `target` (relative or `@/` paths). */
function resolvesTo(from: string, spec: string, target: string): boolean {
  const base = spec.startsWith('@/') ? `src/${spec.slice(2)}` : spec.startsWith('.') ? posix.join(posix.dirname(from), spec) : undefined;
  if (base === undefined) return false;
  const strip = (p: string) => p.replace(/\.[cm]?[jt]sx?$/, '');
  return strip(base) === strip(target) || `${strip(base)}/index` === strip(target);
}

/** Checks every call of each followed export in the files that import it, adding re-exports to the queue as they turn up. */
function followExports(ctxs: readonly FileContext[], follow: Follow[]): Finding[] {
  const out: Finding[] = [];
  const done = new Set<string>();
  for (let i = 0; i < follow.length; i++) {
    const f = follow[i]!;
    const key = `${f.file}|${f.names.join(',')}|${f.index}`;
    if (done.has(key)) continue;
    done.add(key);
    const reexport = (file: string, names: string[]) => follow.push({ ...f, file, names });
    for (const ctx of ctxs) {
      if (ctx.file === f.file) continue;
      const report = (node: ts.Node, arg: string, why: string) => out.push({ file: ctx.file, line: lineOf(node, ctx), arg, why });
      const locals = new Set<string>();
      const namespaces = new Set<string>();
      for (const s of ctx.source.statements) {
        if (!(ts.isImportDeclaration(s) || ts.isExportDeclaration(s)) || !s.moduleSpecifier || !ts.isStringLiteral(s.moduleSpecifier)) continue;
        if (!resolvesTo(ctx.file, s.moduleSpecifier.text, f.file)) continue;
        if (ts.isImportDeclaration(s)) {
          const clause = s.importClause;
          if (!clause || clause.isTypeOnly) continue;
          if (clause.name && f.names.includes('default')) locals.add(clause.name.text);
          const bindings = clause.namedBindings;
          if (bindings && ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text);
          else for (const el of bindings?.elements ?? []) if (!el.isTypeOnly && f.names.includes((el.propertyName ?? el.name).text)) locals.add(el.name.text);
        } else if (!s.isTypeOnly) {
          if (!s.exportClause) reexport(ctx.file, f.names.filter((n) => n !== 'default'));
          else if (ts.isNamespaceExport(s.exportClause)) report(s, '<namespace>', `re-exports ${f.file} as a namespace; the calls behind it can't be followed`);
          else for (const el of s.exportClause.elements) if (f.names.includes((el.propertyName ?? el.name).text)) reexport(ctx.file, [el.name.text]);
        }
      }
      const checkCall = (call: ts.CallExpression, name: string) => {
        const passed = call.arguments[f.index];
        if (call.arguments.slice(0, f.index + 1).some(ts.isSpreadElement)) return report(call, '<spread>', `${name}() gets its arguments spread, so its locale can't be followed`);
        const p = passed ? localeProblem(passed, call, ctx) : f.fallback ? localeProblem(f.fallback.expr, f.fallback.expr, f.fallback.ctx) : localeProblem(undefined, call, ctx);
        if (p) report(call, passed ? squash(passed, ctx.source) : '<none>', `${name}() hands it to Intl in ${f.file}: ${p}`);
      };
      const visit = (node: ts.Node) => {
        if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
          const spec = node.arguments[0];
          if (spec && ts.isStringLiteralLike(spec) && resolvesTo(ctx.file, spec.text, f.file)) report(node, '<import()>', `imports ${f.file} dynamically; the calls behind it can't be followed`);
        }
        if (ts.isIdentifier(node) && locals.has(node.text) && !ts.isImportSpecifier(node.parent) && !ts.isImportClause(node.parent)) {
          const parent = node.parent;
          if (ts.isCallExpression(parent) && parent.expression === node) checkCall(parent, node.text);
          else if (ts.isExportSpecifier(parent)) {
            if ((parent.propertyName ?? parent.name) === node) reexport(ctx.file, [parent.name.text]);
          } else report(node, node.text, `uses ${node.text} from ${f.file} as a value, so the locale it gets can't be followed`);
        }
        if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && namespaces.has(node.expression.text) && f.names.includes(node.name.text)) {
          if (ts.isCallExpression(node.parent) && node.parent.expression === node) checkCall(node.parent, node.name.text);
          else report(node, squash(node, ctx.source), `uses ${node.name.text} from ${f.file} as a value, so the locale it gets can't be followed`);
        }
        ts.forEachChild(node, visit);
      };
      visit(ctx.source);
    }
  }
  return out;
}

/** Locale arguments in a set of files that do not come from intlLocale(); `seen` counts every formatter call. */
function scanFiles(files: readonly { file: string; text: string }[], seen = { sites: 0 }): Finding[] {
  const follow: Follow[] = [];
  const ctxs = files.map(({ file, text }) => fileContext(file, text, follow));
  const findings = ctxs.flatMap((ctx) => {
    seen.sites += ctx.sites.length;
    return ctx.sites.flatMap(({ node, arg }) => {
      const why = localeProblem(arg, node, ctx);
      return why ? [{ file: ctx.file, line: lineOf(node, ctx), arg: arg ? squash(arg, ctx.source) : '<none>', why }] : [];
    });
  });
  return [...findings, ...followExports(ctxs, follow)];
}

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    if (e.isDirectory()) return e.name === 'test' || e.name === '__tests__' ? [] : sources(full);
    return /\.tsx?$/.test(e.name) && !/\.(test|spec)\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts') ? [full] : [];
  });
}

const allowed = (f: Finding) => ALLOWLIST.some((a) => a.file === f.file && a.arg === f.arg);
const brief = (findings: readonly Finding[]) => findings.map((x) => `${x.file}:${x.line} ${x.arg}`).sort();

describe('Intl locales', () => {
  const seen = { sites: 0 };
  const findings = scanFiles(
    sources(join(ROOT, 'src')).map((full) => ({ file: relative(ROOT, full).split(sep).join('/'), text: readFileSync(full, 'utf8') })),
    seen,
  );

  it('every Intl formatter takes its locale from intlLocale(), never the raw i18next language', () => {
    // The app formats in well over a hundred places; far fewer means the scan stopped seeing them.
    expect(seen.sites).toBeGreaterThan(100);
    expect(findings.filter((f) => !allowed(f))).toEqual([]);
  });

  it('every allowlist entry still matches, so a fixed call drops off the list', () => {
    expect(ALLOWLIST.filter((a) => !findings.some((f) => f.file === a.file && f.arg === a.arg))).toEqual([]);
  });

  it('the scan catches raw language tags and follows consts, private helpers and catch fallbacks', () => {
    const code = `
      import i18n from 'i18next';
      const { language } = i18n;
      export function a(lang: string) { return new Intl.NumberFormat(lang).format(1); }
      function b() { return new Intl.DateTimeFormat(i18n.language).format(0); }
      function c(d: Date) { return d.toLocaleDateString(); }
      function e() { return numberFormat('ary').format(1); }
      function f() { return new Intl.DisplayNames([language], { type: 'region' }); }
      function g(n: number, lng: string) { return n.toLocaleString(lng); }
      function h() { return g(1, i18n.language); }
      function ok1(lang: string) { const tag = intlLocale(lang); return new Intl.NumberFormat(tag).format(1); }
      function hour(tag: string) { return new Intl.DateTimeFormat(tag, { hour: 'numeric' }); }
      function ok2(lang: string) { const tag = intlLocale(lang); return hour(tag); }
      function ok3(lang: string) { try { return new Intl.Collator(intlLocale(lang)); } catch { return new Intl.Collator(undefined); } }
      function ok4() { return [new Intl.DisplayNames([intlLocale('de'), 'en'], { type: 'language' }), dateTimeFormat('en-US')]; }
      function bad(raw: string) { try { return JSON.parse(raw); } catch { return \`failed at \${new Date().toLocaleTimeString()}\`; } }
      function bad2(lang: string) { try { return new Intl.Collator(i18n.language); } catch { return new Intl.Collator(undefined); } }
      a('en');
    `;
    expect(brief(scanFiles([{ file: 'src/fake.ts', text: code }]))).toEqual(
      ['5 i18n.language', '6 <none>', "7 'ary'", '8 [language]', '9 lng', '16 <none>', '17 i18n.language', '17 undefined'].map((s) => `src/fake.ts:${s}`).sort(),
    );
  });

  it('the scan follows an exported helper into every file that calls it', () => {
    const lib = 'src/features/live/lib/groupRegion.ts';
    const files = [
      { file: lib, text: `export function regionLabel(tag: string, language: string) { return new Intl.DisplayNames([language], { type: 'region' }).of(tag); }` },
      { file: 'src/features/live/components/Ok.tsx', text: `import { regionLabel } from '../lib/groupRegion'; const x = regionLabel('GR', intlLocale(i18n.language));` },
      { file: 'src/features/live/components/Raw.tsx', text: `import { regionLabel } from '../lib/groupRegion'; const x = regionLabel('GR', i18n.language);` },
      { file: 'src/a.tsx', text: `import { regionLabel as label } from '@/features/live/lib/groupRegion'; label('GR', i18n.language);` },
      { file: 'src/b.ts', text: `import * as G from '@/features/live/lib/groupRegion'; G.regionLabel('GR', 'ary');` },
      { file: 'src/deps.ts', text: `export { regionLabel as countryName } from './features/live/lib/groupRegion';` },
      { file: 'src/c.ts', text: `import { countryName } from './deps'; countryName('GR', navigator.language);` },
      { file: 'src/d.ts', text: `import { regionLabel } from './features/live/lib/groupRegion'; export const fns = [regionLabel];` },
      { file: 'src/e.ts', text: `void import('./features/live/lib/groupRegion').then((m) => m.regionLabel('GR', 'en'));` },
      { file: 'src/f.ts', text: `function regionLabel(tag: string, l: string) { return tag + l; } regionLabel('GR', i18n.language);` },
    ];
    expect(brief(scanFiles(files))).toEqual(['src/features/live/components/Raw.tsx:1 i18n.language', 'src/a.tsx:1 i18n.language', "src/b.ts:1 'ary'", 'src/c.ts:1 navigator.language', 'src/d.ts:1 regionLabel', 'src/e.ts:1 <import()>'].sort());
  });
});
