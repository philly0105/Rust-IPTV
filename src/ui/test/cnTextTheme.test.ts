// @vitest-environment node
/**
 * Every font size declared in globals.css @theme (--text-NAME) has to reach cn() as a font size.
 * tailwind-merge counts an unknown text-* class as a colour, so without the name in cn.ts's text
 * theme, cn('text-caption', 'text-fg') drops the size and the text falls back to the inherited one.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { cn } from '../cn';

const GLOBALS = readFileSync(join(__dirname, '..', '..', 'styles', 'globals.css'), 'utf8');

/** The NAME of every `--text-NAME:` inside an @theme block, without the `--text-NAME--line-height` style companions. */
function themeTextSizes(css: string): string[] {
  const code = css.replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '');
  const names: string[] = [];
  for (const m of code.matchAll(/@theme\b[^{;]*\{/g)) {
    const open = m.index + m[0].length;
    let depth = 1;
    let end = open;
    while (end < code.length && depth > 0) {
      if (code[end] === '{') depth++;
      else if (code[end] === '}') depth--;
      end++;
    }
    for (const d of code.slice(open, end - 1).matchAll(/--text-([a-z0-9-]+)\s*:/gi)) {
      if (!d[1]!.includes('--')) names.push(d[1]!);
    }
  }
  return names;
}

const SIZES = themeTextSizes(GLOBALS);

describe('the @theme font sizes survive cn()', () => {
  it('reads the size names from @theme blocks only, skipping the line-height and weight companions', () => {
    const css = `:root { --text-outside: 1rem; }
      @theme { --text-small: 0.8rem; /* --text-commented: 1px; */
        --text-small--line-height: 1.2; --color-x: red; }
      @theme inline { --text-big: 2rem; --text-big--font-weight: 600; }`;
    expect(themeTextSizes(css)).toEqual(['small', 'big']);
    expect(SIZES).toEqual(expect.arrayContaining(['caption', 'body', 'title', 'display']));
  });

  it.each(SIZES)('text-%s keeps its place next to a text colour', (name) => {
    expect(cn(`text-${name}`, 'text-fg')).toBe(`text-${name} text-fg`);
    expect(cn('text-fg', `text-${name}`)).toBe(`text-fg text-${name}`);
  });
});
