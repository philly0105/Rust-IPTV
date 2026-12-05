// @vitest-environment node
/**
 * The guide's gesture marker has no style dependents.
 *
 * EpgGridPage sets `data-guide-scrolling` on the guide's scroller while a sideways gesture runs and
 * removes it when the gesture stops. It exists for diagnostics and tests only. A rule that matches
 * it (a CSS attribute selector, a Tailwind `data-[guide-scrolling]`, `data-guide-scrolling:` or
 * `group-data-guide-scrolling/row:` variant, an arbitrary `[[data-guide-scrolling]_&]` selector)
 * depends on an ancestor attribute, so every tile in the grid restyled when a gesture started and
 * again when it stopped. The scan reads every non-test .css, .ts and .tsx file under src/ and flags
 * every mention of the attribute except the ones that write or read it: `dataset.guideScrolling`,
 * `setAttribute('data-guide-scrolling', …)` and its siblings, and a JSX `data-guide-scrolling=` prop.
 * Comments count too: describe the marker in words rather than by its attribute name.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..', '..', '..');

/**
 * The attribute's name as any selector spells it: `data-guide-scrolling` or Tailwind's
 * `data-[guide-scrolling`, in any case (HTML attribute names are case-insensitive), with spaces or
 * Tailwind's `_` inside the bracket and CSS escapes before the hyphens.
 */
const MARKER = /data\\*-(?:\[[\s_]*)?guide\\*-scrolling/gi;

/** `el.setAttribute('data-guide-scrolling', …)` and its remove/toggle/has/get siblings name the attribute, they don't select on it. */
const ATTRIBUTE_CALL = /\b(?:set|remove|toggle|has|get)Attribute\(\s*(['"`])$/;

/** A JSX prop that writes the attribute: the tag name or the previous prop, whitespace, then `data-guide-scrolling=`. */
const JSX_PROP_BEFORE = /[\w"'}]\s+$/;
const JSX_PROP_AFTER = /^\s*=\s*[{"']/;

function writesOrReadsTheAttribute(path: string, text: string, start: number, end: number): boolean {
  if (text.slice(start, end) !== 'data-guide-scrolling') return false;
  const before = text.slice(Math.max(0, start - 200), start);
  const after = text.slice(end, end + 20);
  const call = ATTRIBUTE_CALL.exec(before);
  if (call && after.startsWith(call[1] ?? '')) return true;
  return path.endsWith('.tsx') && JSX_PROP_BEFORE.test(before) && JSX_PROP_AFTER.test(after);
}

/** `path:line: text` for each mention of the marker in `text` that could select on it. */
function markerSelectors(path: string, text: string): string[] {
  const src = text.replace(/\r\n?/g, '\n');
  const found: string[] = [];
  for (const m of src.matchAll(MARKER)) {
    const start = m.index;
    const end = start + m[0].length;
    if (writesOrReadsTheAttribute(path, src, start, end)) continue;
    const line = src.slice(0, start).split('\n').length;
    found.push(`${path}:${line}: ${m[0]}`);
  }
  return found;
}

function styleSources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'test' && entry.name !== '__tests__') styleSources(full, out);
    } else if (/\.(?:css|tsx?)$/.test(entry.name) && !/\.(?:test|spec)\.tsx?$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe("the guide's gesture marker", () => {
  it('flags CSS and Tailwind selectors on data-guide-scrolling, not the writes and reads of the attribute', () => {
    const css = [
      '.guide [data-guide-scrolling] .tile {',
      '  transition: none;',
      '}',
      '.row:has([data-guide-scrolling=""]) {}',
      '.epg-cell:hover:not([ data-guide-scrolling ] *) {}',
      '.epg-cell:not([',
      '  DATA-GUIDE-SCROLLING i]) {}',
      '[data-guide\\-scrolling] .tile {}',
      '@custom-variant scrolling (&:where([data-guide-scrolling] *));',
      '.tile data-guide-scrolling="" {}',
    ].join('\r\n');
    expect(markerSelectors('src/features/player/player.css', css)).toEqual([
      'src/features/player/player.css:1: data-guide-scrolling',
      'src/features/player/player.css:4: data-guide-scrolling',
      'src/features/player/player.css:5: data-guide-scrolling',
      'src/features/player/player.css:7: DATA-GUIDE-SCROLLING',
      'src/features/player/player.css:8: data-guide\\-scrolling',
      'src/features/player/player.css:9: data-guide-scrolling',
      // A JSX prop write only counts in .tsx; in a stylesheet this is a mention like any other.
      'src/features/player/player.css:10: data-guide-scrolling',
    ]);
    const tsx = [
      "if (root.dataset.guideScrolling === undefined) root.dataset.guideScrolling = '';",
      "delete root.dataset.guideScrolling; root.setAttribute('data-guide-scrolling', '');",
      'root.toggleAttribute("data-guide-scrolling", on); root.removeAttribute(`data-guide-scrolling`);',
      '<div className="in-data-[guide-scrolling]:pointer-events-none data-guide-scrolling:opacity-0" />',
      '<div className="[[data-guide-scrolling]_&]:transition-none in-data-[guide-moving]:sticky" />',
      '<div className="group-data-guide-scrolling/row:pointer-events-none peer-data-guide-scrolling/x:opacity-0" />',
      '<div className="group-data-[guide-scrolling]/row:hidden [[_data-guide-scrolling_]_&]:sticky data-[_guide-scrolling]:flex" />',
      '<div',
      '  ref={scroller}',
      "  data-guide-scrolling={scrolling ? '' : undefined}",
      '/>',
      "const cell = root.querySelector('[ data-guide-scrolling = \"\" ] .tile');",
      "root.setAttribute('data-guide-scrolling]', '');",
    ].join('\n');
    expect(markerSelectors('src/features/live/guide/GuideRow.tsx', tsx)).toEqual([
      'src/features/live/guide/GuideRow.tsx:4: data-[guide-scrolling',
      'src/features/live/guide/GuideRow.tsx:4: data-guide-scrolling',
      'src/features/live/guide/GuideRow.tsx:5: data-guide-scrolling',
      'src/features/live/guide/GuideRow.tsx:6: data-guide-scrolling',
      'src/features/live/guide/GuideRow.tsx:6: data-guide-scrolling',
      'src/features/live/guide/GuideRow.tsx:7: data-[guide-scrolling',
      'src/features/live/guide/GuideRow.tsx:7: data-guide-scrolling',
      'src/features/live/guide/GuideRow.tsx:7: data-[_guide-scrolling',
      'src/features/live/guide/GuideRow.tsx:12: data-guide-scrolling',
      'src/features/live/guide/GuideRow.tsx:13: data-guide-scrolling',
    ]);
  });

  it('no stylesheet, class name or selector in src/ depends on data-guide-scrolling', () => {
    const found = styleSources(join(ROOT, 'src')).flatMap((full) =>
      markerSelectors(relative(ROOT, full).split(sep).join('/'), readFileSync(full, 'utf8')),
    );
    expect(found).toEqual([]);
  });
});
