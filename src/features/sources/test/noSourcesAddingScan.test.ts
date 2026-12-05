// @vitest-environment node
/**
 * Every file that renders NoSourcesState or NoSourcesActions also calls useNoSourcesAdding(), because
 * the core lists a new source before its import runs and a page that switched to its filled-in view
 * then would unmount the open Add a source dialog with its progress, Cancel and Retry.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..', '..', '..');

interface Source {
  /** Repo-relative, forward slashes. */
  path: string;
  /** Comments blanked, CRLF normalised. */
  code: string;
}

const stripComments = (text: string) =>
  text.replace(/\r\n?/g, '\n').replace(/\/\*[\s\S]*?\*\/|(?<![:\\'"`/])\/\/[^\n]*/g, (m) => m.replace(/[^\n]/g, ' '));

/** Non-test .tsx files under src. */
function sources(): Source[] {
  return readdirSync(join(ROOT, 'src'), { recursive: true, encoding: 'utf8' })
    .map((p) => `src/${p.split(sep).join('/')}`)
    .filter((p) => p.endsWith('.tsx') && !/\.test\.tsx$|\/test\//.test(p))
    .map((path) => ({ path, code: stripComments(readFileSync(join(ROOT, path), 'utf8')) }));
}

const fake = (path: string, code: string): Source => ({ path, code: stripComments(code) });

/** Defines the components and the hook (and renders NoSourcesActions inside NoSourcesState). */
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

  it('holds in src', () => {
    const files = sources();
    // The scan must see the hosts it guards (Live's guide, Sports, Stats and the rest).
    expect(files.filter((f) => f.path !== DEFINITION && RENDERS.test(f.code)).length).toBeGreaterThan(3);
    expect(pagesMissingAddingHook(files)).toEqual([]);
  });
});
