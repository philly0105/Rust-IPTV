/**
 * Every My List reader uses the one shared `watchlist.list` query (LIST_ARGS, through useMyList),
 * because the optimistic writes patch only that cache entry: a component that queried the list with
 * other args would get its own entry and show a stale list.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

import { rpcKey } from '@/api/query';

import { LIST_ARGS, LIST_KEY } from '../lib/cache';

const ROOT = join(__dirname, '..', '..', '..', '..');

interface Source {
  /** Repo-relative, forward slashes. */
  path: string;
  /** Comments blanked, CRLF normalised. */
  code: string;
}

const stripComments = (text: string) =>
  text.replace(/\r\n?/g, '\n').replace(/\/\*[\s\S]*?\*\/|(?<![:\\'"`/])\/\/[^\n]*/g, (m) => m.replace(/[^\n]/g, ' '));

/** Non-test .ts/.tsx files under src. */
function sources(): Source[] {
  return readdirSync(join(ROOT, 'src'), { recursive: true, encoding: 'utf8' })
    .map((p) => `src/${p.split(sep).join('/')}`)
    .filter((p) => /\.tsx?$/.test(p) && !/\.test\.tsx?$|\/test\//.test(p))
    .map((path) => ({ path, code: stripComments(readFileSync(join(ROOT, path), 'utf8')) }));
}

const fake = (path: string, code: string): Source => ({ path, code: stripComments(code) });

/** The one reader of the shared query. */
const READER = 'src/features/mylist/hooks/useMyList.ts';

/** Other files that name the command, and why that is not a second query. */
const OTHER_REFERENCES: Readonly<Record<string, string>> = {
  'src/features/mylist/lib/cache.ts': 'LIST_KEY and restoreEntry use the same LIST_ARGS as useMyList',
  'src/api/bootPrefetch.ts': 'warms the shared entry at boot with {}, which is LIST_ARGS',
  'src/api/rpc.ts': 'the command map: types only',
  'src/features/sources/lib/userLists.ts': "a key prefix: drops a removed source's rows from every cached copy",
  'src/features/vod/components/SourceMissing.tsx': "a key prefix: reads a title's saved name from rows already cached",
  'src/shell/dashboard/railEmpty.ts': 'asks nothing: which rows of Home an answer that came in anyway has something for',
};

const COMMAND = /(['"`])watchlist\.list\1/;
/** A call whose first argument is the command, with its second argument up to the next `,` or `)`. */
const CALL = /\(\s*(['"`])watchlist\.list\1\s*(?:,\s*([^,)]*?)\s*)?[,)]/g;
const SHARED_ARGS = /^(?:LIST_ARGS|\{\s*\})$/;

/** My List reads that bypass the shared query, as `path: what`. */
function listQueryViolations(files: readonly Source[]): string[] {
  const out: string[] = [];
  for (const f of files) {
    if (!COMMAND.test(f.code)) continue;
    if (f.path !== READER && !(f.path in OTHER_REFERENCES)) out.push(`${f.path}: names watchlist.list (read My List through useMyList)`);
    if (f.path !== READER && /\buse\w*Query\w*\s*\(\s*(['"`])watchlist\.list\1/.test(f.code)) out.push(`${f.path}: queries watchlist.list itself (only useMyList does)`);
    for (const [, , args] of f.code.matchAll(CALL)) {
      if (args === undefined) out.push(`${f.path}: calls watchlist.list without the shared args`);
      else if (!SHARED_ARGS.test(args)) out.push(`${f.path}: calls watchlist.list with ${args} (the shared query is LIST_ARGS)`);
    }
  }
  return out.sort();
}

describe('every My List reader uses the one shared watchlist.list query', () => {
  it('the shared args are the whole list, so {} and LIST_ARGS name the same cache entry', () => {
    expect(LIST_ARGS).toEqual({});
    expect(LIST_KEY).toEqual(rpcKey('watchlist.list', {}));
  });

  it('flags a component that queries the list itself, or with other args', () => {
    const files = [
      fake(READER, "export const useMyList = (o) => useRpcQuery('watchlist.list', LIST_ARGS, o);"),
      fake('src/api/bootPrefetch.ts', "prefetch('watchlist.list', {});"),
      fake('src/features/mylist/lib/cache.ts', "const current = await rpc('watchlist.list', { sourceId });"),
      fake('src/features/vod/components/MoviesOnly.tsx', "const q = useRpcQuery('watchlist.list', { contentType: 'movie' });"),
      fake('src/features/home/Rail.tsx', "const q = useQuery({ queryKey: rpcKey('watchlist.list'), queryFn });"),
      fake('src/features/mylist/index.ts', '/** Every piece reads one shared `watchlist.list` query. */\nexport {};'),
    ];
    expect(listQueryViolations(files)).toEqual([
      'src/features/home/Rail.tsx: calls watchlist.list without the shared args',
      'src/features/home/Rail.tsx: names watchlist.list (read My List through useMyList)',
      'src/features/mylist/lib/cache.ts: calls watchlist.list with { sourceId } (the shared query is LIST_ARGS)',
      "src/features/vod/components/MoviesOnly.tsx: calls watchlist.list with { contentType: 'movie' } (the shared query is LIST_ARGS)",
      'src/features/vod/components/MoviesOnly.tsx: names watchlist.list (read My List through useMyList)',
      'src/features/vod/components/MoviesOnly.tsx: queries watchlist.list itself (only useMyList does)',
    ]);
  });

  it('holds in src, and useMyList and every listed file still name the command', () => {
    const files = sources();
    expect(listQueryViolations(files)).toEqual([]);
    // A stale entry would hide a new reader at that path.
    expect([READER, ...Object.keys(OTHER_REFERENCES)].filter((p) => !files.some((f) => f.path === p && COMMAND.test(f.code)))).toEqual([]);
  });
});
