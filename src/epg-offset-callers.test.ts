// @vitest-environment node
/**
 * Every `epg.nowNext` request carries `settings.epgOffsetMinutes` as `offsetMinutes`. The core
 * names the programme airing at `now - offset` as on now and reads a missing offset as 0, so a view
 * that leaves it out shows a different programme as airing than the ribbon, the guide and the
 * channel list. `offsetMinutes` is optional in the command's args type, so tsc lets that through.
 *
 * Each call whose first argument is the command has its args followed through object literals,
 * conditionals, spreads, local consts, `useMemo` factories and builder functions (in the file,
 * imported or wrapped in `useCallback`), and some branch must set `offsetMinutes` to a value that
 * is not a number literal. Views leave it out when the offset is 0, which the core reads the same
 * way. Any other mention of the command in code would hide a request from this scan, so it fails
 * too. Shifting the returned programme times for display is not checked here.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, sep } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const COMMAND = 'epg.nowNext';
const OFFSET = 'offsetMinutes';
/** The command map: its types and command lists name the command without requesting it. */
const RPC_MAP = 'src/api/rpc.ts';

/**
 * Requests that leave out the offset today, as the scan reports them, and the bug each one is.
 * Fix the call, then delete its entry: a listed request that passes fails the last test.
 */
const KNOWN_GAPS: Readonly<Record<string, string>> = {
  "src/features/live/hooks/useChannelBrowse.tsx: useRpcQuery('epg.nowNext', nnArgs(refPages[0] ?? [])) leaves out offsetMinutes":
    "nnArgs has no offset: the multi-view picker and the lists' Add channels dialog name the unshifted programme",
  "src/features/live/hooks/useChannelBrowse.tsx: queryOf('epg.nowNext', nnArgs(r)) leaves out offsetMinutes":
    'the same nnArgs for the pages after the first, so Show more rows disagree with the ribbon too',
  "src/features/multiview/useWallData.ts: rpcKey('epg.nowNext', args) leaves out offsetMinutes":
    "useNowPlaying's args have no offset, so the wall tiles' cache entry is the unshifted answer",
  "src/features/multiview/useWallData.ts: rpcRaw('epg.nowNext', args) leaves out offsetMinutes":
    'the same args: the multi-view wall tiles title the unshifted programme as on now',
};

type Files = ReadonlyMap<string, ts.SourceFile>;

const parse = (path: string, text: string) =>
  ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

/** Non-test .ts/.tsx files under src, by repo path with forward slashes. */
function sources(): Files {
  const paths = readdirSync(join(ROOT, 'src'), { recursive: true, encoding: 'utf8' })
    .map((p) => `src/${p.split(sep).join('/')}`)
    .filter((p) => /\.tsx?$/.test(p) && !/\.test\.tsx?$|\.d\.ts$|\/test\//.test(p));
  return new Map(paths.map((p) => [p, parse(p, readFileSync(join(ROOT, p), 'utf8'))]));
}

let repo: ReturnType<typeof scan> | undefined;
/** The scan of src, parsed once for both tests that read it. */
const repoScan = () => (repo ??= scan(sources()));

const fakes = (files: Readonly<Record<string, string>>): Files => new Map(Object.entries(files).map(([p, text]) => [p, parse(p, text)]));

const flat = (node: ts.Node) => node.getText().replace(/\s+/g, ' ');
const isCommand = (node: ts.Node) => ts.isStringLiteralLike(node) && node.text === COMMAND;
const nameOf = (name: ts.PropertyName) => (ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : undefined);

/** The src file an import specifier names, or undefined for a package. */
function moduleFile(from: string, spec: string, files: Files): ts.SourceFile | undefined {
  const base = spec.startsWith('@/') ? `src/${spec.slice(2)}` : spec.startsWith('.') ? posix.join(posix.dirname(from), spec) : undefined;
  if (base === undefined) return undefined;
  for (const p of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) {
    const file = files.get(p);
    if (file) return file;
  }
  return undefined;
}

/** The `const` or `function` that statement `s` declares as `name`. */
function declaredBy(s: ts.Statement, name: string): ts.Node | undefined {
  if (ts.isFunctionDeclaration(s) && s.name?.text === name) return s;
  if (ts.isVariableStatement(s)) return s.declarationList.declarations.find((d) => ts.isIdentifier(d.name) && d.name.text === name);
  return undefined;
}

/**
 * What `name` refers to where `at` uses it: a declaration in an enclosing block, or one an
 * imported src file declares. Undefined for a parameter or anything else the scan cannot follow.
 */
function declarationOf(name: string, at: ts.Node, files: Files): ts.Node | undefined {
  for (let n = at.parent; n; n = n.parent) {
    if (ts.isFunctionLike(n) && n.parameters.some((p) => ts.isIdentifier(p.name) && p.name.text === name)) return undefined;
    if (!ts.isBlock(n) && !ts.isSourceFile(n)) continue;
    for (const s of n.statements) {
      const found = declaredBy(s, name);
      if (found) return found;
      const named = ts.isImportDeclaration(s) && s.importClause?.namedBindings;
      if (!named || !ts.isNamedImports(named) || !ts.isStringLiteral(s.moduleSpecifier)) continue;
      const spec = named.elements.find((e) => e.name.text === name);
      const file = spec && moduleFile(n.getSourceFile().fileName, s.moduleSpecifier.text, files);
      if (file) return file.statements.map((t) => declaredBy(t, spec.propertyName?.text ?? name)).find(Boolean);
    }
  }
  return undefined;
}

/** The expressions function `fn` returns, leaving out those of functions nested in it. */
function returned(fn: ts.FunctionLikeDeclaration): ts.Expression[] {
  if (!fn.body) return [];
  if (!ts.isBlock(fn.body)) return [fn.body];
  const out: ts.Expression[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isReturnStatement(n) && n.expression) out.push(n.expression);
    else if (!ts.isFunctionLike(n)) ts.forEachChild(n, visit);
  };
  ts.forEachChild(fn.body, visit);
  return out;
}

/** Whether `e` calls the React hook `hook` by its bare name, as every view here does. */
const callsHook = (e: ts.Node | undefined, hook: 'useMemo' | 'useCallback'): e is ts.CallExpression =>
  !!e && ts.isCallExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === hook;

/** The function `e` is, seeing through `useCallback(fn, deps)`, which returns `fn` itself. */
function functionOf(e: ts.Node | undefined): ts.FunctionLikeDeclaration | undefined {
  if (callsHook(e, 'useCallback')) return functionOf(e.arguments[0]);
  return e && (ts.isFunctionDeclaration(e) || ts.isArrowFunction(e) || ts.isFunctionExpression(e)) ? e : undefined;
}

/** Whether `e`, as the command's args, sets `offsetMinutes` on some branch. `seen` stops a cycle. */
function setsOffset(e: ts.Expression, files: Files, seen = new Set<ts.Node>()): boolean {
  if (seen.has(e)) return false;
  seen.add(e);
  if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e)) return setsOffset(e.expression, files, seen);
  if (ts.isConditionalExpression(e)) return setsOffset(e.whenTrue, files, seen) || setsOffset(e.whenFalse, files, seen);
  if (ts.isObjectLiteralExpression(e)) {
    return e.properties.some(
      (p) =>
        (ts.isShorthandPropertyAssignment(p) && p.name.text === OFFSET) ||
        (ts.isPropertyAssignment(p) && nameOf(p.name) === OFFSET && !ts.isNumericLiteral(p.initializer)) ||
        (ts.isSpreadAssignment(p) && setsOffset(p.expression, files, seen)),
    );
  }
  if (ts.isIdentifier(e)) {
    const d = declarationOf(e.text, e, files);
    return !!d && ts.isVariableDeclaration(d) && !!d.initializer && setsOffset(d.initializer, files, seen);
  }
  // useMemo(factory, deps) gives what the factory returns; the builder branch would stop at React.
  if (callsHook(e, 'useMemo')) {
    const factory = functionOf(e.arguments[0]);
    return !!factory && returned(factory).some((r) => setsOffset(r, files, seen));
  }
  if (ts.isCallExpression(e) && ts.isIdentifier(e.expression)) {
    const d = declarationOf(e.expression.text, e.expression, files);
    const fn = functionOf(d && ts.isVariableDeclaration(d) ? d.initializer : d);
    return !!fn && returned(fn).some((r) => setsOffset(r, files, seen));
  }
  return false;
}

/** Every request for the command as `path: callee('epg.nowNext', args)`, and the problems, sorted. */
function scan(files: Files): { calls: string[]; violations: string[] } {
  const calls: string[] = [];
  const violations: string[] = [];
  for (const [path, file] of files) {
    const visit = (n: ts.Node): void => {
      if (isCommand(n)) {
        const p = n.parent;
        if (ts.isCallExpression(p) && p.arguments[0] === n) {
          // With no args (invalidate) the call names every cached answer, not one request.
          const args = p.arguments[1];
          if (args) {
            const call = `${path}: ${flat(p.expression)}('${COMMAND}', ${flat(args)})`;
            calls.push(call);
            if (!setsOffset(args, files)) violations.push(`${call} leaves out ${OFFSET}`);
          }
          // A type, or a one-element key prefix that finds or drops every cached answer.
        } else if (path !== RPC_MAP && !ts.isLiteralTypeNode(p) && !(ts.isArrayLiteralExpression(p) && p.elements.length === 1)) {
          violations.push(`${path}: names '${COMMAND}' outside a call's first argument, so its args go unchecked`);
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(file);
  }
  return { calls: calls.sort(), violations: violations.sort() };
}

describe('every epg.nowNext request passes the EPG offset', () => {
  it('flags args that leave the offset out, through consts, memos, builders and imports', () => {
    const files = fakes({
      'src/api/build.ts': [
        'export function withOffset(refs, offsetMinutes) {',
        '  return offsetMinutes ? { refs, offsetMinutes, withDescription: false } : { refs, withDescription: false };',
        '}',
        'export const bare = (refs) => ({ refs });',
      ].join('\n'),
      'src/features/a/Good.tsx': [
        "import { useCallback, useMemo } from 'react';",
        "import { withOffset } from '@/api/build';",
        'export function Good({ refs, offset }) {',
        "  useRpcQuery('epg.nowNext', withOffset(refs, offset));",
        "  useRpcQuery('epg.nowNext', offset ? { refs, offsetMinutes: offset } : { refs });",
        '  const args = { ...{ refs }, offsetMinutes: offset };',
        "  useQuery({ queryKey: rpcKey('epg.nowNext', args), queryFn: () => rpcRaw('epg.nowNext', args) });",
        '  const memo = useMemo(() => ({ refs, offsetMinutes: offset }), [refs, offset]);',
        "  useRpcQuery('epg.nowNext', memo);",
        '  const build = useCallback((r) => ({ refs: r, offsetMinutes: offset }), [offset]);',
        "  useRpcQuery('epg.nowNext', build(refs));",
        "  invalidate('epg.nowNext');",
        "  queryClient.removeQueries({ queryKey: ['epg.nowNext'] });",
        "  type Args = RpcArgs<'epg.nowNext'>;",
        '}',
      ].join('\n'),
      'src/features/b/Bad.tsx': [
        "import { useCallback, useMemo } from 'react';",
        "import { bare } from '../../api/build';",
        'export function Bad({ refs }) {',
        "  const nnArgs = (r): RpcArgs<'epg.nowNext'> => ({ refs: r, withDescription: false });",
        "  useRpcQuery('epg.nowNext', nnArgs(refs));",
        "  rpc('epg.nowNext', bare(refs));",
        "  rpc('epg.nowNext', { refs, offsetMinutes: 0 });",
        '  const bareMemo = useMemo(() => ({ refs }), [refs]);',
        "  useRpcQuery('epg.nowNext', bareMemo);",
        '  const bareBuild = useCallback((r) => ({ refs: r }), []);',
        "  rpc('epg.nowNext', bareBuild(refs));",
        "  const cmd = 'epg.nowNext';",
        '}',
        'export const later = (args) => rpc(`epg.nowNext`, args);',
      ].join('\n'),
    });
    const { calls, violations } = scan(files);
    expect(calls).toHaveLength(12);
    expect(violations).toEqual([
      "src/features/b/Bad.tsx: names 'epg.nowNext' outside a call's first argument, so its args go unchecked",
      "src/features/b/Bad.tsx: rpc('epg.nowNext', args) leaves out offsetMinutes",
      "src/features/b/Bad.tsx: rpc('epg.nowNext', bare(refs)) leaves out offsetMinutes",
      "src/features/b/Bad.tsx: rpc('epg.nowNext', bareBuild(refs)) leaves out offsetMinutes",
      "src/features/b/Bad.tsx: rpc('epg.nowNext', { refs, offsetMinutes: 0 }) leaves out offsetMinutes",
      "src/features/b/Bad.tsx: useRpcQuery('epg.nowNext', bareMemo) leaves out offsetMinutes",
      "src/features/b/Bad.tsx: useRpcQuery('epg.nowNext', nnArgs(refs)) leaves out offsetMinutes",
    ]);
  });

  it('sees the ribbon request in src, and every request there passes the offset', () => {
    const { calls, violations } = repoScan();
    // The ribbon is what every other view must agree with; losing it would mean the scan went blind.
    expect(calls.filter((c) => c.startsWith('src/features/live/components/LivePage.tsx: useRpcQuery('))).toHaveLength(1);
    const fresh = violations.filter((v) => !(v in KNOWN_GAPS));
    expect(fresh, `epg.nowNext requests without the EPG offset:\n${fresh.join('\n')}`).toEqual([]);
  });

  it('keeps KNOWN_GAPS current (delete an entry once its request passes the offset)', () => {
    const { violations } = repoScan();
    const fixed = Object.keys(KNOWN_GAPS).filter((gap) => !violations.includes(gap));
    expect(fixed, `KNOWN_GAPS entries that no longer occur, delete them:\n${fixed.join('\n')}`).toEqual([]);
  });
});
