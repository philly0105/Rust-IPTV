// @vitest-environment node
/**
 * Pages that show the no-source state keep it up while its Add a source dialog is open.
 *
 * The core lists a new source before its import runs. A page that switched to its filled-in view
 * on that refetch would unmount `NoSourcesState` / `NoSourcesActions`, and with them the add
 * dialog: its import progress, its Cancel button, its error and Retry. So every file that renders
 * either one also calls `useNoSourcesAdding()` and keeps the no-source view while it is true.
 * (Home's welcome does not use these components; it keeps itself up with its own welcomeAdding.)
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..', '..', '..');

interface Source {
  /** Repo-relative, forward slashes. */
  path: string;
  /** Contents with comments blanked out and CRLF normalised. */
  code: string;
}

const blank = (m: string) => m.replace(/[^\n]/g, ' ');

/** Blanks block and line comments (not the `//` of `http://` or inside a quote). */
function stripComments(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(/(^|[^:\\'"`/])(\/\/[^\n]*)/gm, (_m, pre: string, c: string) => pre + blank(c));
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'test') walk(full, out);
    } else if (entry.name.endsWith('.tsx') && !entry.name.endsWith('.test.tsx')) {
      out.push(full);
    }
  }
  return out;
}

function sources(): Source[] {
  return walk(join(ROOT, 'src')).map((full) => ({
    path: relative(ROOT, full).split(sep).join('/'),
    code: stripComments(readFileSync(full, 'utf8')),
  }));
}

/** Where the components and the hook are defined: it renders NoSourcesActions inside NoSourcesState. */
const DEFINITION = 'src/features/sources/components/NoSourcesState.tsx';
const RENDERS = /<\s*NoSources(?:State|Actions)\b/;
const CALLS_HOOK = /\buseNoSourcesAdding\s*\(\s*\)/;

/** Files that render a no-source state without following its add dialog. */
function pagesMissingAddingHook(files: readonly Source[]): string[] {
  return files
    .filter((f) => f.path !== DEFINITION && RENDERS.test(f.code) && !CALLS_HOOK.test(f.code))
    .map((f) => f.path)
    .sort();
}

const fake = (path: string, code: string): Source => ({ path, code: stripComments(code) });

describe('every page that renders the no-source state follows its add dialog', () => {
  it('flags a page that renders NoSourcesState or NoSourcesActions without useNoSourcesAdding', () => {
    const files = [
      fake(DEFINITION, 'export function NoSourcesState(p) { return <NoSourcesActions {...p} />; }'),
      fake('src/features/stats/pages/StatsPage.tsx', 'const adding = useNoSourcesAdding();\nif (!has || adding) return <NoSourcesState title="x" />;'),
      fake('src/features/news/pages/NewsPage.tsx', 'if (!has) return <NoSourcesState title="x" />;'),
      fake('src/features/news/components/Empty.tsx', 'import { useNoSourcesAdding } from "x";\nreturn <NoSourcesActions testId="news-add" />;'),
      fake('src/features/news/components/Note.tsx', '{/* <NoSourcesState /> was here */}\nexport const x = 1;'),
    ];
    expect(pagesMissingAddingHook(files)).toEqual(['src/features/news/components/Empty.tsx', 'src/features/news/pages/NewsPage.tsx']);
  });

  it('every file that renders NoSourcesState or NoSourcesActions calls useNoSourcesAdding', () => {
    const files = sources();
    // The scan must see the hosts it guards (Live's guide, Sports, Stats and the rest).
    expect(files.filter((f) => f.path !== DEFINITION && RENDERS.test(f.code)).length).toBeGreaterThan(3);
    expect(pagesMissingAddingHook(files)).toEqual([]);
  });
});
