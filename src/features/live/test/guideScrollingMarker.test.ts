// @vitest-environment node
/**
 * No stylesheet, class name or selector depends on the guide's gesture marker `data-guide-scrolling`:
 * a rule on that ancestor attribute restyled every tile when a gesture started and stopped. Every
 * mention in non-test src/ code, comments included, fails except writes and reads of the attribute
 * (`dataset.guideScrolling`, `setAttribute('data-guide-scrolling', …)` and siblings, a JSX prop).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..', '..', '..');

/** Any case, Tailwind's `data-[` with `_` or spaces inside the bracket, CSS escapes before the hyphens. */
const MARKER = /data\\*-(?:\[[\s_]*)?guide\\*-scrolling/gi;
const ATTRIBUTE_CALL = /\b(?:set|remove|toggle|has|get)Attribute\(\s*(['"`])$/;
/** A JSX prop: the tag or previous prop, whitespace, the name, then `={`, `="` or `='`. */
const JSX_PROP_BEFORE = /[\w"'}]\s+$/;
const JSX_PROP_AFTER = /^\s*=\s*[{"']/;

function writesOrReads(path: string, before: string, name: string, after: string): boolean {
  if (name !== 'data-guide-scrolling') return false;
  const call = ATTRIBUTE_CALL.exec(before);
  if (call) return after.startsWith(call[1]!);
  return path.endsWith('.tsx') && JSX_PROP_BEFORE.test(before) && JSX_PROP_AFTER.test(after);
}

/** `path:line: name` for each mention of the marker that could select on it. */
function markerSelectors(path: string, text: string): string[] {
  const src = text.replace(/\r\n?/g, '\n');
  const found: string[] = [];
  for (const m of src.matchAll(MARKER)) {
    const end = m.index + m[0].length;
    if (writesOrReads(path, src.slice(Math.max(0, m.index - 200), m.index), m[0], src.slice(end, end + 20))) continue;
    found.push(`${path}:${src.slice(0, m.index).split('\n').length}: ${m[0]}`);
  }
  return found;
}

function styleSources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'test') styleSources(full, out);
    } else if (/\.(?:css|tsx?)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe("the guide's gesture marker", () => {
  it('flags CSS and Tailwind selectors on data-guide-scrolling, not the writes and reads of the attribute', () => {
    const css = [
      '.epg-cell:hover:not([ data-guide-scrolling ] *) {}',
      '.epg-cell:not([',
      '  DATA-GUIDE-SCROLLING i]) {}',
      '[data-guide\\-scrolling] .tile {}',
      '.tile data-guide-scrolling="" {}',
    ].join('\r\n');
    expect(markerSelectors('src/features/player/player.css', css)).toEqual([
      'src/features/player/player.css:1: data-guide-scrolling',
      'src/features/player/player.css:3: DATA-GUIDE-SCROLLING',
      'src/features/player/player.css:4: data-guide\\-scrolling',
      // A JSX-prop shape counts as a write only in .tsx.
      'src/features/player/player.css:5: data-guide-scrolling',
    ]);
    const tsx = [
      "if (root.dataset.guideScrolling === undefined) root.dataset.guideScrolling = '';",
      "root.setAttribute('data-guide-scrolling', ''); root.removeAttribute(`data-guide-scrolling`);",
      '<div className="in-data-[guide-scrolling]:pointer-events-none group-data-guide-scrolling/row:opacity-0" />',
      '<div className="[[_data-guide-scrolling_]_&]:sticky" />',
      '<div',
      '  ref={scroller}',
      "  data-guide-scrolling={scrolling ? '' : undefined}",
      '/>',
      "root.querySelector('[data-guide-scrolling]'); root.setAttribute('data-guide-scrolling]', '');",
    ].join('\n');
    expect(markerSelectors('src/features/live/guide/GuideRow.tsx', tsx)).toEqual([
      'src/features/live/guide/GuideRow.tsx:3: data-[guide-scrolling',
      'src/features/live/guide/GuideRow.tsx:3: data-guide-scrolling',
      'src/features/live/guide/GuideRow.tsx:4: data-guide-scrolling',
      'src/features/live/guide/GuideRow.tsx:9: data-guide-scrolling',
      'src/features/live/guide/GuideRow.tsx:9: data-guide-scrolling',
    ]);
  });

  it('no stylesheet, class name or selector in src/ depends on data-guide-scrolling', () => {
    const found = styleSources(join(ROOT, 'src')).flatMap((full) =>
      markerSelectors(relative(ROOT, full).split(sep).join('/'), readFileSync(full, 'utf8')),
    );
    expect(found).toEqual([]);
  });
});
